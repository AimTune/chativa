/**
 * Microphone input level for the voice-mode visualizer.
 *
 * Opens its own `getUserMedia({ audio: true })` stream and reads it through a
 * Web Audio `AnalyserNode`. Everything is best-effort: when the platform has
 * no microphone API, no `AudioContext`, or the user denies access, the meter
 * stays silent (`getLevel()` returns 0) and nothing throws.
 */

type AudioContextCtor = typeof AudioContext;

function audioContextCtor(): AudioContextCtor | undefined {
  if (typeof window === "undefined") return undefined;
  return window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
}

export class MicLevelMeter {
  private _stream: MediaStream | null = null;
  private _ctx: AudioContext | null = null;
  private _analyser: AnalyserNode | null = null;
  private _levels: Uint8Array | null = null;
  /** Bumped on every start/stop so a late `getUserMedia` answer is dropped. */
  private _generation = 0;

  /** The platform can measure the microphone level. */
  static isSupported(): boolean {
    return (
      typeof navigator !== "undefined" &&
      typeof navigator.mediaDevices?.getUserMedia === "function" &&
      audioContextCtor() !== undefined
    );
  }

  /** The meter is reading a live stream. */
  get running(): boolean {
    return this._analyser !== null;
  }

  /** Open the microphone and start measuring. Resolves once running (or once it gave up). */
  async start(): Promise<void> {
    this.stop();
    if (!MicLevelMeter.isSupported()) return;
    const generation = ++this._generation;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return;
    }
    if (generation !== this._generation) {
      // stop() (or another start()) ran while the permission prompt was open.
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this._stream = stream;
    try {
      const Ctx = audioContextCtor()!;
      this._ctx = new Ctx();
      const source = this._ctx.createMediaStreamSource(stream);
      const analyser = this._ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      this._levels = new Uint8Array(analyser.fftSize);
      this._analyser = analyser;
    } catch {
      this.stop();
    }
  }

  /** Stop measuring and release the microphone. Safe to call at any time. */
  stop(): void {
    this._generation++;
    this._stream?.getTracks().forEach((t) => t.stop());
    this._stream = null;
    this._analyser = null;
    this._levels = null;
    const ctx = this._ctx;
    this._ctx = null;
    if (ctx) {
      try {
        void ctx.close().catch(() => {});
      } catch {
        /* already closed */
      }
    }
  }

  /** Current input level, 0 (silence) … 1 (peak). 0 while not running. */
  getLevel(): number {
    if (!this._analyser || !this._levels) return 0;
    this._analyser.getByteTimeDomainData(this._levels as Uint8Array<ArrayBuffer>);
    let peak = 0;
    for (const v of this._levels) peak = Math.max(peak, Math.abs(v - 128));
    return Math.min(1, peak / 128);
  }
}
