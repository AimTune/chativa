import { describe, it, expect, vi } from "vitest";
import { handleSpeechMessage, provideSpeechVoices } from "../handleSpeechMessage";
import type { ChativaSpeechBridge, NativeSpeechRecognitionSink, NativeSpeechRecognizer } from "../types";
import type { SpeechBridgeInMessage } from "../../bridge/types";

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function recognizer(overrides: Partial<NativeSpeechRecognizer> = {}) {
  let sink: NativeSpeechRecognitionSink | null = null;
  const rec = {
    start: vi.fn((_opts, s: NativeSpeechRecognitionSink) => {
      sink = s;
    }),
    stop: vi.fn(),
    abort: vi.fn(),
    ...overrides,
  };
  return { rec, sink: () => sink! };
}

function sender() {
  const sent: SpeechBridgeInMessage[] = [];
  return { sent, send: (m: SpeechBridgeInMessage) => sent.push(m) };
}

const start = { type: "speech_recognition_start", payload: { sessionId: 7, lang: "tr-TR", interim: true } } as const;

describe("handleSpeechMessage — recognition", () => {
  it("starts the native recognizer and relays results, errors and end tagged with the session", () => {
    const { rec, sink } = recognizer();
    const { sent, send } = sender();
    handleSpeechMessage(start, { recognizer: rec }, send);
    expect(rec.start).toHaveBeenCalledWith({ lang: "tr-TR", interim: true }, expect.any(Object));

    sink().result({ text: "merhaba", final: true });
    sink().error({ reason: "network" });
    sink().error({ reason: "no-speech", message: "quiet" });
    sink().end();
    // Everything after end() is ignored.
    sink().result({ text: "late", final: true });
    sink().error({ reason: "unknown" });
    sink().end();

    expect(sent).toEqual([
      { type: "speech_recognition_result", payload: { sessionId: 7, text: "merhaba", final: true } },
      { type: "speech_recognition_error", payload: { sessionId: 7, reason: "network" } },
      { type: "speech_recognition_error", payload: { sessionId: 7, reason: "no-speech", message: "quiet" } },
      { type: "speech_recognition_end", payload: { sessionId: 7 } },
    ]);
  });

  it("reports unsupported + end when no recognizer is bridged", () => {
    for (const bridge of [undefined, {} as ChativaSpeechBridge]) {
      const { sent, send } = sender();
      handleSpeechMessage(start, bridge, send);
      expect(sent).toEqual([
        { type: "speech_recognition_error", payload: { sessionId: 7, reason: "unsupported" } },
        { type: "speech_recognition_end", payload: { sessionId: 7 } },
      ]);
    }
  });

  it("reports a throwing start as an unknown error + end", async () => {
    const { rec } = recognizer({
      start: () => {
        throw new Error("no mic");
      },
    });
    const { sent, send } = sender();
    handleSpeechMessage(start, { recognizer: rec }, send);
    await flush();
    expect(sent).toEqual([
      { type: "speech_recognition_error", payload: { sessionId: 7, reason: "unknown", message: "no mic" } },
      { type: "speech_recognition_end", payload: { sessionId: 7 } },
    ]);
  });

  it("reports a rejecting start (non-Error reason) as an unknown error + end", async () => {
    const { rec } = recognizer({ start: () => Promise.reject("denied") });
    const { sent, send } = sender();
    handleSpeechMessage(start, { recognizer: rec }, send);
    await flush();
    expect(sent[0]).toEqual({
      type: "speech_recognition_error",
      payload: { sessionId: 7, reason: "unknown", message: "denied" },
    });
    expect(sent[1].type).toBe("speech_recognition_end");
  });

  it("forwards stop and abort, swallowing provider failures", async () => {
    const { rec } = recognizer({
      stop: vi.fn(() => Promise.reject(new Error("x"))),
      abort: vi.fn(() => {
        throw new Error("y");
      }),
    });
    const { sent, send } = sender();
    handleSpeechMessage({ type: "speech_recognition_stop", payload: { sessionId: 7 } }, { recognizer: rec }, send);
    handleSpeechMessage({ type: "speech_recognition_abort", payload: { sessionId: 7 } }, { recognizer: rec }, send);
    await flush();
    expect(rec.stop).toHaveBeenCalledTimes(1);
    expect(rec.abort).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
  });

  it("ignores stop and abort without a recognizer", () => {
    const { sent, send } = sender();
    handleSpeechMessage({ type: "speech_recognition_stop", payload: { sessionId: 1 } }, undefined, send);
    handleSpeechMessage({ type: "speech_recognition_abort", payload: { sessionId: 1 } }, {}, send);
    expect(sent).toEqual([]);
  });
});

