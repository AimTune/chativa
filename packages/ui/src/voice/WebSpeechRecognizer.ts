import type {
  ISpeechRecognizer,
  SpeechError,
  SpeechErrorReason,
  SpeechRecognitionResult,
  SpeechRecognizeOptions,
} from "@chativa/core";

/* Minimal typings — the Web Speech API is not in lib.dom for every TS version. */
interface WebRecognitionAlternative { transcript: string }
interface WebRecognitionResult { isFinal: boolean; 0: WebRecognitionAlternative; length: number }
interface WebRecognitionEvent { resultIndex: number; results: ArrayLike<WebRecognitionResult> }
interface WebRecognitionErrorEvent { error: string }
interface WebRecognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: WebRecognitionEvent) => void) | null;
  onerror: ((e: WebRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type WebRecognitionCtor = new () => WebRecognition;

function recognitionCtor(): WebRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: WebRecognitionCtor;
    webkitSpeechRecognition?: WebRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const REASONS: Record<string, SpeechErrorReason> = {
  "not-allowed": "not-allowed",
  "service-not-allowed": "not-allowed",
  "audio-capture": "not-allowed",
  "no-speech": "no-speech",
  network: "network",
  aborted: "aborted",
  "language-not-supported": "unsupported",
};

/**
 * Speech-to-text through the browser's Web Speech API (`SpeechRecognition`).
 * Chrome, Edge and Safari support it; Firefox does not, so voice mode hides
 * there unless a host registers another recognizer.
 */
export class WebSpeechRecognizer implements ISpeechRecognizer {
  readonly name = "web-speech";
  private _rec: WebRecognition | null = null;
  private _onResult: ((r: SpeechRecognitionResult) => void) | null = null;
  private _onError: ((e: SpeechError) => void) | null = null;
  private _onEnd: (() => void) | null = null;
  /** The final text is delivered once, even when `stop()` ends a silent utterance. */
  private _finalSent = false;
  private _latest = "";

  isSupported(): boolean {
    return recognitionCtor() !== null;
  }

  start(opts: SpeechRecognizeOptions): void {
    const Ctor = recognitionCtor();
    if (!Ctor) {
      this._onError?.({ reason: "unsupported" });
      this._onEnd?.();
      return;
    }
    this._rec?.abort();
    const rec = new Ctor();
    rec.lang = opts.lang;
    rec.interimResults = opts.interim !== false;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    this._finalSent = false;
    this._latest = "";

    rec.onresult = (e) => {
      let text = "";
      let final = false;
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        text += r[0]?.transcript ?? "";
        if (r.isFinal) final = true;
      }
      this._latest = text.trim();
      if (final) this._finalSent = true;
      this._onResult?.({ text: this._latest, final });
    };
    rec.onerror = (e) => {
      this._onError?.({ reason: REASONS[e.error] ?? "unknown", error: e });
    };
    rec.onend = () => {
      if (this._rec !== rec) return;
      this._rec = null;
      // Some engines end on stop() without flagging the last result final.
      if (!this._finalSent && this._latest) {
        this._finalSent = true;
        this._onResult?.({ text: this._latest, final: true });
      }
      this._onEnd?.();
    };
    this._rec = rec;
    try {
      rec.start();
    } catch (error) {
      this._rec = null;
      this._onError?.({ reason: "unknown", error });
      this._onEnd?.();
    }
  }

  stop(): void {
    this._rec?.stop();
  }

  abort(): void {
    const rec = this._rec;
    this._rec = null;
    this._latest = "";
    rec?.abort();
  }

  onResult(cb: (r: SpeechRecognitionResult) => void): void {
    this._onResult = cb;
  }
  onError(cb: (e: SpeechError) => void): void {
    this._onError = cb;
  }
  onEnd(cb: () => void): void {
    this._onEnd = cb;
  }
}
