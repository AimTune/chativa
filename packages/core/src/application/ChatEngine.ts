import type {
  IConnector,
  FeedbackType,
  SurveyPayload,
  ConnectorCapabilities,
} from "../domain/ports/IConnector";
import type { OutgoingMessage } from "../domain/entities/Message";
import { createOutgoingMessage } from "../domain/entities/Message";
import type { ToolCall } from "../domain/entities/ToolCall";
import type {
  AIChunk,
  AIChunkText,
  GenUIEventOptions,
  GenUIStreamState,
} from "../domain/entities/GenUI";
import { ExtensionRegistry } from "./registries/ExtensionRegistry";
import { MessageTypeRegistry } from "./registries/MessageTypeRegistry";
import messageStore from "./stores/MessageStore";
import chatStore from "./stores/ChatStore";
import type { ConnectorStatus, CapabilitySupport } from "./stores/ChatStore";
import type { StoredMessage } from "./stores/MessageStore";
import { getLatestTurn, isReplyStreaming } from "./latestTurn";
import { EventBus } from "./EventBus";
import { genUIDefinitionStore } from "./GenUIDefinitionStore";
import { createChativaContext } from "./createChativaContext";
import type { RecordedAudio } from "../domain/ports/ISpeech";
import { VoiceModeController } from "./voice/VoiceModeController";

export class ChatEngine {
  private connector: IConnector;
  /** Voice conversation mode for this engine (see `VoiceModeController`). */
  readonly voice: VoiceModeController;
  private _reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private _destroyed = false;
  /** Maps GenUI streamId → messageStore message id (the ui/event message). */
  private readonly _genUIStreams = new Map<string, string>();
  /** Reverse map: messageStore message id → streamId. Used to route component events. */
  private readonly _msgToStream = new Map<string, string>();
  /**
   * streamId → the open text-run bubble. Text deltas that share the run's chunk
   * `id` concatenate into it (one growing `default-text-message`); a new id opens a
   * fresh bubble. This is what renders token streaming as a normal message rather
   * than one bubble per token.
   */
  private readonly _textRuns = new Map<string, { msgId: string; runId: string | number }>();
  /**
   * streamId → every text bubble the stream has opened. `_textRuns` only ever
   * holds the newest run, so this is what lets `_finishStream` guarantee no
   * earlier bubble is left with its blinking cursor on.
   */
  private readonly _streamTextMsgIds = new Map<string, Set<string>>();
  /**
   * streamId → the first message the stream created (text bubble or genui message).
   * The run's tool-call trace attaches here, wherever the stream started.
   */
  private readonly _streamHosts = new Map<string, string>();

  constructor(connector: IConnector) {
    this.connector = connector;
    this.voice = new VoiceModeController({
      send: (text, data) =>
        this.send({ ...createOutgoingMessage(text), data: { text, ...data } }),
      startSession: connector.startVoiceSession
        ? (session) => connector.startVoiceSession!(session)
        : undefined,
      endSession: connector.endVoiceSession
        ? () => connector.endVoiceSession!()
        : undefined,
      // Voice-screen components have no GenUI stream; "voice" marks their origin.
      componentEvent: (component, eventType, payload) =>
        this.connector.receiveComponentEvent?.("voice", eventType, payload, { component }),
    });
  }

  /** Set connector status in store and emit EventBus event. */
  private _setStatus(status: ConnectorStatus): void {
    chatStore.getState().setConnectorStatus(status);
    EventBus.emit("connector_status_changed", { status });
  }

