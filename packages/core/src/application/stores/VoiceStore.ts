import { createStore } from "zustand/vanilla";
import type {
  VoiceBanner,
  VoiceCard,
  VoiceComponent,
  VoiceProgress,
  VoiceCharacter,
  VoiceChoice,
  VoiceModeState,
  VoicePhase,
} from "../../domain/entities/Voice";
import type { SpeechErrorReason } from "../../domain/ports/ISpeech";

export interface VoiceStoreState extends VoiceModeState {
  setActive(active: boolean): void;
  setPhase(phase: VoicePhase): void;
  setMuted(muted: boolean): void;
  setTranscript(text: string): void;
  setCaption(text: string): void;
  setChoices(choices: VoiceChoice[], prompt?: string): void;
  clearChoices(): void;
  /** Merge into the character (field by field). */
  setCharacter(character: VoiceCharacter): void;
  /** Merge into the free-form context data. */
  setData(patch: Record<string, unknown>): void;
  setError(error: SpeechErrorReason | null): void;
  setCard(card: VoiceCard | null): void;
  setComponent(component: VoiceComponent | null): void;
  setProgress(progress: VoiceProgress | null): void;
  setBanner(banner: VoiceBanner | null): void;
  /** The language picked in the voice settings ("" = default). */
  setLang(lang: string): void;
  /** The voice picked in the voice settings ("" = default). */
  setVoiceName(voiceName: string): void;
  /** Back to the initial, inactive state. */
  reset(): void;
}

const INITIAL: VoiceModeState = {
  active: false,
  phase: "idle",
  muted: false,
  transcript: "",
  caption: "",
  choices: [],
  choicesPrompt: "",
  character: {},
  data: {},
  error: null,
  card: null,
  component: null,
  progress: null,
  banner: null,
  lang: "",
  voiceName: "",
};

/**
 * Voice-mode state — what the voice screen renders. Written by
 * `VoiceModeController` and by the voice tools; read by `<chativa-voice-mode>`
 * and by custom screen regions (`VoiceScreenRegistry`).
 */
const voiceStore = createStore<VoiceStoreState>((setState) => ({
  ...INITIAL,
  setActive: (active) => setState({ active }),
  setPhase: (phase) => setState({ phase }),
  setMuted: (muted) => setState({ muted }),
  setTranscript: (transcript) => setState({ transcript }),
  setCaption: (caption) => setState({ caption }),
  setChoices: (choices, prompt) =>
    setState({ choices: choices.map((c) => ({ ...c })), choicesPrompt: prompt ?? "" }),
  clearChoices: () => setState({ choices: [], choicesPrompt: "" }),
  setCharacter: (character) =>
    setState((s) => ({ character: { ...s.character, ...character } })),
  setData: (patch) => setState((s) => ({ data: { ...s.data, ...patch } })),
  setError: (error) => setState({ error }),
  setCard: (card) => setState({ card }),
  setComponent: (component) => setState({ component }),
  setProgress: (progress) => setState({ progress }),
  setBanner: (banner) => setState({ banner }),
  setLang: (lang) => setState({ lang }),
  setVoiceName: (voiceName) => setState({ voiceName }),
  /** Back to the initial state. The picked language and voice survive — they are user preferences. */
  reset: () =>
    setState((s) => ({ ...INITIAL, character: {}, data: {}, choices: [], lang: s.lang, voiceName: s.voiceName })),
}));

export default voiceStore;
