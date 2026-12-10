/**
 * VoiceModeController — runs a hands-free voice conversation on top of the
 * normal chat pipeline.
 *
 *   listen ─(final transcript)→ send as a text turn (data.inputMode = "voice")
 *     ↑                                   │
 *     └──── speak the reply ←── bot messages arrive in messageStore
 *
 * Speech goes through the `SpeechRegistry` ports, so any provider works.
 * Choices in a reply (quick replies, buttons, or the `voice_show_choices`
 * tool) are shown on screen and read aloud; the user answers by voice or tap.
 */
import i18next from "i18next";
import type { VoiceBanner, VoiceChoice, VoiceSession } from "../../domain/entities/Voice";
import type { SpeechError, SpeechRecognitionResult } from "../../domain/ports/ISpeech";
import { SpeechRegistry } from "../registries/SpeechRegistry";
import { VoiceScreenRegistry } from "../registries/VoiceScreenRegistry";
import voiceStore from "../stores/VoiceStore";
import messageStore from "../stores/MessageStore";
import chatStore from "../stores/ChatStore";
import { EventBus } from "../EventBus";
import { stopReadAloud } from "./readAloud";
import { matchChoice, matchYesNo, messageChoices, speakableText } from "./speakable";
import {
  VOICE_TOOL,
  VOICE_TOOL_DEFINITIONS,
  isToolArgsRecord,
  optionalString,
  parseToolCard,
  parseToolChoices,
  parseToolClearTargets,
  parseToolProgress,
  parseToolTone,
  VOICE_CLEAR_TARGETS,
  type VoiceClearTarget,
} from "./voiceTools";

/** What the controller needs from the engine that owns it. */
export interface VoiceModeHost {
  /** Send `text` as a user turn; `data` is merged into the message data. */
  send(text: string, data: Record<string, unknown>): Promise<void>;
  /** `IConnector.startVoiceSession`, when implemented. */
  startSession?(session: VoiceSession): Promise<void> | void;
  /** `IConnector.endVoiceSession`, when implemented. */
  endSession?(): Promise<void> | void;
  /** Forward an on-screen component's event (`IConnector.receiveComponentEvent`). */
  componentEvent?(component: string, eventType: string, payload: unknown): void;
}

export type VoiceEndReason = "user" | "tool" | "error" | "destroyed";

type ChoiceWaiter = (result: { choice: VoiceChoice | null; cancelled?: boolean }) => void;
type ComponentWaiter = (result: { eventType: string; payload: unknown } | { cancelled: true }) => void;

/** Translate with i18next when it is initialised (it is, inside the widget). */
function tr(key: string, fallback: string): string {
  if (!i18next.isInitialized) return fallback;
  const out = i18next.t(key);
  return out && out !== key ? out : fallback;
}

let _current: VoiceModeController | null = null;
/** The controller whose session is open. */
let _owner: VoiceModeController | null = null;

/** The controller of the live chat engine (one widget per page today). */
export function getVoiceController(): VoiceModeController | null {
  return _current;
}

export class VoiceModeController {
  /** Bumped on every start/end so late callbacks from an old session are ignored. */
  private _generation = 0;
  /** This controller owns the open session (the store is global; an old engine's controller must stay quiet). */
  private _running = false;
  /** Bumped whenever queued speech is cancelled, to stop a running drain loop. */
  private _speechGeneration = 0;
  private _listening = false;
  private _speaking = false;
  private readonly _queue: string[] = [];
  /** Message ids already handled (spoken, or present before the session). */
  private readonly _seen = new Set<string>();
  /** A turn was sent and its reply has not started yet. */
  private _awaitingReply = false;
  private _waiter: ChoiceWaiter | null = null;
  /** Set while `voice_confirm` waits: the Yes / No choices. */
  private _confirming: { yes: VoiceChoice; no: VoiceChoice } | null = null;
  private _componentWaiter: ComponentWaiter | null = null;
  /** The recognizer is open only to catch the user talking over the assistant. */
  private _barge = false;
  /** Leave voice mode once the speech queue is empty (hand-off). */
  private _endAfterSpeech = false;
  private _bannerTimer: ReturnType<typeof setTimeout> | null = null;
  private _unsubs: Array<() => void> = [];

  private readonly host: VoiceModeHost;

