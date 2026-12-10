import { LitElement, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { chatStore, type ThemeConfig, type DeepPartial, type MessageActionsConfig, type VoiceConfig } from "@chativa/core";
import i18next from "i18next";
import { sectionStyles } from "../sandboxShared";
import { getDummyOptions, setDummyCapabilities, subscribeDummyOptions } from "../connectorSwap";

// Import i18next directly (the singleton) instead of from "@chativa/ui".
// The @chativa/ui index has side-effect imports that call
// customElements.define("chat-iva", ...). Pulling that into the static
// graph here would upgrade the existing <chat-iva> element before
// main.ts has registered the connector, causing
// `ConnectorRegistry: connector "dummy" not found` at boot.
// @chativa/ui's i18n.ts initializes the same i18next singleton at runtime.

// Languages bundled with @chativa/ui, labelled in their own language. Kept as a
// literal (not imported from @chativa/ui) for the same reason as i18next above.
const LANGUAGES: { label: string; value: string }[] = [
  { label: "English", value: "en" },
  { label: "Türkçe", value: "tr" },
  { label: "Español", value: "es" },
  { label: "Français", value: "fr" },
  { label: "Deutsch", value: "de" },
  { label: "Italiano", value: "it" },
  { label: "Português (Brasil)", value: "pt-BR" },
  { label: "Polski", value: "pl" },
  { label: "Nederlands", value: "nl" },
  { label: "Bahasa Indonesia", value: "id" },
  { label: "Tiếng Việt", value: "vi" },
  { label: "Русский", value: "ru" },
  { label: "Українська", value: "uk" },
  { label: "日本語", value: "ja" },
  { label: "한국어", value: "ko" },
  { label: "简体中文", value: "zh-CN" },
  { label: "繁體中文", value: "zh-TW" },
  { label: "हिन्दी", value: "hi" },
  { label: "العربية", value: "ar" },
  { label: "עברית", value: "he" },
];

@customElement("sandbox-features-section")
export class FeaturesSection extends LitElement {
  static override styles = [sectionStyles];

  @state() private _open = true;
  @state() private _theme: ThemeConfig = chatStore.getState().theme;
  @state() private _lang = i18next.language ?? "en";
  @state() private _serverCaps = getDummyOptions().capabilities;
  private _unsub!: () => void;
  private _unsubDummy!: () => void;
  private _onLang = (lng: string) => { this._lang = lng; };

  connectedCallback() {
    super.connectedCallback();
    this._unsub = chatStore.subscribe(() => { this._theme = chatStore.getState().theme; });
    this._unsubDummy = subscribeDummyOptions((o) => { this._serverCaps = o.capabilities; });
    i18next.on("languageChanged", this._onLang);
  }

  disconnectedCallback() {
    this._unsub?.();
    this._unsubDummy?.();
    i18next.off("languageChanged", this._onLang);
    super.disconnectedCallback();
  }

  private _set(o: DeepPartial<ThemeConfig>) { chatStore.getState().setTheme(o); }

  /** On/Off pair; `on` is the current state, `set` receives the new one. */
  private _onOff(label: string, on: boolean, set: (v: boolean) => void, hint?: string) {
    return html`
      <div>
        <div class="sub-label" title=${hint ?? ""}>${label}</div>
        <div class="toggle-group">
          <button class="tg-btn ${on ? "active" : ""}" @click=${() => set(true)}>On</button>
          <button class="tg-btn ${!on ? "active" : ""}" @click=${() => set(false)}>Off</button>
        </div>
      </div>
    `;
  }

  private _renderMessageActions() {
    const cfg: MessageActionsConfig = this._theme.messageActions ?? {};
    const action = (key: keyof MessageActionsConfig, label: string, hint: string, defaultOn = true) =>
      this._onOff(label, defaultOn ? cfg[key] !== false : cfg[key] === true, (v) => this._set({ messageActions: { [key]: v } }), hint);
    const server = (key: "regenerate" | "editMessage", label: string) =>
      this._onOff(label, this._serverCaps[key] !== false, (v) => setDummyCapabilities({ [key]: v }),
        "Simulates the backend allowing the action (DummyConnector.setCapabilities). Off hides it even when the theme allows it.");
    return html`
      <div class="sub-label" style="margin-top:4px;font-weight:600">Message actions</div>
      ${action("copy", "Copy", "Copy button on bot messages")}
      ${action("codeBlockCopy", "Code / tool-call copy", "Copy buttons on code blocks and tool-call sections")}
      ${action("regenerate", "Regenerate", "Regenerate button on the latest reply (theme switch)")}
      ${action("edit", "Edit", "Edit button on the latest user message (theme switch)")}
      ${action("fallback", "Fallback (emulate)", "Emulate regenerate / edit for connectors without them", false)}
      ${server("regenerate", "Server allows regenerate")}
      ${server("editMessage", "Server allows edit")}
    `;
  }

  private _renderVoice() {
    const cfg: VoiceConfig = this._theme.voice ?? {};
    type DefaultOn = "messages" | "dictation" | "mode" | "autoListen" | "speakChoices" | "showCaptions" | "sendTools" | "showSettings" | "showHistory" | "visualizer";
    const theme = (key: DefaultOn, label: string, hint: string) =>
      this._onOff(label, cfg[key] !== false, (v) => this._set({ voice: { [key]: v } }), hint);
    const optIn = (key: "readAloud" | "bargeIn", label: string, hint: string) =>
      this._onOff(label, cfg[key] === true, (v) => this._set({ voice: { [key]: v } }), hint);
    const server = (key: "voiceMessage" | "dictation" | "voiceMode", label: string) =>
      this._onOff(label, this._serverCaps[key] !== false, (v) => setDummyCapabilities({ [key]: v }),
        "Simulates the backend allowing the feature (DummyConnector.setCapabilities). Off hides it even when the theme allows it.");
    return html`
      <div class="sub-label" style="margin-top:4px;font-weight:600">Voice</div>
      ${theme("messages", "Voice messages", "Microphone button that records and sends audio (theme.voice.messages). Needs IConnector.sendAudio.")}
      ${theme("dictation", "Speech-to-text", "Dictation button that types speech into the input (theme.voice.dictation). Opt-in per connector.")}
      ${theme("mode", "Voice mode", "Hands-free voice conversation screen (theme.voice.mode). Needs IConnector.startVoiceSession.")}
      ${theme("autoListen", "Auto-listen", "Re-open the microphone after each spoken reply")}
      ${theme("speakChoices", "Read choices aloud", "Read quick replies / buttons aloud in voice mode")}
      ${theme("showCaptions", "Captions", "Show the assistant's words on the voice screen")}
      ${theme("sendTools", "Send voice tools", "Hand the voice accessibility tools to the connector")}
      ${theme("showSettings", "Voice settings button", "Language / voice picker on the voice screen (theme.voice.showSettings)")}
      ${theme("showHistory", "Conversation drawer", "Show-conversation drawer on the voice screen (theme.voice.showHistory)")}
      ${theme("visualizer", "Mic level visualizer", "Animate the orb with the microphone level (theme.voice.visualizer)")}
      ${optIn("readAloud", "Read aloud (text chat)", "Read-aloud button on bot messages (theme.voice.readAloud, default off)")}
      ${optIn("bargeIn", "Barge-in", "Listen while speaking so the user can cut in (theme.voice.bargeIn, default off — use headphones)")}
      ${this._onOff("Push-to-talk", cfg.listenMode === "push", (v) => this._set({ voice: { listenMode: v ? "push" : "auto" } }),
        "Hold the orb or Space to talk instead of hands-free listening (theme.voice.listenMode)")}
      ${this._onOff("Language picker (en / tr / de)", (cfg.languages?.length ?? 0) > 1,
        (v) => this._set({ voice: { languages: v ? ["en-US", "tr-TR", "de-DE"] : [] } }),
        "Offer several languages in the voice settings (theme.voice.languages)")}
      ${server("voiceMessage", "Server allows voice messages")}
      ${server("dictation", "Server allows speech-to-text")}
      ${server("voiceMode", "Server allows voice mode")}
      <div>
        <div class="sub-label" title="theme.voice.character.name — shown top-right in voice mode">Voice character name</div>
        <input
          type="text"
          style="width:100%"
          placeholder="e.g. Ava"
          .value=${cfg.character?.name ?? ""}
          @change=${(e: Event) => this._set({ voice: { character: { name: (e.target as HTMLInputElement).value || undefined } } })}
        />
      </div>
    `;
  }

  render() {
    return html`
      <div class="section-header" @click=${() => (this._open = !this._open)}>
        <span class="section-label">Features</span>
        <svg class="chevron ${this._open ? "open" : ""}" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M6 9l6 6 6-6"/>
        </svg>
      </div>
      ${this._open ? html`
        <div class="section-body" style="display:flex;flex-direction:column;gap:10px">

          <!-- Search -->
          <div>
            <div class="sub-label">Search</div>
            <div class="toggle-group">
              <button class="tg-btn ${this._theme.enableSearch !== false ? "active" : ""}"
                @click=${() => this._set({ enableSearch: true })}>On</button>
              <button class="tg-btn ${this._theme.enableSearch === false ? "active" : ""}"
                @click=${() => this._set({ enableSearch: false })}>Off</button>
            </div>
          </div>

          <!-- Multi-Conversation -->
          <div>
            <div class="sub-label">Multi-Conversation</div>
            <div class="toggle-group">
              <button class="tg-btn ${this._theme.enableMultiConversation === true ? "active" : ""}"
                @click=${() => this._set({ enableMultiConversation: true })}>On</button>
              <button class="tg-btn ${this._theme.enableMultiConversation !== true ? "active" : ""}"
                @click=${() => this._set({ enableMultiConversation: false })}>Off</button>
            </div>
          </div>

          ${this._renderMessageActions()}

          ${this._renderVoice()}

          <!-- Language -->
          <div>
            <div class="sub-label">Language</div>
            <select
              style="width:100%"
              aria-label="Language"
              @change=${(e: Event) => i18next.changeLanguage((e.target as HTMLSelectElement).value)}>
              ${LANGUAGES.map((l) => html`
                <option value=${l.value} ?selected=${(i18next.resolvedLanguage ?? this._lang) === l.value}>${l.label}</option>
              `)}
            </select>
          </div>

        </div>
      ` : nothing}
    `;
  }
}
