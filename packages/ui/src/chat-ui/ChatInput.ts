import { LitElement, html, css, nothing, svg } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { t } from "@chativa/core";
import i18next from "../i18n/i18n";
import {
  chatStore,
  SlashCommandRegistry,
  SpeechRegistry,
  EventBus,
  resolveText,
  type ISlashCommand,
  type RecordedAudio,
  type SpeechErrorReason,
} from "@chativa/core";
import { renderIcon } from "../utils/icons";
import { canShowDictation, canShowVoiceMessages, canShowVoiceMode } from "../voice/availability";
import { formatDuration } from "./AudioMessage";
import "./EmojiPicker";

/** Recordings shorter than this are treated as an accidental tap and dropped. */
const MIN_RECORDING_MS = 400;
/** Hold-to-record: a press shorter than this is a tap. */
const HOLD_MS = 300;
/** Hold-to-record: slide this far up to lock the recording. */
const LOCK_DISTANCE_PX = 60;
/** Hold-to-record: slide this far towards the start edge to cancel. */
const CANCEL_DISTANCE_PX = 80;

@customElement("chat-input")
class ChatInput extends LitElement {
  static override styles = css`
    :host {
      display: block;
      flex-shrink: 0;
      position: relative;
    }

    .input-area {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px 12px 12px;
      background: var(--chativa-background, #ffffff);
      border-top: 1px solid #f1f5f9;
      position: relative;
    }

    .input-area.drag-over {
      background: #ede9fe;
      border-top-color: var(--chativa-primary-color, #4f46e5);
    }

    .icon-btn {
      width: 34px;
      height: 34px;
      border-radius: 50%;
      border: none;
      background: transparent;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #94a3b8;
      flex-shrink: 0;
      padding: 0;
      transition: color 0.15s, background 0.15s;
    }

    .icon-btn:hover {
      color: #64748b;
      background: #f1f5f9;
    }

    .icon-btn.active {
      color: var(--chativa-primary-color, #4f46e5);
      background: #ede9fe;
    }

    .icon-btn svg {
      width: 20px;
      height: 20px;
    }

    .text-input {
      flex: 1;
      min-width: 0;
      min-height: 36px;
      max-height: 120px;
      padding: 8px 14px;
      border: 1.5px solid #e2e8f0;
      border-radius: 18px;
      font-size: 0.875rem;
      line-height: 1.4;
      color: #0f172a;
      background: #f8fafc;
      outline: none;
      font-family: inherit;
      transition: border-color 0.15s, background 0.15s;
      resize: none;
      overflow-y: auto;
      box-sizing: border-box;
      display: block;
    }

    .text-input::placeholder {
      color: #94a3b8;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* More buttons (voice) — tighter row so the text field keeps its room. */
    .input-area.compact {
      gap: 4px;
      padding-inline: 8px;
    }

    .input-area.compact .icon-btn:not(.mic-btn) {
      width: 30px;
      height: 30px;
    }

    .input-area.compact .text-input {
      padding-inline: 12px;
    }

    .text-input:focus {
      border-color: var(--chativa-primary-color, #4f46e5);
      background: #ffffff;
    }

    .text-input:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .input-area.disconnected {
      opacity: 0.6;
      pointer-events: none;
    }

    .send-btn {
      width: 36px;
      height: 36px;
      border-radius: 50%;
      border: none;
      background: var(--chativa-primary-color, #4f46e5);
      color: white;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      padding: 0;
      transition: opacity 0.15s, transform 0.15s;
    }

    .send-btn:hover {
      opacity: 0.9;
    }

    .send-btn:active {
      transform: scale(0.92);
    }

    .send-btn:disabled {
      opacity: 0.4;
      cursor: not-allowed;
      transform: none;
    }

    .send-btn svg {
      width: 18px;
      height: 18px;
    }

    /* The paper plane points along the reading direction. */
    :host(:dir(rtl)) .send-btn svg {
      transform: scaleX(-1);
    }

    /* Hidden file input */
    .file-input {
      display: none;
    }

    /* File previews */
    .file-previews {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding: 8px 12px 0;
      background: #ffffff;
    }

    .file-chip {
      display: flex;
      align-items: center;
      gap: 6px;
      padding-block: 4px;
      padding-inline: 8px 10px;
      background: #f1f5f9;
      border: 1px solid #e2e8f0;
      border-radius: 999px;
      font-size: 0.75rem;
      color: #374151;
      max-width: 200px;
    }

    .file-chip-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .file-chip-size {
      color: #94a3b8;
      flex-shrink: 0;
    }

    .file-chip-remove {
      flex-shrink: 0;
      width: 16px;
      height: 16px;
      border: none;
      background: none;
      padding: 0;
      cursor: pointer;
      color: #94a3b8;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 50%;
      transition: background 0.1s, color 0.1s;
    }

    .file-chip-remove:hover {
      background: #e2e8f0;
      color: #374151;
    }

    /* Emoji picker popup */
    .picker-popup {
      position: absolute;
      bottom: calc(100% + 8px);
      inset-inline-start: 8px;
      z-index: 100;
    }

    /* Slash command popup */
    .slash-popup {
      position: absolute;
      bottom: calc(100% + 8px);
      inset-inline-start: 12px;
      inset-inline-end: 12px;
      z-index: 101;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      box-shadow: 0 8px 24px rgba(0,0,0,0.12);
      overflow: hidden;
    }

    .slash-item {
      display: flex;
      align-items: baseline;
      gap: 8px;
      padding: 9px 14px;
      cursor: pointer;
      transition: background 0.1s;
      border: none;
      background: none;
      width: 100%;
      text-align: start;
    }

    .slash-item:hover,
    .slash-item.focused {
      background: #f1f5f9;
    }

    .slash-item-name {
      font-size: 0.875rem;
      font-weight: 600;
      color: var(--chativa-primary-color, #4f46e5);
      white-space: nowrap;
    }

    .slash-item-usage {
      font-size: 0.8125rem;
      color: #94a3b8;
      white-space: nowrap;
    }

    .slash-item-desc {
      font-size: 0.8125rem;
      color: #64748b;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* ── Voice: record button, recording bar, voice-mode button ── */
    .mic-btn,
    .voice-mode-btn {
      width: 36px;
      height: 36px;
    }

    .mic-btn {
      background: var(--chativa-primary-color, #4f46e5);
      color: #ffffff;
      /* hold-to-record: keep touch drags from scrolling or opening a menu */
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
      -webkit-touch-callout: none;
    }

    .mic-btn:hover {
      background: var(--chativa-primary-color, #4f46e5);
      color: #ffffff;
      opacity: 0.9;
    }

    .recording-bar {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 36px;
      padding: 0 14px;
      border-radius: 18px;
      background: #fef2f2;
      color: #991b1b;
      font-size: 0.875rem;
    }

    .rec-dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: #dc2626;
      flex-shrink: 0;
    }

    @media (prefers-reduced-motion: no-preference) {
      .rec-dot { animation: recPulse 1.2s ease-in-out infinite; }
    }

    @keyframes recPulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.3; }
    }

    .rec-label {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .recording-bar.hold .rec-label {
      flex: 1;
      font-size: 0.75rem;
    }

    .recording-bar.hold .rec-level {
      display: none;
    }

    .rec-time {
      font-variant-numeric: tabular-nums;
      font-weight: 600;
    }

    .rec-level {
      flex: 1;
      height: 4px;
      border-radius: 2px;
      background: rgba(220, 38, 38, 0.15);
      overflow: hidden;
    }

    .rec-level-fill {
      height: 100%;
      background: #dc2626;
      transition: width 0.1s linear;
    }

    .icon-btn.dictating {
      color: #dc2626;
      background: #fef2f2;
    }

    @media (prefers-reduced-motion: no-preference) {
      .icon-btn.dictating svg { animation: recPulse 1.2s ease-in-out infinite; }
    }

    .voice-error {
      margin: 0 12px 8px;
      padding: 6px 10px;
      border-radius: 8px;
      background: #fef2f2;
      color: #991b1b;
      font-size: 0.75rem;
    }

    /* ── Mobile: prevent iOS auto-zoom on input focus ──────── */
    @media (max-width: 480px) {
      .text-input {
        font-size: 1rem; /* ≥16px stops iOS Safari from zooming */
      }
    }
  `;