  constructor(host: VoiceModeHost) {
    this.host = host;
    _current = this;
  }

  get isActive(): boolean {
    return this._running && voiceStore.getState().active;
  }

  /** BCP-47 language for recognition and speech: the user's pick, else the theme, else the UI locale. */
  get lang(): string {
    return voiceStore.getState().lang || chatStore.getState().theme.voice?.lang || i18next.language || "en";
  }

  /** Synthesizer voice: the user's pick, else `theme.voice.voiceName`. */
  get voiceName(): string {
    return voiceStore.getState().voiceName || chatStore.getState().theme.voice?.voiceName || "";
  }

  private get _config() {
    return chatStore.getState().theme.voice ?? {};
  }

  /** Push-to-talk: the microphone opens only while the user holds the orb / Space. */
  private get _push(): boolean {
    return this._config.listenMode === "push";
  }

  /** Enter voice mode. Resolves `false` when speech recognition is unavailable. */
  async start(): Promise<boolean> {
    if (this.isActive) return true;
    if (!SpeechRegistry.canRecognize()) {
      voiceStore.getState().setError("unsupported");
      EventBus.emit("voice_error", { reason: "unsupported", source: "recognition" });
      return false;
    }
    stopReadAloud();
    // Only one session at a time: an older engine's session is dropped.
    if (_owner && _owner !== this) _owner._teardown();
    _owner = this;
    const generation = ++this._generation;
    this._running = true;
    const store = voiceStore.getState();
    store.reset();
    store.setActive(true);
    this._queue.length = 0;
    this._awaitingReply = false;
    this._endAfterSpeech = false;
    this._seen.clear();
    for (const m of messageStore.getState().messages) this._seen.add(m.id);

    this._wireRecognizer(generation);
    this._unsubs.push(
      messageStore.subscribe(() => this._onMessages()),
      chatStore.subscribe(() => this._maybeResume()),
    );
    EventBus.emit("voice_mode_started", { lang: this.lang });

    try {
      await this.host.startSession?.(this._session());
    } catch (err) {
      console.warn("[Chativa] startVoiceSession failed:", err);
    }
    // Push-to-talk waits for the user; hands-free opens the microphone now.
    if (generation === this._generation && !this._push) this.listen();
    return true;
  }

  /** Leave voice mode and return to the text chat. */
  async end(reason: VoiceEndReason = "user"): Promise<void> {
    if (!this.isActive) return;
    this._teardown();
    voiceStore.getState().reset();
    try {
      await this.host.endSession?.();
    } catch (err) {
      console.warn("[Chativa] endVoiceSession failed:", err);
    }
    EventBus.emit("voice_mode_ended", { reason });
  }

  /** Stop this controller's session without touching the shared store. */
  private _teardown(): void {
    this._generation++;
    this._running = false;
    if (_owner === this) _owner = null;
    this._stopRecognizer();
    this._cancelSpeech();
    this._resolveWaiter({ choice: null, cancelled: true });
    this._resolveComponentWaiter({ cancelled: true });
    this._clearBannerTimer();
    this._endAfterSpeech = false;
    for (const off of this._unsubs) off();
    this._unsubs = [];
  }

  /** Open the microphone (no-op while muted or speaking). */
  listen(): void {
    const s = voiceStore.getState();
    if (!this.isActive || s.muted || this._speaking || this._listening) return;
    const recognizer = SpeechRegistry.getRecognizer();
    if (!recognizer?.isSupported()) return;
    s.setTranscript("");
    s.setError(null);
    s.setPhase("listening");
    this._listening = true;
    try {
      recognizer.start({ lang: this.lang, interim: this._config.showTranscript !== false });
    } catch (err) {
      this._listening = false;
      this._onError({ reason: "unknown", error: err });
    }
  }

  /** Close the microphone and send what was heard so far. */
  stopListening(): void {
    if (!this._listening) return;
    SpeechRegistry.getRecognizer()?.stop();
  }

  toggleMute(): void {
    const s = voiceStore.getState();
    if (!this.isActive) return;
    const muted = !s.muted;
    s.setMuted(muted);
    if (muted) {
      this._stopRecognizer();
      if (!this._speaking) s.setPhase("idle");
    } else {
      this.listen();
    }
    EventBus.emit("voice_mute_changed", { muted });
  }

