/**
 * ChativaContext — a curated facade over internal stores,
 * injected into connectors so event handlers can interact
 * with the chat UI without importing stores directly.
 */

import type { StoredMessage } from "./stores/MessageStore";
import type { ConnectorStatus, TypingOptions } from "./stores/ChatStore";
import type { ThemeConfig, DeepPartial } from "../domain/value-objects/Theme";
import type { EventBusEventName, EventBusPayloadMap } from "./EventBus";
import type {
  VoiceBannerTone,
  VoiceCard,
  VoiceCharacter,
  VoiceChoice,
  VoiceModeState,
  VoiceProgress,
} from "../domain/entities/Voice";
import type { VoiceClearTarget } from "./voice/voiceTools";

export interface ChativaContext {
  /** Message operations. */
  messages: {
    add(msg: StoredMessage): void;
    update(id: string, patch: Partial<StoredMessage>): void;
    remove(id: string): void;
    clear(): void;
    getAll(): StoredMessage[];
  };

  /** Chat UI state operations. */
  chat: {
    open(): void;
    close(): void;
    toggle(): void;
    setTyping(v: boolean, opts?: TypingOptions): void;
    setFullscreen(v: boolean): void;
    getStatus(): ConnectorStatus;
    isOpened(): boolean;
  };

  /** Theme operations. */
  theme: {
    get(): ThemeConfig;
    set(overrides: DeepPartial<ThemeConfig>): void;
  };

  /**
   * Voice mode. Lets a connector (or host code holding the context) drive the
   * voice screen directly — the same things the backend can do through the
   * voice tools. Every call is a no-op while voice mode is closed.
   */
  voice: {
    /** Current voice-mode state (phase, character, choices, context data, …). */
    getState(): VoiceModeState;
    isActive(): boolean;
    /** Open voice mode. Resolves false when speech recognition is unavailable. */
    start(): Promise<boolean>;
    end(): Promise<void>;
    /** Merge into the character shown on screen. */
    setCharacter(character: VoiceCharacter): void;
    /** Merge into the free-form context custom screen regions read. */
    setData(patch: Record<string, unknown>): void;
    /** Show choices and (unless `speak` is false) read them aloud. */
    showChoices(choices: VoiceChoice[], prompt?: string, speak?: boolean): void;
    /** Put text on screen in large type. */
    showCaption(text: string): void;
    /** Read text aloud and caption it. */
    speak(text: string): void;
    /** Show a card (order summary, product, …); `null` removes it. */
    showCard(card: VoiceCard | null): void;
    /** Show a registered GenUI component on the voice screen. */
    showComponent(name: string, props?: Record<string, unknown>): void;
    /** Show a step indicator; `null` removes it. */
    setProgress(progress: VoiceProgress | null): void;
    /** Show a status line; `durationMs` > 0 hides it again. */
    showBanner(text: string, tone?: VoiceBannerTone, durationMs?: number): void;
    /** Remove items from the screen (default: all but the character). */
    clear(targets?: VoiceClearTarget[]): void;
    /** Change the recognition / speech language. */
    setLanguage(lang: string): void;
    /** Change the synthesizer voice ("" = default). */
    setVoice(voiceName: string): void;
  };

  /** Application-level event bus. */
  events: {
    on<K extends EventBusEventName>(
      event: K,
      handler: (payload: EventBusPayloadMap[K]) => void,
    ): void;
    off<K extends EventBusEventName>(
      event: K,
      handler: (payload: EventBusPayloadMap[K]) => void,
    ): void;
    emit<K extends EventBusEventName>(
      event: K,
      payload: EventBusPayloadMap[K],
    ): void;
  };
}
