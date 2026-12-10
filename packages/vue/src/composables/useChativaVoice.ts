import { computed, type ComputedRef } from "vue";
import {
  createChativaContext,
  readAloudStore,
  stopReadAloud,
  voiceStore,
  type ChativaContext,
  type VoiceChoice,
  type VoiceModeState,
  type VoicePhase,
} from "@chativa/core";
import { useStoreRef } from "../internal/storeRef";

/**
 * Voice-mode actions — the `ChativaContext.voice` facade from `@chativa/core`
 * (minus its state getters, which the composable replaces with refs), plus
 * `stopReadAloud()`. They act on the widget that is currently mounted; the
 * screen-changing calls (`speak`, `showChoices`, `setCharacter`, …) are no-ops
 * while voice mode is closed, and `start()` resolves `false` when no widget is
 * mounted or speech recognition is unavailable.
 */
export type ChativaVoiceActions = Omit<ChativaContext["voice"], "getState" | "isActive"> & {
  /** Stop the message currently being read aloud (no-op when none is). */
  stopReadAloud(): void;
};

/** Return value of {@link useChativaVoice}. */
export interface UseChativaVoiceReturn extends ChativaVoiceActions {
  /** The whole voice-mode state, replaced on every store update. */
  state: ComputedRef<VoiceModeState>;
  /** True while voice mode is open. */
  active: ComputedRef<boolean>;
  /** `"idle"`, `"listening"`, `"processing"` or `"speaking"`. */
  phase: ComputedRef<VoicePhase>;
  muted: ComputedRef<boolean>;
  /** What the user is saying (interim) or last said (final). */
  transcript: ComputedRef<string>;
  /** What the assistant is saying, or text put on screen. */
  caption: ComputedRef<string>;
  /** Choices on screen. */
  choices: ComputedRef<VoiceChoice[]>;
  /** Id of the chat message being read aloud, or `null`. */
  readAloudMessageId: ComputedRef<string | null>;
}

let actions: ChativaVoiceActions | null = null;

/** Built once, on first use — the facade resolves the live voice controller per call. */
function voiceActions(): ChativaVoiceActions {
  if (!actions) {
    const { getState, isActive, ...facade } = createChativaContext().voice;
    actions = { ...facade, stopReadAloud };
  }
  return actions;
}

/**
 * Reactive voice-mode state (`voiceStore`) plus the actions that drive it.
 * Works anywhere in the app, not only beneath a widget. Call it from
 * `setup()` (or inside an `effectScope()`): the store subscriptions are
 * released when that scope is disposed. During server rendering it returns
 * the initial, inactive state and never subscribes.
 *
 * @example
 * ```ts
 * const { active, phase, start, end } = useChativaVoice();
 * ```
 */
export function useChativaVoice(): UseChativaVoiceReturn {
  const state = useStoreRef(voiceStore);
  const readAloud = useStoreRef(readAloudStore);
  const pick = <K extends keyof VoiceModeState>(key: K) =>
    computed<VoiceModeState[K]>(() => state.value[key]);

  return {
    ...voiceActions(),
    state,
    active: pick("active"),
    phase: pick("phase"),
    muted: pick("muted"),
    transcript: pick("transcript"),
    caption: pick("caption"),
    choices: pick("choices"),
    readAloudMessageId: computed(() => readAloud.value.messageId),
  };
}
