import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatStore, SpeechRegistry } from "@chativa/core";
import {
  MediaAudioRecorder,
  RecorderError,
  WebSpeechRecognizer,
  WebSpeechSynthesizer,
  registerDefaultSpeechProviders,
} from "../index";
import { canShowDictation, canShowVoiceMessages, canShowVoiceMode } from "../availability";
import { resetGlobals } from "../../__tests__/testUtils";

type Win = Record<string, unknown>;
const win = window as unknown as Win;

// ── SpeechRecognition fake ────────────────────────────────────────────

class FakeRecognition {
  static last: FakeRecognition | null = null;
  static throwOnStart = false;
  lang = "";
  interimResults = false;
  continuous = true;
  maxAlternatives = 0;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn(() => {
    if (FakeRecognition.throwOnStart) throw new Error("busy");
  });
  stop = vi.fn(() => this.onend?.());
  abort = vi.fn();
  constructor() {
    FakeRecognition.last = this;
  }
  result(parts: Array<[string, boolean]>) {
    this.onresult?.({
      resultIndex: 0,
      results: parts.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript }, length: 1 })),
    });
  }
}

describe("WebSpeechRecognizer", () => {
  beforeEach(() => {
    FakeRecognition.last = null;
    FakeRecognition.throwOnStart = false;
  });
  afterEach(() => {
    delete win.SpeechRecognition;
    delete win.webkitSpeechRecognition;
  });

  it("is unsupported without the API and reports it on start", () => {
    const r = new WebSpeechRecognizer();
    const errors: string[] = [];
    const ended = vi.fn();
    r.onError((e) => errors.push(e.reason));
    r.onEnd(ended);
    expect(r.isSupported()).toBe(false);
    r.start({ lang: "en" });
    expect(errors).toEqual(["unsupported"]);
    expect(ended).toHaveBeenCalled();
  });

  it("uses the webkit-prefixed constructor and configures it", () => {
    win.webkitSpeechRecognition = FakeRecognition;
    const r = new WebSpeechRecognizer();
    expect(r.isSupported()).toBe(true);
    r.start({ lang: "tr-TR", interim: false });
    const rec = FakeRecognition.last!;
    expect(rec.lang).toBe("tr-TR");
    expect(rec.interimResults).toBe(false);
    expect(rec.continuous).toBe(false);
    expect(rec.maxAlternatives).toBe(1);
    expect(rec.start).toHaveBeenCalled();
  });

  it("joins results, flags finals and maps error codes", () => {
    win.SpeechRecognition = FakeRecognition;
    const r = new WebSpeechRecognizer();
    const results: Array<{ text: string; final: boolean }> = [];
    const errors: string[] = [];
    r.onResult((x) => results.push(x));
    r.onError((e) => errors.push(e.reason));
    r.start({ lang: "en" });
    const rec = FakeRecognition.last!;
    rec.result([["hello ", false]]);
    rec.result([["hello ", true], ["world", false]]);
    rec.onerror?.({ error: "service-not-allowed" });
    rec.onerror?.({ error: "something-new" });
    expect(results).toEqual([
      { text: "hello", final: false },
      { text: "hello world", final: true },
    ]);
    expect(errors).toEqual(["not-allowed", "unknown"]);
  });

  it("delivers the last interim text as final when the engine ends without one", () => {
    win.SpeechRecognition = FakeRecognition;
    const r = new WebSpeechRecognizer();
    const results: Array<{ text: string; final: boolean }> = [];
    const ended = vi.fn();
    r.onResult((x) => results.push(x));
    r.onEnd(ended);
    r.start({ lang: "en" });
    FakeRecognition.last!.result([["pizza", false]]);
    r.stop();
    expect(results.at(-1)).toEqual({ text: "pizza", final: true });
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("ignores the end event of an aborted recognition", () => {
    win.SpeechRecognition = FakeRecognition;
    const r = new WebSpeechRecognizer();
    const ended = vi.fn();
    r.onEnd(ended);
    r.start({ lang: "en" });
    const rec = FakeRecognition.last!;
    r.abort();
    expect(rec.abort).toHaveBeenCalled();
    rec.onend?.();
    expect(ended).not.toHaveBeenCalled();
  });

  it("reports a start failure as an error and ends", () => {
    win.SpeechRecognition = FakeRecognition;
    FakeRecognition.throwOnStart = true;
    const r = new WebSpeechRecognizer();
    const errors: string[] = [];
    const ended = vi.fn();
    r.onError((e) => errors.push(e.reason));
    r.onEnd(ended);
    r.start({ lang: "en" });
    expect(errors).toEqual(["unknown"]);
    expect(ended).toHaveBeenCalled();
  });
});

// ── speechSynthesis fake ──────────────────────────────────────────────

class FakeUtterance {
  text: string;
  lang = "";
  voice: unknown = null;
  rate = 1;
  pitch = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

describe("WebSpeechSynthesizer", () => {
  const spoken: FakeUtterance[] = [];
  const voices = [
    { name: "Ava", lang: "en-US" },
    { name: "Yelda", lang: "tr_TR" },
    { name: "Emma", lang: "en-GB" },
  ];
  const fakeSynth = {
    speak: vi.fn((u: FakeUtterance) => spoken.push(u)),
    cancel: vi.fn(),
    getVoices: () => voices,
  };

  beforeEach(() => {
    spoken.length = 0;
    Object.defineProperty(window, "speechSynthesis", { value: fakeSynth, configurable: true });
    win.SpeechSynthesisUtterance = FakeUtterance;
    (globalThis as Win).SpeechSynthesisUtterance = FakeUtterance;
  });
  afterEach(() => {
    delete (window as unknown as Win).speechSynthesis;
    delete win.SpeechSynthesisUtterance;
    delete (globalThis as Win).SpeechSynthesisUtterance;
  });

  it("is unsupported and resolves immediately without the API", async () => {
    delete (window as unknown as Win).speechSynthesis;
    const s = new WebSpeechSynthesizer();
    expect(s.isSupported()).toBe(false);
    await expect(s.speak("hi", { lang: "en" })).resolves.toBeUndefined();
    s.cancel();
  });

  it("skips blank text", async () => {
    const s = new WebSpeechSynthesizer();
    expect(s.isSupported()).toBe(true);
    await s.speak("   ", { lang: "en" });
    expect(spoken).toHaveLength(0);
  });

  it("speaks with the named voice, rate and pitch and resolves on end", async () => {
    const s = new WebSpeechSynthesizer();
    const done = s.speak("Hello", { lang: "en-US", voice: "Emma", rate: 1.2, pitch: 0.8 });
    const u = spoken[0];
    expect(u.text).toBe("Hello");
    expect(u.voice).toBe(voices[2]);
    expect(u.rate).toBe(1.2);
    expect(u.pitch).toBe(0.8);
    u.onend?.();
    await expect(done).resolves.toBeUndefined();
  });

  it("falls back to an exact then a base-language voice", () => {
    const s = new WebSpeechSynthesizer();
    void s.speak("a", { lang: "en-us", voice: "Missing" });
    void s.speak("b", { lang: "tr" });
    void s.speak("c", { lang: "xx" });
    expect(spoken.map((u) => u.voice)).toEqual([voices[0], voices[1], null]);
  });

  it("lists the browser voices as { name, lang }", () => {
    const s = new WebSpeechSynthesizer();
    expect(s.getVoices()).toEqual([
      { name: "Ava", lang: "en-US" },
      { name: "Yelda", lang: "tr_TR" },
      { name: "Emma", lang: "en-GB" },
    ]);
  });

  it("returns no voices when the API is missing, incomplete or throws", () => {
    const s = new WebSpeechSynthesizer();
    delete (window as unknown as Win).speechSynthesis;
    expect(s.getVoices()).toEqual([]);
    Object.defineProperty(window, "speechSynthesis", { value: { speak: vi.fn(), cancel: vi.fn() }, configurable: true });
    expect(s.getVoices()).toEqual([]);
    Object.defineProperty(window, "speechSynthesis", {
      value: { getVoices: () => { throw new Error("not ready"); } },
      configurable: true,
    });
    expect(s.getVoices()).toEqual([]);
  });

  it("cancel settles every pending utterance", async () => {
    const s = new WebSpeechSynthesizer();
    const a = s.speak("one", { lang: "en" });
    const b = s.speak("two", { lang: "en" });
    s.cancel();
    expect(fakeSynth.cancel).toHaveBeenCalled();
    await expect(Promise.all([a, b])).resolves.toBeDefined();
  });
});

// ── MediaRecorder fake ────────────────────────────────────────────────

class FakeMediaRecorder {
  static supported = new Set(["audio/webm"]);
  static isTypeSupported(t: string) {
    return FakeMediaRecorder.supported.has(t);
  }
  static last: FakeMediaRecorder | null = null;
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_stream: unknown, opts?: { mimeType?: string }) {
    this.mimeType = opts?.mimeType ?? "";
    FakeMediaRecorder.last = this;
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array(10)], { type: "audio/webm" }) });
    this.ondataavailable?.({ data: new Blob([]) });
    this.onstop?.();
  }
}

