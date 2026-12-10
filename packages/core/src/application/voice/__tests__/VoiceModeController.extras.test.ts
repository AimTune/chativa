import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ChatEngine } from "../../ChatEngine";
import { MessageTypeRegistry } from "../../registries/MessageTypeRegistry";
import { ExtensionRegistry } from "../../registries/ExtensionRegistry";
import { SpeechRegistry } from "../../registries/SpeechRegistry";
import { VoiceScreenRegistry } from "../../registries/VoiceScreenRegistry";
import messageStore from "../../stores/MessageStore";
import chatStore from "../../stores/ChatStore";
import voiceStore from "../../stores/VoiceStore";
import { EventBus, type EventBusEventName } from "../../EventBus";
import { createChativaContext } from "../../createChativaContext";
import { readAloudStore, readAloud } from "../readAloud";
import { DEFAULT_THEME } from "../../../domain/value-objects/Theme";
import type { IConnector, MessageHandler } from "../../../domain/ports/IConnector";
import type { IncomingMessage } from "../../../domain/entities/Message";
import type { VoiceSession } from "../../../domain/entities/Voice";
import { FakeRecognizer, FakeSynthesizer, flush } from "./voiceFakes";

type VoiceConnector = IConnector & {
  reply: (msg: Partial<IncomingMessage>) => void;
  session: VoiceSession | null;
  transcript: (id: string, text: string) => void;
};

function createConnector(): VoiceConnector {
  let onMsg: MessageHandler | null = null;
  let onTranscript: ((id: string, text: string) => void) | null = null;
  let n = 0;
  const c: VoiceConnector = {
    name: "voice-extras",
    session: null,
    connect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    sendMessage: vi.fn().mockResolvedValue(undefined),
    receiveComponentEvent: vi.fn(),
    sendAudio: vi.fn().mockResolvedValue(undefined),
    onMessage(cb) { onMsg = cb; },
    onAudioTranscript(cb) { onTranscript = cb; },
    reply(msg) { onMsg?.({ id: `b${++n}`, type: "text", from: "bot", data: {}, ...msg } as IncomingMessage); },
    transcript(id, text) { onTranscript?.(id, text); },
    startVoiceSession: vi.fn((s: VoiceSession) => { c.session = s; }),
    endVoiceSession: vi.fn(() => { c.session = null; }),
  };
  return c;
}

let rec: FakeRecognizer;
let synth: FakeSynthesizer;

async function startVoice(connector = createConnector()) {
  const engine = new ChatEngine(connector);
  await engine.init();
  await engine.voice.start();
  await flush();
  return { engine, connector, tool: (name: string, args: Record<string, unknown> = {}) => connector.session!.invokeTool(name, args) };
}

const vs = () => voiceStore.getState();
const sentTexts = (c: IConnector) =>
  (c.sendMessage as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[0].data.text);

function record<K extends EventBusEventName>(event: K) {
  const calls: unknown[] = [];
  EventBus.on(event, (p) => calls.push(p));
  return calls;
}

class DummyComponent extends HTMLElement {}
if (!customElements.get("voice-dummy-component")) customElements.define("voice-dummy-component", DummyComponent);