  async init(): Promise<void> {
    this._destroyed = false;

    this.connector.onMessage((msg) => {
      chatStore.getState().setTyping(false);

      let transformed = ExtensionRegistry.runAfterReceive(msg);
      if (transformed === null) return; // extension blocked it

      // A connector may deliver the user's own messages back through this
      // path (transcript replay, other-tab fan-out). Preserve their sender —
      // they must not render as bot bubbles, bump the unread badge, or absorb
      // the pending tool-call trace.
      const from: "bot" | "user" = transformed.from === "user" ? "user" : "bot";

      // Attach the tool-call trace collected for this reply, then reset the
      // buffer so the next turn starts clean. A connector that already put
      // `toolCalls` in the message data wins over the collected buffer.
      if (from === "bot") {
        const toolCalls = chatStore.getState().activeToolCalls;
        if (toolCalls.length > 0) {
          if (transformed.data?.toolCalls === undefined) {
            transformed = {
              ...transformed,
              data: { ...transformed.data, toolCalls: [...toolCalls] },
            };
          }
          chatStore.getState().clearToolCalls();
        }
      }

      // Increment unread count when chat is closed
      if (from === "bot" && !chatStore.getState().isOpened) {
        chatStore.getState().incrementUnread();
      }

      const Component = MessageTypeRegistry.resolve(transformed.type);
      messageStore.getState().addMessage({ ...transformed, from, component: Component });
      EventBus.emit("message_received", transformed);
    });

    this.connector.onDisconnect?.((reason) => {
      this._setStatus("disconnected");
      // The run died with the socket — like the typing indicator, the live
      // tool-call strip must not stay stuck on "running". A resuming
      // connector replays the lifecycle frames after reconnect.
      chatStore.getState().clearToolCalls();
      chatStore.getState().setTyping(false);
      // Auto-reconnect unless destroyed or user-initiated disconnect
      if (!this._destroyed && reason !== "user") {
        this._scheduleReconnect(1);
      }
    });

    this.connector.onTyping?.((isTyping) => {
      chatStore.getState().setTyping(isTyping);
    });

    this.connector.onProgress?.((update) => {
      chatStore.getState().setTypingMessage(update?.message ?? null);
    });

    this.connector.onMessageStatus?.((messageId, status) => {
      messageStore.getState().updateById(messageId, { status });
    });

    this.connector.onGenUIChunk?.((streamId, chunk, done) => {
      this._handleGenUIChunk(streamId, chunk, done);
    });

    // Server-defined components. The engine only forwards them — turning a
    // definition into a custom element is `@chativa/genui`'s job, and it
    // subscribes to the same store (see GenUIDefinitionStore for why the call
    // can't be direct).
    this.connector.onGenUIComponents?.((definitions) => {
      const fresh = genUIDefinitionStore.publish(definitions);
      if (fresh.length > 0) {
        EventBus.emit("genui_components_registered", { definitions: fresh });
      }
    });

    // Tool-call lifecycle events accumulate in the store until the reply
    // arrives; upsertToolCall also emits "tool_call_updated" on the EventBus.
    // A call whose trace is already attached to a delivered message (its
    // start and settle straddled a reply — e.g. a tool that pushed a GenUI
    // card mid-run) is patched in place instead; buffering it again would
    // leave the attached panel stuck on "running" and open a second trace.
    this.connector.onToolCall?.((toolCall) => {
      const inBuffer = chatStore
        .getState()
        .activeToolCalls.some((tc) => tc.id === toolCall.id);
      if (!inBuffer && this._patchAttachedToolCall(toolCall)) return;
      chatStore.getState().upsertToolCall(toolCall);
    });

    // Message actions: what the connector implements, narrowed by whatever the
    // backend announces (it may turn regenerate / edit off at runtime).
    this._applyCapabilities({});
    this.connector.onAudioTranscript?.((messageId, transcript) => {
      const message = messageStore.getState().messages.find((m) => m.id === messageId);
      if (!message) return;
      messageStore.getState().updateById(messageId, { data: { ...message.data, transcript } });
      EventBus.emit("voice_message_transcribed", { messageId, transcript });
    });

    this.connector.onCapabilities?.((capabilities) => {
      this._applyCapabilities(capabilities ?? {});
    });

    // Inject Chativa context so connector event handlers can interact with the UI
    this.connector.setContext?.(createChativaContext(this.voice));

    this._setStatus("connecting");
    try {
      await this.connector.connect();
      this._setStatus("connected");
      // Load initial history if supported
      if (this.connector.loadHistory) {
        await this.loadHistory();
      }
    } catch (err) {
      this._setStatus("error");
      throw err;
    }
  }

