import type { Snippet } from "svelte";
import type {
  ConnectorStatus,
  DeepPartial,
  EventBusPayloadMap,
  IConnector,
  IExtension,
  IncomingMessage,
  OutgoingMessage,
  SurveyPayload,
  ThemeConfig,
  VoiceConfig,
} from "@chativa/core";

export interface ChativaProviderProps {
  /** Connector name (already registered elsewhere) or an `IConnector` instance to auto-register and activate as the default. */
  connector?: string | IConnector;
  /** Extensions to install once, before any child widget mounts. */
  extensions?: IExtension[];
  /** Theme overrides, deep-merged over the default theme. Reactive — updates (including deep `$state` mutations) re-apply. */
  theme?: DeepPartial<ThemeConfig>;
  /**
   * Voice settings (microphone button, voice mode, read-aloud, speech
   * language, …) — shorthand for `theme.voice`, merged over it. Reactive.
   */
  voice?: VoiceConfig;
  /** Initial locale override (e.g. `"tr"`, `"en"`), skipping browser detection. */
  locale?: string;
  /** Flat i18n translation overrides, applied to every registered language — see `ChativaSettings.i18n` in `@chativa/core` for the full per-language format. */
  i18n?: Record<string, unknown>;
  children?: Snippet;
}

export interface ChatIvaProps {
  /** Connector name (already registered elsewhere) or an `IConnector` instance to auto-register and use. Defaults to whatever `<ChativaProvider>` (or `window.chativaSettings`) has activated. */
  connector?: string | IConnector;
  /**
   * Start in fullscreen and hide the fullscreen toggle. Equivalent to the
   * `fullscreen-only` HTML attribute on `<chat-iva>`.
   */
  fullscreenOnly?: boolean;
  class?: string;
  style?: string;
  children?: Snippet;
  /** The underlying `<chat-iva>` element once it has mounted (`bind:element`). */
  element?: HTMLElement | null;
  /** A bot/connector message was delivered. */
  onmessage?: (message: IncomingMessage) => void;
  /** The user sent a message. */
  onmessagesent?: (message: OutgoingMessage) => void;
  /** The connector transitioned to `"connected"`. */
  onconnect?: () => void;
  /** The connector transitioned to `"disconnected"` or `"error"`. */
  ondisconnect?: (payload: { status: ConnectorStatus }) => void;
  /** The end-of-conversation survey was submitted. */
  onsurveysubmit?: (payload: SurveyPayload) => void;
  /** The chat panel opened. */
  onwidgetopen?: () => void;
  /** The chat panel closed. */
  onwidgetclose?: () => void;
  /** Voice mode opened (`voice_mode_started`). */
  onvoicemodestart?: (payload: EventBusPayloadMap["voice_mode_started"]) => void;
  /** Voice mode closed — by the user, a backend tool, an error or teardown (`voice_mode_ended`). */
  onvoicemodeend?: (payload: EventBusPayloadMap["voice_mode_ended"]) => void;
  /** The user recorded and sent a voice message (`voice_message_sent`). */
  onvoicemessagesent?: (payload: EventBusPayloadMap["voice_message_sent"]) => void;
  /** The user finished an utterance in voice mode — the final transcript (`voice_transcript`). */
  onvoicetranscript?: (payload: EventBusPayloadMap["voice_transcript"]) => void;
  /** The user picked a voice-mode choice, by voice or by tap (`voice_choice_selected`). */
  onvoicechoiceselect?: (payload: EventBusPayloadMap["voice_choice_selected"]) => void;
  /** The backend invoked a voice-mode tool (`voice_tool_invoked`). */
  onvoicetoolinvoke?: (payload: EventBusPayloadMap["voice_tool_invoked"]) => void;
  /** Recording, recognition or speech failed (`voice_error`). */
  onvoiceerror?: (payload: EventBusPayloadMap["voice_error"]) => void;
  /** The backend handed the voice conversation to a person (`voice_handoff`). */
  onvoicehandoff?: (payload: EventBusPayloadMap["voice_handoff"]) => void;
  /** A chat message started being read aloud (`voice_read_aloud_started`). */
  onreadaloudstart?: (payload: EventBusPayloadMap["voice_read_aloud_started"]) => void;
  /** Reading a chat message aloud finished or was stopped (`voice_read_aloud_ended`). */
  onreadaloudend?: (payload: EventBusPayloadMap["voice_read_aloud_ended"]) => void;
}

export interface ChatBotButtonProps {
  class?: string;
  style?: string;
  /** Custom launcher content — rendered into the default slot. Omit for the built-in gradient circle + animated icons. */
  children?: Snippet;
  /** The underlying `<chat-bot-button>` element once it has mounted (`bind:element`). */
  element?: HTMLElement | null;
}

export interface GenUIMessageProps {
  /** The streaming GenUI message payload (`GenUIStreamState`), as delivered by `onGenUIChunk`/stored on the message. */
  messageData?: Record<string, unknown>;
  sender?: "user" | "bot";
  messageId?: string;
  timestamp?: number;
  hideAvatar?: boolean;
  status?: string;
  /** Show developer diagnostics (e.g. the unknown-component fallback). Off by default. */
  debug?: boolean;
  class?: string;
  style?: string;
  /** The underlying `<genui-message>` element once it has mounted (`bind:element`). */
  element?: HTMLElement | null;
}