describe("VoiceModeController — screen tools and modes", () => {
  beforeEach(() => {
    messageStore.getState().clear();
    MessageTypeRegistry.clear();
    ExtensionRegistry.clear();
    MessageTypeRegistry.setFallback(class extends HTMLElement {} as typeof HTMLElement);
    EventBus.clear();
    chatStore.setState({ isTyping: false, theme: DEFAULT_THEME, activeToolCalls: [] });
    voiceStore.setState({ lang: "", voiceName: "" });
    voiceStore.getState().reset();
    VoiceScreenRegistry.clear();
    VoiceScreenRegistry.setComponentResolver((name) => (name === "dummy-form" ? DummyComponent : undefined));
    SpeechRegistry.clear();
    rec = new FakeRecognizer();
    synth = new FakeSynthesizer();
    SpeechRegistry.setRecognizer(rec);
    SpeechRegistry.setSynthesizer(synth);
  });

  afterEach(() => {
    VoiceScreenRegistry.setComponentResolver(null);
    vi.useRealTimers();
  });

  describe("voice_show_card", () => {
    it("shows a card, optionally reads it, and validates input", async () => {
      const { tool } = await startVoice();
      await tool("voice_show_card", {
        title: "Order #42",
        body: "Two pizzas",
        image: "p.png",
        fields: [{ label: "Total", value: 12.5 }],
        speak: true,
      });
      expect(vs().card).toEqual({ title: "Order #42", body: "Two pizzas", image: "p.png", fields: [{ label: "Total", value: "12.5" }] });
      expect(synth.spoken.at(-1)!.text).toBe("Order #42. Two pizzas");
      expect(vs().caption).toBe("");

      await expect(tool("voice_show_card", {})).rejects.toThrow(/at least/);
      await expect(tool("voice_show_card", { title: "x", fields: "no" })).rejects.toThrow(/array/);
      await expect(tool("voice_show_card", { title: "x", fields: [{ label: 1 }] })).rejects.toThrow(/fields\[0\]/);
    });
  });

  describe("voice_show_component", () => {
    it("shows a resolvable component and forwards its events to the connector", async () => {
      const { tool, connector, engine } = await startVoice();
      await expect(tool("voice_show_component", { component: "nope" })).rejects.toThrow(/Unknown component/);
      await expect(tool("voice_show_component", {})).rejects.toThrow(/required/);
      await expect(tool("voice_show_component", { component: "dummy-form", props: 3 })).rejects.toThrow(/props/);

      const events = record("voice_component_event");
      expect(await tool("voice_show_component", { component: "dummy-form", props: { a: 1 } })).toEqual({ shown: true });
      expect(vs().component).toEqual({ name: "dummy-form", props: { a: 1 } });
      engine.voice.componentEvent("form_submit", { email: "a@b.c" });
      expect(connector.receiveComponentEvent).toHaveBeenCalledWith("voice", "form_submit", { email: "a@b.c" }, { component: "dummy-form" });
      expect(events).toEqual([{ component: "dummy-form", eventType: "form_submit", payload: { email: "a@b.c" } }]);
    });

    it("waitForEvent returns the first event instead of forwarding it", async () => {
      const { tool, connector, engine } = await startVoice();
      const pending = tool("voice_show_component", { component: "dummy-form", waitForEvent: true });
      engine.voice.componentEvent("pick", { day: "Mon" });
      await expect(pending).resolves.toEqual({ eventType: "pick", payload: { day: "Mon" } });
      expect(connector.receiveComponentEvent).not.toHaveBeenCalled();
      expect(vs().phase).toBe("processing");
    });

    it("a waiting component is cancelled by voice_clear, a new component or ending", async () => {
      const { tool, engine } = await startVoice();
      const first = tool("voice_show_component", { component: "dummy-form", waitForEvent: true });
      const second = tool("voice_show_component", { component: "dummy-form", waitForEvent: true });
      await expect(first).resolves.toEqual({ cancelled: true });
      await tool("voice_clear", { targets: ["component"] });
      await expect(second).resolves.toEqual({ cancelled: true });
      expect(vs().component).toBeNull();
      const third = tool("voice_show_component", { component: "dummy-form", waitForEvent: true });
      await engine.voice.end();
      await expect(third).resolves.toEqual({ cancelled: true });
    });

    it("ignores component events without a component or session", async () => {
      const { engine, connector } = await startVoice();
      engine.voice.componentEvent("x", 1);
      await engine.voice.end();
      engine.voice.componentEvent("x", 1);
      expect(connector.receiveComponentEvent).not.toHaveBeenCalled();
    });
  });

  describe("progress, banner and clear", () => {
    it("sets and validates progress", async () => {
      const { tool } = await startVoice();
      await tool("voice_set_progress", { step: 2, total: 4, label: "Address" });
      expect(vs().progress).toEqual({ step: 2, total: 4, label: "Address" });
      await tool("voice_set_progress", { step: 1, total: 1 });
      expect(vs().progress).toEqual({ step: 1, total: 1 });
      await expect(tool("voice_set_progress", { step: 5, total: 4 })).rejects.toThrow(/step/);
      await expect(tool("voice_set_progress", { step: 1.5, total: 4 })).rejects.toThrow(/integers/);
    });

    it("shows banners with a tone, hides them after durationMs, and validates", async () => {
      const { tool } = await startVoice();
      vi.useFakeTimers();
      await tool("voice_show_banner", { text: "Paid", tone: "success", durationMs: 1000 });
      expect(vs().banner).toEqual({ text: "Paid", tone: "success" });
      await tool("voice_show_banner", { text: "Searching…", durationMs: 2000 });
      vi.advanceTimersByTime(1500);
      expect(vs().banner).toEqual({ text: "Searching…", tone: "info" });
      vi.advanceTimersByTime(600);
      expect(vs().banner).toBeNull();
      await expect(tool("voice_show_banner", {})).rejects.toThrow(/text/);
      await expect(tool("voice_show_banner", { text: "x", tone: "loud" })).rejects.toThrow(/tone/);
    });

    it("voice_clear removes the given targets, or everything but the character", async () => {
      const { tool } = await startVoice();
      await tool("voice_set_character", { name: "Ava" });
      await tool("voice_show_card", { title: "A" });
      await tool("voice_set_progress", { step: 1, total: 2 });
      await tool("voice_show_banner", { text: "B", durationMs: 5000 });
      await tool("voice_show_caption", { text: "C" });
      const waiting = tool("voice_show_choices", { choices: ["x", "y"], waitForChoice: true, speak: false });
      await tool("voice_clear", { targets: ["card"] });
      expect(vs().card).toBeNull();
      expect(vs().progress).not.toBeNull();
      await tool("voice_clear");
      expect(vs().progress).toBeNull();
      expect(vs().banner).toBeNull();
      expect(vs().caption).toBe("");
      expect(vs().choices).toEqual([]);
      expect(vs().character.name).toBe("Ava");
      await expect(waiting).resolves.toEqual({ choice: null, cancelled: true });
      await expect(tool("voice_clear", { targets: "card" })).rejects.toThrow(/array/);
      await expect(tool("voice_clear", { targets: ["moon"] })).rejects.toThrow(/moon/);
    });
  });

  describe("voice_confirm", () => {
    it("reads only the question, shows Yes / No and resolves from speech", async () => {
      const confirmed = record("voice_confirmed");
      const { tool } = await startVoice();
      const pending = tool("voice_confirm", { question: "Place the order?" });
      expect(vs().choices).toEqual([{ label: "Yes", value: "yes" }, { label: "No", value: "no" }]);
      expect(vs().choicesPrompt).toBe("Place the order?");
      expect(synth.spoken.at(-1)!.text).toBe("Place the order?");
      await synth.finish();
      rec.hear("yes please");
      await expect(pending).resolves.toEqual({ confirmed: true, answer: "Yes" });
      expect(confirmed).toEqual([{ confirmed: true, answer: "Yes" }]);
    });

    it("accepts custom labels, a tap on No, and reports unclear answers", async () => {
      const { tool, engine, connector } = await startVoice();
      const a = tool("voice_confirm", { question: "Q?", yesLabel: "Evet", noLabel: "Hayır" });
      await synth.finish();
      engine.voice.choose(vs().choices[1]);
      await expect(a).resolves.toEqual({ confirmed: false, answer: "Hayır" });

      const b = tool("voice_confirm", { question: "Q2?" });
      await synth.finish();
      rec.hear("maybe tomorrow");
      await expect(b).resolves.toEqual({ confirmed: null, answer: "maybe tomorrow" });
      expect(sentTexts(connector)).toEqual([]);

      await expect(tool("voice_confirm", {})).rejects.toThrow(/question/);
      const c = tool("voice_confirm", { question: "Q3?" });
      await engine.voice.end();
      await expect(c).resolves.toEqual({ confirmed: null, answer: "", cancelled: true });
    });
  });

  describe("voice_handoff", () => {
    it("shows the banner, says the message, then leaves voice mode", async () => {
      const handoffs = record("voice_handoff");
      const ended = record("voice_mode_ended");
      const { tool } = await startVoice();
      await tool("voice_handoff", { message: "An agent will join.", reason: "billing" });
      expect(vs().banner).toEqual({ text: "An agent will join.", tone: "info" });
      expect(handoffs).toEqual([{ reason: "billing" }]);
      expect(vs().active).toBe(true);
      await synth.finish();
      await flush();
      expect(vs().active).toBe(false);
      expect(ended).toEqual([{ reason: "tool" }]);
    });

    it("without a message ends right away; endVoice=false stays", async () => {
      const { tool } = await startVoice();
      await tool("voice_handoff", { endVoice: false });
      expect(vs().banner!.text).toBe("Connecting you to a person…");
      expect(vs().active).toBe(true);
      await tool("voice_handoff", {});
      await new Promise((r) => setTimeout(r, 0));
      await flush();
      expect(vs().active).toBe(false);
    });
  });

  describe("push-to-talk", () => {
    beforeEach(() => chatStore.getState().setTheme({ voice: { listenMode: "push" } }));

    it("does not open the microphone until pressed, and closes it on release", async () => {
      const { engine, connector } = await startVoice();
      expect(rec.start).not.toHaveBeenCalled();
      expect(vs().phase).toBe("idle");
      engine.voice.pressToTalk();
      expect(rec.listening).toBe(true);
      const stop = rec.stop;
      // The browser recognizer turns the last interim text into a final result on stop().
      rec.stop = vi.fn(() => rec.hear("hello")) as typeof rec.stop;
      engine.voice.releaseToTalk();
      expect(rec.stop).toHaveBeenCalled();
      rec.stop = stop;
      await flush();
      expect(sentTexts(connector)).toEqual(["hello"]);
    });

    it("stays idle after a reply and a press interrupts speech and unmutes", async () => {
      const interrupted = record("voice_interrupted");
      const { engine, connector } = await startVoice();
      engine.voice.pressToTalk();
      rec.hear("hi");
      await flush();
      connector.reply({ data: { text: "Hello there" } });
      await flush();
      expect(vs().phase).toBe("speaking");
      engine.voice.toggleMute();
      engine.voice.pressToTalk();
      expect(vs().muted).toBe(false);
      expect(interrupted).toEqual([{ by: "user" }]);
      expect(rec.listening).toBe(true);
      rec.silence();
      connector.reply({ data: { text: "Again" } });
      await flush();
      await synth.finish();
      expect(vs().phase).toBe("idle");
      expect(rec.listening).toBe(false);
    });

    it("press and release are no-ops while inactive", async () => {
      const { engine } = await startVoice();
      await engine.voice.end();
      engine.voice.pressToTalk();
      engine.voice.releaseToTalk();
      expect(rec.listening).toBe(false);
    });
  });

  describe("barge-in", () => {
    beforeEach(() => chatStore.getState().setTheme({ voice: { bargeIn: true } }));

    it("listens while speaking and stops the speech when the user talks", async () => {
      const interrupted = record("voice_interrupted");
      const { engine, connector } = await startVoice();
      rec.hear("tell me a story");
      await flush();
      connector.reply({ data: { text: "Once upon a time" } });
      await flush();
      expect(vs().phase).toBe("speaking");
      expect(rec.listening).toBe(true);
      rec.hear("s", false); // too short to count
      expect(vs().phase).toBe("speaking");
      rec.hear("stop", false);
      expect(synth.cancel).toHaveBeenCalled();
      expect(vs().phase).toBe("listening");
      expect(interrupted).toEqual([{ by: "voice" }]);
      rec.hear("stop please");
      await flush();
      expect(sentTexts(connector)).toEqual(["tell me a story", "stop please"]);
      expect(engine.voice.isActive).toBe(true);
    });

    it("keeps the open microphone as the next turn when nobody interrupts", async () => {
      const { connector } = await startVoice();
      rec.hear("hi");
      await flush();
      connector.reply({ data: { text: "Hello" } });
      await flush();
      const starts = rec.start.mock.calls.length;
      await synth.finish();
      expect(vs().phase).toBe("listening");
      expect(rec.start.mock.calls.length).toBe(starts);
      rec.hear("next");
      await flush();
      expect(sentTexts(connector)).toEqual(["hi", "next"]);
    });

    it("closes the barge microphone when a reply is still due, and ignores its errors and silence", async () => {
      const errors = record("voice_error");
      const { connector } = await startVoice();
      rec.hear("hi");
      await flush();
      chatStore.getState().setTyping(true);
      connector.reply({ data: { text: "One" } });
      await flush();
      rec.fail("network");
      expect(errors).toEqual([]);
      await synth.finish();
      connector.reply({ data: { text: "Two" } });
      await flush();
      rec.silence();
      expect(vs().phase).toBe("speaking");
      await synth.finish();
      expect(rec.abort).toHaveBeenCalled();
      chatStore.getState().setTyping(false);
    });
  });

  describe("settings", () => {
    it("setLanguage / setVoice change recognition and speech and survive sessions", async () => {
      const changed = record("voice_settings_changed");
      const { engine, connector } = await startVoice();
      expect(rec.lastOptions!.lang).toBe("en");
      engine.voice.setLanguage("tr-TR");
      expect(rec.lastOptions!.lang).toBe("tr-TR");
      engine.voice.setLanguage("tr-TR");
      engine.voice.setVoice("Yelda");
      engine.voice.setVoice("Yelda");
      expect(changed).toEqual([
        { lang: "tr-TR", voiceName: "" },
        { lang: "tr-TR", voiceName: "Yelda" },
      ]);
      rec.hear("merhaba");
      await flush();
      connector.reply({ data: { text: "Selam" } });
      await flush();
      expect(synth.spoken.at(-1)!.opts).toMatchObject({ lang: "tr-TR", voice: "Yelda" });
      await engine.voice.end();
      await engine.voice.start();
      expect(engine.voice.lang).toBe("tr-TR");
      expect(engine.voice.voiceName).toBe("Yelda");
    });
  });

  describe("speech events", () => {
    it("emits speech start/end, interruption and synthesis errors", async () => {
      const started = record("voice_speech_started");
      const ended = record("voice_speech_ended");
      const errors = record("voice_error");
      const { engine, connector } = await startVoice();
      rec.hear("hi");
      await flush();
      connector.reply({ data: { text: "First" } });
      await flush();
      await synth.finish();
      connector.reply({ data: { text: "Second" } });
      await flush();
      engine.voice.interrupt();
      expect(started).toEqual([{ text: "First" }, { text: "Second" }]);
      expect(ended).toEqual([{ interrupted: false }, { interrupted: true }]);

      vi.spyOn(console, "warn").mockImplementation(() => {});
      synth.speak = vi.fn().mockRejectedValue(new Error("tts down"));
      rec.hear("again");
      await flush();
      connector.reply({ data: { text: "Third" } });
      await flush();
      expect(errors).toContainEqual({ reason: "unknown", source: "synthesis" });
    });

    it("starting voice mode stops a message being read aloud", async () => {
      void readAloud({ id: "m1", type: "text", data: { text: "Read me" } });
      expect(readAloudStore.getState().messageId).toBe("m1");
      await startVoice();
      expect(readAloudStore.getState().messageId).toBeNull();
    });
  });

  describe("context facade", () => {
    it("drives the new screen items and settings", async () => {
      const { engine } = await startVoice();
      const ctx = createChativaContext(engine.voice);
      ctx.voice.showCard({ title: "Card" });
      ctx.voice.showComponent("dummy-form");
      ctx.voice.setProgress({ step: 1, total: 3 });
      ctx.voice.showBanner("Hello");
      ctx.voice.setLanguage("de");
      ctx.voice.setVoice("Anna");
      const state = ctx.voice.getState();
      expect(state).toMatchObject({
        card: { title: "Card" },
        component: { name: "dummy-form", props: {} },
        progress: { step: 1, total: 3 },
        banner: { text: "Hello", tone: "info" },
        lang: "de",
        voiceName: "Anna",
      });
      ctx.voice.clear(["card", "banner"]);
      expect(ctx.voice.getState().card).toBeNull();
      expect(ctx.voice.getState().banner).toBeNull();
      ctx.voice.showBanner("   ");
      expect(ctx.voice.getState().banner).toBeNull();
      await engine.voice.end();
      ctx.voice.showCard({ title: "late" });
      ctx.voice.clear();
      expect(ctx.voice.getState().card).toBeNull();
    });
  });

  describe("server transcripts for voice messages", () => {
    it("updates the audio bubble and emits voice_message_transcribed", async () => {
      const transcribed = record("voice_message_transcribed");
      const connector = createConnector();
      const engine = new ChatEngine(connector);
      await engine.init();
      await engine.sendAudio({ blob: new Blob([new Uint8Array(4)]), mimeType: "audio/webm", durationMs: 900 });
      const audio = messageStore.getState().messages.find((m) => m.type === "audio")!;
      connector.transcript(audio.id, "Hello from audio");
      connector.transcript("missing", "ignored");
      const updated = messageStore.getState().messages.find((m) => m.id === audio.id)!;
      expect(updated.data.transcript).toBe("Hello from audio");
      expect(updated.data.durationMs).toBe(900);
      expect(transcribed).toEqual([{ messageId: audio.id, transcript: "Hello from audio" }]);
    });
  });
});