  private _scheduleReconnect(attempt: number): void {
    if (this._destroyed || attempt > 3) {
      this._setStatus("error");
      chatStore.getState().setReconnectAttempt(0);
      return;
    }

    chatStore.getState().setReconnectAttempt(attempt);
    this._setStatus("connecting");

    const delay = 2000 * attempt; // 2s, 4s, 6s
    this._reconnectTimer = setTimeout(async () => {
      if (this._destroyed) return;
      try {
        await this.connector.connect();
        this._setStatus("connected");
        chatStore.getState().setReconnectAttempt(0);
      } catch {
        this._scheduleReconnect(attempt + 1);
      }
    }, delay);
  }

  async sendFeedback(messageId: string, feedback: FeedbackType): Promise<void> {
    await this.connector.sendFeedback?.(messageId, feedback);
  }

  async sendSurvey(payload: SurveyPayload): Promise<void> {
    await this.connector.sendSurvey?.(payload);
    EventBus.emit("survey_submitted", payload);
  }

  async send(message: OutgoingMessage): Promise<void> {
    const transformed = ExtensionRegistry.runBeforeSend(message);
    if (transformed === null) return; // extension blocked it
    await this._deliver(transformed);
  }

  /**
   * Send a recorded voice message through `IConnector.sendAudio`. The user's
   * bubble (type `"audio"`) plays the recording from an object URL. Runs
   * `onBeforeSend` extensions on the message envelope. Resolves `false` when
   * the connector cannot send audio or an extension blocked it.
   */
  async sendAudio(audio: RecordedAudio): Promise<boolean> {
    const sendAudio = this.connector.sendAudio?.bind(this.connector);
    if (!sendAudio || chatStore.getState().voiceSupport.message === "denied") return false;
    const message: OutgoingMessage = {
      ...createOutgoingMessage("", "audio"),
      data: { mimeType: audio.mimeType, durationMs: Math.round(audio.durationMs) },
    };
    const transformed = ExtensionRegistry.runBeforeSend(message);
    if (transformed === null) return false;
    const url =
      typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
        ? URL.createObjectURL(audio.blob)
        : undefined;
    await this._deliver(transformed, (m) => sendAudio(audio.blob, m), url ? { url } : undefined);
    EventBus.emit("voice_message_sent", {
      messageId: transformed.id,
      durationMs: Math.round(audio.durationMs),
      mimeType: audio.mimeType,
    });
    return true;
  }

  /**
   * Add an already-transformed user message to the transcript and send it.
   * `transport` defaults to `sendMessage`; `displayData` is merged into the
   * bubble only (e.g. a local object URL), never sent.
   */
  private async _deliver(
    transformed: OutgoingMessage,
    transport: (m: OutgoingMessage) => Promise<void> = (m) => this.connector.sendMessage(m),
    displayData?: Record<string, unknown>,
  ): Promise<void> {
    if (this.connector.addSentToHistory !== false) {
      const Component = MessageTypeRegistry.resolve(transformed.type);
      messageStore.getState().addMessage({
        ...transformed,
        ...(displayData ? { data: { ...transformed.data, ...displayData } } : {}),
        from: "user",
        component: Component,
        status: "sending",
      });
    }

    try {
      await transport(transformed);
    } catch (err) {
      // A rejected send must not leave the bubble spinning on "sending".
      if (this.connector.addSentToHistory !== false) {
        const current = messageStore
          .getState()
          .messages.find((m) => m.id === transformed.id);
        if (current?.status === "sending") {
          messageStore.getState().updateById(transformed.id, { status: "failed" });
        }
      }
      throw err;
    }
    EventBus.emit("message_sent", transformed);

    if (this.connector.addSentToHistory !== false) {
      // Only escalate from "sending" → "sent". A connector with
      // onMessageStatus may have already pushed "sent" or even "read"
      // (e.g. DirectLine echoes back faster than postActivity resolves);
      // we must never downgrade those.
      const current = messageStore
        .getState()
        .messages.find((m) => m.id === transformed.id);
      if (!current || current.status === "sending") {
        messageStore.getState().updateById(transformed.id, { status: "sent" });
      }
    }
  }

  // ── Message actions: regenerate / edit ─────────────────────────────────

