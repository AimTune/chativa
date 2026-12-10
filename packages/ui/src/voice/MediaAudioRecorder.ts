import type { IAudioRecorder, RecordedAudio, SpeechErrorReason } from "@chativa/core";

const PREFERRED_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
];

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return undefined;
  }
  return PREFERRED_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
}

/** An error whose `reason` the UI can translate. */
export class RecorderError extends Error {
  readonly reason: SpeechErrorReason;
  constructor(reason: SpeechErrorReason, message?: string) {
    super(message ?? reason);
    this.reason = reason;
  }
}

/** Voice-message recording through `getUserMedia` + `MediaRecorder`. */
export class MediaAudioRecorder implements IAudioRecorder {
  readonly name = "media-recorder";
  private _stream: MediaStream | null = null;
  private _recorder: MediaRecorder | null = null;
  private _chunks: Blob[] = [];
  private _startedAt = 0;
  private _ctx: AudioContext | null = null;
  private _analyser: AnalyserNode | null = null;
  private _levels: Uint8Array | null = null;

  isSupported(): boolean {
    return (
      typeof navigator !== "undefined" &&
      typeof navigator.mediaDevices?.getUserMedia === "function" &&
      typeof MediaRecorder !== "undefined"
    );
  }

  async start(): Promise<void> {
    if (!this.isSupported()) throw new RecorderError("unsupported");
    this.cancel();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      const name = (err as { name?: string })?.name;
      throw new RecorderError(
        name === "NotAllowedError" || name === "SecurityError" || name === "NotFoundError"
          ? "not-allowed"
          : "unknown",
        String(err),
      );
    }
    const mimeType = pickMimeType();
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    this._chunks = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this._chunks.push(e.data);
    };
    this._stream = stream;
    this._recorder = recorder;
    this._startedAt = Date.now();
    recorder.start();
    this._startMeter(stream);
  }

  stop(): Promise<RecordedAudio> {
    const recorder = this._recorder;
    if (!recorder) return Promise.reject(new RecorderError("aborted"));
    return new Promise<RecordedAudio>((resolve) => {
      recorder.onstop = () => {
        const mimeType = recorder.mimeType || this._chunks[0]?.type || "audio/webm";
        const blob = new Blob(this._chunks, { type: mimeType });
        const durationMs = Date.now() - this._startedAt;
        this._release();
        resolve({ blob, mimeType, durationMs });
      };
      recorder.stop();
    });
  }

  cancel(): void {
    const recorder = this._recorder;
    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = null;
      recorder.stop();
    }
    this._release();
  }

  getLevel(): number {
    if (!this._analyser || !this._levels) return 0;
    this._analyser.getByteTimeDomainData(this._levels as Uint8Array<ArrayBuffer>);
    let peak = 0;
    for (const v of this._levels) peak = Math.max(peak, Math.abs(v - 128));
    return Math.min(1, peak / 128);
  }

  private _startMeter(stream: MediaStream): void {
    const Ctx =
      typeof window !== "undefined"
        ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
        : undefined;
    if (!Ctx) return;
    try {
      this._ctx = new Ctx();
      const source = this._ctx.createMediaStreamSource(stream);
      this._analyser = this._ctx.createAnalyser();
      this._analyser.fftSize = 256;
      this._levels = new Uint8Array(this._analyser.fftSize);
      source.connect(this._analyser);
    } catch {
      this._ctx = null;
      this._analyser = null;
    }
  }

  private _release(): void {
    this._stream?.getTracks().forEach((t) => t.stop());
    this._stream = null;
    this._recorder = null;
    this._chunks = [];
    this._analyser = null;
    this._levels = null;
    void this._ctx?.close().catch(() => {});
    this._ctx = null;
  }
}
