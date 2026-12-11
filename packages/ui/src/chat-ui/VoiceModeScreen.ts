import { LitElement, html, css, nothing, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  chatStore,
  messageStore,
  voiceStore,
  SpeechRegistry,
  VoiceScreenRegistry,
  speakableText,
  t,
  i18next,
  type SpeechVoice,
  type VoiceBanner,
  type VoiceCard,
  type VoiceChoice,
  type VoiceModeController,
  type VoiceModeState,
  type VoiceProgress,
  type VoiceScreenContext,
  type VoiceScreenRegion,
  type VoicePhase,
} from "@chativa/core";
import { MicLevelMeter } from "../voice/MicLevelMeter";

const PHASE_KEYS: Record<VoicePhase, string> = {
  idle: "voice.phase.idle",
  listening: "voice.phase.listening",
  processing: "voice.phase.processing",
  speaking: "voice.phase.speaking",
};

/** How many recent turns the conversation drawer lists. */
const HISTORY_LIMIT = 20;

const HISTORY_ID = "chativa-voice-history";
const SETTINGS_ID = "chativa-voice-settings";

/** Keys that hold the orb in push-to-talk mode. */
const HOLD_KEYS = new Set([" ", "Spacebar", "Enter"]);

/** Base language of a BCP-47 tag (`"en-US"` → `"en"`, `"tr_TR"` → `"tr"`). */
function baseLang(lang: string): string {
  return lang.toLowerCase().split(/[-_]/)[0];
}

/** Human-readable name of a language, in the UI language when possible. */
function languageName(code: string): string {
  try {
    const DisplayNames = (Intl as unknown as { DisplayNames?: typeof Intl.DisplayNames }).DisplayNames;
    if (DisplayNames) {
      const name = new DisplayNames([i18next.language || "en"], { type: "language" }).of(code);
      if (name && name !== code) return name;
    }
  } catch {
    /* invalid tag or no locale data — fall through to the raw code */
  }
  return code;
}

/** Focus is in something the user types into — digits there are text, not shortcuts. */
function isEditable(el: EventTarget | null | undefined): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Full-window voice conversation screen, shown over the chat while voice mode
 * is active. Every region can be replaced through `VoiceScreenRegistry`; the
 * renderers receive the live state (character, phase, choices, card, …).
 *
 * CSS parts: `screen`, `top-start`, `top-end`, `banner`, `progress`, `body`,
 * `center`, `orb`, `card`, `component`, `caption`, `transcript`, `choices`,
 * `choice`, `history`, `settings`, `footer`, `character`.
 *
 * The orb's input level is exposed as `--chativa-voice-level` (0…1) on the
 * host while listening, so custom `center` renderers can use it too.
 */