  @property({ type: String }) value = "";
  @state() private _pickerOpen = false;
  @state() private _files: File[] = [];
  @state() private _dragOver = false;
  @state() private _slashMatches: ISlashCommand[] = [];
  @state() private _slashFocusIdx = 0;
  @state() private _recording = false;
  @state() private _recordElapsed = 0;
  @state() private _recordLevel = 0;
  @state() private _voiceError: SpeechErrorReason | null = null;

  private _onLangChange = () => { this.requestUpdate(); };
  private _unsubscribeChatStore!: () => void;
  private _recordTimer: ReturnType<typeof setInterval> | null = null;
  private _recordStartedAt = 0;
  /** Set while `recorder.start()` is pending, so a second tap cannot start twice. */
  private _recordStarting = false;
  /** Hold-to-record: the mic is being held — releasing sends, sliding locks or cancels. */
  @state() private _holdMode = false;
  /** The recording was locked by sliding up; announced through the status bar. */
  @state() private _recordLocked = false;
  /** The pointer pressing the mic, while it is down. */
  private _micGesture: { pointerId: number; x: number; y: number; t0: number; rtl: boolean } | null = null;
  private _holdTimer: ReturnType<typeof setTimeout> | null = null;

  // ── Voice messages ────────────────────────────────────────

