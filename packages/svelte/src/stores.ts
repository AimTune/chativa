import { readable, type Readable } from "svelte/store";
import {
  chatStore,
  createChativaContext,
  messageStore,
  readAloudStore,
  stopReadAloud,
  voiceStore,
  type ChatStoreState,
  type ChativaContext,
  type MessageStoreState,
  type StoredMessage,
  type VoiceModeState,
} from "@chativa/core";
import { isBrowser } from "./internal/env.js";

/** The subset of a zustand vanilla store (`StoreApi`) that {@link toReadable} needs. */
export interface ZustandLikeStore<S> {
  getState(): S;
  subscribe(listener: (state: S, previousState: S) => void): () => void;
}

/**
 * Mirror a zustand vanilla store from `@chativa/core` (`chatStore`,
 * `messageStore`, `conversationStore`, …) as a Svelte readable store,
 * optionally narrowed by `select`.
 *
 * - The zustand subscription only exists while the readable has at least
 *   one subscriber (Svelte's `$store` auto-subscription handles this).
 * - Subscribers are only notified when the selected value actually changes
 *   (`Object.is`), so selecting a slice does not re-run on unrelated updates.
 * - On the server it yields the current snapshot once and never subscribes,
 *   so SSR renders the default state without leaking listeners.
 *
 * @example
 * ```ts
 * import { conversationStore } from "@chativa/core";
 * import { toReadable } from "@chativa/svelte";
 *
 * export const conversations = toReadable(conversationStore, (s) => s.conversations);
 * ```
 */
export function toReadable<S>(store: ZustandLikeStore<S>): Readable<S>;
export function toReadable<S, T>(store: ZustandLikeStore<S>, select: (state: S) => T): Readable<T>;
export function toReadable<S, T>(
  store: ZustandLikeStore<S>,
  select: (state: S) => T = (state) => state as unknown as T,
): Readable<T> {
  return readable<T>(select(store.getState()), (set) => {
    let current = select(store.getState());
    set(current);
    if (!isBrowser()) return;
    return store.subscribe((state) => {
      const next = select(state);
      if (Object.is(next, current)) return;
      current = next;
      set(next);
    });
  });
}

/**
 * The full `chatStore` state (open/fullscreen flags, connector status,
 * typing, unread count, theme, …) as a Svelte store — read it as `$chatState`.
 * Call actions on `chatStore` itself (e.g. `chatStore.getState().open()`).
 */
export const chatState: Readable<ChatStoreState> = toReadable(chatStore);

/** The full `messageStore` state (`messages`, `version`, actions) as a Svelte store. */
export const messageState: Readable<MessageStoreState> = toReadable(messageStore);

/** Just the rendered message list from `messageStore` — read it as `$messages`. */
export const messages: Readable<StoredMessage[]> = toReadable(messageStore, (s) => s.messages);

/**
 * Voice-mode actions — the `ChativaContext.voice` facade from `@chativa/core`
 * (minus its state getters: subscribe to {@link chativaVoice} instead), plus
 * `stopReadAloud()`. They act on the widget that is currently mounted; the
 * screen-changing calls (`speak`, `showChoices`, `setCharacter`, …) are no-ops
 * while voice mode is closed, and `start()` resolves `false` when no widget is
 * mounted or speech recognition is unavailable.
 */
export type ChativaVoiceActions = Omit<ChativaContext["voice"], "getState" | "isActive"> & {
  /** Stop the message currently being read aloud (no-op when none is). */
  stopReadAloud(): void;
};

/** {@link chativaVoice}: a readable of the voice-mode state that also carries the voice actions. */
export type ChativaVoiceStore = Readable<VoiceModeState> & ChativaVoiceActions;

// Plain object construction — no browser globals are touched at import time.
const { getState: _getState, isActive: _isActive, ...voiceFacade } = createChativaContext().voice;

/**
 * Voice mode as a Svelte store: read the state as `$chativaVoice` (`active`,
 * `phase`, `transcript`, `caption`, `choices`, `character`, `card`, …) and call
 * the actions on the store itself. On the server it yields the initial,
 * inactive state.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import { chativaVoice } from "@chativa/svelte";
 * </script>
 *
 * {#if $chativaVoice.active}
 *   <button onclick={() => chativaVoice.end()}>Stop ({$chativaVoice.phase})</button>
 * {:else}
 *   <button onclick={() => chativaVoice.start()}>Talk</button>
 * {/if}
 * ```
 */
export const chativaVoice: ChativaVoiceStore = {
  subscribe: toReadable<VoiceModeState>(voiceStore).subscribe,
  ...voiceFacade,
  stopReadAloud,
};

/** Id of the chat message being read aloud, or `null` — read it as `$readAloudMessageId`. */
export const readAloudMessageId: Readable<string | null> = toReadable(readAloudStore, (s) => s.messageId);
