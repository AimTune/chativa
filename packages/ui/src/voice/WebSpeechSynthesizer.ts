import type { ISpeechSynthesizer, SpeechSynthesizeOptions, SpeechVoice } from "@chativa/core";

function synth(): SpeechSynthesis | null {
  return typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null;
}

/** Pick a voice: the named one, else the first matching the language. */
function pickVoice(s: SpeechSynthesis, lang: string, name?: string): SpeechSynthesisVoice | undefined {
  const voices = s.getVoices();
  if (name) {
    const named = voices.find((v) => v.name === name);
    if (named) return named;
  }
  const base = lang.toLowerCase().split("-")[0];
  return (
    voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ??
    voices.find((v) => v.lang.toLowerCase().split(/[-_]/)[0] === base)
  );
}

/** Text-to-speech through the browser's `speechSynthesis`. */
export class WebSpeechSynthesizer implements ISpeechSynthesizer {
  readonly name = "web-speech";
  private readonly _pending = new Set<() => void>();

  isSupported(): boolean {
    return synth() !== null && typeof SpeechSynthesisUtterance !== "undefined";
  }

  speak(text: string, opts: SpeechSynthesizeOptions): Promise<void> {
    const s = synth();
    if (!s || !text.trim()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = opts.lang;
      const voice = pickVoice(s, opts.lang, opts.voice);
      if (voice) u.voice = voice;
      if (opts.rate !== undefined) u.rate = opts.rate;
      if (opts.pitch !== undefined) u.pitch = opts.pitch;
      const done = () => {
        this._pending.delete(done);
        resolve();
      };
      this._pending.add(done);
      u.onend = done;
      u.onerror = done;
      s.speak(u);
    });
  }

  /** The browser's voices as `{ name, lang }`; empty when unavailable (some engines load them late). */
  getVoices(): SpeechVoice[] {
    const s = synth();
    if (!s || typeof s.getVoices !== "function") return [];
    try {
      return s.getVoices().map((v) => ({ name: v.name, lang: v.lang }));
    } catch {
      return [];
    }
  }

  cancel(): void {
    synth()?.cancel();
    // Engines do not always fire onend after cancel(); settle every promise.
    for (const done of [...this._pending]) done();
  }
}
