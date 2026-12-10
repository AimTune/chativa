import { Injectable, type OnDestroy } from "@angular/core";
import {
  ConnectorRegistry,
  EventBus,
  ExtensionRegistry,
  chatStore,
  createChativaContext,
  i18next,
  readAloudStore,
  stopReadAloud,
  voiceStore,
  type ChativaContext,
  type DeepPartial,
  type EventBusEventName,
  type EventBusPayloadMap,
  type IConnector,
  type IExtension,
  type ThemeConfig,
  type VoiceConfig,
  type VoiceModeState,
} from "@chativa/core";
import { resolveConnectorName } from "./internal/resolve-connector";

/**
 * App-wide Chativa configuration — the Angular equivalent of setting
 * `window.chativaSettings` before `<chat-iva>` connects. Accepted by
 * `provideChativa()`, `ChativaModule.forRoot()` and `ChativaService.configure()`.
 */
export interface ChativaConfig {
  /** Connector name (already registered elsewhere) or an `IConnector` instance to auto-register and activate as the default. */
  connector?: string | IConnector;
  /** Extensions to install once (already-installed names are skipped). */
  extensions?: IExtension[];
  /** Theme overrides, deep-merged over the default theme. */
  theme?: DeepPartial<ThemeConfig>;
  /**
   * Voice settings (microphone button, voice mode, read-aloud, speech
   * language, …) — shorthand for `theme.voice`, merged over it.
   */
  voice?: VoiceConfig;
  /** Initial locale override (e.g. `"tr"`, `"en"`), skipping browser detection. */
  locale?: string;
  /** Flat i18n translation overrides, applied to every registered language. */
  i18n?: Record<string, unknown>;
}

/**
 * Voice-mode actions — the `ChativaContext.voice` facade from `@chativa/core`
 * (minus its state getters: use {@link ChativaService.voiceState} /
 * {@link ChativaService.onVoiceStateChange}), plus `stopReadAloud()`. They act
 * on the widget that is currently mounted; the screen-changing calls
 * (`speak`, `showChoices`, `setCharacter`, …) are no-ops while voice mode is
 * closed, and `start()` resolves `false` when no widget is mounted or speech
 * recognition is unavailable.
 */
export type ChativaVoiceActions = Omit<ChativaContext["voice"], "getState" | "isActive"> & {
  /** Stop the message currently being read aloud (no-op when none is). */
  stopReadAloud(): void;
};

/**
 * Runtime access to Chativa's registries and stores from Angular code:
 * register/activate connectors, install extensions, change theme and locale,
 * open/close the panel and subscribe to `EventBus` events.
 *
 * Every method is a thin, typed call into the `@chativa/core` singletons that
 * `<chat-iva>` itself reads — there is no parallel Angular-side state. Event
 * subscriptions made through {@link on} and the i18n listeners installed by
 * {@link setTranslations} are torn down when the injector is destroyed.
 */
@Injectable({ providedIn: "root" })
export class ChativaService implements OnDestroy {
  private readonly cleanups = new Set<() => void>();
  private translationsCleanup: (() => void) | null = null;
  private localeCleanup: (() => void) | null = null;
  private voiceActions: ChativaVoiceActions | null = null;

  /** Apply a whole {@link ChativaConfig} at once. */
  configure(config: ChativaConfig): void {
    if (config.connector !== undefined) this.useConnector(config.connector);
    config.extensions?.forEach((extension) => this.installExtension(extension));
    if (config.theme) this.setTheme(config.theme);
    if (config.voice) this.setVoiceConfig(config.voice);
    if (config.locale) this.setLocale(config.locale);
    if (config.i18n) this.setTranslations(config.i18n);
  }

  // ── Connectors ─────────────────────────────────────────────────────────────

  /** Register a connector instance. Idempotent — an already-registered name is left as is. */
  registerConnector(connector: IConnector): void {
    if (!ConnectorRegistry.has(connector.name)) ConnectorRegistry.register(connector);
  }

  /** Remove a connector from `ConnectorRegistry`. */
  unregisterConnector(name: string): void {
    ConnectorRegistry.unregister(name);
  }

  /**
   * Make a connector the active one (registering an instance first).
   * Takes effect for `<chat-iva>` elements that connect afterwards.
   * @returns the connector name.
   */
  useConnector(connector: string | IConnector): string {
    const name = resolveConnectorName(connector) as string;
    if (chatStore.getState().activeConnector !== name) chatStore.getState().setConnector(name);
    return name;
  }

  /** Name of the currently active connector. */
  get activeConnector(): string {
    return chatStore.getState().activeConnector;
  }

  /** Names of every registered connector. */
  listConnectors(): string[] {
    return ConnectorRegistry.list();
  }

  // ── Extensions ─────────────────────────────────────────────────────────────

