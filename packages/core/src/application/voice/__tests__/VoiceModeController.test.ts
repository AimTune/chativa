import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ChatEngine } from "../../ChatEngine";
import { MessageTypeRegistry } from "../../registries/MessageTypeRegistry";
import { ExtensionRegistry } from "../../registries/ExtensionRegistry";
import { SpeechRegistry } from "../../registries/SpeechRegistry";
import messageStore from "../../stores/MessageStore";
import chatStore from "../../stores/ChatStore";
import voiceStore from "../../stores/VoiceStore";
import { EventBus } from "../../EventBus";
import { getVoiceController, VoiceModeController } from "../VoiceModeController";
import { createChativaContext } from "../../createChativaContext";
import { DEFAULT_THEME, mergeTheme } from "../../../domain/value-objects/Theme";
import type { IConnector, MessageHandler, CapabilitiesHandler } from "../../../domain/ports/IConnector";
import type { IncomingMessage } from "../../../domain/entities/Message";
import type { VoiceSession } from "../../../domain/entities/Voice";
import { FakeRecognizer, FakeSynthesizer, flush } from "./voiceFakes";

type VoiceConnector = IConnector & {
  reply: (msg: Partial<IncomingMessage>) => void;
  announce: (caps: Parameters<CapabilitiesHandler>[0]) => void;
  session: VoiceSession | null;
};

function createConnector(opts: { voice?: boolean; audio?: boolean } = { voice: true, audio: true }): VoiceConnector {
  let onMsg: MessageHandler | null = null;
  let onCaps: CapabilitiesHandler | null = null;
  let n = 0;
  const c: VoiceConnector = {
    name: "voice-mock",
    session: null,
    connect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    sendMessage: vi.fn().mockResolvedValue(undefined),
    onMessage(cb) { onMsg = cb; },
    onCapabilities(cb) { onCaps = cb; },
    reply(msg) { onMsg?.({ id: `b${++n}`, type: "text", from: "bot", data: {}, ...msg } as IncomingMessage); },
    announce(caps) { onCaps?.(caps); },
  };
  if (opts.voice) {
    c.startVoiceSession = vi.fn((s: VoiceSession) => { c.session = s; });
    c.endVoiceSession = vi.fn(() => { c.session = null; });
  }
  if (opts.audio) c.sendAudio = vi.fn().mockResolvedValue(undefined);
  return c;
}

let rec: FakeRecognizer;
let synth: FakeSynthesizer;

async function startVoice(connector = createConnector()) {
  const engine = new ChatEngine(connector);
  await engine.init();
  const ok = await engine.voice.start();
  await flush();
  return { engine, connector, ok };
}

const vs = () => voiceStore.getState();
const sentTexts = (c: IConnector) =>
  (c.sendMessage as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[0].data);