@customElement("chativa-voice-mode")
export class VoiceModeScreen extends LitElement {
  static override styles = css`
    :host {
      position: absolute;
      inset: 0;
      z-index: 150;
      display: block;
      color: #f8fafc;
      font-family: inherit;
    }

    .screen {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: stretch;
      background:
        radial-gradient(120% 80% at 50% 30%, color-mix(in srgb, var(--chativa-primary-color, #4f46e5) 55%, #0f172a) 0%, #0b1020 70%);
      padding: 14px 16px 18px;
      box-sizing: border-box;
      overflow: hidden;
    }

    .top {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      min-height: 40px;
      flex-shrink: 0;
    }

    .status {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 10px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.1);
      font-size: 0.75rem;
      font-weight: 600;
      letter-spacing: 0.01em;
    }

    .status-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #94a3b8;
    }
    .status-dot.listening { background: #22c55e; }
    .status-dot.speaking { background: #a5b4fc; }
    .status-dot.processing { background: #facc15; }

    .character {
      display: flex;
      align-items: center;
      gap: 8px;
      text-align: end;
      min-width: 0;
    }

    .character-text {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }

    .character-name {
      font-size: 0.9375rem;
      font-weight: 700;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .character-subtitle {
      font-size: 0.75rem;
      opacity: 0.75;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .character img {
      width: 36px;
      height: 36px;
      border-radius: 50%;
      object-fit: cover;
      border: 2px solid rgba(255, 255, 255, 0.35);
      flex-shrink: 0;
    }

    /* ── Banner ─────────────────────────────────────────────────────── */
    .banner {
      margin-block-start: 8px;
      padding: 8px 12px;
      border-radius: 10px;
      border-inline-start: 4px solid #93c5fd;
      background: rgba(255, 255, 255, 0.12);
      font-size: 0.8125rem;
      font-weight: 600;
      line-height: 1.4;
    }
    .banner.tone-success { border-inline-start-color: #4ade80; }
    .banner.tone-warning { border-inline-start-color: #facc15; }
    .banner.tone-error { border-inline-start-color: #f87171; background: rgba(220, 38, 38, 0.25); }

    /* ── Progress ───────────────────────────────────────────────────── */
    .progress {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-block-start: 8px;
    }
    .progress-text {
      font-size: 0.75rem;
      font-weight: 600;
      opacity: 0.9;
    }
    .progress-bar {
      block-size: 4px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.2);
      overflow: hidden;
    }
    .progress-fill {
      block-size: 100%;
      background: #ffffff;
      border-radius: inherit;
    }

    /* ── Scrolling content: orb, card, component, caption, choices ──── */
    .body {
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      flex-direction: column;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding-block: 4px;
    }

    .center {
      flex: 1 0 auto;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 120px;
    }
    .center.compact {
      flex: 0 0 auto;
      min-height: 0;
      padding-block: 8px;
    }

    .orb {
      --_size: 132px;
      width: var(--_size);
      height: var(--_size);
      border-radius: 50%;
      border: none;
      cursor: pointer;
      padding: 0;
      background: radial-gradient(circle at 35% 30%, #ffffff 0%, color-mix(in srgb, var(--chativa-primary-color, #4f46e5) 40%, #ffffff) 35%, var(--chativa-primary-color, #4f46e5) 100%);
      box-shadow: 0 0 0 0 rgba(255, 255, 255, 0.35), 0 18px 48px rgba(0, 0, 0, 0.45);
      transition: transform 0.3s ease, filter 0.3s ease, width 0.3s ease, height 0.3s ease;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
    }
    .orb.compact { --_size: 64px; }
    .orb:focus-visible { outline: 3px solid #ffffff; outline-offset: 6px; }
    .orb.idle { filter: saturate(0.4) brightness(0.85); }
    .orb.muted { filter: grayscale(1) brightness(0.7); }

    @media (prefers-reduced-motion: no-preference) {
      .orb.listening {
        animation: orbListen 1.6s ease-in-out infinite;
        transform: scale(calc(1 + var(--chativa-voice-level, 0) * 0.25));
        transition: transform 0.08s linear, filter 0.3s ease, width 0.3s ease, height 0.3s ease;
      }
      .orb.speaking { animation: orbSpeak 0.9s ease-in-out infinite alternate; }
      .orb.processing { animation: orbThink 1.4s linear infinite; }
    }
    @media (prefers-reduced-motion: reduce) {
      .orb { transition: none; }
    }

    @keyframes orbListen {
      0% { box-shadow: 0 0 0 0 rgba(255, 255, 255, 0.35), 0 18px 48px rgba(0, 0, 0, 0.45); }
      70% { box-shadow: 0 0 0 22px rgba(255, 255, 255, 0), 0 18px 48px rgba(0, 0, 0, 0.45); }
      100% { box-shadow: 0 0 0 0 rgba(255, 255, 255, 0), 0 18px 48px rgba(0, 0, 0, 0.45); }
    }
    @keyframes orbSpeak {
      from { transform: scale(0.94); }
      to { transform: scale(1.06); }
    }
    @keyframes orbThink {
      0% { filter: hue-rotate(0deg); }
      100% { filter: hue-rotate(360deg); }
    }

    /* ── Card ───────────────────────────────────────────────────────── */
    .card {
      margin-block: 4px 8px;
      border-radius: 14px;
      background: rgba(255, 255, 255, 0.95);
      color: #0f172a;
      overflow: hidden;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3);
      flex-shrink: 0;
    }
    .card img {
      display: block;
      inline-size: 100%;
      max-block-size: 140px;
      object-fit: cover;
    }
    .card-content {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 12px 14px;
    }
    .card-title {
      margin: 0;
      font-size: 1rem;
      font-weight: 700;
    }
    .card-subtitle {
      font-size: 0.8125rem;
      color: #475569;
    }
    .card-body {
      margin: 0;
      font-size: 0.875rem;
      line-height: 1.45;
    }
    .card-fields {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 4px 12px;
      margin: 6px 0 0;
      font-size: 0.875rem;
    }
    .card-fields dt { color: #475569; }
    .card-fields dd { margin: 0; font-weight: 600; text-align: end; }

    /* ── Component ──────────────────────────────────────────────────── */
    .component {
      margin-block: 4px 8px;
      border-radius: 14px;
      background: #ffffff;
      color: #0f172a;
      padding: 10px;
      flex-shrink: 0;
    }
    .component > * {
      display: block;
      max-width: 100%;
      box-sizing: border-box;
    }

    .caption-area {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      min-height: 3.2em;
      text-align: center;
      flex-shrink: 0;
    }

    .caption {
      font-size: 1.125rem;
      line-height: 1.45;
      font-weight: 500;
      max-height: 7.5em;
      overflow-y: auto;
      white-space: pre-wrap;
    }
    .compact-layout .caption { font-size: 1rem; max-height: 4.5em; }

    .transcript {
      font-size: 0.875rem;
      opacity: 0.75;
      font-style: italic;
    }

    .error {
      font-size: 0.8125rem;
      color: #fecaca;
    }

    .choices {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-top: 12px;
    }

    .choices-prompt {
      font-size: 0.875rem;
      font-weight: 600;
      text-align: center;
      opacity: 0.9;
    }

    .choice-list {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 8px;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .choice {
      min-height: 44px;
      padding: 8px 16px;
      border-radius: 999px;
      border: 1.5px solid rgba(255, 255, 255, 0.55);
      background: rgba(255, 255, 255, 0.12);
      color: #ffffff;
      font: inherit;
      font-size: 0.9375rem;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }
    .choice:hover { background: rgba(255, 255, 255, 0.22); }
    .choice:focus-visible { outline: 3px solid #ffffff; outline-offset: 2px; }

    .choice-key {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 20px;
      height: 20px;
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.2);
      font-size: 0.75rem;
    }

    /* ── History drawer ─────────────────────────────────────────────── */
    .history {
      flex: 0 1 auto;
      max-block-size: 45%;
      min-block-size: 0;
      overflow-y: auto;
      margin-block-start: 8px;
      padding: 10px 12px;
      border-radius: 12px;
      background: rgba(15, 23, 42, 0.85);
      border: 1px solid rgba(255, 255, 255, 0.15);
    }
    .history h2 {
      margin: 0 0 6px;
      font-size: 0.8125rem;
      font-weight: 700;
      opacity: 0.85;
    }
    .history ol {
      margin: 0;
      padding: 0;
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .history li {
      font-size: 0.8125rem;
      line-height: 1.4;
    }
    .history .who {
      display: block;
      font-size: 0.6875rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      opacity: 0.7;
    }
    .history li.user .who { color: #a5b4fc; }
    .history-empty {
      margin: 0;
      font-size: 0.8125rem;
      opacity: 0.75;
    }

    /* ── Settings panel ─────────────────────────────────────────────── */
    .settings {
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-block-start: 8px;
      padding: 10px 12px;
      border-radius: 12px;
      background: rgba(15, 23, 42, 0.9);
      border: 1px solid rgba(255, 255, 255, 0.15);
    }
    .settings-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .settings h2 {
      margin: 0;
      font-size: 0.8125rem;
      font-weight: 700;
    }
    .settings label {
      display: flex;
      flex-direction: column;
      gap: 3px;
      font-size: 0.75rem;
      font-weight: 600;
    }
    .settings select {
      min-block-size: 36px;
      padding-inline: 8px;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.35);
      background: #1e293b;
      color: #f8fafc;
      font: inherit;
      font-size: 0.875rem;
    }
    .settings select:focus-visible { outline: 2px solid #ffffff; outline-offset: 2px; }
    .settings-close {
      min-inline-size: 32px;
      min-block-size: 32px;
      border: none;
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.12);
      color: #ffffff;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .settings-close:focus-visible { outline: 2px solid #ffffff; outline-offset: 2px; }
    .settings-close svg { width: 16px; height: 16px; }

    .footer {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 16px;
      margin-top: 16px;
      flex-shrink: 0;
    }

    .ctrl {
      width: 52px;
      height: 52px;
      border-radius: 50%;
      border: none;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      background: rgba(255, 255, 255, 0.14);
      color: #ffffff;
      padding: 0;
    }
    .ctrl.small { width: 44px; height: 44px; }
    .ctrl:hover { background: rgba(255, 255, 255, 0.24); }
    .ctrl:focus-visible { outline: 3px solid #ffffff; outline-offset: 3px; }
    .ctrl[aria-pressed="true"],
    .ctrl[aria-expanded="true"] { background: #ffffff; color: #0f172a; }
    .ctrl.end { background: #dc2626; }
    .ctrl.end:hover { background: #b91c1c; }
    .ctrl svg { width: 22px; height: 22px; }
    .ctrl.small svg { width: 20px; height: 20px; }

    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
    }

    @media (forced-colors: active) {
      .orb, .choice, .ctrl, .settings-close { border: 2px solid ButtonText; }
      .banner, .card, .component, .history, .settings { border: 1px solid CanvasText; }
      .progress-bar { border: 1px solid CanvasText; }
      .progress-fill { background: Highlight; forced-color-adjust: none; }
    }
  `;