  /**
   * Publish per-action support: implemented by the connector, unless the
   * backend's latest announcement says the action is not allowed.
   */
  private _applyCapabilities(announced: ConnectorCapabilities): void {
    const resolve = (implemented: boolean, allowed: boolean | undefined): CapabilitySupport =>
      allowed === false ? "denied" : implemented ? "supported" : "unsupported";
    chatStore.getState().setMessageActionSupport({
      regenerate: resolve(typeof this.connector.regenerate === "function", announced.regenerate),
      editMessage: resolve(typeof this.connector.editMessage === "function", announced.editMessage),
    });
    const voiceSupport = {
      message: resolve(typeof this.connector.sendAudio === "function", announced.voiceMessage),
      // A backend may announce voice mode for a connector without
      // startVoiceSession — voice turns then reach it as plain text.
      mode: resolve(
        typeof this.connector.startVoiceSession === "function" || announced.voiceMode === true,
        announced.voiceMode,
      ),
      // Dictation needs no connector method, so it is strictly opt-in.
      dictation: resolve(announced.dictation === true, announced.dictation),
    };
    chatStore.getState().setVoiceSupport(voiceSupport);
    // The server withdrew voice mode mid-session — close it.
    if (voiceSupport.mode !== "supported" && this.voice.isActive) {
      void this.voice.end("error");
    }
  }

  /**
   * Whether an action runs natively, through the client-side fallback, or not
   * at all. The fallback needs `theme.messageActions.fallback` and never
   * overrides a backend that reported the action as not allowed.
   */
  private _actionMode(support: CapabilitySupport): "native" | "fallback" | null {
    if (support === "supported") return "native";
    if (support === "denied") return null;
    return chatStore.getState().theme.messageActions?.fallback === true ? "fallback" : null;
  }

  /** The latest turn, or null while it is still being produced. */
  private _settledLatestTurn() {
    const turn = getLatestTurn(messageStore.getState().messages);
    if (chatStore.getState().isTyping || isReplyStreaming(turn.reply)) return null;
    return turn;
  }

  private _removeMessages(messages: readonly StoredMessage[]): void {
    const { removeById } = messageStore.getState();
    for (const m of messages) removeById(m.id);
  }

  /**
   * Produce the latest bot reply again. `messageId` must belong to that reply
   * (any of its bubbles; the connector receives the id passed here). The old
   * reply is removed from the transcript first; the new one streams in as usual.
   *
   * Uses `IConnector.regenerate` when available, otherwise — only with
   * `theme.messageActions.fallback` — re-sends the user's last message as a
   * new turn. Resolves `false` when nothing was done (unsupported, not the
   * latest reply, or the reply is still streaming).
   */
  async regenerate(messageId: string): Promise<boolean> {
    const mode = this._actionMode(chatStore.getState().messageActionSupport.regenerate);
    if (!mode) return false;
    const turn = this._settledLatestTurn();
    if (!turn?.userMessage || !turn.reply.some((m) => m.id === messageId)) return false;

    this._removeMessages(turn.reply);
    if (mode === "native") {
      await this.connector.regenerate!(messageId);
    } else {
      // The stored message already went through onBeforeSend when it was
      // first sent — re-send it as is, under a fresh id so backends that
      // de-duplicate by id treat it as a new turn.
      await this.connector.sendMessage({
        ...createOutgoingMessage("", turn.userMessage.type),
        data: { ...turn.userMessage.data },
      });
    }
    EventBus.emit("message_regenerated", { messageId, mode });
    return true;
  }

  /**
   * Replace the latest user message's text and re-run the turn from it.
   * Every message after it is removed first.
   *
   * Uses `IConnector.editMessage` when available (the bubble keeps its id),
   * otherwise — only with `theme.messageActions.fallback` — removes the
   * original bubble and sends the edited text as a new message. Both paths run
   * `onBeforeSend` extensions. Resolves `false` when nothing was done.
   */
  async editMessage(messageId: string, text: string): Promise<boolean> {
    const mode = this._actionMode(chatStore.getState().messageActionSupport.editMessage);
    const trimmed = text.trim();
    if (!mode || !trimmed) return false;
    const turn = this._settledLatestTurn();
    const original = turn?.userMessage;
    if (!turn || !original || original.id !== messageId) return false;

    const data = { ...original.data, text: trimmed };
    if (mode === "fallback") {
      const next = ExtensionRegistry.runBeforeSend({
        ...createOutgoingMessage(trimmed, original.type),
        data,
      });
      if (next === null) return false;
      this._removeMessages([original, ...turn.reply]);
      await this._deliver(next);
    } else {
      const edited = ExtensionRegistry.runBeforeSend({
        id: original.id,
        type: original.type,
        data,
        timestamp: Date.now(),
      });
      if (edited === null) return false;
      this._removeMessages(turn.reply);
      const { updateById } = messageStore.getState();
      updateById(messageId, { data: edited.data, status: "sending" });
      await this.connector.editMessage!(messageId, edited);
      const current = messageStore.getState().messages.find((m) => m.id === messageId);
      if (current?.status === "sending") updateById(messageId, { status: "sent" });
    }
    EventBus.emit("message_edited", { messageId, text: trimmed, mode });
    return true;
  }

