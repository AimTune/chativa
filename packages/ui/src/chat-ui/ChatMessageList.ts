import { LitElement, html, css } from "lit";
import { customElement, state } from "lit/decorators.js";
import { unsafeStatic } from "lit/static-html.js";
import { html as staticHtml } from "lit/static-html.js";
import { t } from "@chativa/core";
import i18next from "../i18n/i18n";

import { messageStore, chatStore, type StoredMessage, type ToolCall } from "@chativa/core";
import "./ToolCallActivity";
import "./MessageFeedback";
import { resolveBuiltInActions, type MessageActionInputs } from "./MessageActions";
import { resolveDisclaimerContent } from "./disclaimerContent";

function resolveTag(component: typeof HTMLElement): string {
  const name = customElements.getName?.(component);
  if (name) return name;

  // Fallback for browsers without customElements.getName():
  // create a temporary instance to read its tagName.
  try {
    const tmp = new component();
    const tag = tmp.tagName?.toLowerCase();
    if (tag && tag.includes("-")) return tag;
  } catch { /* custom element may require arguments */ }

  return "default-text-message";
}

@customElement("chat-message-list")
class ChatMessageList extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
      position: relative;
    }

    .list {
      flex: 1;
      overflow-y: auto;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 2px;
      scroll-behavior: smooth;
    }

    /* Custom scrollbar */
    .list::-webkit-scrollbar {
      width: 4px;
    }
    .list::-webkit-scrollbar-track {
      background: transparent;
    }
    .list::-webkit-scrollbar-thumb {
      background: #e2e8f0;
      border-radius: 4px;
    }
    .list::-webkit-scrollbar-thumb:hover {
      background: #cbd5e1;
    }

    /* Introductory AI notice — part of the scrollable conversation flow. */
    .conversation-disclaimer {
      flex: 0 0 auto;
      align-self: center;
      box-sizing: border-box;
      width: min(100%, 52rem);
      margin: 0 auto 14px;
      padding: 2px clamp(1rem, 4vw, 2rem) 12px;
      color: var(--chativa-disclaimer-color, var(--chativa-text-tertiary, #94a3b8));
      font-size: var(--font-size-small, 0.75rem);
      font-weight: 400;
      line-height: 1.55;
      letter-spacing: 0.005em;
      text-align: center;
      text-wrap: pretty;
      user-select: text;
    }

    /* Search result bar */
    .search-result-bar {
      padding: 6px 16px;
      font-size: 0.75rem;
      color: #64748b;
      background: #f8fafc;
      border-bottom: 1px solid #e2e8f0;
      flex-shrink: 0;
      text-align: center;
    }

    /* Load more history button */
    .load-more-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      width: 100%;
      padding: 8px 12px;
      margin-bottom: 8px;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      background: #f8fafc;
      color: #64748b;
      font-size: 0.8125rem;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.15s, border-color 0.15s;
      flex-shrink: 0;
    }

    .load-more-btn:hover {
      background: #f1f5f9;
      border-color: #cbd5e1;
    }

    .load-more-btn:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }

    .empty {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      flex: 1;
      gap: 12px;
      padding: 24px;
      text-align: center;
    }

    .empty-icon {
      width: 56px;
      height: 56px;
      border-radius: 50%;
      background: #ede9fe;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .empty-icon svg {
      width: 28px;
      height: 28px;
      color: #7c3aed;
    }

    .empty-title {
      font-size: 0.9375rem;
      font-weight: 600;
      color: #0f172a;
      margin: 0;
    }

    .empty-subtitle {
      font-size: 0.8125rem;
      color: #64748b;
      margin: 0;
    }

    /* Loading state */
    .connecting {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      flex: 1;
      gap: 14px;
      padding: 24px;
      text-align: center;
    }

    .spinner {
      width: 36px;
      height: 36px;
      border: 3px solid #e2e8f0;
      border-top-color: var(--chativa-primary-color, #4f46e5);
      border-radius: 50%;
      animation: spin 0.8s linear infinite;
    }

    @keyframes spin {
      to { transform: rotate(360deg); }
    }

    .connecting-text {
      font-size: 0.8125rem;
      color: #64748b;
      margin: 0;
    }

    /* Live tool-call activity strip (bot is working) */
    .tool-activity-live {
      margin-top: 4px;
      width: fit-content;
      max-width: 85%;
    }

    /* Trace attached above a delivered bot message */
    .tool-activity-attached {
      margin: 6px 0 2px;
      width: fit-content;
      max-width: 85%;
    }

    /* Align with the bubble, past the 28px avatar + 8px gap */
    .tool-activity-attached.avatar-offset {
      margin-inline-start: 36px;
    }

    /* Action bar (copy / regenerate / edit / custom) and like/dislike under
       messages — revealed on hover/focus, pinned while one is active
       (a feedback value selected, a "Copied" confirmation showing). */
    .message-toolbar {
      display: flex;
      align-items: center;
      gap: 2px;
      width: fit-content;
      margin-top: 1px;
    }

    .message-toolbar.avatar-offset {
      margin-inline-start: 36px;
    }

    .user-message .message-toolbar {
      margin-top: 0;
      margin-inline-start: auto;
    }

    .user-message .message-toolbar.avatar-offset {
      margin-inline-end: 36px;
    }

    .message-toolbar > * {
      opacity: 0;
      transition: opacity 0.15s;
    }

    .bot-message:hover .message-toolbar > *,
    .bot-message:focus-within .message-toolbar > *,
    .user-message:hover .message-toolbar > *,
    .user-message:focus-within .message-toolbar > *,
    .message-toolbar > [active] {
      opacity: 1;
    }

    @media (hover: none) {
      .message-toolbar > * { opacity: 1; }
    }

    /* Inline editor that replaces the latest user bubble while editing */
    .edit-form {
      display: flex;
      flex-direction: column;
      gap: 6px;
      width: 82%;
      margin-inline-start: auto;
      margin-bottom: 4px;
    }

    .edit-input {
      box-sizing: border-box;
      width: 100%;
      min-height: 60px;
      padding: 8px 12px;
      border: 1px solid var(--chativa-primary-color, #4f46e5);
      border-radius: 12px;
      font: inherit;
      font-size: 0.875rem;
      line-height: 1.5;
      resize: vertical;
      color: inherit;
      background: var(--chativa-background-color, #ffffff);
    }

    .edit-buttons {
      display: flex;
      justify-content: flex-end;
      gap: 6px;
    }

    .edit-btn {
      padding: 5px 12px;
      border-radius: 999px;
      border: 1px solid #e2e8f0;
      background: #ffffff;
      color: #475569;
      font-size: 0.8125rem;
      font-weight: 500;
      cursor: pointer;
    }

    .edit-btn.save {
      border-color: transparent;
      background: var(--chativa-primary-color, #4f46e5);
      color: #ffffff;
    }

    .edit-btn:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }

    /* Typing indicator */
    .typing-bubble {
      display: flex;
      align-items: center;
      gap: 5px;
      padding: 10px 14px;
      background: #f1f5f9;
      border-radius: 18px;
      border-end-start-radius: 4px;
      width: fit-content;
      margin-top: 4px;
    }

    .typing-text {
      margin-inline-start: 4px;
      color: #64748b;
      font-size: 0.8125rem;
      line-height: 1.25;
      max-width: 240px;
    }

    .typing-bubble .typing-dot {
      display: block;
      width: 7px;
      height: 7px;
      background: #94a3b8;
      border-radius: 50%;
      animation: typing-bounce 1.2s infinite ease-in-out;
    }

    .typing-bubble .typing-dot:nth-child(1) { animation-delay: 0s; }
    .typing-bubble .typing-dot:nth-child(2) { animation-delay: 0.2s; }
    .typing-bubble .typing-dot:nth-child(3) { animation-delay: 0.4s; }

    @keyframes typing-bounce {
      0%, 60%, 100% { transform: translateY(0); opacity: 0.5; }
      30% { transform: translateY(-5px); opacity: 1; }
    }

    /* New-message pill */
    .new-msg-pill {
      position: absolute;
      bottom: 12px;
      left: 50%;
      transform: translateX(-50%);
      background: var(--chativa-primary-color, #4f46e5);
      color: #fff;
      font-size: 0.75rem;
      font-weight: 600;
      padding: 6px 14px;
      border-radius: 999px;
      cursor: pointer;
      border: none;
      box-shadow: 0 4px 14px rgba(79,70,229,0.35);
      display: flex;
      align-items: center;
      gap: 6px;
      animation: pill-in 0.2s ease;
      white-space: nowrap;
      z-index: 10;
    }

    @keyframes pill-in {
      from { opacity: 0; transform: translateX(-50%) translateY(8px); }
      to   { opacity: 1; transform: translateX(-50%) translateY(0); }
    }

    /* Reconnecting banner */
    .reconnecting-banner {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 14px;
      background: #fefce8;
      border: 1px solid #fde047;
      border-radius: 10px;
      margin-bottom: 8px;
      font-size: 0.8125rem;
      color: #854d0e;
      flex-shrink: 0;
    }

    .mini-spinner {
      width: 14px;
      height: 14px;
      border: 2px solid #fde047;
      border-top-color: #854d0e;
      border-radius: 50%;
      animation: spin 0.8s linear infinite;
      flex-shrink: 0;
    }

    /* Error state */
    .error-state {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      flex: 1;
      gap: 14px;
      padding: 24px;
      text-align: center;
    }

    .error-icon {
      width: 52px;
      height: 52px;
      border-radius: 50%;
      background: #fee2e2;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .error-icon svg { width: 26px; height: 26px; color: #ef4444; }

    .error-title { font-size: 0.9375rem; font-weight: 600; color: #0f172a; margin: 0; }
    .error-subtitle { font-size: 0.8125rem; color: #64748b; margin: 0; }

    .retry-btn {
      padding: 8px 20px;
      background: var(--chativa-primary-color, #4f46e5);
      color: #fff;
      border: none;
      border-radius: 20px;
      font-size: 0.875rem;
      font-weight: 600;
      cursor: pointer;
      transition: opacity 0.15s;
    }

    .retry-btn:hover { opacity: 0.88; }
  `;

  private _onLangChange = () => { this.requestUpdate(); };

  /** Id of the user message being edited inline, or null. */
  @state() private _editingId: string | null = null;
  @state() private _editText = "";

  private _unsubscribeMessages!: () => void;
  private _unsubscribeChatStore!: () => void;
  private _isAtBottom = true;
  private _hasNewMessages = false;
  private _prevMessageCount = 0;
  private _prevVersion = 0;
  private _prevIsTyping = false;
  private _prevToolCallCount = 0;
  /** Set to true while a history load is in-flight; cleared in updated(). */
  private _prevIsLoadingHistory = false;
  /** scrollHeight captured just before history load starts. */
  private _scrollHeightBeforeHistory = 0;
  /**
   * False until the list has been pinned to the bottom once. The first pin
   * (widget opened with history, or the first batch of messages) must not use
   * the list's CSS smooth scrolling, which would crawl through the whole
   * history from the top.
   */
  private _initialPinDone = false;
  /** True while the short first-open glide runs; scroll events are ignored meanwhile. */
  private _gliding = false;
  /** Set when the user takes over (wheel, touch, key, load-more); the glide stops where it is. */
  private _glideCancelled = false;
  private _cancelGlide = () => {
    if (this._gliding) this._glideCancelled = true;
  };

  private get _list(): Element | null {
    return this.shadowRoot?.querySelector(".list") ?? null;
  }

  connectedCallback() {
    super.connectedCallback();
    this._unsubscribeMessages = messageStore.subscribe(() =>
      this.requestUpdate()
    );
    this._unsubscribeChatStore = chatStore.subscribe(() =>
      this.requestUpdate()
    );
    i18next.on("languageChanged", this._onLangChange);
    this.addEventListener("chativa-edit-start", this._onEditStart as EventListener);
  }

  disconnectedCallback() {
    this.removeEventListener("chativa-edit-start", this._onEditStart as EventListener);
    this._unsubscribeMessages?.();
    this._unsubscribeChatStore?.();
    i18next.off("languageChanged", this._onLangChange);
    const list = this._list;
    list?.removeEventListener("scroll", this._onScroll);
    for (const type of ["wheel", "touchstart", "keydown"]) list?.removeEventListener(type, this._cancelGlide);
    super.disconnectedCallback();
  }

  private _onScroll = () => {
    const list = this._list;
    if (!list || this._gliding) return;
    const threshold = 60;
    this._isAtBottom =
      list.scrollTop + list.clientHeight >= list.scrollHeight - threshold;
    if (this._isAtBottom) {
      this._hasNewMessages = false;
      this.requestUpdate();
    }
  };

  firstUpdated() {
    const list = this._list;
    list?.addEventListener("scroll", this._onScroll, { passive: true });
    for (const type of ["wheel", "touchstart", "keydown"]) list?.addEventListener(type, this._cancelGlide, { passive: true });
  }

  updated() {
    const { messages, version } = messageStore.getState();
    const currentCount = messages.length;
    const { isTyping, isLoadingHistory, activeToolCalls } = chatStore.getState();

    const typingChanged = isTyping !== this._prevIsTyping;
    this._prevIsTyping = isTyping;

    // The live tool-activity strip appearing/growing changes list height
    const toolCallsChanged = activeToolCalls.length !== this._prevToolCallCount;
    this._prevToolCallCount = activeToolCalls.length;

    // Detect when history loading just finished (true → false transition)
    const historyJustLoaded = this._prevIsLoadingHistory && !isLoadingHistory;
    this._prevIsLoadingHistory = isLoadingHistory;

    if (historyJustLoaded && this._scrollHeightBeforeHistory > 0) {
      // Restore scroll so the user stays at the same visual position after prepend
      requestAnimationFrame(() => {
        const list = this._list;
        if (list) {
          const delta = list.scrollHeight - this._scrollHeightBeforeHistory;
          list.scrollTop += delta;
        }
        this._scrollHeightBeforeHistory = 0;
      });
      this._prevMessageCount = currentCount;
      this._prevVersion = version;
      return;
    }

    const countIncreased = currentCount > this._prevMessageCount;
    // True when an existing message was mutated (e.g. GenUI chunk appended)
    const storeUpdated = version > this._prevVersion;
    this._prevMessageCount = currentCount;
    this._prevVersion = version;

    // While history is being prepended at the top, skip auto-scroll logic entirely
    if (isLoadingHistory) return;

    // After /clear — reset scroll flags
    if (currentCount === 0) {
      // `_hasNewMessages` is not reactive — re-render so a pill shown before
      // the clear does not linger over the empty list.
      const hadPill = this._hasNewMessages;
      this._hasNewMessages = false;
      this._isAtBottom = true;
      this._initialPinDone = false;
      if (hadPill) this.requestUpdate();
      return;
    }

    if (countIncreased) {
      // New message arrived
      if (this._isAtBottom) {
        this._pinToBottom();
      } else {
        this._hasNewMessages = true;
        this.requestUpdate();
      }
    } else if (storeUpdated && this._isAtBottom) {
      // Existing message updated (GenUI chunk, status change, etc.) — keep pinned
      this._pinToBottom();
    } else if (storeUpdated && !this._isAtBottom) {
      // GenUI update while user is scrolled up — show pill
      this._hasNewMessages = true;
      this.requestUpdate();
    } else if ((typingChanged || toolCallsChanged) && this._isAtBottom) {
      this._pinToBottom();
    }
  }

  private _pinToBottom() {
    requestAnimationFrame(() => {
      if (!this._isAtBottom || this._gliding) return;
      const list = this._list as HTMLElement | null;
      if (!list) return;
      if (!this._initialPinDone) {
        this._initialPinDone = true;
        this._glideToBottom(list);
        return;
      }
      list.scrollTop = list.scrollHeight;
    });
  }

  /**
   * First pin: jump to one screen above the bottom, then glide the last screen
   * in ~250 ms. Long histories no longer crawl from the top, and the opening
   * still shows a short, smooth motion. Reduced motion → instant jump.
   */
  private _glideToBottom(list: HTMLElement) {
    const previousBehavior = list.style.scrollBehavior;
    list.style.scrollBehavior = "auto"; // each step must land instantly
    const bottom = () => Math.max(0, list.scrollHeight - list.clientHeight);
    const reduceMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const finish = () => {
      list.scrollTop = list.scrollHeight;
      list.style.scrollBehavior = previousBehavior;
      this._gliding = false;
      this._isAtBottom = true;
    };
    // The user took over: stop where we are and let the scroll handler decide.
    const abort = () => {
      list.style.scrollBehavior = previousBehavior;
      this._gliding = false;
      this._glideCancelled = false;
      this._onScroll();
    };

    const distance = bottom() - list.scrollTop;
    if (reduceMotion || distance <= 0) {
      finish();
      return;
    }

    this._gliding = true;
    this._glideCancelled = false;
    const glide = Math.min(distance, list.clientHeight);
    list.scrollTop = bottom() - glide;
    const duration = 250;
    let start: number | null = null;
    const step = (now: number) => {
      if (!this.isConnected) return finish();
      if (this._glideCancelled) return abort();
      start ??= now;
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3); // easeOutCubic
      // Re-read the target each frame: images and GenUI may still grow the list.
      list.scrollTop = bottom() - glide * (1 - eased);
      if (t < 1) requestAnimationFrame(step);
      else finish();
    };
    requestAnimationFrame(step);
  }

  private _scrollToBottom() {
    const list = this._list;
    if (!list) return;
    list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
    this._isAtBottom = true;
    this._hasNewMessages = false;
    this.requestUpdate();
  }

  private _retry() {
    this.dispatchEvent(
      new CustomEvent("chat-retry", { bubbles: true, composed: true })
    );
  }

  private _loadHistory() {
    this._cancelGlide();
    // Capture scrollHeight now; updated() will apply the delta after data loads
    this._scrollHeightBeforeHistory = this._list?.scrollHeight ?? 0;
    this.dispatchEvent(
      new CustomEvent("chat-load-history", { bubbles: true, composed: true })
    );
  }

  // ── Inline edit of the latest user message ─────────────────────────

  private _onEditStart = (e: CustomEvent<{ messageId: string }>) => {
    const msg = messageStore.getState().messages.find((m) => m.id === e.detail.messageId);
    if (!msg) return;
    this._editingId = msg.id;
    this._editText = String(msg.data?.text ?? "");
    this.updateComplete.then(() => {
      const ta = this.shadowRoot?.querySelector<HTMLTextAreaElement>(".edit-input");
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    });
  };

  private _cancelEdit() {
    this._editingId = null;
    this._editText = "";
  }

  private _saveEdit() {
    const messageId = this._editingId;
    const text = this._editText.trim();
    if (!messageId || !text) return;
    this._cancelEdit();
    this.dispatchEvent(
      new CustomEvent("chativa-edit-message", {
        bubbles: true,
        composed: true,
        detail: { messageId, text },
      }),
    );
  }

  private _onEditKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation(); // don't let the widget's Escape handler close the chat
      this._cancelEdit();
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      this._saveEdit();
    }
  }

  private _renderEditForm() {
    return html`
      <div class="edit-form">
        <textarea
          class="edit-input"
          dir="auto"
          aria-label=${t("message.editLabel")}
          .value=${this._editText}
          @input=${(e: Event) => { this._editText = (e.target as HTMLTextAreaElement).value; }}
          @keydown=${this._onEditKeyDown}
        ></textarea>
        <div class="edit-buttons">
          <button type="button" class="edit-btn cancel" @click=${this._cancelEdit}>
            ${t("message.editCancel")}
          </button>
          <button
            type="button"
            class="edit-btn save"
            ?disabled=${!this._editText.trim()}
            @click=${this._saveEdit}
          >${t("message.editSave")}</button>
        </div>
      </div>
    `;
  }

  private _renderMessage(
    msg: StoredMessage,
    i: number,
    messages: StoredMessage[],
    actionInputs: MessageActionInputs,
  ) {
    const tag = msg.component
      ? resolveTag(msg.component)
      : "default-text-message";
    const next = messages[i + 1];
    const isLastInGroup = !next || next.from !== msg.from;
    const isBot = msg.from !== "user";
    const element = staticHtml`<${unsafeStatic(tag)}
      .messageData=${msg.data}
      .sender=${msg.from ?? "bot"}
      .messageId=${msg.id}
      .timestamp=${isLastInGroup ? (msg.timestamp ?? 0) : 0}
      .hideAvatar=${!isLastInGroup}
      .status=${msg.status ?? "sent"}
    ></${unsafeStatic(tag)}>`;
    // The action bar attaches at list level so every message type — text,
    // buttons, card, carousel, custom or GenUI — gets it without implementing it.
    const builtIns = resolveBuiltInActions(msg, actionInputs);
    const isLatest = builtIns.regenerate || builtIns.edit;
    const actions = html`
      <message-actions
        class="message-actions"
        .message=${msg}
        .isLatest=${isLatest}
        .builtIns=${builtIns}
      ></message-actions>
    `;
    const avatarCfg = chatStore.getState().theme.avatar;

    if (!isBot) {
      if (msg.id === this._editingId) return this._renderEditForm();
      const offset = avatarCfg?.showUser !== false ? "avatar-offset" : "";
      return html`
        <div class="user-message">
          ${element}
          <div class="message-toolbar ${offset}">${actions}</div>
        </div>
      `;
    }

    const showBotAvatar = avatarCfg?.showBot !== false;

    // Like/dislike sits in the same toolbar, so every bot message type gets it
    // too. Order (inline-start → inline-end): feedback, then the action bar,
    // whose "⋮" menu therefore always ends up last.
    const rendered = html`
      <div class="bot-message">
        ${element}
        <div class="message-toolbar ${showBotAvatar ? "avatar-offset" : ""}">
          <message-feedback
            class="message-feedback"
            .messageId=${msg.id}
            .messageData=${msg.data ?? {}}
          ></message-feedback>
          ${actions}
        </div>
      </div>
    `;

    // Tool-call trace attaches at list level so every message type — built-in
    // or custom (e.g. a GenUI weather widget) — gets the activity line above it.
    const toolCalls = msg.data?.toolCalls as ToolCall[] | undefined;
    // Array.isArray also shields against connector-supplied non-array values
    // (data.toolCalls passes through core with only an undefined check).
    if (!Array.isArray(toolCalls) || toolCalls.length === 0) return rendered;

    return html`
      <div class="tool-activity-attached ${showBotAvatar ? "avatar-offset" : ""}">
        <tool-call-activity .toolCalls=${toolCalls}></tool-call-activity>
      </div>
      ${rendered}
    `;
  }

  private _renderConversationDisclaimer() {
    const { conversationStartText } = resolveDisclaimerContent(
      chatStore.getState().theme.disclaimer,
    );
    if (!conversationStartText) {
      return null;
    }

    return html`
      <aside class="conversation-disclaimer" role="note">
        ${conversationStartText}
      </aside>
    `;
  }

  render() {
    const messages = messageStore.getState().messages;
    const { connectorStatus, isTyping, typingMessage, reconnectAttempt, hasMoreHistory, isLoadingHistory, searchQuery, activeToolCalls, theme, messageActionSupport } = chatStore.getState();
    const actionInputs: MessageActionInputs = {
      messages,
      config: theme.messageActions,
      support: messageActionSupport,
      isTyping,
    };

    const displayMessages = searchQuery
      ? messages.filter((msg) => {
          const text = (msg.data?.text as string | undefined) ?? "";
          const q = searchQuery.toLowerCase();
          if (text.toLowerCase().includes(q)) return true;
          try { return JSON.stringify(msg.data).toLowerCase().includes(q); }
          catch { return false; }
        })
      : messages;

    // Error state: all reconnect attempts exhausted
    if (connectorStatus === "error") {
      return html`
        <div class="list">
          ${this._renderConversationDisclaimer()}
          <div class="error-state">
            <div class="error-icon">
              <svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/>
              </svg>
            </div>
            <p class="error-title">${t("messageList.errorTitle")}</p>
            <p class="error-subtitle">${t("messageList.errorSubtitle")}</p>
            <button class="retry-btn" @click=${this._retry}>${t("messageList.retry")}</button>
          </div>
        </div>
      `;
    }

    // Initial connecting (no messages yet)
    if ((connectorStatus === "connecting" || connectorStatus === "idle") && messages.length === 0) {
      return html`
        <div class="list">
          ${this._renderConversationDisclaimer()}
          <div class="connecting" role="status" aria-label="${t("messageList.connecting")}">
            <div class="spinner" aria-hidden="true"></div>
            <p class="connecting-text" aria-hidden="true">${t("messageList.connecting")}</p>
          </div>
        </div>
      `;
    }

    return html`
      <div
        class="list"
        role="log"
        aria-live="polite"
        aria-label="${t("messageList.ariaLabel")}"
        aria-relevant="additions"
      >
        ${this._renderConversationDisclaimer()}

        ${connectorStatus === "connecting" && messages.length > 0 ? html`
          <div class="reconnecting-banner" role="status">
            <div class="mini-spinner" aria-hidden="true"></div>
            ${t("messageList.reconnecting", { attempt: reconnectAttempt })}
          </div>
        ` : null}

        ${hasMoreHistory ? html`
          <button
            class="load-more-btn"
            ?disabled=${isLoadingHistory}
            @click=${this._loadHistory}
          >
            ${isLoadingHistory
              ? html`<div class="mini-spinner" role="status" aria-label="${t("messageList.loadingHistory")}"></div>`
              : html`<span aria-hidden="true">↑</span> ${t("messageList.loadMore", { defaultValue: "Load previous messages" })}`}
          </button>
        ` : null}

        ${searchQuery ? html`
          <div class="search-result-bar" role="status" aria-live="polite">
            ${displayMessages.length === 0
              ? t("messageList.searchEmpty")
              : t("messageList.searchResult", { count: displayMessages.length })}
          </div>
        ` : null}

        ${displayMessages.length === 0 && !searchQuery
          ? html`
              <div class="empty" aria-label="${t("messageList.emptyTitle")}">
                <div class="empty-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
                    <path
                      d="M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zm-2 10H6V10h12v2zm0-3H6V7h12v2z"
                    />
                  </svg>
                </div>
                <p class="empty-title">${t("messageList.emptyTitle")}</p>
                <p class="empty-subtitle">${t("messageList.emptySubtitle")}</p>
              </div>
            `
          : displayMessages.map((msg, i) => this._renderMessage(msg, i, displayMessages, actionInputs))}

        ${activeToolCalls.length > 0 ? html`
          <div class="tool-activity-live" role="status">
            <tool-call-activity live .toolCalls=${activeToolCalls}></tool-call-activity>
          </div>
        ` : null}

        ${isTyping ? html`
          <div
            class="typing-bubble"
            role="status"
            aria-label="${t("messageList.typingIndicator")}"
          >
            <span class="typing-dot" aria-hidden="true"></span>
            <span class="typing-dot" aria-hidden="true"></span>
            <span class="typing-dot" aria-hidden="true"></span>
            ${typingMessage ? html`
              <span class="typing-text" aria-hidden="true">
                ${typingMessage}
              </span>
            ` : null}
          </div>
        ` : null}
      </div>
      ${this._hasNewMessages ? html`
        <button class="new-msg-pill" @click=${this._scrollToBottom}>
          <span aria-hidden="true">↓</span> ${t("messageList.newMessage")}
        </button>
      ` : null}
    `;
  }
}

export default ChatMessageList;
