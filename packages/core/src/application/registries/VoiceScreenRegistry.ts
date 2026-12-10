import type { VoiceChoice, VoiceModeState } from "../../domain/entities/Voice";
import type { ThemeConfig } from "../../domain/value-objects/Theme";
import type { StoredMessage } from "../stores/MessageStore";

/**
 * Regions of the voice-mode screen a host can fill:
 *
 * ```
 * ┌ top-start ─────────────── top-end ┐   top-start: status; top-end: the character
 * │              banner               │   banner: status line (voice_show_banner, hand-off)
 * │              progress             │   progress: step indicator (voice_set_progress)
 * │              center               │   center: the animated orb
 * │              card                 │   card: voice_show_card
 * │              component            │   component: a GenUI component (voice_show_component)
 * │              caption              │   caption: captions + transcript
 * │              choices              │   choices: choice buttons
 * │              history              │   history: the "show conversation" drawer
 * └ footer (controls) ────────────────┘   footer: mute / settings / end
 * ```
 */
export type VoiceScreenRegion =
  | "top-start"
  | "top-end"
  | "banner"
  | "progress"
  | "center"
  | "card"
  | "component"
  | "caption"
  | "choices"
  | "history"
  | "footer";

/** Turns a component name into an element class; `@chativa/genui` registers one on import. */
export type VoiceComponentResolver = (name: string) => CustomElementConstructor | undefined;

/** What a region renderer receives — the live voice state plus actions. */
export interface VoiceScreenContext {
  state: VoiceModeState;
  theme: ThemeConfig;
  /** The transcript so far (voice turns included). */
  messages: readonly StoredMessage[];
  actions: {
    /** Leave voice mode. */
    end(): void;
    /** Toggle the microphone. */
    toggleMute(): void;
    /** Stop speaking and start listening. */
    interrupt(): void;
    /** Pick a choice as if the user had said it. */
    choose(choice: VoiceChoice): void;
    /** Send text as a voice turn. */
    say(text: string): void;
    /** Open the microphone. */
    listen(): void;
    /** Close the microphone and send what was heard. */
    stopListening(): void;
    /** Change the recognition / speech language. */
    setLanguage(lang: string): void;
    /** Change the synthesizer voice ("" = default). */
    setVoice(voiceName: string): void;
    /** Forward an event from the on-screen component to the backend. */
    componentEvent(eventType: string, payload: unknown): void;
  };
}

/**
 * Renders one region. Return anything Lit can render — a string (as text,
 * never HTML), a DOM `Node`, or a Lit `TemplateResult` — or `null`/`undefined`
 * to keep the built-in content.
 */
export type VoiceScreenRenderer = (ctx: VoiceScreenContext) => unknown;

const _renderers = new Map<VoiceScreenRegion, VoiceScreenRenderer>();
let _resolver: VoiceComponentResolver | null = null;

/**
 * Customise the voice-mode screen region by region. The renderer runs on every
 * state change, so it always sees the current character, phase and choices.
 *
 * @example Character name in the top-end corner
 * ```ts
 * VoiceScreenRegistry.register("top-end", ({ state }) =>
 *   `${state.character.name ?? "Assistant"} · ${state.data.mood ?? ""}`);
 * ```
 */
export const VoiceScreenRegistry = {
  register(region: VoiceScreenRegion, renderer: VoiceScreenRenderer): void {
    _renderers.set(region, renderer);
  },
  unregister(region: VoiceScreenRegion): void {
    _renderers.delete(region);
  },
  get(region: VoiceScreenRegion): VoiceScreenRenderer | undefined {
    return _renderers.get(region);
  },
  has(region: VoiceScreenRegion): boolean {
    return _renderers.has(region);
  },
  /** Remove every renderer — for use in tests only. Keeps the component resolver. */
  clear(): void {
    _renderers.clear();
  },
  /**
   * Set how `voice_show_component` names become elements. `@chativa/genui`
   * calls this on import with its `GenUIRegistry`; pass `null` to remove it.
   */
  setComponentResolver(resolver: VoiceComponentResolver | null): void {
    _resolver = resolver;
  },
  /** The element class for a component name, if a resolver knows it. */
  resolveComponent(name: string): CustomElementConstructor | undefined {
    return _resolver?.(name);
  },
};
