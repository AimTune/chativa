import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup, renderHook, act } from "@testing-library/react";
import {
  EventBus,
  VoiceModeController,
  chatStore,
  readAloudStore,
  voiceStore,
  type EventBusEventName,
  type EventBusPayloadMap,
} from "@chativa/core";
import { ChatIva, type ChatIvaProps } from "../ChatIva";
import { ChativaProvider } from "../ChativaProvider";
import { useChativaVoice } from "../hooks/useChativaVoice";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  voiceStore.getState().reset();
  readAloudStore.setState({ messageId: null });
  chatStore.getState().setTheme({ voice: { lang: "en-US" } });
});

type VoiceCase = {
  [K in EventBusEventName]: [prop: keyof ChatIvaProps, event: K, payload: EventBusPayloadMap[K]];
}[EventBusEventName];

const VOICE_EVENTS: VoiceCase[] = [
  ["onVoiceModeStart", "voice_mode_started", { lang: "tr-TR" }],
  ["onVoiceModeEnd", "voice_mode_ended", { reason: "user" }],
  ["onVoiceMessageSent", "voice_message_sent", { messageId: "m1", durationMs: 1200, mimeType: "audio/webm" }],
  ["onVoiceTranscript", "voice_transcript", { text: "hello" }],
  ["onVoiceChoiceSelect", "voice_choice_selected", { label: "Yes", value: "yes" }],
  ["onVoiceToolInvoke", "voice_tool_invoked", { name: "voice_show_card", args: { title: "x" } }],
  ["onVoiceError", "voice_error", { reason: "not-allowed", source: "recognition" }],
  ["onVoiceHandoff", "voice_handoff", { reason: "agent" }],
  ["onReadAloudStart", "voice_read_aloud_started", { messageId: "m2" }],
  ["onReadAloudEnd", "voice_read_aloud_ended", { messageId: "m2" }],
];

describe("ChatIva voice callbacks", () => {
  it("maps every voice EventBus event to its on* prop", () => {
    const handlers = Object.fromEntries(VOICE_EVENTS.map(([prop]) => [prop, vi.fn()]));
    render(<ChatIva {...handlers} />);

    for (const [prop, event, payload] of VOICE_EVENTS) {
      EventBus.emit(event, payload as never);
      expect(handlers[prop]).toHaveBeenCalledWith(payload);
    }
  });

  it("stops forwarding voice events after unmount", () => {
    const onVoiceTranscript = vi.fn();
    const { unmount } = render(<ChatIva onVoiceTranscript={onVoiceTranscript} />);
    unmount();
    EventBus.emit("voice_transcript", { text: "late" });
    expect(onVoiceTranscript).not.toHaveBeenCalled();
  });
});

describe("ChativaProvider voice prop", () => {
  it("merges the voice prop into theme.voice, after the theme prop", () => {
    render(
      <ChativaProvider theme={{ voice: { lang: "de-DE", rate: 1.2 } }} voice={{ lang: "tr-TR", mode: false }}>
        <div />
      </ChativaProvider>,
    );
    const voice = chatStore.getState().theme.voice;
    expect(voice?.lang).toBe("tr-TR");
    expect(voice?.rate).toBe(1.2);
    expect(voice?.mode).toBe(false);
  });

  it("leaves the theme alone without a voice prop", () => {
    const setTheme = vi.spyOn(chatStore.getState(), "setTheme");
    render(
      <ChativaProvider>
        <div />
      </ChativaProvider>,
    );
    expect(setTheme).not.toHaveBeenCalled();
  });
});

describe("useChativaVoice", () => {
  it("mirrors voiceStore and readAloudStore reactively", () => {
    const { result } = renderHook(() => useChativaVoice());
    expect(result.current.active).toBe(false);
    expect(result.current.phase).toBe("idle");
    expect(result.current.readAloudMessageId).toBeNull();

    act(() => {
      voiceStore.getState().setActive(true);
      voiceStore.getState().setPhase("listening");
      voiceStore.getState().setTranscript("hi there");
    });
    expect(result.current.active).toBe(true);
    expect(result.current.phase).toBe("listening");
    expect(result.current.state.transcript).toBe("hi there");

    act(() => readAloudStore.setState({ messageId: "m9" }));
    expect(result.current.readAloudMessageId).toBe("m9");
  });

  it("delegates actions to the live voice controller", async () => {
    const controller = new VoiceModeController({ send: async () => {} });
    const start = vi.spyOn(controller, "start").mockResolvedValue(true);
    const end = vi.spyOn(controller, "end").mockResolvedValue();
    const speak = vi.spyOn(controller, "speak").mockImplementation(() => {});
    const showChoices = vi.spyOn(controller, "showChoices").mockImplementation(() => {});
    const showBanner = vi.spyOn(controller, "showBanner").mockImplementation(() => {});
    const setLanguage = vi.spyOn(controller, "setLanguage").mockImplementation(() => {});
    const setVoice = vi.spyOn(controller, "setVoice").mockImplementation(() => {});

    const { result } = renderHook(() => useChativaVoice());
    const voice = result.current;

    await expect(voice.start()).resolves.toBe(true);
    await voice.end();
    voice.speak("Hello");
    voice.showChoices([{ label: "A", value: "a" }], "Pick", false);
    voice.showBanner("Saved", "success", 2000);
    voice.setLanguage("tr-TR");
    voice.setVoice("Yelda");

    expect(start).toHaveBeenCalledOnce();
    expect(end).toHaveBeenCalledWith("user");
    expect(speak).toHaveBeenCalledWith("Hello");
    expect(showChoices).toHaveBeenCalledWith([{ label: "A", value: "a" }], "Pick", false);
    expect(showBanner).toHaveBeenCalledWith("Saved", "success", 2000);
    expect(setLanguage).toHaveBeenCalledWith("tr-TR");
    expect(setVoice).toHaveBeenCalledWith("Yelda");
    controller.dispose();
  });

  it("writes screen state only while voice mode is open", () => {
    const { result } = renderHook(() => useChativaVoice());

    act(() => result.current.setCharacter({ name: "Iva" }));
    expect(voiceStore.getState().character).toEqual({});

    act(() => voiceStore.getState().setActive(true));
    act(() => {
      result.current.setCharacter({ name: "Iva" });
      result.current.setData({ orderId: 7 });
      result.current.showCard({ title: "Order" });
      result.current.setProgress({ step: 1, total: 3 });
    });
    expect(result.current.state.character).toEqual({ name: "Iva" });
    expect(result.current.state.data).toEqual({ orderId: 7 });
    expect(result.current.state.card).toEqual({ title: "Order" });
    expect(result.current.state.progress).toEqual({ step: 1, total: 3 });
  });

  it("stopReadAloud clears the message being read", () => {
    const ended = vi.fn();
    EventBus.on("voice_read_aloud_ended", ended);
    const { result } = renderHook(() => useChativaVoice());
    act(() => readAloudStore.setState({ messageId: "m3" }));
    act(() => result.current.stopReadAloud());
    expect(result.current.readAloudMessageId).toBeNull();
    expect(ended).toHaveBeenCalledWith({ messageId: "m3" });
    EventBus.off("voice_read_aloud_ended", ended);
  });
});
