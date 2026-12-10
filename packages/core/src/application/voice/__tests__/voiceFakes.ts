/** Test doubles for the speech ports. Not a test file (no `.test.ts`). */
import { vi } from "vitest";
import type {
  ISpeechRecognizer,
  ISpeechSynthesizer,
  SpeechError,
  SpeechRecognitionResult,
  SpeechRecognizeOptions,
  SpeechSynthesizeOptions,
} from "../../../domain/ports/ISpeech";

export class FakeRecognizer implements ISpeechRecognizer {
  readonly name = "fake";
  supported = true;
  listening = false;
  lastOptions: SpeechRecognizeOptions | null = null;
  private _result: ((r: SpeechRecognitionResult) => void) | null = null;
  private _error: ((e: SpeechError) => void) | null = null;
  private _end: (() => void) | null = null;
  start = vi.fn((opts: SpeechRecognizeOptions) => {
    this.lastOptions = opts;
    this.listening = true;
  });
  stop = vi.fn(() => {
    this.listening = false;
    this._end?.();
  });
  abort = vi.fn(() => {
    this.listening = false;
  });
  isSupported() {
    return this.supported;
  }
  onResult(cb: (r: SpeechRecognitionResult) => void) {
    this._result = cb;
  }
  onError(cb: (e: SpeechError) => void) {
    this._error = cb;
  }
  onEnd(cb: () => void) {
    this._end = cb;
  }
  /** Simulate hearing `text`. */
  hear(text: string, final = true) {
    this._result?.({ text, final });
    if (final) {
      this.listening = false;
      this._end?.();
    }
  }
  fail(reason: SpeechError["reason"]) {
    this.listening = false;
    this._error?.({ reason });
    this._end?.();
  }
  silence() {
    this.listening = false;
    this._end?.();
  }
}

export class FakeSynthesizer implements ISpeechSynthesizer {
  readonly name = "fake";
  supported = true;
  spoken: Array<{ text: string; opts: SpeechSynthesizeOptions }> = [];
  private _pending: Array<() => void> = [];
  isSupported() {
    return this.supported;
  }
  speak(text: string, opts: SpeechSynthesizeOptions): Promise<void> {
    this.spoken.push({ text, opts });
    return new Promise((resolve) => this._pending.push(resolve));
  }
  cancel = vi.fn(() => {
    const p = this._pending;
    this._pending = [];
    p.forEach((r) => r());
  });
  /** Finish the utterance currently being spoken. */
  async finish() {
    this._pending.shift()?.();
    await flush();
  }
  get busy() {
    return this._pending.length > 0;
  }
}

export async function flush(times = 6): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}
