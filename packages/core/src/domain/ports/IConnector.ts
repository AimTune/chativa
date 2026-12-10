/**
 * IConnector — Port definition for all chat backends.
 *
 * Implement this interface to create a plug-and-play connector
 * (WebSocket, SignalR, DirectLine, REST, etc.)
 *
 * No external dependencies allowed in this file.
 */

import type { IncomingMessage, OutgoingMessage, HistoryResult, MessageStatus } from "../entities/Message";
import type {
  GenUIChunkHandler,
  GenUIComponentsHandler,
  GenUIEventOptions,
} from "../entities/GenUI";
import type { ToolCallHandler } from "../entities/ToolCall";
import type { Conversation } from "../entities/Conversation";
import type { VoiceSession } from "../entities/Voice";
import type { ChativaContext } from "../../application/ChativaContext";

export type MessageHandler = (message: IncomingMessage) => void;
export type ConnectHandler = () => void;
export type DisconnectHandler = (reason?: string) => void;
export type TypingHandler = (isTyping: boolean) => void;
export interface ProgressUpdate {
  /** Optional backend-defined stage identifier. Chativa does not interpret it. */
  stage?: string;
  /** Optional localized message supplied by the consuming application. */
  message?: string;
}
export type ProgressHandler = (update: ProgressUpdate | null) => void;
export type FeedbackType = "like" | "dislike";
export type MessageStatusHandler = (messageId: string, status: MessageStatus) => void;

/**
 * Payload for end-of-conversation (or mid-conversation) survey submissions.
 * `kind` distinguishes different surveys that a backend may ask for
 * (e.g. "bot" vs "agent", or a numeric type code used by DirectLine bots).
 */
export interface SurveyPayload {
  rating: number;
  comment?: string;
  kind?: string | number;
}
/** Called when a conversation's metadata changes (e.g. unread count, status, last message). */
export type ConversationHandler = (conversation: Conversation) => void;

/**
 * Message-action capabilities a connector — or the server behind it —
 * announces at runtime through {@link IConnector.onCapabilities}.
 *
 * `false` means "not allowed": the action is hidden even when the connector
 * implements the method (e.g. the server turned it off for this tenant).
 * `true` or an absent key leaves the decision to the connector's static
 * support — a connector without `regenerate()` cannot regenerate natively no
 * matter what the server says.
 */
export interface ConnectorCapabilities {
  /** Regenerate the latest bot reply (`IConnector.regenerate`). */
  regenerate?: boolean;
  /** Edit and re-send the latest user message (`IConnector.editMessage`). */
  editMessage?: boolean;
  /** Record and send voice messages (`IConnector.sendAudio`). */
  voiceMessage?: boolean;
  /**
   * Speech-to-text dictation into the input. Opt-in: the dictation button
   * shows only when a connector announces `dictation: true` (the text is sent
   * as a normal message, so no method is needed).
   */
  dictation?: boolean;
  /**
   * Voice conversation mode. `true` turns it on even for a connector without
   * `startVoiceSession` (the backend then sees voice turns as plain text).
   */
  voiceMode?: boolean;
}
export type CapabilitiesHandler = (capabilities: ConnectorCapabilities) => void;

export interface IConnector {
  /** Unique identifier used to select this connector at runtime. */
  readonly name: string;

  /**
   * Whether sent messages should be added to chat history immediately.
   * Set to false for connectors like DirectLine where the bot echoes back.
   * Default: true
   */
  readonly addSentToHistory?: boolean;

  /**
   * Optional: inject the Chativa context so the connector (and its event handlers)
   * can interact with messages, UI state, theme, and the event bus.
   * Called by ChatEngine before `connect()`.
   */
  setContext?(ctx: ChativaContext): void;

  /** Establish connection to the backend. */
  connect(): Promise<void>;

  /** Gracefully close the connection. */
  disconnect(): Promise<void>;

  /** Send a message to the backend. */
  sendMessage(message: OutgoingMessage): Promise<void>;

  /** Register a callback for incoming messages. */
  onMessage(callback: MessageHandler): void;

  /** Optional: called when connection is established. */
  onConnect?(callback: ConnectHandler): void;

  /** Optional: called when connection is lost. */
  onDisconnect?(callback: DisconnectHandler): void;

  /** Optional: called when the remote peer starts or stops typing. */
  onTyping?(callback: TypingHandler): void;

  /** Optional: called when the backend reports the current processing stage. */
  onProgress?(callback: ProgressHandler): void;

  /** Optional: send a like/dislike reaction on a bot message to the backend. */
  sendFeedback?(messageId: string, feedback: FeedbackType): Promise<void>;

  /**
   * Optional: submit an end-of-conversation (or mid-conversation) survey
   * result. Each connector implementation decides how to deliver this to
   * its backend (DirectLine event, POST request, hub invoke, …).
   */
  sendSurvey?(payload: SurveyPayload): Promise<void>;

  /**
   * Optional: ask the backend to produce the latest bot reply again.
   * `messageId` is the id of the last bot message of that reply. ChatEngine has
   * already removed the old reply from the transcript; the new one arrives
   * through the normal `onMessage` / `onGenUIChunk` paths.
   *
   * Implementing it shows the Regenerate action on the latest reply (unless
   * `onCapabilities` reports `regenerate: false`).
   */
  regenerate?(messageId: string): Promise<void>;