  async sendFile(file: File, metadata?: Record<string, unknown>): Promise<void> {
    if (this.connector.sendFile) {
      await this.connector.sendFile(file, metadata);
      EventBus.emit("file_uploaded", { name: file.name, size: file.size });
    }
  }

  async loadHistory(): Promise<void> {
    if (!this.connector.loadHistory) return;
    const { isLoadingHistory, historyCursor } = chatStore.getState();
    if (isLoadingHistory) return;

    chatStore.getState().setIsLoadingHistory(true);
    try {
      const result = await this.connector.loadHistory(historyCursor);
      const msgs = result.messages.map((m) => {
        const from = (m.from ?? "bot") as "bot" | "user";
        return {
          ...m,
          from,
          component: MessageTypeRegistry.resolve(m.type),
          // History is by definition past — user messages were already
          // delivered and seen. Default to "read" (double-tick) so they
          // don't render as a pending single-tick after a fresh page load.
          ...(from === "user" ? { status: "read" as const } : {}),
        };
      });
      messageStore.getState().prependMessages(msgs);
      chatStore.getState().setHasMoreHistory(result.hasMore);
      chatStore.getState().setHistoryCursor(result.cursor);
      EventBus.emit("history_loaded", { count: msgs.length });
    } finally {
      chatStore.getState().setIsLoadingHistory(false);
    }
  }

