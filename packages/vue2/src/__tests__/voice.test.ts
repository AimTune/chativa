import { describe, it, expect, afterEach, beforeAll, vi } from "vitest";
import { mount, type Wrapper } from "@vue/test-utils";
import Vue, { defineComponent, h } from "vue";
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
import { applySettings } from "../internal/applySettings";
import { useChativaVoice, type UseChativaVoiceReturn } from "../composables/useChativaVoice";
import { mountable } from "./helpers";

let wrapper: Wrapper<Vue> | null = null;

afterEach(() => {
  wrapper?.destroy();
  wrapper = null;
  vi.restoreAllMocks();
  voiceStore.getState().reset();
  readAloudStore.setState({ messageId: null });
  chatStore.getState().setTheme({ voice: { lang: "en-US" } });
});

type VoiceCase = {
  [K in EventBusEventName]: [emit: string, event: K, payload: EventBusPayloadMap[K]];
}[EventBusEventName];

const VOICE_EVENTS: VoiceCase[] = [
  ["voice-mode-start", "voice_mode_started", { lang: "tr-TR" }],
  ["voice-mode-end", "voice_mode_ended", { reason: "error" }],
  ["voice-message-sent", "voice_message_sent", { messageId: "m1", durationMs: 900, mimeType: "audio/webm" }],
  ["voice-transcript", "voice_transcript", { text: "hello" }],
  ["voice-choice-select", "voice_choice_selected", { label: "Yes", value: "yes" }],
  ["voice-tool-invoke", "voice_tool_invoked", { name: "voice_show_card", args: {} }],
  ["voice-error", "voice_error", { reason: "not-allowed" }],
  ["voice-handoff", "voice_handoff", {}],
  ["read-aloud-start", "voice_read_aloud_started", { messageId: "m2" }],
  ["read-aloud-end", "voice_read_aloud_ended", { messageId: "m2" }],
];

/** Mount a component that calls `useChativaVoice()` and hand back its return value. */
function mountVoice(): UseChativaVoiceReturn {
  let voice!: UseChativaVoiceReturn;
  const Comp = defineComponent({
    setup() {
      voice = useChativaVoice();
      return () => h("div");
    },
  });
  wrapper = mount(mountable(Comp));
  return voice;
}

// <ChatIva> loads @chativa/ui lazily. Load it before any test, so the file never
// ends while that import is still in flight (vitest reports that as an unhandled
// "Closing rpc while fetch was pending" error and fails the run).
beforeAll(async () => {
  await loadChativaUi();
}, 30000);

describe("ChatIva voice events", () => {
  it("re-emits every voice EventBus event as a kebab-case Vue event", () => {
    wrapper = mount(mountable(ChatIva));
    for (const [name, event, payload] of VOICE_EVENTS) {
      EventBus.emit(event, payload as never);
      expect(wrapper.emitted(name)?.[0]).toEqual([payload]);
    }
  });
});

describe("plugin voice option", () => {
  it("merges `voice` into theme.voice, after `theme`", () => {
    applySettings({ theme: { voice: { lang: "de-DE", rate: 1.5 } }, voice: { lang: "tr-TR", readAloud: true } });
    const voice = chatStore.getState().theme.voice;
    expect(voice?.lang).toBe("tr-TR");
    expect(voice?.rate).toBe(1.5);
    expect(voice?.readAloud).toBe(true);
  });
});

describe("useChativaVoice", () => {
  it("mirrors voiceStore and readAloudStore while mounted", () => {
    voiceStore.getState().setPhase("processing");
    const voice = mountVoice();
    expect(voice.active.value).toBe(false);
    expect(voice.phase.value).toBe("processing");

    voiceStore.getState().setActive(true);
    voiceStore.getState().setPhase("listening");
    readAloudStore.setState({ messageId: "m5" });
    expect(voice.active.value).toBe(true);
    expect(voice.phase.value).toBe("listening");
    expect(voice.state.value.active).toBe(true);
    expect(voice.readAloudMessageId.value).toBe("m5");

    wrapper!.destroy();
    wrapper = null;
    voiceStore.getState().setPhase("speaking");
    readAloudStore.setState({ messageId: null });
    expect(voice.phase.value).toBe("listening");
    expect(voice.readAloudMessageId.value).toBe("m5");
  });

  it("delegates actions to the live voice controller", async () => {
    const controller = new VoiceModeController({ send: async () => {} });
    const start = vi.spyOn(controller, "start").mockResolvedValue(true);
    const speak = vi.spyOn(controller, "speak").mockImplementation(() => {});
    const setVoice = vi.spyOn(controller, "setVoice").mockImplementation(() => {});

    const voice = mountVoice();
    await expect(voice.start()).resolves.toBe(true);
    voice.speak("Hi");
    voice.setVoice("Yelda");

    expect(start).toHaveBeenCalledOnce();
    expect(speak).toHaveBeenCalledWith("Hi");
    expect(setVoice).toHaveBeenCalledWith("Yelda");
    controller.dispose();
  });

  it("stopReadAloud clears the message being read", () => {
    const voice = mountVoice();
    readAloudStore.setState({ messageId: "m3" });
    voice.stopReadAloud();
    expect(voice.readAloudMessageId.value).toBeNull();
  });
});