describe("VoiceModeController", () => {
  beforeEach(() => {
    messageStore.getState().clear();
    MessageTypeRegistry.clear();
    ExtensionRegistry.clear();
    MessageTypeRegistry.setFallback(class extends HTMLElement {} as typeof HTMLElement);
    EventBus.clear();
    chatStore.setState({ isTyping: false, theme: DEFAULT_THEME, activeToolCalls: [] });
    voiceStore.getState().reset();
    SpeechRegistry.clear();
    rec = new FakeRecognizer();
    synth = new FakeSynthesizer();
    SpeechRegistry.setRecognizer(rec);
    SpeechRegistry.setSynthesizer(synth);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("refuses to start without a supported recognizer", async () => {
    rec.supported = false;
    const errors: string[] = [];
    EventBus.on("voice_error", (e) => errors.push(e.reason));
    const { ok, connector } = await startVoice();
    expect(ok).toBe(false);
    expect(vs().active).toBe(false);
    expect(vs().error).toBe("unsupported");
    expect(errors).toEqual(["unsupported"]);
    expect(connector.startVoiceSession).not.toHaveBeenCalled();
  });

  it("starts: hands the tools to the connector and opens the microphone", async () => {
    const started = vi.fn();
    EventBus.on("voice_mode_started", started);
    chatStore.getState().setTheme({ voice: { lang: "tr-TR" } });
    const { engine, connector, ok } = await startVoice();
    expect(ok).toBe(true);
    expect(vs().active).toBe(true);
    expect(vs().phase).toBe("listening");
    expect(rec.lastOptions).toEqual({ lang: "tr-TR", interim: true });
    expect(connector.session?.tools.map((t) => t.name)).toContain("voice_show_choices");
    expect(connector.session?.lang).toBe("tr-TR");
    expect(started).toHaveBeenCalledWith({ lang: "tr-TR" });
    expect(await engine.voice.start()).toBe(true); // already active
    expect(getVoiceController()).toBe(engine.voice);
  });

  it("sends no tools when theme.voice.sendTools is false", async () => {
    chatStore.getState().setTheme({ voice: { sendTools: false, showTranscript: false } });
    const { connector } = await startVoice();
    expect(connector.session?.tools).toEqual([]);
    expect(rec.lastOptions?.interim).toBe(false);
  });

  it("a final transcript is sent as a voice turn, the reply is spoken, then it listens again", async () => {
    const { connector } = await startVoice();
    const transcripts: string[] = [];
    EventBus.on("voice_transcript", (e) => transcripts.push(e.text));

    rec.hear("hel", false);
    expect(vs().transcript).toBe("hel");
    rec.hear("hello there");
    await flush();
    expect(sentTexts(connector)).toEqual([{ text: "hello there", inputMode: "voice" }]);
    expect(transcripts).toEqual(["hello there"]);
    expect(vs().phase).toBe("processing");

    connector.reply({ data: { text: "**Hi!** How can I help?" } });
    await flush();
    expect(vs().phase).toBe("speaking");
    expect(vs().caption).toBe("Hi! How can I help?");
    expect(synth.spoken[0].text).toBe("Hi! How can I help?");

    rec.start.mockClear();
    await synth.finish();
    expect(vs().phase).toBe("listening");
    expect(rec.start).toHaveBeenCalledTimes(1);
  });

  it("passes voice name, rate and pitch to the synthesizer", async () => {
    chatStore.getState().setTheme({ voice: { voiceName: "Alex", rate: 1.3, pitch: 0.8 } });
    const { connector } = await startVoice();
    connector.reply({ data: { text: "hi" } });
    await flush();
    expect(synth.spoken[0].opts).toMatchObject({ voice: "Alex", rate: 1.3, pitch: 0.8 });
  });

  it("does not listen again with autoListen off", async () => {
    chatStore.getState().setTheme({ voice: { autoListen: false } });
    const { connector } = await startVoice();
    rec.hear("hi");
    connector.reply({ data: { text: "yo" } });
    await flush();
    rec.start.mockClear();
    await synth.finish();
    expect(vs().phase).toBe("idle");
    expect(rec.start).not.toHaveBeenCalled();
  });

  it("waits while the bot is still typing", async () => {
    const { connector } = await startVoice();
    rec.hear("hi");
    await flush();
    chatStore.getState().setTyping(true);
    connector.reply({ data: { text: "part one" } });
    chatStore.getState().setTyping(true);
    await flush();
    await synth.finish();
    expect(vs().phase).toBe("speaking"); // still on the last state, not listening
    rec.start.mockClear();
    chatStore.getState().setTyping(false);
    await flush();
    expect(rec.start).toHaveBeenCalled();
  });

  it("reads streamed bubbles only once complete", async () => {
    const { connector } = await startVoice();
    messageStore.getState().addMessage({ id: "s1", type: "text", from: "bot", data: { text: "Hal", streaming: true } });
    await flush();
    expect(synth.spoken).toHaveLength(0);
    messageStore.getState().updateById("s1", { data: { text: "Half done", streaming: false } });
    await flush();
    expect(synth.spoken.map((s) => s.text)).toEqual(["Half done"]);
    void connector;
  });

  it("ignores messages that were in the transcript before voice mode", async () => {
    messageStore.getState().addMessage({ id: "old", type: "text", from: "bot", data: { text: "old" } });
    await startVoice();
    messageStore.getState().updateById("old", { data: { text: "old!" } });
    await flush();
    expect(synth.spoken).toHaveLength(0);
  });

  it("shows and reads quick-reply choices, and a spoken choice sends its value", async () => {
    const selected = vi.fn();
    EventBus.on("voice_choice_selected", selected);
    const { connector } = await startVoice();
    connector.reply({ data: { text: "Pick one" }, actions: [{ label: "Pizza", value: "pizza" }, { label: "Salad" }] });
    await flush();
    expect(vs().choices).toEqual([{ label: "Pizza", value: "pizza" }, { label: "Salad" }]);
    expect(vs().caption).toBe("Pick one");
    expect(synth.spoken[0].text).toBe("Pick one Options: Pizza or Salad.");

    await synth.finish();
    rec.hear("I want pizza");
    await flush();
    expect(sentTexts(connector)).toEqual([{ text: "pizza", inputMode: "voice" }]);
    expect(vs().choices).toEqual([]);
    expect(selected).toHaveBeenCalledWith({ label: "Pizza", value: "pizza" });
  });

  it("speakChoices: false shows choices without reading them", async () => {
    chatStore.getState().setTheme({ voice: { speakChoices: false } });
    const { connector } = await startVoice();
    connector.reply({ data: { buttons: [{ label: "A" }] }, type: "buttons" });
    await flush();
    expect(vs().choices).toHaveLength(1);
    expect(synth.spoken).toHaveLength(0);
  });

  it("an unmatched answer clears the choices and is sent as is", async () => {
    const { connector } = await startVoice();
    connector.reply({ data: { text: "Pick" }, actions: [{ label: "A" }] });
    await flush();
    await synth.finish();
    rec.hear("neither");
    await flush();
    expect(vs().choices).toEqual([]);
    expect(sentTexts(connector).at(-1)).toEqual({ text: "neither", inputMode: "voice" });
  });

  it("tapping a choice interrupts speech and sends it", async () => {
    const { engine, connector } = await startVoice();
    connector.reply({ data: { text: "Pick" }, actions: [{ label: "A" }] });
    await flush();
    expect(synth.busy).toBe(true);
    engine.voice.choose({ label: "A" });
    await flush();
    expect(synth.cancel).toHaveBeenCalled();
    expect(sentTexts(connector).at(-1)).toEqual({ text: "A", inputMode: "voice" });
  });

  it("interrupt() stops speaking and listens; with mute it stays idle", async () => {
    const { engine, connector } = await startVoice();
    connector.reply({ data: { text: "long answer" } });
    await flush();
    engine.voice.interrupt();
    await flush();
    expect(vs().phase).toBe("listening");

    engine.voice.toggleMute();
    connector.reply({ data: { text: "another" } });
    await flush();
    engine.voice.interrupt();
    expect(vs().phase).toBe("idle");
  });

  it("toggleMute closes and reopens the microphone", async () => {
    const mute = vi.fn();
    EventBus.on("voice_mute_changed", mute);
    const { engine } = await startVoice();
    engine.voice.toggleMute();
    expect(vs().muted).toBe(true);
    expect(vs().phase).toBe("idle");
    expect(rec.abort).toHaveBeenCalled();
    engine.voice.listen(); // muted: no-op
    expect(vs().phase).toBe("idle");
    engine.voice.toggleMute();
    expect(vs().phase).toBe("listening");
    expect(mute.mock.calls.map((c) => c[0])).toEqual([{ muted: true }, { muted: false }]);
  });

  it("stopListening() asks the recognizer to finish", async () => {
    const { engine } = await startVoice();
    engine.voice.stopListening();
    expect(rec.stop).toHaveBeenCalled();
    expect(vs().phase).toBe("idle"); // ended without speech
    engine.voice.stopListening(); // not listening: no-op
    expect(rec.stop).toHaveBeenCalledTimes(1);
  });

  it("an empty final transcript goes idle", async () => {
    const { connector } = await startVoice();
    rec.hear("   ");
    await flush();
    expect(vs().phase).toBe("idle");
    expect(connector.sendMessage).not.toHaveBeenCalled();
  });

  it("recognition errors are surfaced; aborted is ignored", async () => {
    const errors: string[] = [];
    EventBus.on("voice_error", (e) => errors.push(e.reason));
    const { engine } = await startVoice();
    rec.fail("no-speech");
    expect(vs().error).toBe("no-speech");
    expect(vs().phase).toBe("idle");
    engine.voice.listen();
    expect(vs().error).toBeNull();
    rec.fail("aborted");
    expect(errors).toEqual(["no-speech"]);
  });

  it("a recognizer that throws on start reports an error", async () => {
    rec.start.mockImplementationOnce(() => { throw new Error("busy"); });
    await startVoice();
    expect(vs().error).toBe("unknown");
    expect(vs().phase).toBe("idle");
  });

  it("say() sends text as a voice turn; blank text is ignored", async () => {
    const { engine, connector } = await startVoice();
    engine.voice.say("  typed  ");
    engine.voice.say("  ");
    await flush();
    expect(sentTexts(connector)).toEqual([{ text: "typed", inputMode: "voice" }]);
  });

  it("a failed send goes idle", async () => {
    const connector = createConnector();
    (connector.sendMessage as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await startVoice(connector);
    rec.hear("hello");
    await flush();
    expect(vs().phase).toBe("idle");
    err.mockRestore();
  });

  it("without a synthesizer, replies are captioned and listening resumes", async () => {
    synth.supported = false;
    const { connector } = await startVoice();
    rec.hear("hi");
    connector.reply({ data: { text: "silent reply" } });
    await flush();
    expect(vs().caption).toBe("silent reply");
    expect(vs().phase).toBe("listening");
  });

  it("showCaptions: false keeps the caption empty", async () => {
    chatStore.getState().setTheme({ voice: { showCaptions: false } });
    const { connector } = await startVoice();
    connector.reply({ data: { text: "hidden" } });
    await flush();
    expect(vs().caption).toBe("");
  });

  it("a synthesizer failure does not stop the loop", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    synth.speak = () => Promise.reject(new Error("tts down"));
    const { connector } = await startVoice();
    rec.hear("x");
    connector.reply({ data: { text: "reply" } });
    await flush();
    expect(vs().phase).toBe("listening");
    warn.mockRestore();
  });

  it("ends: closes everything and tells the connector", async () => {
    const ended = vi.fn();
    EventBus.on("voice_mode_ended", ended);
    const { engine, connector } = await startVoice();
    connector.reply({ data: { text: "speaking" } });
    await flush();
    await engine.voice.end();
    expect(vs().active).toBe(false);
    expect(connector.endVoiceSession).toHaveBeenCalled();
    expect(synth.cancel).toHaveBeenCalled();
    expect(ended).toHaveBeenCalledWith({ reason: "user" });
    await engine.voice.end(); // no-op
    expect(ended).toHaveBeenCalledTimes(1);
    await expect(engine.voice.invokeTool("voice_get_state")).rejects.toThrow(/not active/);
  });

  it("an old session's invokeTool is rejected after a restart", async () => {
    const { engine, connector } = await startVoice();
    const old = connector.session!;
    await engine.voice.end();
    await engine.voice.start();
    await expect(old.invokeTool("voice_get_state")).rejects.toThrow(/ended/);
  });

  it("connector start/end failures are logged, not thrown", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const connector = createConnector();
    connector.startVoiceSession = vi.fn().mockRejectedValue(new Error("no"));
    connector.endVoiceSession = vi.fn().mockRejectedValue(new Error("no"));
    const { engine, ok } = await startVoice(connector);
    expect(ok).toBe(true);
    await engine.voice.end();
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("works with a connector that has no voice session methods", async () => {
    const connector = createConnector({ voice: false });
    const { engine, ok } = await startVoice(connector);
    expect(ok).toBe(true);
    await engine.voice.end();
    expect(vs().active).toBe(false);
  });

  it("is a no-op while inactive", async () => {
    const engine = new ChatEngine(createConnector());
    engine.voice.toggleMute();
    engine.voice.interrupt();
    engine.voice.choose({ label: "x" });
    engine.voice.speak("x");
    engine.voice.showChoices([{ label: "a" }]);
    engine.voice.listen();
    expect(vs().active).toBe(false);
    expect(synth.spoken).toHaveLength(0);
    await expect(engine.voice.invokeTool("voice_get_state")).rejects.toThrow(/not active/);
  });

  it("closes when the backend withdraws voice mode", async () => {
    const { connector } = await startVoice();
    connector.announce({ voiceMode: false });
    await flush();
    expect(vs().active).toBe(false);
  });

  it("destroy() ends voice mode and releases the controller slot", async () => {
    const { engine } = await startVoice();
    await engine.destroy();
    expect(vs().active).toBe(false);
    expect(getVoiceController()).toBeNull();
  });

  // ── tools ─────────────────────────────────────────────────────────────

  describe("tools", () => {
    it("voice_show_choices shows and reads the prompt and choices", async () => {
      const invoked = vi.fn();
      EventBus.on("voice_tool_invoked", invoked);
      const { connector } = await startVoice();
      const result = await connector.session!.invokeTool("voice_show_choices", {
        prompt: "Size?",
        choices: [{ label: "S" }, { label: "L" }],
      });
      expect(result).toEqual({ shown: true, count: 2 });
      expect(vs().choicesPrompt).toBe("Size?");
      expect(synth.spoken[0].text).toBe("Size? Options: S or L.");
      expect(vs().caption).toBe(""); // choices are not captioned
      expect(invoked).toHaveBeenCalledWith(expect.objectContaining({ name: "voice_show_choices" }));
    });

    it("choices shown by a tool (no chat message) count as the reply — listening resumes", async () => {
      const { connector } = await startVoice();
      rec.hear("options");
      await flush();
      expect(vs().phase).toBe("processing");
      await connector.session!.invokeTool("voice_show_choices", { choices: ["Pizza", "Salad"] });
      await flush();
      expect(vs().phase).toBe("speaking");
      rec.start.mockClear();
      await synth.finish();
      expect(vs().phase).toBe("listening");
      expect(rec.start).toHaveBeenCalled();
    });

    it("silent tool choices resume listening right away", async () => {
      const { connector } = await startVoice();
      rec.hear("options");
      await flush();
      await connector.session!.invokeTool("voice_show_choices", { choices: ["A"], speak: false });
      await flush();
      expect(vs().phase).toBe("listening");
    });

    it("voice_show_choices with speak: false stays silent", async () => {
      const { connector } = await startVoice();
      await connector.session!.invokeTool("voice_show_choices", { choices: ["A"], speak: false });
      expect(synth.spoken).toHaveLength(0);
      expect(vs().choices).toEqual([{ label: "A" }]);
    });

    it("waitForChoice resolves with the picked choice instead of sending it", async () => {
      const { engine, connector } = await startVoice();
      const pending = connector.session!.invokeTool("voice_show_choices", {
        choices: [{ label: "Small" }, { label: "Large" }],
        waitForChoice: true,
      });
      await flush();
      await synth.finish();
      rec.hear("large please");
      await expect(pending).resolves.toEqual({ choice: { label: "Large" } });
      expect(connector.sendMessage).not.toHaveBeenCalled();
      expect(vs().phase).toBe("processing");

      // A free answer also resolves the waiter.
      const second = connector.session!.invokeTool("voice_show_choices", { choices: ["X"], waitForChoice: true, speak: false });
      await flush();
      engine.voice.listen();
      rec.hear("something else");
      await expect(second).resolves.toEqual({ choice: { label: "something else" } });
    });

    it("a pending waitForChoice is cancelled by a new one and by end()", async () => {
      const { engine, connector } = await startVoice();
      const first = connector.session!.invokeTool("voice_show_choices", { choices: ["A"], waitForChoice: true });
      const second = connector.session!.invokeTool("voice_show_choices", { choices: ["B"], waitForChoice: true });
      await expect(first).resolves.toEqual({ choice: null, cancelled: true });
      await engine.voice.end();
      await expect(second).resolves.toEqual({ choice: null, cancelled: true });
    });

    it("tap resolves a waiting choice", async () => {
      const { engine, connector } = await startVoice();
      const pending = connector.session!.invokeTool("voice_show_choices", { choices: ["A"], waitForChoice: true });
      engine.voice.choose({ label: "A" });
      await expect(pending).resolves.toEqual({ choice: { label: "A" } });
    });

    it("voice_show_caption shows text, optionally spoken", async () => {
      const { connector } = await startVoice();
      await connector.session!.invokeTool("voice_show_caption", { text: "CODE-1" });
      expect(vs().caption).toBe("CODE-1");
      expect(synth.spoken).toHaveLength(0);
      await connector.session!.invokeTool("voice_show_caption", { text: "Say it", speak: true });
      await flush();
      expect(synth.spoken[0].text).toBe("Say it");
      await expect(connector.session!.invokeTool("voice_show_caption", {})).rejects.toThrow(/text/);
    });

    it("voice_set_character and voice_set_context update the screen state", async () => {
      const { connector } = await startVoice();
      await connector.session!.invokeTool("voice_set_character", { name: "Ava", subtitle: "Help", avatar: "a.png", extra: 1 });
      await connector.session!.invokeTool("voice_set_character", {});
      expect(vs().character).toEqual({ name: "Ava", subtitle: "Help", avatar: "a.png" });
      await connector.session!.invokeTool("voice_set_context", { data: { mood: "happy" } });
      expect(vs().data).toEqual({ mood: "happy" });
      await expect(connector.session!.invokeTool("voice_set_context", { data: 3 })).rejects.toThrow(/object/);
    });

    it("voice_get_state reports settings", async () => {
      chatStore.getState().setTheme({ voice: { rate: 1.5, lang: "de" } });
      const { connector } = await startVoice();
      expect(await connector.session!.invokeTool("voice_get_state")).toEqual({
        active: true,
        phase: "listening",
        muted: false,
        lang: "de",
        voiceName: "",
        listenMode: "auto",
        rate: 1.5,
        captions: true,
        speakChoices: true,
        canSpeak: true,
      });
    });

    it("voice_end_session ends after returning", async () => {
      const ended = vi.fn();
      EventBus.on("voice_mode_ended", ended);
      const { connector } = await startVoice();
      expect(await connector.session!.invokeTool("voice_end_session", { reason: "bye" })).toEqual({ ended: true, reason: "bye" });
      expect(vs().active).toBe(true);
      await flush();
      expect(vs().active).toBe(false);
      expect(ended).toHaveBeenCalledWith({ reason: "tool" });
    });

    it("rejects unknown tools and non-object arguments", async () => {
      const { engine, connector } = await startVoice();
      await expect(connector.session!.invokeTool("nope")).rejects.toThrow(/Unknown voice tool/);
      await expect(engine.voice.invokeTool("voice_get_state", [] as unknown as Record<string, unknown>)).rejects.toThrow(/object/);
    });
  });

  // ── ChativaContext.voice ──────────────────────────────────────────────

  describe("ChativaContext.voice", () => {
    it("drives the controller and the store", async () => {
      const engine = new ChatEngine(createConnector());
      await engine.init();
      const ctx = createChativaContext(engine.voice);
      ctx.voice.setCharacter({ name: "ignored while inactive" });
      expect(ctx.voice.isActive()).toBe(false);
      expect(await ctx.voice.start()).toBe(true);
      await flush();
      ctx.voice.setCharacter({ name: "Ava" });
      ctx.voice.setData({ x: 1 });
      ctx.voice.showCaption("Big text");
      expect(ctx.voice.getState()).toMatchObject({ active: true, character: { name: "Ava" }, data: { x: 1 }, caption: "Big text" });
      ctx.voice.showChoices([{ label: "A" }], "Q", false);
      expect(ctx.voice.getState().choices).toEqual([{ label: "A" }]);
      ctx.voice.speak("Hello");
      await flush();
      expect(synth.spoken.at(-1)?.text).toBe("Hello");
      await ctx.voice.end();
      expect(ctx.voice.isActive()).toBe(false);
    });

    it("falls back to the live controller when none is passed", async () => {
      const engine = new ChatEngine(createConnector());
      await engine.init();
      const ctx = createChativaContext();
      expect(await ctx.voice.start()).toBe(true);
      expect(engine.voice.isActive).toBe(true);
      await ctx.voice.end();
    });

    it("start() resolves false without any controller", async () => {
      const c = new VoiceModeController({ send: async () => {} });
      c.dispose();
      const ctx = createChativaContext();
      expect(getVoiceController()).toBeNull();
      expect(await ctx.voice.start()).toBe(false);
      await ctx.voice.end();
    });
  });

  it("speaks in the UI language when theme.voice.lang is unset", async () => {
    chatStore.setState({ theme: mergeTheme(DEFAULT_THEME, {}) });
    const { engine } = await startVoice();
    expect(engine.voice.lang.length).toBeGreaterThan(0);
  });
});
