import { describe, it, expect, beforeEach } from "vitest";
import { SpeechRegistry } from "../../registries/SpeechRegistry";
import { VoiceScreenRegistry } from "../../registries/VoiceScreenRegistry";
import voiceStore from "../../stores/VoiceStore";
import { parseToolChoices, optionalString, VOICE_TOOL_DEFINITIONS, VOICE_TOOL } from "../voiceTools";
import { DEFAULT_THEME, mergeTheme } from "../../../domain/value-objects/Theme";
import type { IAudioRecorder, ISpeechRecognizer, ISpeechSynthesizer } from "../../../domain/ports/ISpeech";

const recognizer = (name: string, supported = true): ISpeechRecognizer => ({
  name,
  isSupported: () => supported,
  start() {},
  stop() {},
  abort() {},
  onResult() {},
  onError() {},
  onEnd() {},
});
const synthesizer = (name: string, supported = true): ISpeechSynthesizer => ({
  name,
  isSupported: () => supported,
  speak: async () => {},
  cancel() {},
});
const recorder = (name: string, supported = true): IAudioRecorder => ({
  name,
  isSupported: () => supported,
  start: async () => {},
  stop: async () => ({ blob: new Blob(), mimeType: "audio/webm", durationMs: 1 }),
  cancel() {},
});

describe("SpeechRegistry", () => {
  beforeEach(() => SpeechRegistry.clear());

  it("is empty after clear()", () => {
    expect(SpeechRegistry.getRecognizer()).toBeNull();
    expect(SpeechRegistry.getSynthesizer()).toBeNull();
    expect(SpeechRegistry.getRecorder()).toBeNull();
    expect(SpeechRegistry.canRecognize()).toBe(false);
    expect(SpeechRegistry.canSynthesize()).toBe(false);
    expect(SpeechRegistry.canRecord()).toBe(false);
  });

  it("defaults fill empty slots and can be replaced by later defaults", () => {
    SpeechRegistry.setDefaults({ recognizer: recognizer("d1"), synthesizer: synthesizer("d1"), recorder: recorder("d1") });
    SpeechRegistry.setDefaults({ recognizer: recognizer("d2"), synthesizer: synthesizer("d2"), recorder: recorder("d2") });
    expect(SpeechRegistry.getRecognizer()?.name).toBe("d2");
    expect(SpeechRegistry.getSynthesizer()?.name).toBe("d2");
    expect(SpeechRegistry.getRecorder()?.name).toBe("d2");
  });

  it("host-set providers win over defaults", () => {
    SpeechRegistry.setRecognizer(recognizer("host"));
    SpeechRegistry.setSynthesizer(synthesizer("host"));
    SpeechRegistry.setRecorder(recorder("host"));
    SpeechRegistry.setDefaults({ recognizer: recognizer("d"), synthesizer: synthesizer("d"), recorder: recorder("d") });
    expect(SpeechRegistry.getRecognizer()?.name).toBe("host");
    expect(SpeechRegistry.getSynthesizer()?.name).toBe("host");
    expect(SpeechRegistry.getRecorder()?.name).toBe("host");
  });

  it("can* reflects platform support", () => {
    SpeechRegistry.setDefaults({ recognizer: recognizer("r", false), synthesizer: synthesizer("s"), recorder: recorder("m", false) });
    expect(SpeechRegistry.canRecognize()).toBe(false);
    expect(SpeechRegistry.canSynthesize()).toBe(true);
    expect(SpeechRegistry.canRecord()).toBe(false);
  });
});

describe("VoiceScreenRegistry", () => {
  beforeEach(() => VoiceScreenRegistry.clear());

  it("registers, reads and removes region renderers", () => {
    const r = () => "x";
    VoiceScreenRegistry.register("top-end", r);
    expect(VoiceScreenRegistry.has("top-end")).toBe(true);
    expect(VoiceScreenRegistry.get("top-end")).toBe(r);
    VoiceScreenRegistry.unregister("top-end");
    expect(VoiceScreenRegistry.get("top-end")).toBeUndefined();
  });
});

describe("voiceStore", () => {
  beforeEach(() => voiceStore.getState().reset());

  it("merges character and data, and resets", () => {
    const s = voiceStore.getState();
    s.setCharacter({ name: "Ava" });
    s.setCharacter({ subtitle: "Helper" });
    s.setData({ a: 1 });
    s.setData({ b: 2 });
    s.setChoices([{ label: "A" }], "Pick");
    expect(voiceStore.getState().character).toEqual({ name: "Ava", subtitle: "Helper" });
    expect(voiceStore.getState().data).toEqual({ a: 1, b: 2 });
    expect(voiceStore.getState().choicesPrompt).toBe("Pick");
    s.setChoices([{ label: "B" }]);
    expect(voiceStore.getState().choicesPrompt).toBe("");
    s.clearChoices();
    expect(voiceStore.getState().choices).toEqual([]);
    s.reset();
    expect(voiceStore.getState().character).toEqual({});
    expect(voiceStore.getState().active).toBe(false);
  });
});

describe("voice tool helpers", () => {
  it("every definition has a schema and a known name", () => {
    const names = Object.values(VOICE_TOOL);
    for (const def of VOICE_TOOL_DEFINITIONS) {
      expect(names).toContain(def.name);
      expect(def.description.length).toBeGreaterThan(10);
      expect(def.parameters.type).toBe("object");
    }
    expect(VOICE_TOOL_DEFINITIONS).toHaveLength(names.length);
  });

  it("parseToolChoices accepts strings and objects, caps at 8", () => {
    expect(parseToolChoices(["A", { label: "B", value: "b" }, { label: "C", value: "" }])).toEqual([
      { label: "A" },
      { label: "B", value: "b" },
      { label: "C" },
    ]);
    expect(parseToolChoices(Array.from({ length: 12 }, (_, i) => `c${i}`))).toHaveLength(8);
  });

  it("parseToolChoices rejects bad input", () => {
    expect(() => parseToolChoices([])).toThrow(/non-empty/);
    expect(() => parseToolChoices("x")).toThrow(/non-empty/);
    expect(() => parseToolChoices([{ value: "x" }])).toThrow(/choices\[0\]/);
  });

  it("optionalString only returns strings", () => {
    expect(optionalString({ a: "x", b: 1 }, "a")).toBe("x");
    expect(optionalString({ a: "x", b: 1 }, "b")).toBeUndefined();
  });
});

describe("mergeTheme — voice", () => {
  it("deep-merges voice and its character", () => {
    const a = mergeTheme(DEFAULT_THEME, { voice: { rate: 1.2, character: { name: "Ava" } } });
    const b = mergeTheme(a, { voice: { mode: false, character: { subtitle: "Helper" } } });
    expect(b.voice).toEqual({ rate: 1.2, mode: false, character: { name: "Ava", subtitle: "Helper" } });
  });

  it("keeps voice undefined when neither side sets it", () => {
    expect(mergeTheme(DEFAULT_THEME, {}).voice).toBeUndefined();
    expect(mergeTheme(DEFAULT_THEME, { voice: { lang: "tr" } }).voice).toEqual({ lang: "tr" });
  });
});
