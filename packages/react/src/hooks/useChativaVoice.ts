"use client";

import { useSyncExternalStore } from "react";
import {
  createChativaContext,
  readAloudStore,
  stopReadAloud,
  voiceStore,
  type ChativaContext,
  type VoiceModeState,
  type VoicePhase,
} from "@chativa/core";

/**
 * Voice-mode actions — the `ChativaContext.voice` facade from `@chativa/core`
 * (minus its state getters, which the hook replaces with reactive values),
 * plus `stopReadAloud()`. They act on the widget that is currently mounted;
 * the screen-changing calls (`speak`, `showChoices`, `setCharacter`, …) are
 * no-ops while voice mode is closed, and `start()` resolves `false` when no
 * widget is mounted or speech recognition is unavailable.
 */
export type ChativaVoiceActions = Omit<ChativaContext["voice"], "getState" | "isActive"> & {
  /** Stop the message currently being read aloud (no-op when none is). */
  stopReadAloud(): void;
};

/** Return value of {@link useChativaVoice}. */
export interface UseChativaVoiceReturn extends ChativaVoiceActions {
  /** The whole voice-mode state (phase, transcript, caption, choices, character, card, …). */
  state: VoiceModeState;
  /** True while voice mode is open. */
  active: boolean;
  /** `"idle"`, `"listening"`, `"processing"` or `"speaking"`. */
  phase: VoicePhase;
  /** Id of the chat message being read aloud, or `null`. */
  readAloudMessageId: string | null;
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

const getVoiceState = () => voiceStore.getState();
const getReadAloudId = () => readAloudStore.getState().messageId;

/**
 * Reactive voice-mode state plus the actions that drive it. Works anywhere in
 * the app (the voice store is shared by every widget on the page), not only
 * beneath `<ChatIva>`. During server rendering it returns the initial,
 * inactive state.
 *
 * @example
 * ```tsx
 * const voice = useChativaVoice();
 * return voice.active
 *   ? <button onClick={() => void voice.end()}>Stop ({voice.phase})</button>
 *   : <button onClick={() => void voice.start()}>Talk</button>;
 * ```
 */
export function useChativaVoice(): UseChativaVoiceReturn {
  const state = useSyncExternalStore(voiceStore.subscribe, getVoiceState, getVoiceState);
  const readAloudMessageId = useSyncExternalStore(
    readAloudStore.subscribe,
    getReadAloudId,
    getReadAloudId,
  );
  return {
    ...voiceActions(),
    state,
    active: state.active,
    phase: state.phase,
    readAloudMessageId,
  };
}