class FakeAudioContext {
  static fail = false;
  close = vi.fn(() => Promise.resolve());
  constructor() {
    if (FakeAudioContext.fail) throw new Error("no audio");
  }
  createMediaStreamSource() {
    return { connect: vi.fn() };
  }
  createAnalyser() {
    return {
      fftSize: 0,
      getByteTimeDomainData(arr: Uint8Array) {
        arr.fill(128);
        arr[0] = 192;
      },
    };
  }
}

describe("MediaAudioRecorder", () => {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track] };
  const getUserMedia = vi.fn();

  beforeEach(() => {
    track.stop.mockClear();
    getUserMedia.mockReset().mockResolvedValue(stream);
    FakeAudioContext.fail = false;
    FakeMediaRecorder.supported = new Set(["audio/webm"]);
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
    (globalThis as Win).MediaRecorder = FakeMediaRecorder;
    win.AudioContext = FakeAudioContext;
  });
  afterEach(() => {
    delete (navigator as unknown as Win).mediaDevices;
    delete (globalThis as Win).MediaRecorder;
    delete win.AudioContext;
  });

  it("is unsupported without getUserMedia / MediaRecorder", async () => {
    delete (globalThis as Win).MediaRecorder;
    const r = new MediaAudioRecorder();
    expect(r.isSupported()).toBe(false);
    await expect(r.start()).rejects.toMatchObject({ reason: "unsupported" });
  });

  it("records, measures the level and returns a blob with a duration", async () => {
    const r = new MediaAudioRecorder();
    expect(r.getLevel()).toBe(0);
    await r.start();
    expect(FakeMediaRecorder.last!.mimeType).toBe("audio/webm");
    expect(r.getLevel()).toBeCloseTo(0.5);
    const audio = await r.stop();
    expect(audio.mimeType).toBe("audio/webm");
    expect(audio.blob.size).toBe(10);
    expect(audio.durationMs).toBeGreaterThanOrEqual(0);
    expect(track.stop).toHaveBeenCalled();
  });

  it("works without a preferred mime type or an AudioContext", async () => {
    FakeMediaRecorder.supported = new Set();
    FakeAudioContext.fail = true;
    const r = new MediaAudioRecorder();
    await r.start();
    expect(r.getLevel()).toBe(0);
    const audio = await r.stop();
    expect(audio.mimeType).toBe("audio/webm");
  });

  it("maps a denied permission to not-allowed and other failures to unknown", async () => {
    const r = new MediaAudioRecorder();
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error("no"), { name: "NotAllowedError" }));
    const denied = await r.start().catch((e: RecorderError) => e);
    expect(denied).toBeInstanceOf(RecorderError);
    expect((denied as RecorderError).reason).toBe("not-allowed");
    getUserMedia.mockRejectedValueOnce(new Error("weird"));
    await expect(r.start()).rejects.toMatchObject({ reason: "unknown" });
  });

  it("stop without start rejects; cancel discards a running recording", async () => {
    const r = new MediaAudioRecorder();
    await expect(r.stop()).rejects.toMatchObject({ reason: "aborted" });
    await r.start();
    const rec = FakeMediaRecorder.last!;
    r.cancel();
    expect(rec.state).toBe("inactive");
    expect(rec.onstop).toBeNull();
    expect(track.stop).toHaveBeenCalled();
  });
});

