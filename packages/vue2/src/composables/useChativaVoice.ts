import { computed, onBeforeUnmount, onMounted, shallowRef, type ComputedRef } from "vue";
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
  /** The whole voice-mode state (phase, transcript, caption, choices, …). */
  state: ComputedRef<VoiceModeState>;
  /** True while voice mode is open. */
  active: ComputedRef<boolean>;
  /** `"idle"`, `"listening"`, `"processing"` or `"speaking"`. */
  phase: ComputedRef<VoicePhase>;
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
 * Reactive voice-mode state plus the actions that drive it. Must be called
 * from `setup()` (Vue 2.7 composition API). Like `useChativaEvent`, the store
 * subscriptions are made in `onMounted` — which never runs during server
 * rendering — and removed in `onBeforeUnmount`.
 *
 * @example
 * ```ts
 * setup() {
 *   const voice = useChativaVoice();
 *   return { voice };
 * }
 * ```
 */
export function useChativaVoice(): UseChativaVoiceReturn {
  const state = shallowRef<VoiceModeState>(voiceStore.getState());
  const readAloudId = shallowRef<string | null>(readAloudStore.getState().messageId);
  const unsubscribers: Array<() => void> = [];

  onMounted(() => {
    // Catch up with anything that changed between setup() and mount.
    state.value = voiceStore.getState();
    readAloudId.value = readAloudStore.getState().messageId;
    unsubscribers.push(
      voiceStore.subscribe((next) => {
        state.value = next;
      }),
      readAloudStore.subscribe((next) => {
        readAloudId.value = next.messageId;
      }),
    );
  });
  onBeforeUnmount(() => unsubscribers.splice(0).forEach((off) => off()));

  return {
    ...voiceActions(),
    state: computed(() => state.value),
    active: computed(() => state.value.active),
    phase: computed(() => state.value.phase),
    readAloudMessageId: computed(() => readAloudId.value),
  };
}
