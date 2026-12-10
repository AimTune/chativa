import { describe, it, expect, afterEach, vi } from "vitest";
import { render } from "@testing-library/svelte";
import { createRawSnippet, flushSync } from "svelte";
import { get } from "svelte/store";
import {
  EventBus,
  VoiceModeController,
  chatStore,
  readAloudStore,
  voiceStore,
  type EventBusEventName,
  type EventBusPayloadMap,
} from "@chativa/core";
import ChatIva from "../ChatIva.svelte";
import ChativaProvider from "../ChativaProvider.svelte";
import LegacyEvents from "./fixtures/LegacyEvents.svelte";
import { chativaVoice, readAloudMessageId } from "../stores";
import { makeFakeConnector } from "./helpers";

const text = (value: string) => createRawSnippet(() => ({ render: () => `<div>${value}</div>` }));

afterEach(() => {
  vi.restoreAllMocks();
  voiceStore.getState().reset();
  readAloudStore.setState({ messageId: null });
  chatStore.getState().setTheme({ voice: { lang: "en-US" } });
});

type VoiceCase = {
  [K in EventBusEventName]: [name: string, event: K, payload: EventBusPayloadMap[K]];
}[EventBusEventName];

const VOICE_EVENTS: VoiceCase[] = [
  ["voicemodestart", "voice_mode_started", { lang: "tr-TR" }],
  ["voicemodeend", "voice_mode_ended", { reason: "destroyed" }],
  ["voicemessagesent", "voice_message_sent", { messageId: "m1", durationMs: 900, mimeType: "audio/webm" }],
  ["voicetranscript", "voice_transcript", { text: "hello" }],
  ["voicechoiceselect", "voice_choice_selected", { label: "Yes", value: "yes" }],
  ["voicetoolinvoke", "voice_tool_invoked", { name: "voice_show_card", args: {} }],
  ["voiceerror", "voice_error", { reason: "network", source: "synthesis" }],
  ["voicehandoff", "voice_handoff", { reason: "agent" }],
  ["readaloudstart", "voice_read_aloud_started", { messageId: "m2" }],
  ["readaloudend", "voice_read_aloud_ended", { messageId: "m2" }],
];

describe("ChatIva voice callbacks", () => {
  it("maps every voice EventBus event to its on* callback prop", () => {
    const handlers = Object.fromEntries(VOICE_EVENTS.map(([name]) => [`on${name}`, vi.fn()]));
    const { unmount } = render(ChatIva, { connector: makeFakeConnector("svelte-voice-1"), ...handlers });
    flushSync();

    for (const [name, event, payload] of VOICE_EVENTS) {
      EventBus.emit(event, payload as never);
      expect(handlers[`on${name}`]).toHaveBeenCalledWith(payload);
    }

    unmount();
    EventBus.emit("voice_transcript", { text: "late" });
    expect(handlers.onvoicetranscript).toHaveBeenCalledTimes(1);
  });

  it("tolerates voice events without callback props", () => {
    render(ChatIva, { connector: makeFakeConnector("svelte-voice-2") });
    flushSync();
    expect(() => {
      for (const [, event, payload] of VOICE_EVENTS) EventBus.emit(event, payload as never);
    }).not.toThrow();
  });

  it("dispatches voice events to Svelte 4-style `on:` listeners", () => {
    const log = vi.fn();
    render(LegacyEvents, { connector: makeFakeConnector("svelte-voice-3"), log });
    flushSync();

    for (const [, event, payload] of VOICE_EVENTS) EventBus.emit(event, payload as never);

    const seen = log.mock.calls.map(([e]) => [(e as CustomEvent).type, (e as CustomEvent).detail]);
    expect(seen).toEqual(VOICE_EVENTS.map(([name, , payload]) => [name, payload]));
  });
});

describe("ChativaProvider voice prop", () => {
  it("merges `voice` into theme.voice, after `theme`", () => {
    render(ChativaProvider, {
      theme: { voice: { lang: "de-DE", rate: 1.5 } },
      voice: { lang: "tr-TR", messages: false },
      children: text("x"),
    });
    flushSync();
    const voice = chatStore.getState().theme.voice;
    expect(voice?.lang).toBe("tr-TR");
    expect(voice?.rate).toBe(1.5);
    expect(voice?.messages).toBe(false);
  });
});

describe("chativaVoice store", () => {
  it("mirrors voiceStore for subscribers", () => {
    const phases: string[] = [];
    const unsubscribe = chativaVoice.subscribe((s) => phases.push(s.phase));
    voiceStore.getState().setPhase("listening");
    voiceStore.getState().setPhase("speaking");
    unsubscribe();
    voiceStore.getState().setPhase("idle");
    expect(phases).toEqual(["idle", "listening", "speaking"]);
    expect(get(chativaVoice).active).toBe(false);
  });

  it("exposes the message being read aloud", () => {
    readAloudStore.setState({ messageId: "m4" });
    expect(get(readAloudMessageId)).toBe("m4");
    chativaVoice.stopReadAloud();
    expect(get(readAloudMessageId)).toBeNull();
  });

  it("delegates actions to the live voice controller", async () => {
    const controller = new VoiceModeController({ send: async () => {} });
    const start = vi.spyOn(controller, "start").mockResolvedValue(true);
    const end = vi.spyOn(controller, "end").mockResolvedValue();
    const showChoices = vi.spyOn(controller, "showChoices").mockImplementation(() => {});

    await expect(chativaVoice.start()).resolves.toBe(true);
    await chativaVoice.end();
    chativaVoice.showChoices([{ label: "A" }]);

    expect(start).toHaveBeenCalledOnce();
    expect(end).toHaveBeenCalledWith("user");
    expect(showChoices).toHaveBeenCalledWith([{ label: "A" }], undefined, undefined);
    controller.dispose();
  });

  it("writes screen state only while voice mode is open", () => {
    chativaVoice.setData({ step: 1 });
    expect(get(chativaVoice).data).toEqual({});
    voiceStore.getState().setActive(true);
    chativaVoice.setData({ step: 1 });
    chativaVoice.setCharacter({ name: "Iva" });
    expect(get(chativaVoice).data).toEqual({ step: 1 });
    expect(get(chativaVoice).character).toEqual({ name: "Iva" });
  });
});