  /**
   * Optional: replace the latest user message and re-run the turn from it.
   * `message` carries the original id with the edited `data`. ChatEngine has
   * already updated the bubble and removed every message after it.
   *
   * Implementing it shows the Edit action on the latest user message (unless
   * `onCapabilities` reports `editMessage: false`).
   */
  editMessage?(messageId: string, message: OutgoingMessage): Promise<void>;

  /**
   * Optional: report which message actions the backend allows. Call it
   * whenever the server announces them (e.g. in a handshake frame); each call
   * replaces the previous announcement. Connectors that never call it are
   * judged by their static support alone.
   */
  onCapabilities?(callback: CapabilitiesHandler): void;

  /**
   * Optional: send a recorded voice message. `message` has `type: "audio"` and
   * `data: { mimeType, durationMs }`; its `id` is the bubble's id, so
   * `onMessageStatus` updates apply to it.
   *
   * Implementing it shows the microphone button in the input (unless
   * `onCapabilities` reports `voiceMessage: false` or `theme.voice.messages`
   * is `false`).
   */
  sendAudio?(audio: Blob, message: OutgoingMessage): Promise<void>;

  /**
   * Optional: register a callback for transcripts the server produces after a
   * voice message was sent (server-side speech-to-text). Call it with the
   * voice message's id; the transcript appears under the player.
   */
  onAudioTranscript?(callback: (messageId: string, transcript: string) => void): void;

  /**
   * Optional: the user entered voice mode. Forward `session.tools` to the
   * backend and call `session.invokeTool()` when it invokes one. The user's
   * speech arrives as ordinary `sendMessage` calls with
   * `data.inputMode === "voice"`; replies are read aloud by the client.
   *
   * Implementing it shows the voice-mode button (unless `onCapabilities`
   * reports `voiceMode: false` or `theme.voice.mode` is `false`).
   */
  startVoiceSession?(session: VoiceSession): Promise<void> | void;

  /** Optional: the user left voice mode. Withdraw the voice tools. */
  endVoiceSession?(): Promise<void> | void;

  /** Optional: upload a file to the backend. */
  sendFile?(file: File, metadata?: Record<string, unknown>): Promise<void>;

  /** Optional: load older messages. Returns a page of history and whether more exist. */
  loadHistory?(cursor?: string): Promise<HistoryResult>;

  /** Optional: register a callback for message delivery/read status updates. */
  onMessageStatus?(callback: MessageStatusHandler): void;

  /** Optional: register a callback for Generative UI streaming chunks. */
  onGenUIChunk?(callback: GenUIChunkHandler): void;

  /**
   * Optional: register a callback for server-defined GenUI components.
   *
   * A backend that authors its own components announces them once the session
   * is established (mekik sends a `genui_components` frame right after
   * `welcome`). ChatEngine forwards them to `genUIDefinitionStore`, where
   * `@chativa/genui` picks them up and registers them — so a `{ type: "ui" }`
   * chunk naming one of them mounts with no client-side build step.
   *
   * May fire more than once (reconnect, hot reload); later definitions of the
   * same `name` + `version` are ignored.
   */
  onGenUIComponents?(callback: GenUIComponentsHandler): void;

  /**
   * Optional: register a callback for tool-call lifecycle events.
   * Connectors report each invocation as it progresses by emitting the same
   * ToolCall `id` with updated fields (running → completed/error).
   * ChatEngine collects them and attaches the trace to the next bot message.
   */
  onToolCall?(callback: ToolCallHandler): void;

  /**
   * Optional: called by ChatEngine when a GenUI component fires `sendEvent`.
   * @param streamId  Original connector stream id (from `onGenUIChunk`).
   * @param eventType The event type string (e.g. "form_submit").
   * @param payload   Arbitrary payload from the UI component.
   * @param opts      Routing metadata — which attribute fired the interaction and
   *                  which component it came from. Only protocols that model the
   *                  distinction use it; ignoring it is fine.
   */
  receiveComponentEvent?(
    streamId: string,
    eventType: string,
    payload: unknown,
    opts?: GenUIEventOptions
  ): void;

  // ── Multi-conversation / Agent-panel support (all optional) ──────────

  /** Optional: list all available conversations for this user/session. */
  listConversations?(): Promise<Conversation[]>;

  /** Optional: create a new conversation and return it. */
  createConversation?(title?: string, metadata?: Record<string, unknown>): Promise<Conversation>;

  /**
   * Optional: tell the connector that the active conversation has changed.
   * Called before messageStore is swapped so the connector can route
   * subsequent messages to the correct conversation.
   */
  switchConversation?(conversationId: string): Promise<void>;

  /** Optional: close / archive a conversation. */
  closeConversation?(conversationId: string): Promise<void>;

  /**
   * Optional: subscribe to per-conversation metadata updates
   * (e.g. unread count, status, last message preview).
   */
  onConversationUpdate?(callback: ConversationHandler): void;
}
