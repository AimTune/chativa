/**
 * Scripted speech providers for the Usta release captures.
 *
 * Headless browsers have no microphone and no voices, so voice mode cannot be
 * driven by real speech there. `window.chativaVoice.install()` swaps the
 * `SpeechRegistry` providers for these fakes, and `window.chativaVoice.say(text)`
 * "speaks" a phrase into the open microphone: the words arrive as interim
 * results (the live transcript) and then as a final one, exactly like a real
 * recognizer. The synthesizer just waits roughly as long as reading the text
 * would take, so captions stay on screen.
 *
 * Nothing calls `install()` on its own: the sandbox keeps the browser's real
 * speech providers unless a script asks for these.
 */
import {
  SpeechRegistry,
  type ISpeechRecognizer,
  type ISpeechSynthesizer,
  type SpeechError,
  type SpeechRecognitionResult,
} from "@chativa/core";

class ScriptedRecognizer implements ISpeechRecognizer {
  readonly name = "scripted";
  private _listening = false;
  private _heard = "";
  private _timers: ReturnType<typeof setTimeout>[] = [];
  private _result: ((r: SpeechRecognitionResult) => void) | null = null;
  private _end: (() => void) | null = null;

  isSupported(): boolean {
    return true;
  }
  start(): void {
    this._listening = true;
    this._heard = "";
  }
  stop(): void {
    if (!this._listening) return;
    this._finish(this._heard);
  }
  abort(): void {
    if (!this._listening) return;
    this._clearTimers();
    this._listening = false;
    this._end?.();
  }
  onResult(cb: (result: SpeechRecognitionResult) => void): void {
    this._result = cb;
  }
  onError(_cb: (error: SpeechError) => void): void {
    // The scripted recognizer never fails.
  }
  onEnd(cb: () => void): void {
    this._end = cb;
  }

  get listening(): boolean {
    return this._listening;
  }

  /** Speak `text` into the open microphone, one word every `wordMs`. */
  say(text: string, wordMs = 180): boolean {
    if (!this._listening) return false;
    this._clearTimers();
    const words = text.split(/\s+/).filter(Boolean);
    words.forEach((_, i) => {
      this._timers.push(
        setTimeout(() => {
          this._heard = words.slice(0, i + 1).join(" ");
          this._result?.({ text: this._heard, final: false });
        }, i * wordMs),
      );
    });
    this._timers.push(setTimeout(() => this._finish(text), words.length * wordMs + 250));
    return true;
  }

  private _finish(text: string): void {
    this._clearTimers();
    this._listening = false;
    if (text) this._result?.({ text, final: true });
    this._end?.();
  }

  private _clearTimers(): void {
    for (const t of this._timers) clearTimeout(t);
    this._timers = [];
  }
}

class ScriptedSynthesizer implements ISpeechSynthesizer {
  readonly name = "scripted";
  private _cancel: (() => void) | null = null;

  isSupported(): boolean {
    return true;
  }
  speak(text: string): Promise<void> {
    this.cancel();
    return new Promise((resolve) => {
      const timer = setTimeout(done, Math.min(3500, 400 + text.length * 35));
      function done() {
        clearTimeout(timer);
        resolve();
      }
      this._cancel = done;
    });
  }
  cancel(): void {
    const cancel = this._cancel;
    this._cancel = null;
    cancel?.();
  }
}

const recognizer = new ScriptedRecognizer();
const synthesizer = new ScriptedSynthesizer();

/** Expose `window.chativaVoice` (install / say / listening). */
export function bindScriptedSpeechHooks(): void {
  (window as unknown as Record<string, unknown>).chativaVoice = {
    install(): void {
      SpeechRegistry.setRecognizer(recognizer);
      SpeechRegistry.setSynthesizer(synthesizer);
    },
    say: (text: string, wordMs?: number) => recognizer.say(text, wordMs),
    get listening() {
      return recognizer.listening;
    },
  };
}
