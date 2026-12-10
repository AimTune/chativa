import { describe, it, expect, vi, beforeEach } from "vitest";
import { SPEECH_BRIDGE_SCRIPT } from "../speechBridgeScript";

// Local shapes of the providers the script registers (core ISpeech types are
// newer than the @chativa/core build this package may typecheck against).
interface ISpeechRecognizer {
  name: string;
  isSupported(): boolean;
  start(o: { lang: string; interim?: boolean }): void;
  stop(): void;
  abort(): void;
  onResult(cb: (r: { text: string; final: boolean }) => void): void;
  onError(cb: (e: { reason: string; error?: unknown }) => void): void;
  onEnd(cb: () => void): void;
}
interface ISpeechSynthesizer {
  name: string;
  isSupported(): boolean;
  speak(text: string, o: { lang: string; voice?: string; rate?: number; pitch?: number }): Promise<void>;
  cancel(): void;
  getVoices?(): Array<{ name: string; lang: string }>;
}

type Installed = { handle(data: { type: string; payload?: unknown }): boolean };
type Install = (
  registry: unknown,
  post: (m: unknown) => void,
  opts: { recognizer: boolean; synthesizer: boolean },
) => Installed;

// The script is plain ES5 that runs inside the WebView — evaluate it as-is.
const installSpeechBridge = new Function(`${SPEECH_BRIDGE_SCRIPT}; return installSpeechBridge;`)() as Install;

let posted: Array<{ type: string; payload?: Record<string, unknown> }>;
let recognizer: ISpeechRecognizer | null;
let synthesizer: ISpeechSynthesizer | null;
const registry = {
  setRecognizer: (r: ISpeechRecognizer) => (recognizer = r),
  setSynthesizer: (s: ISpeechSynthesizer) => (synthesizer = s),
};

function install(opts: { recognizer?: boolean; synthesizer?: boolean } = { recognizer: true, synthesizer: true }) {
  return installSpeechBridge(registry, (m) => posted.push(m as (typeof posted)[number]), {
    recognizer: !!opts.recognizer,
    synthesizer: !!opts.synthesizer,
  });
}

beforeEach(() => {
  posted = [];
  recognizer = null;
  synthesizer = null;
});

describe("installSpeechBridge — registration", () => {
  it("registers only the requested providers", () => {
    install({ recognizer: true });
    expect(recognizer?.name).toBe("react-native");
    expect(recognizer?.isSupported()).toBe(true);
    expect(synthesizer).toBeNull();

    recognizer = null;
    install({ synthesizer: true });
    expect(recognizer).toBeNull();
    expect(synthesizer?.name).toBe("react-native");
    expect(synthesizer?.isSupported()).toBe(true);
  });

  it("ignores non-speech messages", () => {
    const bridge = install();
    expect(bridge.handle({ type: "set_theme", payload: {} })).toBe(false);
  });
});