describe("handleSpeechMessage — synthesis", () => {
  const speak = {
    type: "speech_synthesis_speak",
    payload: { id: 3, text: "Hi", lang: "en-US", voice: "Ava", rate: 1.1 },
  } as const;

  it("speaks with the options and reports done when it resolves", async () => {
    const synth = { speak: vi.fn(() => Promise.resolve()), cancel: vi.fn() };
    const { sent, send } = sender();
    handleSpeechMessage(speak, { synthesizer: synth }, send);
    expect(synth.speak).toHaveBeenCalledWith("Hi", { lang: "en-US", voice: "Ava", rate: 1.1 });
    expect(sent).toEqual([]);
    await flush();
    expect(sent).toEqual([{ type: "speech_synthesis_done", payload: { id: 3 } }]);
  });

  it("reports done when speak fails, synchronously or not", async () => {
    for (const fail of [
      () => Promise.reject(new Error("tts")),
      () => {
        throw new Error("tts");
      },
    ]) {
      const { sent, send } = sender();
      handleSpeechMessage(speak, { synthesizer: { speak: fail, cancel: vi.fn() } }, send);
      await flush();
      expect(sent).toEqual([{ type: "speech_synthesis_done", payload: { id: 3 } }]);
    }
  });

  it("reports done immediately without a synthesizer", () => {
    const { sent, send } = sender();
    handleSpeechMessage(speak, undefined, send);
    expect(sent).toEqual([{ type: "speech_synthesis_done", payload: { id: 3 } }]);
  });

  it("forwards cancel, swallowing failures, and ignores it without a synthesizer", async () => {
    const cancel = vi.fn(() => Promise.reject(new Error("x")));
    const { sent, send } = sender();
    handleSpeechMessage({ type: "speech_synthesis_cancel" }, { synthesizer: { speak: vi.fn(), cancel } }, send);
    handleSpeechMessage({ type: "speech_synthesis_cancel" }, undefined, send);
    await flush();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
  });
});

describe("provideSpeechVoices", () => {
  it("sends the synthesizer's voices (sync or async)", async () => {
    const voices = [{ name: "Ava", lang: "en-US" }];
    for (const getVoices of [() => voices, () => Promise.resolve(voices)]) {
      const { sent, send } = sender();
      provideSpeechVoices({ synthesizer: { speak: vi.fn(), cancel: vi.fn(), getVoices } }, send);
      await flush();
      expect(sent).toEqual([{ type: "speech_synthesis_voices", payload: { voices } }]);
    }
  });

  it("sends nothing without getVoices, on failure, or for a non-array", async () => {
    const { sent, send } = sender();
    provideSpeechVoices(undefined, send);
    provideSpeechVoices({ synthesizer: { speak: vi.fn(), cancel: vi.fn() } }, send);
    provideSpeechVoices(
      { synthesizer: { speak: vi.fn(), cancel: vi.fn(), getVoices: () => Promise.reject(new Error("x")) } },
      send,
    );
    provideSpeechVoices(
      { synthesizer: { speak: vi.fn(), cancel: vi.fn(), getVoices: () => null as unknown as [] } },
      send,
    );
    await flush();
    expect(sent).toEqual([]);
  });
});
