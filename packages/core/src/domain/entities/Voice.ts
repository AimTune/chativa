/**
 * Domain entities for voice messages and voice mode.
 * No external dependencies allowed in this file.
 */

import type { SpeechErrorReason } from "../ports/ISpeech";

/**
 * `data` of a message whose `type` is `"audio"` — a voice message.
 * Outgoing voice messages carry `mimeType` and `durationMs`; the audio itself
 * travels as a `Blob` through `IConnector.sendAudio`. Incoming ones need `url`.
 */
export interface AudioMessageData {
  /** Playable URL (an object URL for the user's own recording). */
  url?: string;
  mimeType?: string;
  durationMs?: number;
  /** Optional transcript shown under the player. */
  transcript?: string;
  /**
   * Optional waveform peaks (0–1, any length) for the player. Without it the
   * player decodes the audio itself, or draws placeholder bars.
   */
  waveform?: number[];
  [key: string]: unknown;
}

/** A choice offered in voice mode — shown as a button and read aloud. */
export interface VoiceChoice {
  label: string;
  /** Text sent when chosen; falls back to `label`. */
  value?: string;
}

/** Who the user is talking to — shown in the voice-mode screen (top end by default). */
export interface VoiceCharacter {
  name?: string;
  /** A second line, e.g. a role or "Listening in English". */
  subtitle?: string;
  /** Avatar image URL. */
  avatar?: string;
}

/**
 * Where a voice-mode turn is:
 * - `idle`       — not listening (muted, or waiting for a tap)
 * - `listening`  — the microphone is open
 * - `processing` — the user's words were sent; waiting for the reply
 * - `speaking`   — the assistant's reply is being read aloud
 */
export type VoicePhase = "idle" | "listening" | "processing" | "speaking";

/** A card shown on the voice-mode screen (`voice_show_card`): an order summary, a product, a place. */
export interface VoiceCard {
  title?: string;
  subtitle?: string;
  /** Image URL. */
  image?: string;
  /** Alt text for `image`; empty means decorative. */
  imageAlt?: string;
  /** A short paragraph. */
  body?: string;
  /** Label/value rows (e.g. "Total" → "$12.50"). */
  fields?: VoiceCardField[];
}

export interface VoiceCardField {
  label: string;
  value: string;
}

/**
 * A Generative UI component shown on the voice-mode screen
 * (`voice_show_component`) — a form, a date picker, a chart. Resolved through
 * `VoiceScreenRegistry.resolveComponent` (`@chativa/genui` plugs in its registry).
 */
export interface VoiceComponent {
  /** Registered component name. */
  name: string;
  props: Record<string, unknown>;
}

/** Step indicator for multi-step flows (`voice_set_progress`). */
export interface VoiceProgress {
  /** 1-based current step. */
  step: number;
  total: number;
  /** What the current step is about, e.g. "Delivery address". */
  label?: string;
}

export type VoiceBannerTone = "info" | "success" | "warning" | "error";

/** A status line across the top of the voice screen (`voice_show_banner`, hand-off). */
export interface VoiceBanner {
  text: string;
  tone: VoiceBannerTone;
}

/**
 * How the microphone opens in voice mode:
 * - `auto` — it re-opens after every reply (hands-free)
 * - `push` — push-to-talk: hold the orb or the Space key while speaking
 */
export type VoiceListenMode = "auto" | "push";

/** Everything the voice-mode screen shows. Lives in `voiceStore`. */
export interface VoiceModeState {
  active: boolean;
  phase: VoicePhase;
  /** The microphone stays closed until unmuted. */
  muted: boolean;
  /** What the user is saying (interim) or last said (final). */
  transcript: string;
  /** What the assistant is saying, or text a tool put on screen. */
  caption: string;
  /** Choices on screen; also read aloud. Empty when there is nothing to choose. */
  choices: VoiceChoice[];
  /** Optional question above the choices. */
  choicesPrompt: string;
  /** Overrides `theme.voice.character` field by field. */
  character: VoiceCharacter;
  /**
   * Free-form context for custom screens — set by the host, the connector, or
   * the backend through the `voice_set_context` tool.
   */
  data: Record<string, unknown>;
  /** The last speech error, cleared when listening resumes. */
  error: SpeechErrorReason | null;
  /** Card on screen (`voice_show_card`), or `null`. */
  card: VoiceCard | null;
  /** GenUI component on screen (`voice_show_component`), or `null`. */
  component: VoiceComponent | null;
  /** Step indicator (`voice_set_progress`), or `null`. */
  progress: VoiceProgress | null;
  /** Status banner (`voice_show_banner`, hand-off), or `null`. */
  banner: VoiceBanner | null;
  /** Language the user picked in the voice settings; empty = `theme.voice.lang` / UI locale. */
  lang: string;
  /** Voice the user picked in the voice settings; empty = `theme.voice.voiceName`. */
  voiceName: string;
}

/**
 * A tool the client offers to the backend — a name, a description written for
 * the model, and a JSON Schema for its arguments. Connectors map it to their
 * own wire format (mekik client tools, AG-UI tools, a Direct Line event, …).
 */
export interface ClientToolDefinition {
  name: string;
  description: string;
  /** JSON Schema for the tool's arguments. */
  parameters: Record<string, unknown>;
}

/**
 * Handed to `IConnector.startVoiceSession` when the user enters voice mode.
 * The connector forwards `tools` to its backend and calls `invokeTool` when the
 * backend asks for one.
 */
export interface VoiceSession {
  /** BCP-47 language the user speaks. */
  readonly lang: string;
  /**
   * The voice-mode accessibility tools (show choices, captions, character, …).
   * Empty when `theme.voice.sendTools` is `false`.
   */
  readonly tools: readonly ClientToolDefinition[];
  /**
   * Run one of `tools`. Resolves with a JSON-serialisable result; rejects for
   * an unknown tool or invalid arguments.
   */
  invokeTool(name: string, args?: Record<string, unknown>): Promise<unknown>;
}