describe("installSpeechBridge — recognizer", () => {
  function setup() {
    const bridge = install({ recognizer: true });
    const cbs = { result: vi.fn(), error: vi.fn(), end: vi.fn() };
    recognizer!.onResult(cbs.result);
    recognizer!.onError(cbs.error);
    recognizer!.onEnd(cbs.end);
    return { bridge, cbs, rec: recognizer! };
  }

  it("posts start with a session id and defaults interim to true", () => {
    const { rec } = setup();
    rec.start({ lang: "tr-TR" });
    expect(posted).toEqual([{ type: "speech_recognition_start", payload: { sessionId: 1, lang: "tr-TR", interim: true } }]);
  });

  it("passes interim: false through", () => {
    const { rec } = setup();
    rec.start({ lang: "en", interim: false });
    expect(posted[0].payload?.interim).toBe(false);
  });

  it("delivers results, errors and end for the active session, then forgets it", () => {
    const { bridge, cbs, rec } = setup();
    rec.start({ lang: "en" });
    expect(bridge.handle({ type: "speech_recognition_result", payload: { sessionId: 1, text: "hel", final: false } })).toBe(true);
    bridge.handle({ type: "speech_recognition_result", payload: { sessionId: 1, text: "hello", final: true } });
    bridge.handle({ type: "speech_recognition_error", payload: { sessionId: 1, reason: "no-speech", message: "quiet" } });
    expect(bridge.handle({ type: "speech_recognition_end", payload: { sessionId: 1 } })).toBe(true);
    expect(cbs.result.mock.calls).toEqual([[{ text: "hel", final: false }], [{ text: "hello", final: true }]]);
    expect(cbs.error).toHaveBeenCalledWith({ reason: "no-speech", error: "quiet" });
    expect(cbs.end).toHaveBeenCalledTimes(1);

    // Session is over: stop()/abort() post nothing, late messages are dropped.
    posted = [];
    rec.stop();
    rec.abort();
    bridge.handle({ type: "speech_recognition_result", payload: { sessionId: 1, text: "late", final: true } });
    bridge.handle({ type: "speech_recognition_end", payload: { sessionId: 1 } });
    expect(posted).toEqual([]);
    expect(cbs.result).toHaveBeenCalledTimes(2);
    expect(cbs.end).toHaveBeenCalledTimes(1);
  });

  it("normalises a sparse result and an error without a reason", () => {
    const { bridge, cbs, rec } = setup();
    rec.start({ lang: "en" });
    bridge.handle({ type: "speech_recognition_result", payload: { sessionId: 1 } });
    bridge.handle({ type: "speech_recognition_error", payload: { sessionId: 1 } });
    expect(cbs.result).toHaveBeenCalledWith({ text: "", final: false });
    expect(cbs.error).toHaveBeenCalledWith({ reason: "unknown", error: undefined });
  });

  it("stop() posts stop for the active session", () => {
    const { rec } = setup();
    rec.start({ lang: "en" });
    rec.stop();
    expect(posted[1]).toEqual({ type: "speech_recognition_stop", payload: { sessionId: 1 } });
  });

  it("abort() posts abort and drops anything the session still sends", () => {
    const { bridge, cbs, rec } = setup();
    rec.start({ lang: "en" });
    rec.abort();
    expect(posted[1]).toEqual({ type: "speech_recognition_abort", payload: { sessionId: 1 } });
    bridge.handle({ type: "speech_recognition_result", payload: { sessionId: 1, text: "x", final: true } });
    bridge.handle({ type: "speech_recognition_error", payload: { sessionId: 1, reason: "aborted" } });
    bridge.handle({ type: "speech_recognition_end", payload: { sessionId: 1 } });
    expect(cbs.result).not.toHaveBeenCalled();
    expect(cbs.error).not.toHaveBeenCalled();
    expect(cbs.end).not.toHaveBeenCalled();
  });

  it("starting again aborts the running session and opens a new one", () => {
    const { bridge, cbs, rec } = setup();
    rec.start({ lang: "en" });
    rec.start({ lang: "de" });
    expect(posted.slice(1)).toEqual([
      { type: "speech_recognition_abort", payload: { sessionId: 1 } },
      { type: "speech_recognition_start", payload: { sessionId: 2, lang: "de", interim: true } },
    ]);
    bridge.handle({ type: "speech_recognition_result", payload: { sessionId: 1, text: "old", final: true } });
    bridge.handle({ type: "speech_recognition_result", payload: { sessionId: 2, text: "new", final: true } });
    expect(cbs.result.mock.calls).toEqual([[{ text: "new", final: true }]]);
  });

  it("tolerates replies before any callback is registered", () => {
    const bridge = install({ recognizer: true });
    recognizer!.start({ lang: "en" });
    expect(() => {
      bridge.handle({ type: "speech_recognition_result", payload: { sessionId: 1, text: "a", final: true } });
      bridge.handle({ type: "speech_recognition_error", payload: { sessionId: 1, reason: "network" } });
      bridge.handle({ type: "speech_recognition_end", payload: { sessionId: 1 } });
    }).not.toThrow();
  });

  it("handles recognition replies even when only a synthesizer is bridged", () => {
    const bridge = install({ synthesizer: true });
    expect(bridge.handle({ type: "speech_recognition_end" })).toBe(true);
  });
});

describe("installSpeechBridge — synthesizer", () => {
  it("posts speak and resolves when the matching done arrives", async () => {
    const bridge = install({ synthesizer: true });
    const spoken = vi.fn();
    synthesizer!.speak("Hello", { lang: "en-US", voice: "Ava", rate: 1.2, pitch: 0.9 }).then(spoken);
    expect(posted).toEqual([
      {
        type: "speech_synthesis_speak",
        payload: { id: 1, text: "Hello", lang: "en-US", voice: "Ava", rate: 1.2, pitch: 0.9 },
      },
    ]);
    bridge.handle({ type: "speech_synthesis_done", payload: { id: 99 } });
    await Promise.resolve();
    expect(spoken).not.toHaveBeenCalled();
    expect(bridge.handle({ type: "speech_synthesis_done", payload: { id: 1 } })).toBe(true);
    await Promise.resolve();
    expect(spoken).toHaveBeenCalledTimes(1);
    // A duplicate done is harmless.
    expect(() => bridge.handle({ type: "speech_synthesis_done", payload: { id: 1 } })).not.toThrow();
  });

  it("resolves blank text immediately without posting", async () => {
    install({ synthesizer: true });
    await synthesizer!.speak("   ", { lang: "en" });
    await synthesizer!.speak("", { lang: "en" });
    expect(posted).toEqual([]);
  });

  it("cancel() posts cancel and settles every pending speak", async () => {
    install({ synthesizer: true });
    const a = synthesizer!.speak("one", { lang: "en" });
    const b = synthesizer!.speak("two", { lang: "en" });
    synthesizer!.cancel();
    await expect(Promise.all([a, b])).resolves.toEqual([undefined, undefined]);
    expect(posted[2]).toEqual({ type: "speech_synthesis_cancel" });
  });

  it("lists the voices React Native sent, as a copy", () => {
    const bridge = install({ synthesizer: true });
    expect(synthesizer!.getVoices!()).toEqual([]);
    const voices = [{ name: "Ava", lang: "en-US" }];
    expect(bridge.handle({ type: "speech_synthesis_voices", payload: { voices } })).toBe(true);
    const listed = synthesizer!.getVoices!();
    expect(listed).toEqual(voices);
    expect(listed).not.toBe(voices);
    bridge.handle({ type: "speech_synthesis_voices", payload: {} });
    expect(synthesizer!.getVoices!()).toEqual([]);
  });
});