  /** Stop speaking (barge-in) and listen. */
  interrupt(): void {
    if (!this.isActive) return;
    if (this._speaking) EventBus.emit("voice_interrupted", { by: "user" });
    this._cancelSpeech();
    this._awaitingReply = false;
    if (voiceStore.getState().muted) voiceStore.getState().setPhase("idle");
    else this.listen();
  }

  /** Push-to-talk: the user pressed the orb or Space. Stops any speech and opens the microphone. */
  pressToTalk(): void {
    if (!this.isActive) return;
    const s = voiceStore.getState();
    if (s.muted) s.setMuted(false);
    if (this._speaking) this.interrupt();
    else this.listen();
  }

  /** Push-to-talk: released — send what was heard. */
  releaseToTalk(): void {
    this.stopListening();
  }

  /** Change the recognition / speech language (voice settings). */
  setLanguage(lang: string): void {
    const s = voiceStore.getState();
    if (s.lang === lang) return;
    s.setLang(lang);
    EventBus.emit("voice_settings_changed", { lang: this.lang, voiceName: this.voiceName });
    // A running recognition keeps its language — restart it.
    if (this.isActive && this._listening && !this._barge) {
      this._stopRecognizer();
      this.listen();
    }
  }

  /** Change the synthesizer voice ("" = default). Applies from the next sentence. */
  setVoice(voiceName: string): void {
    const s = voiceStore.getState();
    if (s.voiceName === voiceName) return;
    s.setVoiceName(voiceName);
    EventBus.emit("voice_settings_changed", { lang: this.lang, voiceName: this.voiceName });
  }

  /** An event from the component on screen (`voice_show_component`) — a form submit, a pick. */
  componentEvent(eventType: string, payload: unknown): void {
    const component = voiceStore.getState().component;
    if (!this.isActive || !component) return;
    EventBus.emit("voice_component_event", { component: component.name, eventType, payload });
    if (this._componentWaiter) {
      this._resolveComponentWaiter({ eventType, payload });
      this._awaitReply();
      return;
    }
    this.host.componentEvent?.(component.name, eventType, payload);
  }

  /** Pick a choice — by tap or by voice. */
  choose(choice: VoiceChoice): void {
    if (!this.isActive) return;
    this._cancelSpeech();
    voiceStore.getState().clearChoices();
    EventBus.emit("voice_choice_selected", { label: choice.label, value: choice.value ?? choice.label });
    if (this._confirming) {
      const picked = choice.value ?? choice.label;
      const confirmed = picked === this._confirming.yes.value ? true : picked === this._confirming.no.value ? false : null;
      EventBus.emit("voice_confirmed", { confirmed, answer: choice.label });
    }
    if (this._waiter) {
      this._resolveWaiter({ choice: { ...choice } });
      this._awaitReply();
      return;
    }
    this._sendTurn(choice.value ?? choice.label);
  }

  /** Send `text` as a voice turn. */
  say(text: string): void {
    const trimmed = text.trim();
    if (!this.isActive || !trimmed) return;
    this._stopRecognizer();
    this._cancelSpeech();
    this._sendTurn(trimmed);
  }

  /** Read `text` aloud (and caption it). Usable by hosts and connectors. */
  speak(text: string): void {
    if (!this.isActive || !text.trim()) return;
    // Speech is a reply — stop waiting for one.
    this._awaitingReply = false;
    this._enqueue(text.trim());
  }

  /**
   * Show choices (and, unless `speak` is false, read them). Choices are the
   * reply — the user's answer is next — so listening resumes afterwards even
   * when no chat message follows.
   */
  showChoices(choices: VoiceChoice[], prompt?: string, speak = true): void {
    if (!this.isActive || choices.length === 0) return;
    this._awaitingReply = false;
    voiceStore.getState().setChoices(choices, prompt);
    if (speak) {
      const spoken = [prompt?.trim(), this._config.speakChoices === false ? "" : this._choiceSentence(choices)]
        .filter(Boolean)
        .join(" ");
      if (spoken) this._enqueue(spoken, false);
    }
    this._maybeResume();
  }