  /**
   * Merge a tool-call update into the newest message whose attached
   * `data.toolCalls` trace contains the same call. Returns false when no
   * message holds it (the normal case — the call is still in the live buffer).
   */
  private _patchAttachedToolCall(toolCall: ToolCall): boolean {
    const { messages, updateById } = messageStore.getState();
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      const trace = msg.data?.toolCalls as ToolCall[] | undefined;
      if (!Array.isArray(trace) || !trace.some((tc) => tc.id === toolCall.id)) continue;
      updateById(msg.id, {
        data: {
          ...msg.data,
          toolCalls: trace.map((tc) =>
            tc.id === toolCall.id ? { ...tc, ...toolCall } : tc,
          ),
        },
      });
      EventBus.emit("tool_call_updated", toolCall);
      return true;
    }
    return false;
  }

  private _handleGenUIChunk(streamId: string, chunk: AIChunk, done: boolean): void {
    // The closing `stream_done` event (mekik PROTOCOL.md §4.1) is stream
    // lifecycle, not content — materializing it would add a phantom empty
    // message (a text-only stream has no genui host for it to live in).
    if (chunk.type === "event" && chunk.name === "stream_done") {
      if (done) this._finishStream(streamId);
      return;
    }
    const firstChunk = !this._streamHosts.has(streamId);

    // The reply has started arriving, so the "…" indicator has done its job —
    // leaving it up would show three dots next to an already-growing bubble.
    chatStore.getState().setTyping(false);

    // Text deltas render as a normal, growing bot bubble (default-text-message);
    // ui/event chunks drive the GenUI message. A mekik text run shares one chunk
    // id (PROTOCOL.md §4.1), so same-id deltas concatenate into one bubble and a
    // new id opens a fresh one — token streaming reads as a message, not as one
    // bubble per token.
    if (chunk.type === "text") {
      this._appendStreamedText(streamId, chunk);
    } else {
      this._appendGenUIComponent(streamId, chunk);
    }

    if (firstChunk) {
      EventBus.emit("genui_stream_started", { streamId });
      if (!chatStore.getState().isOpened) {
        chatStore.getState().incrementUnread();
      }
    }

    if (done) this._finishStream(streamId);
  }

  /** Grow the stream's open text bubble, or open a fresh one for a new text run. */
  private _appendStreamedText(streamId: string, chunk: AIChunkText): void {
    const run = this._textRuns.get(streamId);
    if (run && run.runId === chunk.id) {
      const current = messageStore.getState().messages.find((m) => m.id === run.msgId);
      const prev = (current?.data?.text as string | undefined) ?? "";
      messageStore.getState().updateById(run.msgId, {
        data: { ...current?.data, text: prev + chunk.content, streaming: true },
      });
      return;
    }
    // A new run id → a fresh bot text bubble the default component renders.
    // The run it supersedes is finished, so close it here: `_textRuns` holds one
    // entry per stream, and without this the overwritten run would keep
    // `streaming: true` forever — a bubble stuck mid-sentence with a blinking
    // cursor whenever a reply interleaves text → ui → text.
    if (run) this._closeTextRun(run.msgId);

    const msgId = `mekik-text-${streamId}-${chunk.id}`;
    messageStore.getState().addMessage({
      id: msgId,
      type: "text",
      from: "bot",
      data: { text: chunk.content, streaming: true },
      timestamp: Date.now(),
      component: MessageTypeRegistry.resolve("text"),
    });
    this._textRuns.set(streamId, { msgId, runId: chunk.id });
    const opened = this._streamTextMsgIds.get(streamId);
    if (opened) opened.add(msgId);
    else this._streamTextMsgIds.set(streamId, new Set([msgId]));
    this._rememberHost(streamId, msgId);
  }

  /** Drop the streaming (blinking-cursor) flag from a text bubble. */
  private _closeTextRun(msgId: string): void {
    const current = messageStore.getState().messages.find((m) => m.id === msgId);
    if (!current || current.data?.streaming !== true) return;
    messageStore.getState().updateById(msgId, { data: { ...current.data, streaming: false } });
  }

  /** Append a ui/event chunk to the stream's GenUI message, creating it on first use. */
  private _appendGenUIComponent(streamId: string, chunk: AIChunk): void {
    const existing = this._genUIStreams.get(streamId);
    if (!existing) {
      const msgId = `genui-${streamId}-${Date.now()}`;
      this._genUIStreams.set(streamId, msgId);
      this._msgToStream.set(msgId, streamId);
      const data: GenUIStreamState = { chunks: [chunk], streamingComplete: false };
      messageStore.getState().addMessage({
        id: msgId,
        type: "genui",
        from: "bot",
        data: data as unknown as Record<string, unknown>,
        timestamp: Date.now(),
        component: MessageTypeRegistry.resolve("genui"),
      });
      this._rememberHost(streamId, msgId);
      return;
    }
    // Subsequent ui/event chunk.
    const current = messageStore.getState().messages.find((m) => m.id === existing);
    const prevState = (current?.data ?? { chunks: [], streamingComplete: false }) as unknown as GenUIStreamState;
    messageStore.getState().updateById(existing, {
      data: { ...current?.data, chunks: this._mergeChunk(prevState.chunks, chunk), streamingComplete: false },
    });
  }

  /**
   * Place one chunk in the stream's chunk list.
   *
   * A `ui` chunk re-sent under an id already in the list **replaces** it — that
   * is the in-place update a connector means by reusing an id (a progress bar
   * advancing, a form flipping to its success state). Appending instead would
   * leave two entries for one element, and since the renderer keys element
   * instances by chunk id, the same DOM node would be asked to occupy two
   * positions at once — it can only be in the last one, so the earlier slot
   * renders empty and the widget appears to vanish.
   *
   * Event chunks always append: they are a log of what happened, deduplicated at
   * dispatch time by the renderer, not a thing on screen.
   */
  private _mergeChunk(chunks: AIChunk[], chunk: AIChunk): AIChunk[] {
    if (chunk.type !== "ui") return [...chunks, chunk];
    const index = chunks.findIndex((c) => c.type === "ui" && c.id === chunk.id);
    if (index === -1) return [...chunks, chunk];
    const next = [...chunks];
    next[index] = chunk;
    return next;
  }

  /** Close every message the stream opened and drain its tool-call trace. */
  private _finishStream(streamId: string): void {
    // Sweep every bubble the stream opened, not just the newest run — a run
    // that was superseded mid-stream is already closed, but a stream that ends
    // in an unexpected shape must never leave one blinking.
    for (const msgId of this._streamTextMsgIds.get(streamId) ?? []) this._closeTextRun(msgId);
    this._streamTextMsgIds.delete(streamId);
    this._textRuns.delete(streamId);

    const genUIMsgId = this._genUIStreams.get(streamId);
    if (genUIMsgId) {
      const current = messageStore.getState().messages.find((m) => m.id === genUIMsgId);
      messageStore.getState().updateById(genUIMsgId, { data: { ...current?.data, streamingComplete: true } });
    }

    // Drain calls that settled after the host was created — otherwise they sit in
    // the live buffer after the run ends (stuck activity strip) and attach to the
    // next unrelated turn's reply.
    const host = this._streamHosts.get(streamId);
    if (host) this._drainToolCalls(host);

    this._genUIStreams.delete(streamId);
    if (genUIMsgId) this._msgToStream.delete(genUIMsgId);
    this._streamHosts.delete(streamId);
    EventBus.emit("genui_stream_completed", { streamId });
  }

  /**
   * Record the stream's first message as its trace host and attach whatever
   * tool-call trace has been collected for this reply, resetting the buffer. A
   * connector that already put `toolCalls` on the message wins.
   */
  private _rememberHost(streamId: string, msgId: string): void {
    if (this._streamHosts.has(streamId)) return;
    this._streamHosts.set(streamId, msgId);
    const toolCalls = chatStore.getState().activeToolCalls;
    if (toolCalls.length === 0) return;
    const current = messageStore.getState().messages.find((m) => m.id === msgId);
    if (current?.data?.toolCalls !== undefined) return;
    messageStore.getState().updateById(msgId, { data: { ...current?.data, toolCalls: [...toolCalls] } });
    chatStore.getState().clearToolCalls();
  }

  /** Merge any still-buffered tool calls into a message's attached trace. */
  private _drainToolCalls(msgId: string): void {
    const remaining = chatStore.getState().activeToolCalls;
    if (remaining.length === 0) return;
    const current = messageStore.getState().messages.find((m) => m.id === msgId);
    const existingTrace = current?.data?.toolCalls;
    const trace = Array.isArray(existingTrace) ? (existingTrace as ToolCall[]) : [];
    const merged = [
      ...trace.map((tc) => {
        const update = remaining.find((r) => r.id === tc.id);
        return update ? { ...tc, ...update } : tc;
      }),
      ...remaining.filter((r) => !trace.some((tc) => tc.id === r.id)),
    ];
    messageStore.getState().updateById(msgId, { data: { ...current?.data, toolCalls: merged } });
    chatStore.getState().clearToolCalls();
  }

  /**
   * Called by ChatWidget when a GenUI component fires `sendEvent`.
   * Translates the message id back to the connector's stream id and forwards.
   *
   * `opts` carries the interaction's routing metadata — which attribute fired it,
   * which component it came from — for connectors whose protocol models it.
   */
  receiveComponentEvent(
    msgId: string,
    eventType: string,
    payload: unknown,
    opts?: GenUIEventOptions
  ): void {
    const streamId = this._msgToStream.get(msgId);
    if (!streamId) return; // stream already complete or unknown
    this.connector.receiveComponentEvent?.(streamId, eventType, payload, opts);
  }

  async destroy(): Promise<void> {
    this._destroyed = true;
    await this.voice.end("destroyed");
    this.voice.dispose();
    if (this._reconnectTimer !== null) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    chatStore.getState().setReconnectAttempt(0);
    // A stream cut short by teardown never reaches `_finishStream`, so close its
    // bubbles here — otherwise the transcript keeps a blinking cursor for a
    // reply that can no longer arrive.
    for (const opened of this._streamTextMsgIds.values()) {
      for (const msgId of opened) this._closeTextRun(msgId);
    }
    this._streamTextMsgIds.clear();
    this._textRuns.clear();
    await this.connector.disconnect();
    this._setStatus("disconnected");
  }
}