  /** The engine's voice controller — set by `<chat-iva>`. */
  @property({ attribute: false }) controller: VoiceModeController | null = null;

  @state() private _settingsOpen = false;
  @state() private _historyOpen = false;

  private _unsubs: Array<() => void> = [];

  /** The mounted `voice_show_component` element, reused while the name is unchanged. */
  private _componentEl: HTMLElement | null = null;
  private _componentName = "";
  private _componentCtor: CustomElementConstructor | null = null;
  private _componentProps: Record<string, unknown> | null = null;

  /** Push-to-talk: the orb is currently held. */
  private _holding = false;

  private readonly _meter = new MicLevelMeter();
  private _meterOn = false;
  private _frame: number | null = null;

  override connectedCallback(): void {
    super.connectedCallback();
    const update = () => this.requestUpdate();
    this._unsubs.push(
      voiceStore.subscribe(update),
      chatStore.subscribe(update),
      messageStore.subscribe(update),
    );
    i18next.on("languageChanged", update);
    this._unsubs.push(() => i18next.off("languageChanged", update));
    // Re-attached after a removal: resume the visualizer if still listening.
    this.requestUpdate();
    // Browsers load their voice list late; refresh the settings when it arrives.
    const synth = (window as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
    if (synth && typeof synth.addEventListener === "function") {
      synth.addEventListener("voiceschanged", update);
      this._unsubs.push(() => synth.removeEventListener("voiceschanged", update));
    }
    this.updateComplete.then(() => this.shadowRoot?.querySelector<HTMLElement>(".orb")?.focus());
  }

  override disconnectedCallback(): void {
    for (const off of this._unsubs) off();
    this._unsubs = [];
    this._stopVisualizer();
    if (this._holding) this._release();
    super.disconnectedCallback();
  }

  protected override updated(changed: PropertyValues): void {
    super.updated(changed);
    this._syncVisualizer();
    this._revealNewContent();
  }

  private _shownCard: unknown = null;
  private _shownComponent: unknown = null;
  private _shownChoices: unknown = null;

  /**
   * A card, component or set of choices that just appeared may sit below the
   * fold (choices under a card often do) — bring it into view.
   */
  private _revealNewContent(): void {
    const { card, component, choices } = voiceStore.getState();
    let target: Element | null | undefined = null;
    if (component && component !== this._shownComponent) target = this.shadowRoot?.querySelector('[part="component"]');
    else if (card && card !== this._shownCard) target = this.shadowRoot?.querySelector('[part="card"]');
    else if (choices.length > 0 && choices !== this._shownChoices) target = this.shadowRoot?.querySelector('[part="choices"]');
    this._shownCard = card;
    this._shownComponent = component;
    this._shownChoices = choices;
    if (target && typeof (target as HTMLElement).scrollIntoView === "function") {
      const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
      (target as HTMLElement).scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
    }
  }

  private get _config() {
    return chatStore.getState().theme.voice ?? {};
  }

  private get _push(): boolean {
    return this._config.listenMode === "push";
  }

  private get _state(): VoiceModeState {
    const s = voiceStore.getState();
    return {
      active: s.active,
      phase: s.phase,
      muted: s.muted,
      transcript: s.transcript,
      caption: s.caption,
      choices: s.choices,
      choicesPrompt: s.choicesPrompt,
      character: { ...(chatStore.getState().theme.voice?.character ?? {}), ...s.character },
      data: s.data,
      error: s.error,
      card: s.card,
      component: s.component,
      progress: s.progress,
      banner: s.banner,
      lang: s.lang,
      voiceName: s.voiceName,
    };
  }

  private _context(state: VoiceModeState): VoiceScreenContext {
    return {
      state,
      theme: chatStore.getState().theme,
      messages: messageStore.getState().messages,
      actions: {
        end: () => this._end(),
        toggleMute: () => this.controller?.toggleMute(),
        interrupt: () => this.controller?.interrupt(),
        choose: (choice) => this.controller?.choose(choice),
        say: (text) => this.controller?.say(text),
        listen: () => this.controller?.listen(),
        stopListening: () => this.controller?.stopListening(),
        setLanguage: (lang) => this.controller?.setLanguage(lang),
        setVoice: (name) => this.controller?.setVoice(name),
        componentEvent: (type, payload) => this.controller?.componentEvent(type, payload),
      },
    };
  }

  /** A registered renderer's output, or `undefined` to keep the built-in content. */
  private _custom(region: VoiceScreenRegion, ctx: VoiceScreenContext): unknown {
    const renderer = VoiceScreenRegistry.get(region);
    if (!renderer) return undefined;
    try {
      const out = renderer(ctx);
      return out === null ? undefined : out;
    } catch (err) {
      console.error(`[Chativa] Voice screen renderer "${region}" threw:`, err);
      return undefined;
    }
  }

  private _end() {
    void this.controller?.end("user");
  }

  // ── Orb ─────────────────────────────────────────────────────────────────

  private _onOrb(state: VoiceModeState) {
    const c = this.controller;
    if (!c || this._push) return; // push-to-talk is driven by press / release
    if (state.muted) {
      c.toggleMute();
      return;
    }
    switch (state.phase) {
      case "listening":
        c.stopListening();
        break;
      case "speaking":
      case "processing":
        c.interrupt();
        break;
      default:
        c.listen();
    }
  }

  private _press() {
    if (!this._push || this._holding) return;
    this._holding = true;
    this.controller?.pressToTalk();
  }

  private _release() {
    if (!this._holding) return;
    this._holding = false;
    this.controller?.releaseToTalk();
  }

  private _onOrbPointerDown = (e: PointerEvent) => {
    if (!this._push) return;
    if (e.button > 0) return; // primary button / touch / pen only
    e.preventDefault(); // keeps focus handling and text selection out of the way
    (e.currentTarget as HTMLElement).focus();
    this._press();
  };

  private _onOrbPointerUp = () => this._release();

  private _onOrbKeyDown = (e: KeyboardEvent) => {
    if (!this._push || !HOLD_KEYS.has(e.key)) return;
    e.preventDefault(); // no click, no page scroll
    if (!e.repeat) this._press();
  };

  private _onOrbKeyUp = (e: KeyboardEvent) => {
    if (!this._push || !HOLD_KEYS.has(e.key)) return;
    e.preventDefault();
    this._release();
  };

  // ── Visualizer ──────────────────────────────────────────────────────────

  private _syncVisualizer() {
    const want =
      this.isConnected &&
      voiceStore.getState().phase === "listening" &&
      this._config.visualizer !== false &&
      !prefersReducedMotion();
    if (want && !this._meterOn) this._startVisualizer();
    else if (!want && this._meterOn) this._stopVisualizer();
  }

  private _startVisualizer() {
    this._meterOn = true;
    void this._meter.start().catch(() => {});
    this._scheduleFrame();
  }

  private _stopVisualizer() {
    this._meterOn = false;
    this._meter.stop();
    if (this._frame !== null) {
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(this._frame);
      clearTimeout(this._frame);
      this._frame = null;
    }
    this.style.removeProperty("--chativa-voice-level");
  }

  private _scheduleFrame() {
    const tick = () => {
      this._frame = null;
      if (!this._meterOn) return;
      this.style.setProperty("--chativa-voice-level", this._meter.getLevel().toFixed(3));
      this._scheduleFrame();
    };
    this._frame =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame(tick)
        : (setTimeout(tick, 16) as unknown as number);
  }

  // ── Keyboard ────────────────────────────────────────────────────────────

  private _onKeyDown = (e: KeyboardEvent) => {
    const state = voiceStore.getState();
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (this._settingsOpen) {
        this._closeSettings();
        return;
      }
      if (this._historyOpen) {
        this._historyOpen = false;
        this._focusAfterUpdate(".ctrl.history-toggle");
        return;
      }
      this._end();
      return;
    }
    // Digits pick a choice — the same numbers shown on the buttons — unless
    // the user is typing (settings selects, a component's form, a custom input).
    if (isEditable(e.composedPath()[0])) return;
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 1 && n <= state.choices.length) {
      e.preventDefault();
      this.controller?.choose(state.choices[n - 1]);
    }
  };

  private _focusAfterUpdate(selector: string) {
    void this.updateComplete.then(() => this.shadowRoot?.querySelector<HTMLElement>(selector)?.focus());
  }

  // ── Labels ──────────────────────────────────────────────────────────────

  private _orbLabel(state: VoiceModeState): string {
    if (this._push) return t("voice.mode.holdToTalk");
    if (state.muted) return t("voice.mode.unmute");
    switch (state.phase) {
      case "listening": return t("voice.mode.stopListening");
      case "speaking":
      case "processing": return t("voice.mode.interrupt");
      default: return t("voice.mode.listen");
    }
  }

  private _phaseLabel(state: VoiceModeState): string {
    if (state.muted && state.phase !== "speaking") return t("voice.phase.muted");
    if (this._push && state.phase === "idle") return t("voice.mode.holdToTalk");
    return t(PHASE_KEYS[state.phase]);
  }

  private _errorText(state: VoiceModeState): string {
    switch (state.error) {
      case null:
      case "aborted":
        return "";
      case "no-speech": return t("voice.error.noSpeech");
      case "not-allowed": return t("voice.error.notAllowed");
      case "unsupported": return t("voice.error.unsupported");
      case "network": return t("voice.error.network");
      default: return t("voice.error.generic");
    }
  }

  // ── Regions ─────────────────────────────────────────────────────────────

  private _renderCharacter(state: VoiceModeState) {
    const { name, subtitle, avatar } = state.character;
    if (!name && !subtitle && !avatar) return nothing;
    return html`
      <div class="character" part="character">
        <div class="character-text">
          ${name ? html`<span class="character-name">${name}</span>` : nothing}
          ${subtitle ? html`<span class="character-subtitle">${subtitle}</span>` : nothing}
        </div>
        ${avatar ? html`<img src=${avatar} alt="" />` : nothing}
      </div>
    `;
  }

  private _renderBanner(banner: VoiceBanner | null) {
    if (!banner || !banner.text) return nothing;
    return html`<div class="banner tone-${banner.tone}" role="status" dir="auto">${banner.text}</div>`;
  }

  private _renderProgress(progress: VoiceProgress | null) {
    if (!progress || !(progress.total > 0)) return nothing;
    const total = Math.round(progress.total);
    const step = Math.min(Math.max(Math.round(progress.step), 0), total);
    const stepText = t("voice.mode.progress", { step, total });
    const text = progress.label ? `${stepText} · ${progress.label}` : stepText;
    const pct = (step / total) * 100;
    return html`
      <div class="progress">
        <span class="progress-text" aria-hidden="true" dir="auto">${text}</span>
        <div
          class="progress-bar"
          role="progressbar"
          aria-label=${stepText}
          aria-valuemin="0"
          aria-valuemax=${total}
          aria-valuenow=${step}
          aria-valuetext=${text}
        >
          <div class="progress-fill" style="inline-size: ${pct}%"></div>
        </div>
      </div>
    `;
  }

  private _renderCard(card: VoiceCard | null) {
    if (!card) return nothing;
    const fields = (card.fields ?? []).filter((f) => f.label || f.value);
    return html`
      <article class="card" aria-label=${card.title || nothing}>
        ${card.image ? html`<img src=${card.image} alt=${card.imageAlt ?? ""} />` : nothing}
        <div class="card-content">
          ${card.title ? html`<h2 class="card-title" dir="auto">${card.title}</h2>` : nothing}
          ${card.subtitle ? html`<div class="card-subtitle" dir="auto">${card.subtitle}</div>` : nothing}
          ${card.body ? html`<p class="card-body" dir="auto">${card.body}</p>` : nothing}
          ${fields.length
            ? html`<dl class="card-fields">
                ${fields.map((f) => html`<dt dir="auto">${f.label}</dt><dd dir="auto">${f.value}</dd>`)}
              </dl>`
            : nothing}
        </div>
      </article>
    `;
  }

  /** The element for `state.component`, created once per name and kept in sync with its props. */
  private _componentElement(state: VoiceModeState): HTMLElement | null {
    const spec = state.component;
    if (!spec) {
      this._dropComponent();
      return null;
    }
    const Ctor = VoiceScreenRegistry.resolveComponent(spec.name);
    if (!Ctor) {
      this._dropComponent();
      return null;
    }
    if (!this._componentEl || this._componentName !== spec.name || this._componentCtor !== Ctor) {
      let el: HTMLElement;
      try {
        el = new Ctor() as HTMLElement;
      } catch (err) {
        console.error(`[Chativa] Voice screen component "${spec.name}" could not be created:`, err);
        this._dropComponent();
        return null;
      }
      const api = el as unknown as Record<string, unknown>;
      api["sendEvent"] = (type: string, payload: unknown) => this.controller?.componentEvent(type, payload);
      // Voice mode has no per-component event channel back from the server.
      api["listenEvent"] = () => {};
      api["tFn"] = (key: string, fallback?: string) => t(key, { defaultValue: fallback ?? key });
      api["onLangChange"] = (cb: () => void) => {
        i18next.on("languageChanged", cb);
        return () => i18next.off("languageChanged", cb);
      };
      this._componentEl = el;
      this._componentName = spec.name;
      this._componentCtor = Ctor;
      this._componentProps = null;
    }
    if (this._componentProps !== spec.props) {
      Object.assign(this._componentEl, spec.props ?? {});
      this._componentProps = spec.props;
    }
    return this._componentEl;
  }

  private _dropComponent() {
    this._componentEl = null;
    this._componentName = "";
    this._componentCtor = null;
    this._componentProps = null;
  }

  private _renderChoices(state: VoiceModeState) {
    if (state.choices.length === 0) return nothing;
    return html`
      <div class="choices" role="group" aria-label=${state.choicesPrompt || t("voice.mode.choices")}>
        ${state.choicesPrompt ? html`<div class="choices-prompt" dir="auto">${state.choicesPrompt}</div>` : nothing}
        <ul class="choice-list">
          ${state.choices.map((choice: VoiceChoice, i) => html`
            <li>
              <button
                class="choice"
                part="choice"
                type="button"
                aria-keyshortcuts=${i < 9 ? String(i + 1) : nothing}
                @click=${() => this.controller?.choose(choice)}
              >
                ${i < 9 ? html`<span class="choice-key" aria-hidden="true">${i + 1}</span>` : nothing}
                <span dir="auto">${choice.label}</span>
              </button>
            </li>
          `)}
        </ul>
      </div>
    `;
  }

  private _renderHistory() {
    const turns = messageStore
      .getState()
      .messages.filter((m) => m.from === "user" || m.from === "bot")
      .map((m) => ({ id: m.id, from: m.from, text: speakableText(m) }))
      .filter((m) => m.text)
      .slice(-HISTORY_LIMIT);
    return html`
      <section class="history" id=${HISTORY_ID} aria-label=${t("voice.mode.history")} tabindex="-1">
        <h2>${t("voice.mode.history")}</h2>
        ${turns.length === 0
          ? html`<p class="history-empty">${t("voice.mode.historyEmpty")}</p>`
          : html`<ol>
              ${turns.map((m) => html`
                <li class=${m.from === "user" ? "user" : "bot"}>
                  <span class="who">${m.from === "user" ? t("voice.mode.you") : t("voice.mode.assistant")}</span>
                  <span dir="auto">${m.text}</span>
                </li>
              `)}
            </ol>`}
      </section>
    `;
  }

  // ── Settings ────────────────────────────────────────────────────────────

  private _currentLang(state: VoiceModeState): string {
    return this.controller?.lang || state.lang || this._config.lang || i18next.language || "en";
  }

  private _currentVoice(state: VoiceModeState): string {
    return this.controller?.voiceName ?? (state.voiceName || this._config.voiceName || "");
  }

  private _languages(state: VoiceModeState): string[] {
    const out: string[] = [];
    for (const l of [...(this._config.languages ?? []), this._currentLang(state)]) {
      if (l && !out.includes(l)) out.push(l);
    }
    return out;
  }

  private _voices(): SpeechVoice[] {
    try {
      return SpeechRegistry.getSynthesizer()?.getVoices?.() ?? [];
    } catch {
      return [];
    }
  }

  private _hasSettings(state: VoiceModeState, voices: SpeechVoice[]): boolean {
    if (this._config.showSettings === false) return false;
    return this._languages(state).length > 1 || this._langVoices(state, voices).length > 0;
  }

  /** Voices that speak the selected language. */
  private _langVoices(state: VoiceModeState, voices: SpeechVoice[]): SpeechVoice[] {
    const base = baseLang(this._currentLang(state));
    return voices.filter((v) => baseLang(v.lang) === base);
  }

  private _toggleSettings() {
    if (this._settingsOpen) {
      this._closeSettings();
      return;
    }
    this._settingsOpen = true;
    // The panel only opens when it has a picker, so there is always a select.
    this._focusAfterUpdate(`#${SETTINGS_ID} select`);
  }

  private _closeSettings() {
    this._settingsOpen = false;
    this._focusAfterUpdate(".ctrl.settings-toggle");
  }

  private _toggleHistory() {
    this._historyOpen = !this._historyOpen;
  }

  private _onLanguageChange(e: Event, state: VoiceModeState, voices: SpeechVoice[]) {
    const lang = (e.target as HTMLSelectElement).value;
    const c = this.controller;
    if (!c) return;
    c.setLanguage(lang);
    // A voice picked for another language would read the new one wrongly.
    const picked = state.voiceName;
    if (picked) {
      const v = voices.find((x) => x.name === picked);
      if (!v || baseLang(v.lang) !== baseLang(lang)) c.setVoice("");
    }
  }

  private _renderSettings(state: VoiceModeState, voices: SpeechVoice[]) {
    const lang = this._currentLang(state);
    const languages = this._languages(state);
    const langVoices = this._langVoices(state, voices);
    const voiceName = this._currentVoice(state);
    return html`
      <div class="settings" part="settings" id=${SETTINGS_ID} role="group" aria-labelledby="chativa-voice-settings-title">
        <div class="settings-head">
          <h2 id="chativa-voice-settings-title">${t("voice.mode.settings")}</h2>
          <button
            class="settings-close"
            type="button"
            aria-label=${t("voice.mode.closeSettings")}
            title=${t("voice.mode.closeSettings")}
            @click=${() => this._closeSettings()}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>
        ${languages.length > 1
          ? html`<label>
              ${t("voice.mode.language")}
              <select class="lang-select" @change=${(e: Event) => this._onLanguageChange(e, state, voices)}>
                ${languages.map((l) => html`<option value=${l} lang=${l} .selected=${l === lang}>${languageName(l)}</option>`)}
              </select>
            </label>`
          : nothing}
        ${langVoices.length > 0
          ? html`<label>
              ${t("voice.mode.voice")}
              <select class="voice-select" @change=${(e: Event) => this.controller?.setVoice((e.target as HTMLSelectElement).value)}>
                <option value="" .selected=${!voiceName}>${t("voice.mode.defaultVoice")}</option>
                ${langVoices.map((v) => html`<option value=${v.name} .selected=${v.name === voiceName}>${v.name}</option>`)}
              </select>
            </label>`
          : nothing}
      </div>
    `;
  }

  private _renderFooter(state: VoiceModeState, voices: SpeechVoice[], customHistory: boolean) {
    const showHistory = this._config.showHistory !== false && !customHistory;
    const showSettings = this._hasSettings(state, voices);
    const historyLabel = this._historyOpen ? t("voice.mode.hideHistory") : t("voice.mode.showHistory");
    return html`
      <button
        class="ctrl mute"
        type="button"
        aria-pressed=${state.muted ? "true" : "false"}
        aria-label=${t("voice.mode.mute")}
        title=${t("voice.mode.mute")}
        @click=${() => this.controller?.toggleMute()}
      >
        ${state.muted
          ? html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 2l20 20M9 9v1a3 3 0 0 0 5.12 2.12M15 9.34V5a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2c0 .76-.12 1.5-.35 2.18M12 19v3"/></svg>`
          : html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4"/></svg>`}
      </button>
      ${showHistory
        ? html`<button
            class="ctrl small history-toggle"
            type="button"
            aria-expanded=${this._historyOpen ? "true" : "false"}
            aria-controls=${HISTORY_ID}
            aria-label=${historyLabel}
            title=${historyLabel}
            @click=${() => this._toggleHistory()}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/></svg>
          </button>`
        : nothing}
      ${showSettings
        ? html`<button
            class="ctrl small settings-toggle"
            type="button"
            aria-expanded=${this._settingsOpen ? "true" : "false"}
            aria-controls=${SETTINGS_ID}
            aria-label=${t("voice.mode.settings")}
            title=${t("voice.mode.settings")}
            @click=${() => this._toggleSettings()}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          </button>`
        : nothing}
      <button
        class="ctrl end"
        type="button"
        aria-label=${t("voice.mode.end")}
        title=${t("voice.mode.end")}
        @click=${this._end}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
      </button>
    `;
  }

  override render() {
    const state = this._state;
    const ctx = this._context(state);
    const cfg = this._config;
    const phaseLabel = this._phaseLabel(state);
    const errorText = this._errorText(state);

    const topStart = this._custom("top-start", ctx);
    const topEnd = this._custom("top-end", ctx);
    const banner = this._custom("banner", ctx);
    const progress = this._custom("progress", ctx);
    const center = this._custom("center", ctx);
    const card = this._custom("card", ctx);
    const component = this._custom("component", ctx);
    const caption = this._custom("caption", ctx);
    const choices = this._custom("choices", ctx);
    const history = this._custom("history", ctx);
    const footer = this._custom("footer", ctx);

    const componentEl = component === undefined ? this._componentElement(state) : null;
    if (component !== undefined) this._dropComponent();
    const compact = Boolean(state.card) || Boolean(state.component);
    const orbClass = ["orb", state.phase, state.muted ? "muted" : "", compact ? "compact" : "", this._push ? "push" : ""]
      .filter(Boolean)
      .join(" ");

    const voices = footer === undefined ? this._voices() : [];
    // Without the built-in footer nothing can open the built-in panels.
    const settingsOpen = this._settingsOpen && footer === undefined && this._hasSettings(state, voices);
    const historyOpen = this._historyOpen && footer === undefined && cfg.showHistory !== false;

    return html`
      <div
        class="screen ${compact ? "compact-layout" : ""}"
        part="screen"
        role="dialog"
        aria-modal="true"
        aria-label=${t("voice.mode.title")}
        @keydown=${this._onKeyDown}
      >
        <div class="top">
          <div class="region top-start" part="top-start">
            ${topStart !== undefined ? topStart : html`
              <span class="status"><span class="status-dot ${state.muted ? "" : state.phase}" aria-hidden="true"></span>${phaseLabel}</span>
            `}
          </div>
          <div class="region top-end" part="top-end">
            ${topEnd !== undefined ? topEnd : this._renderCharacter(state)}
          </div>
        </div>

        <div part="banner">
          ${banner !== undefined ? banner : this._renderBanner(state.banner)}
        </div>

        <div part="progress">
          ${progress !== undefined ? progress : this._renderProgress(state.progress)}
        </div>

        <div class="body" part="body">
          <div class="center ${compact ? "compact" : ""}" part="center">
            ${center !== undefined ? center : html`
              <button
                class=${orbClass}
                part="orb"
                type="button"
                aria-label=${this._orbLabel(state)}
                aria-keyshortcuts=${this._push ? "Space" : nothing}
                @click=${() => this._onOrb(state)}
                @pointerdown=${this._onOrbPointerDown}
                @pointerup=${this._onOrbPointerUp}
                @pointercancel=${this._onOrbPointerUp}
                @pointerleave=${this._onOrbPointerUp}
                @keydown=${this._onOrbKeyDown}
                @keyup=${this._onOrbKeyUp}
                @blur=${this._onOrbPointerUp}
                @contextmenu=${(e: Event) => { if (this._push) e.preventDefault(); }}
              ></button>
            `}
          </div>

          <div part="card">
            ${card !== undefined ? card : this._renderCard(state.card)}
          </div>

          <div part="component">
            ${component !== undefined
              ? component
              : componentEl
                ? html`<div class="component">${componentEl}</div>`
                : nothing}
          </div>

          <div class="caption-area" part="caption">
            ${caption !== undefined ? caption : html`
              ${cfg.showCaptions !== false && state.caption
                ? html`<div class="caption" dir="auto">${state.caption}</div>`
                : nothing}
              ${cfg.showTranscript !== false && state.transcript && state.phase === "listening"
                ? html`<div class="transcript" part="transcript" dir="auto">${state.transcript}</div>`
                : nothing}
              ${errorText ? html`<div class="error" role="alert">${errorText}</div>` : nothing}
            `}
          </div>

          <div part="choices">
            ${choices !== undefined ? choices : this._renderChoices(state)}
          </div>
        </div>

        ${history !== undefined
          ? html`<div part="history">${history}</div>`
          : historyOpen
            ? html`<div part="history">${this._renderHistory()}</div>`
            : nothing}

        ${settingsOpen ? this._renderSettings(state, voices) : nothing}

        <div class="footer" part="footer">
          ${footer !== undefined ? footer : this._renderFooter(state, voices, history !== undefined)}
        </div>

        <div class="sr-only" aria-live="polite">${phaseLabel}</div>
      </div>
    `;
  }
}

export default VoiceModeScreen;
