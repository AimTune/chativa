/**
 * EventBus — typed application event bus for analytics and observability hooks.
 *
 * @example Consumer (analytics, logging):
 * ```ts
 * import { EventBus } from "@chativa/core";
 *
 * EventBus.on("message_sent", (msg) => analytics.track("message_sent", msg));
 * EventBus.on("widget_opened", () => analytics.page("chat_opened"));
 * ```
 *
 * @example Internal emitter (ChatEngine, ChatStore):
 * ```ts
 * EventBus.emit("message_received", incomingMessage);
 * ```
 */
import type { OutgoingMessage, IncomingMessage } from "../domain/entities/Message";
import type { ToolCall } from "../domain/entities/ToolCall";
import type { ConnectorStatus } from "./stores/ChatStore";
import type { SurveyPayload } from "../domain/ports/IConnector";
import type { GenUIComponentDefinition } from "../domain/entities/GenUI";
import type { SpeechErrorReason } from "../domain/ports/ISpeech";

// ── Event payload map ──────────────────────────────────────────────────────────

export interface EventBusPayloadMap {
  /** Widget panel opened (chat-iva visible). */
  widget_opened: undefined;
  /** Widget panel closed. */
  widget_closed: undefined;
  /** User sent a message. */
  message_sent: OutgoingMessage;
  /** Bot/connector delivered a message. */
  message_received: IncomingMessage;
  /** User uploaded a file. */
  file_uploaded: { name: string; size: number };
  /** Connector connection state changed. */
  connector_status_changed: { status: ConnectorStatus };
  /** GenUI stream started (first chunk received). */
  genui_stream_started: { streamId: string };
  /** GenUI stream completed. */
  genui_stream_completed: { streamId: string };
  /** History page loaded. */
  history_loaded: { count: number };
  /** Search query updated (empty string = search cleared). */
  search_query_changed: { query: string };
  /** User submitted an end-of-conversation survey. */
  survey_submitted: SurveyPayload;
  /** The server announced GenUI components and they were registered. */
  genui_components_registered: { definitions: GenUIComponentDefinition[] };
  /** A connector tool call started or changed state (upsert by `id`). */
  tool_call_updated: ToolCall;
  /** The user copied a message, or a code block inside one. */
  message_copied: { messageId: string; format: "text" | "markdown" | "code" };
  /**
   * The latest bot reply was regenerated. `mode` is `"native"` when the
   * connector's `regenerate()` ran, `"fallback"` when the user's message was
   * re-sent as a new turn.
   */
  message_regenerated: { messageId: string; mode: "native" | "fallback" };
  /** The user copied a tool call's parameters, result or error from its card. */
  tool_call_copied: { toolCallId: string; part: "params" | "result" | "error" };
  /** The latest user message was edited and re-sent (see `message_regenerated` for `mode`). */
  message_edited: { messageId: string; text: string; mode: "native" | "fallback" };
  /** The user recorded and sent a voice message. */
  voice_message_sent: { messageId: string; durationMs: number; mimeType: string };
  /** Voice mode opened. */
  voice_mode_started: { lang: string };
  /** Voice mode closed — by the user, a backend tool, an error, or engine teardown. */
  voice_mode_ended: { reason: "user" | "tool" | "error" | "destroyed" };
  /** The user finished an utterance in voice mode (final transcript). */
  voice_transcript: { text: string };
  /** The user picked a voice-mode choice, by voice or by tap. */
  voice_choice_selected: { label: string; value: string };
  /** The backend invoked a voice-mode tool. */
  voice_tool_invoked: { name: string; args: Record<string, unknown> };
  /** The microphone was muted or unmuted in voice mode. */
  voice_mute_changed: { muted: boolean };
  /** Dictation (speech-to-text into the input) started. */
  voice_dictation_started: undefined;
  /** Dictation ended; `text` is what was typed into the input. */
  voice_dictation_ended: { text: string };
  /** Recording, recognition or synthesis failed. `source` says which. */
  voice_error: { reason: SpeechErrorReason; source?: "recording" | "recognition" | "synthesis" };
  /** The server sent a transcript for a voice message (`IConnector.onAudioTranscript`). */
  voice_message_transcribed: { messageId: string; transcript: string };
  /** Voice mode started reading text aloud. */
  voice_speech_started: { text: string };
  /** Voice mode finished (or stopped) reading aloud. */
  voice_speech_ended: { interrupted: boolean };
  /** The user cut the assistant off — by tapping, or by talking over it (`bargeIn`). */
  voice_interrupted: { by: "user" | "voice" };
  /** A yes/no question (`voice_confirm`) was answered; `confirmed` is `null` when the answer was neither. */
  voice_confirmed: { confirmed: boolean | null; answer: string };
  /** The backend handed the conversation to a person (`voice_handoff`). */
  voice_handoff: { reason?: string };
  /** The user changed the voice-mode language or voice. */
  voice_settings_changed: { lang: string; voiceName: string };
  /** A GenUI component on the voice screen fired an event. */
  voice_component_event: { component: string; eventType: string; payload: unknown };
  /** "Read aloud" started on a message in the text chat. */
  voice_read_aloud_started: { messageId: string };
  /** "Read aloud" finished or was stopped. */
  voice_read_aloud_ended: { messageId: string };
}

export type EventBusEventName = keyof EventBusPayloadMap;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyHandler = (payload: any) => void;

const _listeners = new Map<EventBusEventName, Set<AnyHandler>>();

export const EventBus = {
  on<K extends EventBusEventName>(
    event: K,
    handler: (payload: EventBusPayloadMap[K]) => void
  ): void {
    if (!_listeners.has(event)) {
      _listeners.set(event, new Set());
    }
    _listeners.get(event)!.add(handler as AnyHandler);
  },

  off<K extends EventBusEventName>(
    event: K,
    handler: (payload: EventBusPayloadMap[K]) => void
  ): void {
    _listeners.get(event)?.delete(handler as AnyHandler);
  },

  emit<K extends EventBusEventName>(
    event: K,
    payload: EventBusPayloadMap[K]
  ): void {
    _listeners.get(event)?.forEach((h) => h(payload));
  },

  /** Remove all listeners — use in tests only. */
  clear(): void {
    _listeners.clear();
  },
} as const;