  /**
   * Hold-to-record (WhatsApp style). Pressing the mic starts recording; a
   * quick tap leaves it running with the send / cancel buttons. Held longer,
   * releasing sends, sliding up locks and sliding towards the start edge
   * cancels. The mic button leaves the DOM once the recording bar renders,
   * so the pointer is tracked on the document.
   */
  private _onMicPointerDown(e: PointerEvent) {
    if (e.button !== 0 || (e.currentTarget as HTMLButtonElement).disabled || this._micGesture) return;
    this._micGesture = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      t0: Date.now(),
      rtl: getComputedStyle(this).direction === "rtl",
    };
    document.addEventListener("pointermove", this._onMicPointerMove);
    document.addEventListener("pointerup", this._onMicPointerUp);
    document.addEventListener("pointercancel", this._onMicPointerCancel);
    this._holdTimer = setTimeout(() => {
      this._holdTimer = null;
      if (this._micGesture && this._recording) this._holdMode = true;
    }, HOLD_MS);
    void this._startRecording();
  }

  private _isMicPointer(e: PointerEvent): boolean {
    return this._micGesture !== null && e.pointerId === this._micGesture.pointerId;
  }

  private _onMicPointerMove = (e: PointerEvent) => {
    const g = this._micGesture;
    if (!g || !this._isMicPointer(e) || !this._recording) return;
    const dy = g.y - e.clientY;
    const towardsStart = g.rtl ? e.clientX - g.x : g.x - e.clientX;
    if (dy >= LOCK_DISTANCE_PX) this._lockRecording();
    else if (towardsStart >= CANCEL_DISTANCE_PX) this._cancelRecording();
  };

  private _onMicPointerUp = (e: PointerEvent) => {
    if (!this._isMicPointer(e)) return;
    const hold = this._holdMode;
    this._endMicGesture();
    // A tap (released early) keeps recording with the send / cancel buttons.
    if (hold) void this._finishRecording();
  };

  /** The browser took the pointer away — keep what was recorded, locked. */
  private _onMicPointerCancel = (e: PointerEvent) => {
    if (!this._isMicPointer(e)) return;
    if (this._holdMode) this._lockRecording();
    else this._endMicGesture();
  };

  /** Switch from hold mode to the hands-free recording bar. */
  private _lockRecording() {
    this._endMicGesture();
    this._recordLocked = true;
  }

  private _endMicGesture() {
    if (this._holdTimer !== null) clearTimeout(this._holdTimer);
    this._holdTimer = null;
    this._holdMode = false;
    if (!this._micGesture) return;
    this._micGesture = null;
    document.removeEventListener("pointermove", this._onMicPointerMove);
    document.removeEventListener("pointerup", this._onMicPointerUp);
    document.removeEventListener("pointercancel", this._onMicPointerCancel);
  }

  private async _startRecording() {
    const recorder = SpeechRegistry.getRecorder();
    if (!recorder || this._recording || this._recordStarting) return;
    this._abortDictation();
    this._voiceError = null;
    this._recordStarting = true;
    try {
      await recorder.start();
    } catch (err) {
      this._recordStarting = false;
      const reason = ((err as { reason?: SpeechErrorReason })?.reason ?? "unknown") as SpeechErrorReason;
      this._voiceError = reason;
      EventBus.emit("voice_error", { reason, source: "recording" });
      return;
    }
    this._recordStarting = false;
    this._recording = true;
    this._recordLocked = false;
    // Still held after a slow start (e.g. the permission prompt) — hold mode now.
    if (this._micGesture && Date.now() - this._micGesture.t0 >= HOLD_MS) this._holdMode = true;
    this._recordStartedAt = Date.now();
    this._recordElapsed = 0;
    const maxMs = (chatStore.getState().theme.voice?.maxRecordingSeconds ?? 120) * 1000;
    this._recordTimer = setInterval(() => {
      this._recordElapsed = Date.now() - this._recordStartedAt;
      this._recordLevel = recorder.getLevel?.() ?? 0;
      if (this._recordElapsed >= maxMs) void this._finishRecording();
    }, 150);
    this.updateComplete.then(() => {
      this.shadowRoot?.querySelector<HTMLElement>(".rec-send")?.focus();
    });
  }

  private _stopTimer() {
    if (this._recordTimer !== null) clearInterval(this._recordTimer);
    this._recordTimer = null;
  }

  /** Stop and send the recording. */
  private async _finishRecording() {
    this._endMicGesture();
    const recorder = SpeechRegistry.getRecorder();
    if (!recorder || !this._recording) return;
    this._stopTimer();
    this._recording = false;
    let audio: RecordedAudio;
    try {
      audio = await recorder.stop();
    } catch {
      return;
    }
    if (audio.durationMs < MIN_RECORDING_MS || audio.blob.size === 0) return;
    this.dispatchEvent(
      new CustomEvent<RecordedAudio>("send-audio", { detail: audio, bubbles: true, composed: true }),
    );
    this._focusTextarea();
  }

  /** Stop and throw the recording away. */
  private _cancelRecording() {
    this._endMicGesture();
    if (!this._recording) return;
    this._stopTimer();
    this._recording = false;
    SpeechRegistry.getRecorder()?.cancel();
    this._focusTextarea();
  }

  private _focusTextarea() {
    this.updateComplete.then(() => {
      this.shadowRoot?.querySelector<HTMLElement>(".text-input, .mic-btn")?.focus();
    });
  }

  private _onRecordingKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      this._cancelRecording();
    }
  };

  // ── Dictation (speech-to-text into the input) ─────────────

  @state() private _dictating = false;
  /** Text already in the input when dictation started; speech is appended to it. */
  private _dictationBase = "";

  private _toggleDictation() {
    if (this._dictating) this._stopDictation();
    else this._startDictation();
  }

  private _startDictation() {
    const recognizer = SpeechRegistry.getRecognizer();
    if (!recognizer?.isSupported() || this._dictating) return;
    this._voiceError = null;
    this._dictationBase = this.value.trimEnd();
    const compose = (heard: string) =>
      [this._dictationBase, heard.trim()].filter(Boolean).join(" ");
    recognizer.onResult((r) => {
      if (!this._dictating) return;
      this.value = compose(r.text);
      this._resizeTextarea();
    });
    recognizer.onError((e) => {
      if (!this._dictating || e.reason === "aborted") return;
      // Silence is not an error worth a banner — just stop.
      if (e.reason !== "no-speech") this._voiceError = e.reason;
      EventBus.emit("voice_error", { reason: e.reason, source: "recognition" });
    });
    recognizer.onEnd(() => {
      if (!this._dictating) return;
      this._dictating = false;
      EventBus.emit("voice_dictation_ended", { text: this.value });
      this._focusTextarea();
    });
    this._dictating = true;
    const lang = chatStore.getState().theme.voice?.lang || i18next.language || "en";
    recognizer.start({ lang, interim: true });
    EventBus.emit("voice_dictation_started", undefined);
  }

  /** Stop listening; the recognised text stays in the input for review. */
  private _stopDictation() {
    if (!this._dictating) return;
    SpeechRegistry.getRecognizer()?.stop();
  }

  /** Stop listening and discard nothing typed so far, without waiting for a final result. */
  private _abortDictation() {
    if (!this._dictating) return;
    this._dictating = false;
    SpeechRegistry.getRecognizer()?.abort();
  }

  private _resizeTextarea() {
    this.updateComplete.then(() => {
      const ta = this.shadowRoot?.querySelector<HTMLTextAreaElement>(".text-input");
      if (!ta) return;
      ta.style.height = "auto";
      ta.style.height = `${ta.scrollHeight}px`;
    });
  }

  private _startVoiceMode() {
    this._abortDictation();
    this.dispatchEvent(new CustomEvent("voice-mode-start", { bubbles: true, composed: true }));
  }

  private _voiceErrorText(reason: SpeechErrorReason): string {
    switch (reason) {
      case "not-allowed": return t("voice.error.notAllowed");
      case "unsupported": return t("voice.error.unsupported");
      case "network": return t("voice.error.network");
      default: return t("voice.error.generic");
    }
  }

  // ── Text input ────────────────────────────────────────────

  private _onInput(e: Event) {
    const el = e.target as HTMLTextAreaElement;
    this.value = el.value;
    this._voiceError = null;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
    this._updateSlashMatches();
  }

  private _updateSlashMatches() {
    if (this.value.startsWith("/")) {
      const query = this.value.slice(1).toLowerCase();
      this._slashMatches = SlashCommandRegistry.list().filter(
        (cmd) => cmd.name.toLowerCase().startsWith(query)
      );
      this._slashFocusIdx = 0;
    } else {
      this._slashMatches = [];
    }
  }

  private _onKeyDown(e: KeyboardEvent) {
    // Navigate slash popup with arrow keys
    if (this._slashMatches.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        this._slashFocusIdx = (this._slashFocusIdx + 1) % this._slashMatches.length;
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        this._slashFocusIdx =
          (this._slashFocusIdx - 1 + this._slashMatches.length) % this._slashMatches.length;
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && this._slashMatches.length > 0)) {
        e.preventDefault();
        this._selectSlashCommand(this._slashMatches[this._slashFocusIdx]);
        return;
      }
      if (e.key === "Escape") {
        this._slashMatches = [];
        return;
      }
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      this._send();
    }
    if (e.key === "Escape" && this._pickerOpen) {
      this._pickerOpen = false;
    }
    if (e.key === "Escape" && this._dictating) {
      e.stopPropagation();
      this._stopDictation();
    }
  }

  private _selectSlashCommand(cmd: ISlashCommand) {
    this.value = `/${cmd.name} `;
    this._slashMatches = [];
    this.updateComplete.then(() => {
      const ta = this.shadowRoot?.querySelector<HTMLTextAreaElement>(".text-input");
      if (ta) {
        ta.focus();
        ta.style.height = "auto";
        ta.style.height = `${ta.scrollHeight}px`;
      }
    });
  }

  private _send() {
    this._abortDictation();
    const text = this.value.trim();
    const hasFiles = this._files.length > 0;

    // Execute slash command if exact match
    if (text.startsWith("/")) {
      const parts = text.slice(1).split(" ");
      const name = parts[0];
      const args = parts.slice(1).join(" ");
      if (SlashCommandRegistry.execute(name, args)) {
        this.value = "";
        this._slashMatches = [];
        this._resetTextarea();
        return;
      }
    }

    if (hasFiles) {
      this.dispatchEvent(
        new CustomEvent<{ files: File[]; text: string }>("send-file", {
          detail: { files: [...this._files], text },
          bubbles: true,
          composed: true,
        })
      );
      this._files = [];
    }

    if (text && !hasFiles) {
      this.dispatchEvent(
        new CustomEvent<string>("send-message", {
          detail: text,
          bubbles: true,
          composed: true,
        })
      );
    } else if (text && hasFiles) {
      // text sent as part of send-file event — nothing extra needed
    }

    this.value = "";
    this._slashMatches = [];
    this._resetTextarea();
  }

  private _resetTextarea() {
    this.updateComplete.then(() => {
      const ta = this.shadowRoot?.querySelector<HTMLTextAreaElement>(".text-input");
      if (ta) ta.style.height = "auto";
    });
  }

  // ── Emoji picker ──────────────────────────────────────────

  private _togglePicker() {
    this._pickerOpen = !this._pickerOpen;
  }

  private _onEmojiSelect(e: CustomEvent<string>) {
    const emoji = e.detail;
    const ta = this.shadowRoot?.querySelector<HTMLTextAreaElement>(".text-input");
    if (ta) {
      const start = ta.selectionStart ?? this.value.length;
      const end = ta.selectionEnd ?? this.value.length;
      this.value = this.value.slice(0, start) + emoji + this.value.slice(end);
      this.updateComplete.then(() => {
        const el = this.shadowRoot?.querySelector<HTMLTextAreaElement>(".text-input");
        if (el) {
          el.focus();
          const pos = start + emoji.length;
          el.setSelectionRange(pos, pos);
        }
      });
    } else {
      this.value += emoji;
    }
    this._pickerOpen = false;
  }

  // ── File upload ───────────────────────────────────────────

  private _openFilePicker() {
    this.shadowRoot?.querySelector<HTMLInputElement>(".file-input")?.click();
  }

  private _onFileChange(e: Event) {
    const input = e.target as HTMLInputElement;
    if (input.files) this._addFiles(Array.from(input.files));
    input.value = "";
  }

  private _addFiles(files: File[]) {
    this._files = [...this._files, ...files];
  }

  /** Public API: add files from an external source (e.g. widget-level drag-drop). */
  addFiles(files: File[]) {
    this._addFiles(files);
  }

  private _removeFile(index: number) {
    this._files = this._files.filter((_, i) => i !== index);
  }

  private _formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  private _onDragOver(e: DragEvent) {
    e.preventDefault();
    this._dragOver = true;
  }

  private _onDragLeave() {
    this._dragOver = false;
  }

  private _onDrop(e: DragEvent) {
    e.preventDefault();
    e.stopPropagation(); // prevent widget-level handler from double-processing
    this._dragOver = false;
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) this._addFiles(Array.from(files));
  }

  // ── Document click (close popups) ─────────────────────────

  private _onDocumentClick = (e: MouseEvent) => {
    if (!this._pickerOpen && this._slashMatches.length === 0) return;
    const path = e.composedPath();
    if (!path.includes(this)) {
      this._pickerOpen = false;
      this._slashMatches = [];
    }
  };

  // ── Lifecycle ─────────────────────────────────────────────

  connectedCallback() {
    super.connectedCallback();
    document.addEventListener("click", this._onDocumentClick);
    i18next.on("languageChanged", this._onLangChange);
    this._unsubscribeChatStore = chatStore.subscribe(() => this.requestUpdate());
  }

  disconnectedCallback() {
    document.removeEventListener("click", this._onDocumentClick);
    i18next.off("languageChanged", this._onLangChange);
    this._unsubscribeChatStore?.();
    this._cancelRecording();
    this._abortDictation();
    super.disconnectedCallback();
  }

  // ── Render ────────────────────────────────────────────────

  private _renderRecording() {
    const max = (chatStore.getState().theme.voice?.maxRecordingSeconds ?? 120) * 1000;
    return html`
      <div class="input-area" @keydown=${this._onRecordingKeyDown}>
        <button
          class="icon-btn rec-cancel"
          type="button"
          aria-label=${t("voice.record.cancel")}
          title=${t("voice.record.cancel")}
          @click=${this._cancelRecording}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
          </svg>
        </button>
        <div class="recording-bar ${this._holdMode ? "hold" : ""}" role="status" aria-live="polite">
          <span class="rec-dot" aria-hidden="true"></span>
          <span class="rec-label">${this._holdMode
            ? t("voice.record.holdHint")
            : this._recordLocked ? t("voice.record.locked") : t("voice.record.recording")}</span>
          <span class="rec-level" aria-hidden="true">
            <span class="rec-level-fill" style="display:block;width:${Math.round(this._recordLevel * 100)}%"></span>
          </span>
          <span class="rec-time" aria-label=${t("voice.record.elapsed", { time: formatDuration(this._recordElapsed), max: formatDuration(max) })}>
            ${formatDuration(this._recordElapsed)}
          </span>
        </div>
        <button
          class="send-btn rec-send"
          type="button"
          aria-label=${t("voice.record.send")}
          title=${t("voice.record.send")}
          @click=${this._finishRecording}
        >
          <svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
            ${renderIcon("send", svg`<path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />`)}
          </svg>
        </button>
      </div>
    `;
  }

  render() {
    const hasText = this.value.trim().length > 0;
    const hasFiles = this._files.length > 0;
    const connected = chatStore.getState().connectorStatus === "connected";
    const showMic = !hasText && !hasFiles && canShowVoiceMessages();
    const showVoiceMode = canShowVoiceMode();

    if (this._recording) return this._renderRecording();

    return html`
      ${this._voiceError ? html`
        <div class="voice-error" role="alert">${this._voiceErrorText(this._voiceError)}</div>
      ` : nothing}
      ${this._files.length > 0 ? html`
        <div class="file-previews">
          ${this._files.map((f, i) => html`
            <div class="file-chip">
              <span class="file-chip-name" title=${f.name}>${f.name}</span>
              <span class="file-chip-size">${this._formatSize(f.size)}</span>
              <button
                class="file-chip-remove"
                type="button"
                aria-label="${t("input.removeFile", { name: f.name })}"
                @click=${() => this._removeFile(i)}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="10" height="10">
                  ${renderIcon("close", svg`<path d="M18 6L6 18M6 6l12 12" stroke-linecap="round"/>`)}
                </svg>
              </button>
            </div>
          `)}
        </div>
      ` : nothing}

      <div
        class="input-area ${connected ? "" : "disconnected"} ${this._dragOver ? "drag-over" : ""} ${showVoiceMode || canShowDictation() ? "compact" : ""}"
        @dragover=${this._onDragOver}
        @dragleave=${this._onDragLeave}
        @drop=${this._onDrop}
      >
        <!-- File attachment button -->
        ${chatStore.getState().theme.enableFileUpload !== false ? html`
        <input
          class="file-input"
          type="file"
          multiple
          @change=${this._onFileChange}
        />
        <button
          class="icon-btn ${hasFiles ? "active" : ""}"
          type="button"
          aria-label="${t("input.attachFile")}"
          ?disabled=${!connected}
          @click=${(e: MouseEvent) => { e.stopPropagation(); this._openFilePicker(); }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" xmlns="http://www.w3.org/2000/svg">
            ${renderIcon("attach", svg`<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" stroke-linecap="round" stroke-linejoin="round"/>`)}
          </svg>
        </button>
        ` : nothing}

        <!-- Emoji button -->
        <button
          class="icon-btn ${this._pickerOpen ? "active" : ""}"
          type="button"
          aria-label="${t("input.emoji")}"
          aria-haspopup="true"
          aria-expanded="${this._pickerOpen}"
          aria-controls="emoji-popup"
          ?disabled=${!connected}
          @click=${(e: MouseEvent) => { e.stopPropagation(); this._togglePicker(); }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" xmlns="http://www.w3.org/2000/svg">
            ${renderIcon("emoji", svg`<circle cx="12" cy="12" r="10" /><path d="M8 13s1.5 2 4 2 4-2 4-2" stroke-linecap="round" /><circle cx="9" cy="9.5" r="1" fill="currentColor" stroke="none" /><circle cx="15" cy="9.5" r="1" fill="currentColor" stroke="none" />`)}
          </svg>
        </button>

        ${canShowDictation() ? html`
          <button
            class="icon-btn dictation-btn ${this._dictating ? "dictating" : ""}"
            type="button"
            aria-pressed=${this._dictating ? "true" : "false"}
            aria-label=${this._dictating ? t("voice.dictation.stop") : t("voice.dictation.start")}
            title=${this._dictating ? t("voice.dictation.stop") : t("voice.dictation.start")}
            ?disabled=${!connected}
            @click=${(e: MouseEvent) => { e.stopPropagation(); this._toggleDictation(); }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              ${renderIcon("dictation", svg`<rect x="9" y="2" width="6" height="11" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v4" /><path d="M3 21h6M15 21h6" />`)}
            </svg>
          </button>
        ` : nothing}

        <textarea
          class="text-input"
          dir="auto"
          rows="1"
          .value=${this.value}
          @input=${this._onInput}
          @keydown=${this._onKeyDown}
          placeholder="${this._dictating ? t("voice.dictation.listening") : t("input.placeholder")}"
          aria-label="${t("input.placeholder")}"
          aria-autocomplete="list"
          aria-expanded="${this._slashMatches.length > 0}"
          aria-controls="${this._slashMatches.length > 0 ? "slash-popup" : nothing}"
          aria-owns="${this._slashMatches.length > 0 ? "slash-popup" : nothing}"
          autocomplete="off"
          spellcheck="true"
          ?disabled=${!connected}
        ></textarea>

        ${showVoiceMode ? html`
          <button
            class="icon-btn voice-mode-btn"
            type="button"
            aria-label=${t("voice.mode.start")}
            title=${t("voice.mode.start")}
            ?disabled=${!connected}
            @click=${this._startVoiceMode}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              ${renderIcon("voiceMode", svg`<path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4" />`)}
            </svg>
          </button>
        ` : nothing}

        ${showMic ? html`
          <button
            class="icon-btn mic-btn"
            type="button"
            aria-label=${t("voice.record.start")}
            title=${t("voice.record.start")}
            ?disabled=${!connected}
            @pointerdown=${this._onMicPointerDown}
            @click=${this._startRecording}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              ${renderIcon("microphone", svg`<rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v4M8 21h8" />`)}
            </svg>
          </button>
        ` : html`
          <button
            class="send-btn"
            type="button"
            ?disabled=${(!hasText && !hasFiles) || !connected}
            @click=${this._send}
            aria-label="${t("input.send")}"
          >
            <svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
              ${renderIcon("send", svg`<path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />`)}
            </svg>
          </button>
        `}
      </div>

      <!-- Slash command popup -->
      ${this._slashMatches.length > 0 ? html`
        <div class="slash-popup" id="slash-popup" role="listbox">
          ${this._slashMatches.map((cmd, i) => html`
            <button
              class="slash-item ${i === this._slashFocusIdx ? "focused" : ""}"
              type="button"
              role="option"
              aria-selected="${i === this._slashFocusIdx}"
              @click=${() => this._selectSlashCommand(cmd)}
            >
              <span class="slash-item-name">/${cmd.name}</span>
              ${resolveText(cmd.usage) ? html`<span class="slash-item-usage">${resolveText(cmd.usage)}</span>` : nothing}
              <span class="slash-item-desc">${resolveText(cmd.description)}</span>
            </button>
          `)}
        </div>
      ` : nothing}

      <!-- Emoji picker popup -->
      ${this._pickerOpen ? html`
        <div class="picker-popup" id="emoji-popup" @click=${(e: MouseEvent) => e.stopPropagation()}>
          <emoji-picker @emoji-select=${this._onEmojiSelect}></emoji-picker>
        </div>
      ` : nothing}
    `;
  }
}

export default ChatInput;
