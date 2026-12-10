import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatStore, messageStore, voiceStore, type VoiceSession } from "@chativa/core";
import "../../index";
import {
  $,
  flush,
  installFakeSpeech,
  registerFakeConnector,
  resetGlobals,
  type FakeConnector,
  type LitLike,
} from "../../__tests__/testUtils";

type Widget = LitLike;
type VoiceConnector = FakeConnector & {
  sendAudio: ReturnType<typeof vi.fn>;
  startVoiceSession: ReturnType<typeof vi.fn>;
  endVoiceSession: ReturnType<typeof vi.fn>;
};

let connector: VoiceConnector;
let speech: ReturnType<typeof installFakeSpeech>;

async function openWidget(): Promise<Widget> {
  const el = document.createElement("chat-iva") as Widget;
  el.setAttribute("connector", "fake");
  document.body.appendChild(el);
  await el.updateComplete;
  chatStore.getState().open();
  await el.updateComplete;
  await flush();
  await el.updateComplete;
  return el;
}

function fire(el: Widget, type: string, detail?: unknown) {
  ($(el, ".widget") ?? el).dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
}

const screen = (el: Widget) => $(el, "chativa-voice-mode");

async function startVoice(el: Widget) {
  fire(el, "voice-mode-start");
  await flush();
  await el.updateComplete;
}

describe("ChatWidget — voice", () => {
  beforeEach(() => {
    resetGlobals();
    speech = installFakeSpeech();
    connector = registerFakeConnector("fake") as VoiceConnector;
    connector.sendAudio = vi.fn().mockResolvedValue(undefined);
    connector.startVoiceSession = vi.fn().mockResolvedValue(undefined);
    connector.endVoiceSession = vi.fn().mockResolvedValue(undefined);

  });
  afterEach(async () => {
    resetGlobals();
    await flush();
  });

  it("forwards send-audio to the connector and shows the bubble", async () => {
    const el = await openWidget();
    expect(chatStore.getState().voiceSupport.message).toBe("supported");
    fire(el, "send-audio", {
      blob: new Blob([new Uint8Array(10)], { type: "audio/webm" }),
      mimeType: "audio/webm",
      durationMs: 1200,
    });
    await flush();
    expect(connector.sendAudio).toHaveBeenCalledTimes(1);
    expect(messageStore.getState().messages.some((m) => m.type === "audio" && m.from === "user")).toBe(true);
  });

  it("opens the voice screen, makes the background inert, and hands tools to the connector", async () => {
    const el = await openWidget();
    await startVoice(el);
    expect(voiceStore.getState().active).toBe(true);
    expect(screen(el)).not.toBeNull();
    expect($(el, "chat-input")!.hasAttribute("inert")).toBe(true);
    expect($(el, "chat-message-list")!.hasAttribute("inert")).toBe(true);
    const session = connector.startVoiceSession.mock.calls[0][0] as VoiceSession;
    expect(session.tools.map((t) => t.name)).toContain("voice_show_choices");
    expect(speech.recognizer.start).toHaveBeenCalled();
  });

  it("Escape ends voice mode first, then closes the widget", async () => {
    chatStore.getState().setTheme({ endOfConversationSurvey: { enabled: false } });
    const el = await openWidget();
    await startVoice(el);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    await flush();
    await el.updateComplete;
    expect(voiceStore.getState().active).toBe(false);
    expect(connector.endVoiceSession).toHaveBeenCalled();
    expect(screen(el)).toBeNull();
    expect(chatStore.getState().isOpened).toBe(true);
    expect($(el, "chat-input")!.hasAttribute("inert")).toBe(false);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    expect(chatStore.getState().isOpened).toBe(false);
  });

  it("closing the widget ends a running voice conversation", async () => {
    const el = await openWidget();
    await startVoice(el);
    chatStore.getState().close();
    await el.updateComplete;
    await flush();
    expect(voiceStore.getState().active).toBe(false);
  });

  it("logs when voice mode cannot start or audio fails to send", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    connector.sendAudio.mockRejectedValueOnce(new Error("upload failed"));
    connector.startVoiceSession.mockRejectedValueOnce(new Error("no session"));
    const el = await openWidget();
    fire(el, "send-audio", { blob: new Blob([new Uint8Array(4)]), mimeType: "audio/webm", durationMs: 900 });
    await startVoice(el);
    await flush();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