  /** Run one voice tool — what `VoiceSession.invokeTool` calls. */
  async invokeTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    if (!this.isActive) throw new Error("Voice mode is not active.");
    if (!isToolArgsRecord(args)) throw new Error("Tool arguments must be an object.");
    EventBus.emit("voice_tool_invoked", { name, args });
    const store = voiceStore.getState();
    switch (name) {
      case VOICE_TOOL.showChoices: {
        const choices = parseToolChoices(args.choices);
        const prompt = optionalString(args, "prompt");
        if (args.waitForChoice === true) {
          this._resolveWaiter({ choice: null, cancelled: true });
          const result = new Promise<{ choice: VoiceChoice | null; cancelled?: boolean }>((resolve) => {
            this._waiter = resolve;
          });
          this.showChoices(choices, prompt, args.speak !== false);
          return result;
        }
        this.showChoices(choices, prompt, args.speak !== false);
        return { shown: true, count: choices.length };
      }
      case VOICE_TOOL.showCaption: {
        const text = optionalString(args, "text");
        if (!text) throw new Error("text is required");
        if (args.speak === true) this._enqueue(text);
        else store.setCaption(text);
        return { shown: true };
      }
      case VOICE_TOOL.setCharacter: {
        const character = {
          ...(optionalString(args, "name") !== undefined ? { name: optionalString(args, "name") } : {}),
          ...(optionalString(args, "subtitle") !== undefined ? { subtitle: optionalString(args, "subtitle") } : {}),
          ...(optionalString(args, "avatar") !== undefined ? { avatar: optionalString(args, "avatar") } : {}),
        };
        store.setCharacter(character);
        return { ok: true };
      }
      case VOICE_TOOL.setContext: {
        if (!isToolArgsRecord(args.data)) throw new Error("data must be an object");
        store.setData(JSON.parse(JSON.stringify(args.data)) as Record<string, unknown>);
        return { ok: true };
      }
      case VOICE_TOOL.getState: {
        const cfg = this._config;
        return {
          active: true,
          phase: store.phase,
          muted: store.muted,
          lang: this.lang,
          voiceName: this.voiceName,
          rate: cfg.rate ?? 1,
          captions: cfg.showCaptions !== false,
          speakChoices: cfg.speakChoices !== false,
          listenMode: this._push ? "push" : "auto",
          canSpeak: SpeechRegistry.canSynthesize(),
        };
      }
      case VOICE_TOOL.showCard: {
        const card = parseToolCard(args);
        store.setCard(card);
        if (args.speak === true) {
          const spoken = [card.title, card.body].filter(Boolean).join(". ");
          if (spoken) this._enqueue(spoken, false);
        }
        return { shown: true };
      }
      case VOICE_TOOL.showComponent: {
        const name = optionalString(args, "component");
        if (!name) throw new Error("component is required");
        if (!VoiceScreenRegistry.resolveComponent(name)) {
          throw new Error(`Unknown component "${name}" — it is not registered on this page.`);
        }
        if (args.props !== undefined && !isToolArgsRecord(args.props)) throw new Error("props must be an object");
        this._resolveComponentWaiter({ cancelled: true });
        const props = args.props ? (JSON.parse(JSON.stringify(args.props)) as Record<string, unknown>) : {};
        store.setComponent({ name, props });
        this._awaitingReply = false;
        this._maybeResume();
        if (args.waitForEvent === true) {
          return new Promise((resolve) => {
            this._componentWaiter = resolve;
          });
        }
        return { shown: true };
      }
      case VOICE_TOOL.setProgress: {
        store.setProgress(parseToolProgress(args));
        return { ok: true };
      }
      case VOICE_TOOL.showBanner: {
        const text = optionalString(args, "text");
        if (!text) throw new Error("text is required");
        this.showBanner(text, parseToolTone(args.tone), Number(args.durationMs) || 0);
        return { shown: true };
      }
      case VOICE_TOOL.confirm: {
        const question = optionalString(args, "question");
        if (!question) throw new Error("question is required");
        const yes: VoiceChoice = { label: optionalString(args, "yesLabel") || tr("voice.mode.yes", "Yes"), value: "yes" };
        const no: VoiceChoice = { label: optionalString(args, "noLabel") || tr("voice.mode.no", "No"), value: "no" };
        this._resolveWaiter({ choice: null, cancelled: true });
        const result = new Promise<{ choice: VoiceChoice | null; cancelled?: boolean }>((resolve) => {
          this._waiter = resolve;
        });
        this._confirming = { yes, no };
        // Read only the question — "Yes or no?" would be noise.
        voiceStore.getState().setChoices([yes, no], question);
        this._awaitingReply = false;
        this._enqueue(question, false);
        const { choice, cancelled } = await result;
        if (cancelled) return { confirmed: null, answer: "", cancelled: true };
        const value = choice?.value ?? choice?.label;
        return {
          confirmed: value === "yes" ? true : value === "no" ? false : null,
          answer: choice?.label ?? "",
        };
      }
      case VOICE_TOOL.handoff: {
        const message = optionalString(args, "message");
        const reason = optionalString(args, "reason");
        this.showBanner(message || tr("voice.mode.handoff", "Connecting you to a person…"), "info", 0);
        EventBus.emit("voice_handoff", reason ? { reason } : {});
        if (message) this.speak(message);
        if (args.endVoice !== false) {
          if (this._speaking || this._queue.length > 0) this._endAfterSpeech = true;
          else setTimeout(() => void this.end("tool"), 0);
        }
        return { handedOff: true };
      }
      case VOICE_TOOL.clear: {
        this.clearScreen(parseToolClearTargets(args.targets));
        return { cleared: true };
      }
      case VOICE_TOOL.endSession: {
        const reason = optionalString(args, "reason");
        // Let the tool result reach the backend before the session closes.
        setTimeout(() => void this.end("tool"), 0);
        return { ended: true, ...(reason ? { reason } : {}) };
      }
      default:
        throw new Error(`Unknown voice tool "${name}".`);
    }
  }

  /** The handle given to `IConnector.startVoiceSession`. */
  private _session(): VoiceSession {
    const generation = this._generation;
    return {
      lang: this.lang,
      tools: this._config.sendTools === false ? [] : VOICE_TOOL_DEFINITIONS,
      invokeTool: (name, args) => {
        if (generation !== this._generation) {
          return Promise.reject(new Error("The voice session has ended."));
        }
        return this.invokeTool(name, args ?? {});
      },
    };
  }

  // ── Recognition ──────────────────────────────────────────────────────

  private _wireRecognizer(generation: number): void {
    const recognizer = SpeechRegistry.getRecognizer();
    if (!recognizer) return;
    recognizer.onResult((r) => {
      if (generation === this._generation) this._onResult(r);
    });
    recognizer.onError((e) => {
      if (generation === this._generation) this._onError(e);
    });
    recognizer.onEnd(() => {
      if (generation !== this._generation || !this._listening) return;
      this._listening = false;
      if (this._barge) {
        // Nobody talked over the assistant; speech carries on.
        this._barge = false;
        return;
      }
      // Ended without a final result (silence) — wait for a tap.
      const s = voiceStore.getState();
      if (s.phase === "listening") s.setPhase("idle");
    });
  }

  private _onResult(r: SpeechRecognitionResult): void {
    if (!this._listening) return;
    if (this._barge) {
      // Ignore clicks and breaths; a couple of letters means the user is talking.
      if (r.text.trim().length < 2) return;
      this._barge = false;
      this._cancelSpeech();
      this._awaitingReply = false;
      EventBus.emit("voice_interrupted", { by: "voice" });
      voiceStore.getState().setPhase("listening");
    }
    voiceStore.getState().setTranscript(r.text);
    if (!r.final) return;
    this._listening = false;
    this._onUtterance(r.text);
  }

  private _onError(e: SpeechError): void {
    this._listening = false;
    if (this._barge) {
      // Listening over speech is best-effort; its errors are not the user's problem.
      this._barge = false;
      return;
    }
    if (e.reason === "aborted") return;
    const s = voiceStore.getState();
    s.setError(e.reason);
    if (!this._speaking) s.setPhase("idle");
    EventBus.emit("voice_error", { reason: e.reason, source: "recognition" });
  }

  private _onUtterance(raw: string): void {
    const text = raw.trim();
    const s = voiceStore.getState();
    if (!text) {
      s.setPhase("idle");
      return;
    }
    EventBus.emit("voice_transcript", { text });
    if (this._confirming) {
      const yn = matchYesNo(text, this._confirming.yes.label, this._confirming.no.label);
      if (yn !== null) {
        this.choose(yn ? this._confirming.yes : this._confirming.no);
        return;
      }
      EventBus.emit("voice_confirmed", { confirmed: null, answer: text });
    }
    const match = matchChoice(text, s.choices);
    if (match) {
      this.choose(match);
      return;
    }
    if (this._waiter) {
      // The backend is waiting for a pick; anything else is a plain answer.
      this._resolveWaiter({ choice: { label: text } });
      s.clearChoices();
      this._awaitReply();
      return;
    }
    s.clearChoices();
    this._sendTurn(text);
  }

  private _stopRecognizer(): void {
    if (!this._listening) return;
    this._listening = false;
    this._barge = false;
    SpeechRegistry.getRecognizer()?.abort();
  }

  // ── Turns ────────────────────────────────────────────────────────────

  private _sendTurn(text: string): void {
    this._awaitReply();
    this.host.send(text, { inputMode: "voice" }).catch((err: unknown) => {
      console.error("[Chativa] Voice turn failed:", err);
      this._awaitingReply = false;
      voiceStore.getState().setPhase("idle");
    });
  }

  private _awaitReply(): void {
    this._awaitingReply = true;
    const s = voiceStore.getState();
    s.setCaption("");
    s.setPhase("processing");
  }

  /** New bot messages → captions, choices and speech. */
  private _onMessages(): void {
    if (!this.isActive) return;
    for (const m of messageStore.getState().messages) {
      if (this._seen.has(m.id)) continue;
      if (m.from !== "bot") {
        this._seen.add(m.id);
        continue;
      }
      // A streaming bubble is read once it is complete.
      if (m.data?.streaming === true) continue;
      this._seen.add(m.id);
      this._awaitingReply = false;

      const choices = messageChoices(m);
      const text = speakableText(m);
      if (choices.length > 0) {
        voiceStore.getState().setChoices(choices);
        const list = this._config.speakChoices === false ? "" : this._choiceSentence(choices);
        const spoken = [text, list].filter(Boolean).join(" ");
        if (spoken) this._enqueue(spoken, !!text);
        if (text) voiceStore.getState().setCaption(text);
      } else if (text) {
        this._enqueue(text);
      }
    }
    this._maybeResume();
  }

  /** Listen again once the reply has been spoken and the bot stopped typing. */
  private _maybeResume(): void {
    const s = voiceStore.getState();
    if (!this.isActive || this._speaking || this._listening || this._queue.length > 0) return;
    if (this._awaitingReply || chatStore.getState().isTyping) return;
    if (s.phase === "processing" || s.phase === "speaking") {
      if (this._config.autoListen !== false && !s.muted && !this._push) this.listen();
      else s.setPhase("idle");
    }
  }

  // ── Speech ───────────────────────────────────────────────────────────

  /** "Options: Pizza, Burger or Salad." in the active language. */
  private _choiceSentence(choices: readonly VoiceChoice[]): string {
    const labels = choices.map((c) => c.label);
    let joined = labels.join(", ");
    try {
      // Typed loosely: some consumers compile against an ES lib without Intl.ListFormat.
      const ListFormat = (Intl as unknown as { ListFormat?: new (lang: string, o: { type: string }) => { format(l: string[]): string } }).ListFormat;
      if (ListFormat) joined = new ListFormat(this.lang, { type: "disjunction" }).format(labels);
    } catch {
      /* older engines: plain comma list */
    }
    const key = "voice.choicesSpoken";
    const translated = i18next.isInitialized
      ? i18next.t(key, { choices: joined, interpolation: { escapeValue: false } })
      : "";
    return translated && translated !== key ? translated : `Options: ${joined}.`;
  }

  private _enqueue(text: string, caption = true): void {
    // The user is not talking (or is only being overheard): stop listening while speaking.
    if (!this._barge) this._stopRecognizer();
    this._queue.push(caption ? text : `\u0000${text}`);
    if (!this._speaking) void this._drain(this._speechGeneration);
  }

  private async _drain(generation: number): Promise<void> {
    const synth = SpeechRegistry.getSynthesizer();
    const canSpeak = synth?.isSupported() === true;
    const cfg = this._config;
    this._speaking = true;
    while (this._queue.length > 0 && generation === this._speechGeneration) {
      const raw = this._queue.shift()!;
      const noCaption = raw.startsWith("\u0000");
      const text = noCaption ? raw.slice(1) : raw;
      const s = voiceStore.getState();
      if (!noCaption && cfg.showCaptions !== false) s.setCaption(text);
      s.setPhase("speaking");
      if (canSpeak) {
        EventBus.emit("voice_speech_started", { text });
        this._startBarge();
        const voice = this.voiceName;
        try {
          await synth!.speak(text, {
            lang: this.lang,
            ...(voice ? { voice } : {}),
            ...(cfg.rate !== undefined ? { rate: cfg.rate } : {}),
            ...(cfg.pitch !== undefined ? { pitch: cfg.pitch } : {}),
          });
        } catch (err) {
          console.warn("[Chativa] Speech synthesis failed:", err);
          EventBus.emit("voice_error", { reason: "unknown", source: "synthesis" });
        }
      }
    }
    if (generation !== this._speechGeneration) return;
    this._speaking = false;
    if (canSpeak) EventBus.emit("voice_speech_ended", { interrupted: false });
    if (this._endAfterSpeech) {
      this._endAfterSpeech = false;
      void this.end("tool");
      return;
    }
    if (this._barge) {
      // Nobody interrupted: keep the open microphone as the next turn when one is due.
      this._barge = false;
      const s = voiceStore.getState();
      if (!this._awaitingReply && !chatStore.getState().isTyping && this._config.autoListen !== false && !s.muted) {
        s.setTranscript("");
        s.setError(null);
        s.setPhase("listening");
        return;
      }
      this._stopRecognizer();
    }
    this._maybeResume();
  }

  /** With `bargeIn`, listen while speaking so the user can cut in. */
  private _startBarge(): void {
    if (!this._config.bargeIn || this._listening || this._push || voiceStore.getState().muted) return;
    const recognizer = SpeechRegistry.getRecognizer();
    if (!recognizer?.isSupported()) return;
    this._barge = true;
    this._listening = true;
    try {
      recognizer.start({ lang: this.lang, interim: true });
    } catch {
      this._barge = false;
      this._listening = false;
    }
  }

  private _cancelSpeech(): void {
    this._queue.length = 0;
    this._endAfterSpeech = false;
    if (this._speaking) {
      this._speaking = false;
      EventBus.emit("voice_speech_ended", { interrupted: true });
      // Stop the running drain loop without ending the session.
      this._speechGeneration++;
    }
    SpeechRegistry.getSynthesizer()?.cancel();
  }

  private _resolveWaiter(result: { choice: VoiceChoice | null; cancelled?: boolean }): void {
    const waiter = this._waiter;
    this._waiter = null;
    this._confirming = null;
    waiter?.(result);
  }

  private _resolveComponentWaiter(result: Parameters<ComponentWaiter>[0]): void {
    const waiter = this._componentWaiter;
    this._componentWaiter = null;
    waiter?.(result);
  }

  /** Remove items from the voice screen (default: everything but the character). */
  clearScreen(targets: readonly VoiceClearTarget[] = VOICE_CLEAR_TARGETS): void {
    if (!this.isActive) return;
    const store = voiceStore.getState();
    for (const target of targets) {
      switch (target) {
        case "card": store.setCard(null); break;
        case "component":
          store.setComponent(null);
          this._resolveComponentWaiter({ cancelled: true });
          break;
        case "progress": store.setProgress(null); break;
        case "banner":
          this._clearBannerTimer();
          store.setBanner(null);
          break;
        case "choices":
          store.clearChoices();
          this._resolveWaiter({ choice: null, cancelled: true });
          break;
        case "caption": store.setCaption(""); break;
      }
    }
  }

  /** Show a status line across the top; `durationMs` > 0 hides it again. */
  showBanner(text: string, tone: VoiceBanner["tone"] = "info", durationMs = 0): void {
    if (!this.isActive || !text.trim()) return;
    this._clearBannerTimer();
    voiceStore.getState().setBanner({ text, tone });
    if (durationMs > 0) {
      const generation = this._generation;
      this._bannerTimer = setTimeout(() => {
        this._bannerTimer = null;
        if (generation === this._generation) voiceStore.getState().setBanner(null);
      }, durationMs);
    }
  }

  private _clearBannerTimer(): void {
    if (this._bannerTimer !== null) clearTimeout(this._bannerTimer);
    this._bannerTimer = null;
  }

  /** Detach from the module-level slot (engine teardown). */
  dispose(): void {
    if (_current === this) _current = null;
  }
}
