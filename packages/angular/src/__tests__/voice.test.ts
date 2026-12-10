import "./zone-testbed";
import { describe, it, expect, afterEach, vi } from "vitest";
import type { EventEmitter } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import {
  EventBus,
  VoiceModeController,
  chatStore,
  readAloudStore,
  voiceStore,
  type EventBusEventName,
  type EventBusPayloadMap,
} from "@chativa/core";
import { ChatIvaComponent } from "../chat-iva.component";
import { ChativaService } from "../chativa.service";
import { provideChativa } from "../provide-chativa";

afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
  voiceStore.getState().reset();
  readAloudStore.setState({ messageId: null });
  chatStore.getState().setTheme({ voice: { lang: "en-US" } });
});

type VoiceOutput =
  | "voiceModeStart"
  | "voiceModeEnd"
  | "voiceMessageSent"
  | "voiceTranscript"
  | "voiceChoiceSelect"
  | "voiceToolInvoke"
  | "voiceError"
  | "voiceHandoff"
  | "readAloudStart"
  | "readAloudEnd";

type VoiceCase = {
  [K in EventBusEventName]: [output: VoiceOutput, event: K, payload: EventBusPayloadMap[K]];
}[EventBusEventName];

const VOICE_EVENTS: VoiceCase[] = [
  ["voiceModeStart", "voice_mode_started", { lang: "tr-TR" }],
  ["voiceModeEnd", "voice_mode_ended", { reason: "user" }],
  ["voiceMessageSent", "voice_message_sent", { messageId: "m1", durationMs: 900, mimeType: "audio/webm" }],
  ["voiceTranscript", "voice_transcript", { text: "hello" }],
  ["voiceChoiceSelect", "voice_choice_selected", { label: "Yes", value: "yes" }],
  ["voiceToolInvoke", "voice_tool_invoked", { name: "voice_show_card", args: {} }],
  ["voiceError", "voice_error", { reason: "not-allowed", source: "recording" }],
  ["voiceHandoff", "voice_handoff", { reason: "agent" }],
  ["readAloudStart", "voice_read_aloud_started", { messageId: "m2" }],
  ["readAloudEnd", "voice_read_aloud_ended", { messageId: "m2" }],
];

describe("ChatIvaComponent voice outputs", () => {
  it("re-emits every voice EventBus event as an output and unsubscribes on destroy", () => {
    const fixture = TestBed.createComponent(ChatIvaComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const seen = new Map<string, unknown[]>();
    for (const [output] of VOICE_EVENTS) {
      (component[output] as EventEmitter<unknown>).subscribe((value) => {
        seen.set(output, [...(seen.get(output) ?? []), value]);
      });
    }

    for (const [, event, payload] of VOICE_EVENTS) EventBus.emit(event, payload as never);
    for (const [output, , payload] of VOICE_EVENTS) expect(seen.get(output)).toEqual([payload]);

    fixture.destroy();
    EventBus.emit("voice_transcript", { text: "late" });
    expect(seen.get("voiceTranscript")).toHaveLength(1);
  });
});

describe("ChativaService voice", () => {
  it("applies `voice` from the config after `theme`", () => {
    TestBed.configureTestingModule({
      providers: [
        provideChativa({ theme: { voice: { lang: "de-DE", rate: 1.5 } }, voice: { lang: "tr-TR", dictation: false } }),
      ],
    });
    TestBed.inject(ChativaService);
    const voice = chatStore.getState().theme.voice;
    expect(voice?.lang).toBe("tr-TR");
    expect(voice?.rate).toBe(1.5);
    expect(voice?.dictation).toBe(false);
  });

  it("setVoiceConfig merges into theme.voice", () => {
    const service = TestBed.inject(ChativaService);
    service.setVoiceConfig({ readAloud: true });
    expect(chatStore.getState().theme.voice?.readAloud).toBe(true);
    expect(chatStore.getState().theme.voice?.lang).toBe("en-US");
  });

  it("exposes the voice state and notifies subscribers until they unsubscribe", () => {
    const service = TestBed.inject(ChativaService);
    expect(service.voiceState.active).toBe(false);

    const phases: string[] = [];
    const off = service.onVoiceStateChange((s) => phases.push(s.phase));
    voiceStore.getState().setPhase("listening");
    expect(service.voiceState.phase).toBe("listening");
    off();
    voiceStore.getState().setPhase("speaking");
    expect(phases).toEqual(["listening"]);
  });

  it("removes voice-state subscriptions when the injector is destroyed", () => {
    const service = TestBed.inject(ChativaService);
    const handler = vi.fn();
    service.onVoiceStateChange(handler);
    TestBed.resetTestingModule();
    voiceStore.getState().setPhase("processing");
    expect(handler).not.toHaveBeenCalled();
  });

  it("delegates voice actions to the live voice controller (built once)", async () => {
    const controller = new VoiceModeController({ send: async () => {} });
    const start = vi.spyOn(controller, "start").mockResolvedValue(true);
    const end = vi.spyOn(controller, "end").mockResolvedValue();
    const speak = vi.spyOn(controller, "speak").mockImplementation(() => {});
    const setVoice = vi.spyOn(controller, "setVoice").mockImplementation(() => {});

    const service = TestBed.inject(ChativaService);
    expect(service.voice).toBe(service.voice);
    await expect(service.voice.start()).resolves.toBe(true);
    await service.voice.end();
    service.voice.speak("Hi");
    service.voice.setVoice("Yelda");

    expect(start).toHaveBeenCalledOnce();
    expect(end).toHaveBeenCalledWith("user");
    expect(speak).toHaveBeenCalledWith("Hi");
    expect(setVoice).toHaveBeenCalledWith("Yelda");
    controller.dispose();
  });

  it("reports and stops the message being read aloud", () => {
    const service = TestBed.inject(ChativaService);
    readAloudStore.setState({ messageId: "m6" });
    expect(service.readAloudMessageId).toBe("m6");
    service.voice.stopReadAloud();
    expect(service.readAloudMessageId).toBeNull();
  });
});
