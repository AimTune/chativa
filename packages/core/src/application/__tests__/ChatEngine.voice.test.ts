import { describe, it, expect, vi, beforeEach } from "vitest";
import { ChatEngine } from "../ChatEngine";
import { MessageTypeRegistry } from "../registries/MessageTypeRegistry";
import { ExtensionRegistry } from "../registries/ExtensionRegistry";
import messageStore from "../stores/MessageStore";
import chatStore from "../stores/ChatStore";
import { EventBus } from "../EventBus";
import type { IConnector, CapabilitiesHandler } from "../../domain/ports/IConnector";
import type { RecordedAudio } from "../../domain/ports/ISpeech";
import { DEFAULT_THEME } from "../../domain/value-objects/Theme";

function connector(extra: Partial<IConnector> = {}): IConnector & { announce: CapabilitiesHandler } {
  let onCaps: CapabilitiesHandler | null = null;
  return {
    name: "audio-mock",
    connect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    sendMessage: vi.fn().mockResolvedValue(undefined),
    onMessage() {},
    onCapabilities(cb) { onCaps = cb; },
    announce: (caps) => onCaps?.(caps),
    ...extra,
  };
}

const audio = (): RecordedAudio => ({
  blob: new Blob(["abc"], { type: "audio/webm" }),
  mimeType: "audio/webm",
  durationMs: 3210.4,
});

describe("ChatEngine — voice", () => {
  beforeEach(() => {
    messageStore.getState().clear();
    MessageTypeRegistry.clear();
    ExtensionRegistry.clear();
    MessageTypeRegistry.setFallback(class extends HTMLElement {} as typeof HTMLElement);
    EventBus.clear();
    chatStore.setState({ isTyping: false, theme: DEFAULT_THEME, activeToolCalls: [] });
    if (typeof URL.createObjectURL !== "function") {
      (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => "blob:mock";
    }
  });

  describe("voiceSupport", () => {
    it("is unsupported for a connector without voice methods", async () => {
      await new ChatEngine(connector()).init();
      expect(chatStore.getState().voiceSupport).toEqual({ message: "unsupported", mode: "unsupported", dictation: "unsupported" });
    });

    it("is supported when sendAudio / startVoiceSession are implemented", async () => {
      await new ChatEngine(connector({ sendAudio: vi.fn(), startVoiceSession: vi.fn() })).init();
      expect(chatStore.getState().voiceSupport).toEqual({ message: "supported", mode: "supported", dictation: "unsupported" });
    });

    it("the backend can deny both, or enable voice mode without startVoiceSession", async () => {
      const c = connector({ sendAudio: vi.fn() });
      await new ChatEngine(c).init();
      c.announce({ voiceMessage: false, voiceMode: true, dictation: true });
      expect(chatStore.getState().voiceSupport).toEqual({ message: "denied", mode: "supported", dictation: "supported" });
      c.announce({ voiceMode: false, dictation: false });
      expect(chatStore.getState().voiceSupport).toEqual({ message: "supported", mode: "denied", dictation: "denied" });
    });
  });

  describe("sendAudio", () => {
    it("adds a playable audio bubble and hands the blob to the connector", async () => {
      const sendAudio = vi.fn().mockResolvedValue(undefined);
      const sent = vi.fn();
      EventBus.on("voice_message_sent", sent);
      const engine = new ChatEngine(connector({ sendAudio }));
      await engine.init();
      expect(await engine.sendAudio(audio())).toBe(true);

      const [blob, message] = sendAudio.mock.calls[0];
      expect(blob).toBeInstanceOf(Blob);
      expect(message).toMatchObject({ type: "audio", data: { mimeType: "audio/webm", durationMs: 3210 } });
      expect(message.data.url).toBeUndefined(); // the local URL never leaves the client

      const bubble = messageStore.getState().messages[0];
      expect(bubble).toMatchObject({ id: message.id, from: "user", type: "audio", status: "sent" });
      expect(typeof bubble.data.url).toBe("string");
      expect(sent).toHaveBeenCalledWith({ messageId: message.id, durationMs: 3210, mimeType: "audio/webm" });
    });

    it("marks the bubble failed when the connector rejects", async () => {
      const engine = new ChatEngine(connector({ sendAudio: vi.fn().mockRejectedValue(new Error("x")) }));
      await engine.init();
      await expect(engine.sendAudio(audio())).rejects.toThrow("x");
      expect(messageStore.getState().messages[0].status).toBe("failed");
    });

    it("returns false without sendAudio, when denied, or when an extension blocks it", async () => {
      expect(await new ChatEngine(connector()).sendAudio(audio())).toBe(false);

      const c = connector({ sendAudio: vi.fn() });
      const engine = new ChatEngine(c);
      await engine.init();
      c.announce({ voiceMessage: false });
      expect(await engine.sendAudio(audio())).toBe(false);
      c.announce({});

      ExtensionRegistry.install({ name: "block", version: "1.0.0", install(ctx) { ctx.onBeforeSend(() => null); } });
      expect(await engine.sendAudio(audio())).toBe(false);
      expect(c.sendAudio).not.toHaveBeenCalled();
    });

    it("skips the bubble for connectors that echo sent messages", async () => {
      const engine = new ChatEngine(connector({ sendAudio: vi.fn().mockResolvedValue(undefined), addSentToHistory: false }));
      await engine.init();
      await engine.sendAudio(audio());
      expect(messageStore.getState().messages).toHaveLength(0);
    });
  });
});
