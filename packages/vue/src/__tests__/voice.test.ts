import { describe, it, expect, afterEach, beforeAll, vi } from "vitest";
import { effectScope } from "vue";
import { mount, enableAutoUnmount } from "@vue/test-utils";
import {
  EventBus,
  VoiceModeController,
  chatStore,
  readAloudStore,
  voiceStore,
  type EventBusEventName,
  type EventBusPayloadMap,
} from "@chativa/core";
import { ChatIva } from "../ChatIva";
import { loadChativaUi } from "../internal/loadChativaUi";
import { applyChativaOptions } from "../plugin";
import { useChativaVoice } from "../composables/useChativaVoice";

enableAutoUnmount(afterEach);

afterEach(() => {
  vi.restoreAllMocks();
  voiceStore.getState().reset();
  readAloudStore.setState({ messageId: null });
  chatStore.getState().setTheme({ voice: { lang: "en-US" } });
});

type VoiceCase = {
  [K in EventBusEventName]: [emit: string, event: K, payload: EventBusPayloadMap[K]];
}[EventBusEventName];

const VOICE_EVENTS: VoiceCase[] = [
  ["voiceModeStart", "voice_mode_started", { lang: "tr-TR" }],
  ["voiceModeEnd", "voice_mode_ended", { reason: "tool" }],
  ["voiceMessageSent", "voice_message_sent", { messageId: "m1", durationMs: 900, mimeType: "audio/webm" }],
  ["voiceTranscript", "voice_transcript", { text: "hello" }],
  ["voiceChoiceSelect", "voice_choice_selected", { label: "Yes", value: "yes" }],
  ["voiceToolInvoke", "voice_tool_invoked", { name: "voice_show_card", args: {} }],
  ["voiceError", "voice_error", { reason: "no-speech", source: "recognition" }],
  ["voiceHandoff", "voice_handoff", { reason: "agent" }],
  ["readAloudStart", "voice_read_aloud_started", { messageId: "m2" }],
  ["readAloudEnd", "voice_read_aloud_ended", { messageId: "m2" }],
];

// <ChatIva> loads @chativa/ui lazily. Load it before any test, so the file never
// ends while that import is still in flight (vitest reports that as an unhandled
// "Closing rpc while fetch was pending" error and fails the run).
beforeAll(async () => {
  await loadChativaUi();
}, 30000);

describe("ChatIva voice events", () => {
  it("re-emits every voice EventBus event as a typed Vue event", () => {
    const wrapper = mount(ChatIva);
    for (const [name, event, payload] of VOICE_EVENTS) {
      EventBus.emit(event, payload as never);
      expect(wrapper.emitted(name)?.[0]).toEqual([payload]);
    }
  });
});

describe("ChativaPlugin voice option", () => {
  it("merges `voice` into theme.voice, after `theme`", () => {
    applyChativaOptions({ theme: { voice: { lang: "de-DE", rate: 1.5 } }, voice: { lang: "tr-TR", mode: false } });
    const voice = chatStore.getState().theme.voice;
    expect(voice?.lang).toBe("tr-TR");
    expect(voice?.rate).toBe(1.5);
    expect(voice?.mode).toBe(false);
  });
});

describe("useChativaVoice", () => {
  it("mirrors voiceStore and readAloudStore reactively", () => {
    const scope = effectScope();
    const voice = scope.run(() => useChativaVoice())!;
    expect(voice.active.value).toBe(false);
    expect(voice.phase.value).toBe("idle");

    voiceStore.getState().setActive(true);
    voiceStore.getState().setPhase("speaking");
    voiceStore.getState().setMuted(true);
    voiceStore.getState().setTranscript("hi");
    voiceStore.getState().setCaption("Hello!");
    voiceStore.getState().setChoices([{ label: "A" }]);
    readAloudStore.setState({ messageId: "m7" });

    expect(voice.active.value).toBe(true);
    expect(voice.phase.value).toBe("speaking");
    expect(voice.muted.value).toBe(true);
    expect(voice.transcript.value).toBe("hi");
    expect(voice.caption.value).toBe("Hello!");
    expect(voice.choices.value).toEqual([{ label: "A" }]);
    expect(voice.state.value.active).toBe(true);
    expect(voice.readAloudMessageId.value).toBe("m7");

    scope.stop();
    voiceStore.getState().setPhase("listening");
    expect(voice.phase.value).toBe("speaking");
  });

  it("delegates actions to the live voice controller", async () => {
    const controller = new VoiceModeController({ send: async () => {} });
    const start = vi.spyOn(controller, "start").mockResolvedValue(true);
    const end = vi.spyOn(controller, "end").mockResolvedValue();
    const speak = vi.spyOn(controller, "speak").mockImplementation(() => {});
    const setLanguage = vi.spyOn(controller, "setLanguage").mockImplementation(() => {});

    const scope = effectScope();
    const voice = scope.run(() => useChativaVoice())!;
    await expect(voice.start()).resolves.toBe(true);
    await voice.end();
    voice.speak("Hi");
    voice.setLanguage("tr-TR");

    expect(start).toHaveBeenCalledOnce();
    expect(end).toHaveBeenCalledWith("user");
    expect(speak).toHaveBeenCalledWith("Hi");
    expect(setLanguage).toHaveBeenCalledWith("tr-TR");
    scope.stop();
    controller.dispose();
  });

  it("stopReadAloud clears the message being read", () => {
    const scope = effectScope();
    const voice = scope.run(() => useChativaVoice())!;
    readAloudStore.setState({ messageId: "m3" });
    voice.stopReadAloud();
    expect(voice.readAloudMessageId.value).toBeNull();
    scope.stop();
  });
});
