import { describe, it, expect, vi, beforeEach } from "vitest";
import { SpeechRegistry } from "../../registries/SpeechRegistry";
import chatStore from "../../stores/ChatStore";
import voiceStore from "../../stores/VoiceStore";
import { EventBus } from "../../EventBus";
import { DEFAULT_THEME } from "../../../domain/value-objects/Theme";
import { canReadAloud, readAloud, readAloudStore, stopReadAloud } from "../readAloud";
import { createVoiceMetrics } from "../voiceMetrics";
import { matchYesNo } from "../speakable";
import { FakeSynthesizer, flush } from "./voiceFakes";

let synth: FakeSynthesizer;

beforeEach(() => {
  EventBus.clear();
  SpeechRegistry.clear();
  synth = new FakeSynthesizer();
  SpeechRegistry.setSynthesizer(synth);
  chatStore.setState({ theme: DEFAULT_THEME });
  voiceStore.setState({ lang: "", voiceName: "" });
  readAloudStore.setState({ messageId: null });
});

describe("readAloud", () => {
  it("reads one message with the voice settings and reports start/end", async () => {
    const events: string[] = [];
    EventBus.on("voice_read_aloud_started", ({ messageId }) => events.push(`start:${messageId}`));
    EventBus.on("voice_read_aloud_ended", ({ messageId }) => events.push(`end:${messageId}`));
    chatStore.getState().setTheme({ voice: { lang: "fr", voiceName: "Amélie", rate: 1.2, pitch: 0.9 } });
    const done = readAloud({ id: "m1", type: "text", data: { text: "**Bonjour** le monde" } });
    expect(readAloudStore.getState().messageId).toBe("m1");
    expect(synth.spoken[0]).toEqual({ text: "Bonjour le monde", opts: { lang: "fr", voice: "Amélie", rate: 1.2, pitch: 0.9 } });
    await synth.finish();
    await done;
    expect(readAloudStore.getState().messageId).toBeNull();
    expect(events).toEqual(["start:m1", "end:m1"]);
  });

  it("prefers the voice-mode picks and stops the previous message", async () => {
    voiceStore.setState({ lang: "tr", voiceName: "Yelda" });
    void readAloud({ id: "a", type: "text", data: { text: "one" } });
    void readAloud({ id: "b", type: "text", data: { text: "two" } });
    expect(synth.cancel).toHaveBeenCalled();
    expect(readAloudStore.getState().messageId).toBe("b");
    expect(synth.spoken.at(-1)!.opts).toMatchObject({ lang: "tr", voice: "Yelda" });
    stopReadAloud();
    stopReadAloud();
    expect(readAloudStore.getState().messageId).toBeNull();
  });

  it("does nothing without a synthesizer or text, and reports synthesis errors", async () => {
    expect(canReadAloud({ type: "text", data: { text: "hi" } })).toBe(true);
    expect(canReadAloud({ type: "text", data: {} })).toBe(false);
    await readAloud({ id: "x", type: "text", data: {} });
    expect(synth.spoken).toHaveLength(0);

    const errors: unknown[] = [];
    EventBus.on("voice_error", (e) => errors.push(e));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    synth.speak = vi.fn().mockRejectedValue(new Error("down"));
    await readAloud({ id: "y", type: "text", data: { text: "hi" } });
    expect(errors).toEqual([{ reason: "unknown", source: "synthesis" }]);
    expect(readAloudStore.getState().messageId).toBeNull();

    SpeechRegistry.clear();
    expect(canReadAloud({ type: "text", data: { text: "hi" } })).toBe(false);
    await readAloud({ id: "z", type: "text", data: { text: "hi" } });
    expect(readAloudStore.getState().messageId).toBeNull();
  });
});

describe("createVoiceMetrics", () => {
  it("aggregates the voice events", async () => {
    let t = 1000;
    const metrics = createVoiceMetrics(() => t);
    const emit = EventBus.emit;
    emit("voice_mode_started", { lang: "en" });
    t += 500;
    emit("voice_transcript", { text: "hi" });
    t += 300;
    emit("voice_speech_started", { text: "Hello" });
    emit("voice_speech_started", { text: "(no pending utterance)" });
    emit("voice_choice_selected", { label: "A", value: "A" });
    t += 100;
    emit("voice_speech_started", { text: "ok" });
    emit("voice_interrupted", { by: "voice" });
    emit("voice_interrupted", { by: "user" });
    emit("voice_confirmed", { confirmed: true, answer: "Yes" });
    emit("voice_confirmed", { confirmed: false, answer: "No" });
    emit("voice_confirmed", { confirmed: null, answer: "hm" });
    emit("voice_tool_invoked", { name: "voice_show_card", args: {} });
    emit("voice_tool_invoked", { name: "voice_show_card", args: {} });
    emit("voice_error", { reason: "network" });
    emit("voice_message_sent", { messageId: "a", durationMs: 1500, mimeType: "audio/webm" });
    emit("voice_dictation_started", undefined);
    emit("voice_read_aloud_started", { messageId: "m" });
    emit("voice_handoff", {});

    expect(metrics.snapshot().sessionMs).toBe(900);
    t += 100;
    emit("voice_mode_ended", { reason: "user" });
    emit("voice_mode_ended", { reason: "user" });
    const snap = metrics.snapshot();
    expect(snap).toEqual({
      sessions: 1,
      sessionMs: 1000,
      endReasons: { user: 2 },
      turns: 1,
      avgResponseMs: 200,
      interruptions: { user: 1, voice: 1 },
      choicesSelected: 1,
      confirmations: { yes: 1, no: 1, unclear: 1 },
      toolsInvoked: { voice_show_card: 2 },
      errors: { network: 1 },
      voiceMessages: 1,
      voiceMessageMs: 1500,
      dictations: 1,
      readAlouds: 1,
      handoffs: 1,
    });

    snap.errors.network = 99;
    expect(metrics.snapshot().errors.network).toBe(1);

    metrics.reset();
    expect(metrics.snapshot().sessions).toBe(0);
    expect(metrics.snapshot().avgResponseMs).toBeNull();
    metrics.dispose();
    emit("voice_mode_started", { lang: "en" });
    expect(metrics.snapshot().sessions).toBe(0);
    await flush();
  });

  it("uses Date.now by default", () => {
    const metrics = createVoiceMetrics();
    EventBus.emit("voice_mode_started", { lang: "en" });
    expect(metrics.snapshot().sessionMs).toBeGreaterThanOrEqual(0);
    metrics.dispose();
  });
});

describe("matchYesNo", () => {
  it.each([
    ["yes", true],
    ["Yes please!", true],
    ["of course", true],
    ["evet", true],
    ["Tamam olur", true],
    ["oui", true],
    ["はい", true],
    ["no", false],
    ["No, thanks.", false],
    ["hayır", false],
    ["nein danke", false],
    ["нет", false],
    ["maybe later", null],
    ["", null],
  ])("%s → %s", (said, expected) => {
    expect(matchYesNo(said)).toBe(expected);
  });

  it("matches custom labels first", () => {
    expect(matchYesNo("Confirm order", "Confirm order", "Cancel")).toBe(true);
    expect(matchYesNo("Keep it", "Place it", "Keep it")).toBe(false);
  });
});