// ── Registration + availability ───────────────────────────────────────

describe("default providers and availability", () => {
  beforeEach(() => resetGlobals());
  afterEach(() => resetGlobals());

  it("registers browser defaults without replacing a host provider", () => {
    const host = { name: "host", isSupported: () => true, start: vi.fn(), stop: vi.fn(), abort: vi.fn(), onResult: vi.fn(), onError: vi.fn(), onEnd: vi.fn() };
    SpeechRegistry.clear();
    SpeechRegistry.setRecognizer(host);
    registerDefaultSpeechProviders();
    expect(SpeechRegistry.getRecognizer()).toBe(host);
    expect(SpeechRegistry.getSynthesizer()).toBeInstanceOf(WebSpeechSynthesizer);
    expect(SpeechRegistry.getRecorder()).toBeInstanceOf(MediaAudioRecorder);
  });

  it("shows each feature only when theme, connector and browser all allow it", () => {
    SpeechRegistry.clear();
    SpeechRegistry.setRecognizer({ name: "r", isSupported: () => true, start: vi.fn(), stop: vi.fn(), abort: vi.fn(), onResult: vi.fn(), onError: vi.fn(), onEnd: vi.fn() });
    SpeechRegistry.setRecorder({ name: "m", isSupported: () => true, start: vi.fn(), stop: vi.fn(), cancel: vi.fn() });
    expect([canShowVoiceMessages(), canShowDictation(), canShowVoiceMode()]).toEqual([false, false, false]);

    chatStore.getState().setVoiceSupport({ message: "supported", mode: "supported", dictation: "supported" });
    expect([canShowVoiceMessages(), canShowDictation(), canShowVoiceMode()]).toEqual([true, true, true]);

    chatStore.getState().setTheme({ voice: { messages: false, dictation: false, mode: false } });
    expect([canShowVoiceMessages(), canShowDictation(), canShowVoiceMode()]).toEqual([false, false, false]);
  });
});