  /** Install an extension. Idempotent — an already-installed name is skipped. */
  installExtension(extension: IExtension): void {
    if (!ExtensionRegistry.has(extension.name)) ExtensionRegistry.install(extension);
  }

  uninstallExtension(name: string): void {
    ExtensionRegistry.uninstall(name);
  }

  listExtensions(): string[] {
    return ExtensionRegistry.list();
  }

  // ── Theme, locale, translations ────────────────────────────────────────────

  /** Deep-merge theme overrides over the current theme. */
  setTheme(theme: DeepPartial<ThemeConfig>): void {
    chatStore.getState().setTheme(theme);
  }

  /**
   * Switch the widget language. If i18next is not initialised yet (it is
   * initialised by `@chativa/ui`, which the wrappers load lazily), the switch
   * is applied as soon as it is.
   */
  setLocale(locale: string): void {
    this.localeCleanup?.();
    this.localeCleanup = null;
    const apply = () => {
      void i18next.changeLanguage(locale);
    };
    if (i18next.isInitialized) {
      apply();
      return;
    }
    const once = () => {
      i18next.off("initialized", once);
      this.localeCleanup = null;
      apply();
    };
    i18next.on("initialized", once);
    this.localeCleanup = () => i18next.off("initialized", once);
  }

  /**
   * Flat translation overrides applied on top of every registered language,
   * and re-applied on language switches. Replaces the previous overrides set
   * through this method.
   */
  setTranslations(overrides: Record<string, unknown>): void {
    this.translationsCleanup?.();
    const applyToLng = (lng: string) => {
      i18next.addResourceBundle(lng, "translation", overrides, true, true);
    };
    const applyToAll = () => Object.keys(i18next.store.data).forEach(applyToLng);
    if (i18next.isInitialized) applyToAll();
    else i18next.on("initialized", applyToAll);
    i18next.on("languageChanged", applyToLng);
    this.translationsCleanup = () => {
      i18next.off("initialized", applyToAll);
      i18next.off("languageChanged", applyToLng);
    };
  }

  // ── Panel state ────────────────────────────────────────────────────────────

  open(): void {
    chatStore.getState().open();
  }

  close(): void {
    chatStore.getState().close();
  }

  toggle(): void {
    chatStore.getState().toggle();
  }

  // ── Voice ──────────────────────────────────────────────────────────────────

  /** Deep-merge voice settings over `theme.voice`. */
  setVoiceConfig(voice: VoiceConfig): void {
    chatStore.getState().setTheme({ voice });
  }

  /**
   * Drive voice mode from Angular code: `voice.start()`, `voice.end()`,
   * `voice.speak(text)`, `voice.showChoices(…)`, `voice.setCharacter(…)`,
   * `voice.setLanguage(lang)`, `voice.stopReadAloud()`, …
   */
  get voice(): ChativaVoiceActions {
    if (!this.voiceActions) {
      const { getState, isActive, ...facade } = createChativaContext().voice;
      this.voiceActions = { ...facade, stopReadAloud };
    }
    return this.voiceActions;
  }

  /** Current voice-mode state (active, phase, transcript, caption, choices, …). */
  get voiceState(): VoiceModeState {
    return voiceStore.getState();
  }

  /** Id of the chat message being read aloud, or `null`. */
  get readAloudMessageId(): string | null {
    return readAloudStore.getState().messageId;
  }

  /**
   * Call `handler` with the voice-mode state on every change. Returns an
   * unsubscribe function; the subscription is also removed when the injector
   * is destroyed. Like {@link on}, the handler runs outside Angular's change
   * detection bookkeeping — set a signal or call `markForCheck()`.
   */
  onVoiceStateChange(handler: (state: VoiceModeState) => void): () => void {
    const unsubscribe = voiceStore.subscribe((state) => handler(state));
    const off = () => {
      unsubscribe();
      this.cleanups.delete(off);
    };
    this.cleanups.add(off);
    return off;
  }

  // ── Events ─────────────────────────────────────────────────────────────────

  /**
   * Subscribe to a Chativa `EventBus` event. Returns an unsubscribe function;
   * any subscription still active is removed when the injector is destroyed.
   *
   * The handler is a plain callback, not an Angular output: if it changes
   * template state in a zoneless or `OnPush` component, set a signal or call
   * `markForCheck()` so the view updates.
   */
  on<K extends EventBusEventName>(
    event: K,
    handler: (payload: EventBusPayloadMap[K]) => void,
  ): () => void {
    EventBus.on(event, handler);
    const off = () => {
      EventBus.off(event, handler);
      this.cleanups.delete(off);
    };
    this.cleanups.add(off);
    return off;
  }

  ngOnDestroy(): void {
    [...this.cleanups].forEach((off) => off());
    this.translationsCleanup?.();
    this.translationsCleanup = null;
    this.localeCleanup?.();
    this.localeCleanup = null;
  }
}
