import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { html } from "lit";
import {
  chatStore,
  i18next,
  messageStore,
  voiceStore,
  SpeechRegistry,
  VoiceScreenRegistry,
  type ISpeechSynthesizer,
  type SpeechVoice,
  type VoiceScreenContext,
} from "@chativa/core";
import { MicLevelMeter } from "../../voice/MicLevelMeter";
import "../../i18n/i18n";
import "../VoiceModeScreen";
import { $, $$, flush, mount, resetGlobals, type LitLike } from "../../__tests__/testUtils";

type Screen = LitLike & { controller: unknown };

function fakeController() {
  return {
    end: vi.fn(() => Promise.resolve()),
    toggleMute: vi.fn(),
    interrupt: vi.fn(),
    choose: vi.fn(),
    say: vi.fn(),
    listen: vi.fn(),
    stopListening: vi.fn(),
    pressToTalk: vi.fn(),
    releaseToTalk: vi.fn(),
    setLanguage: vi.fn(),
    setVoice: vi.fn(),
    componentEvent: vi.fn(),
    lang: "en-US",
    voiceName: "",
  };
}

async function render() {
  const controller = fakeController();
  const el = await mount<Screen>("chativa-voice-mode", { controller });
  return { el, controller };
}

async function set(el: Screen, fn: () => void) {
  fn();
  await el.updateComplete;
}

const orb = (el: Screen) => $<HTMLButtonElement>(el, ".orb")!;

describe("VoiceModeScreen", () => {
  beforeEach(() => {
    resetGlobals();
    voiceStore.getState().setActive(true);
  });
  afterEach(() => resetGlobals());

  it("renders a labelled modal dialog with status, orb and controls, and focuses the orb", async () => {
    const { el } = await render();
    await el.updateComplete;
    const dialog = $(el, ".screen")!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-label")).toBeTruthy();
    expect($(el, ".status")).not.toBeNull();
    expect(el.shadowRoot!.activeElement).toBe(orb(el));
    expect($(el, ".ctrl.mute")).not.toBeNull();
    expect($(el, ".ctrl.end")).not.toBeNull();
    expect($(el, ".character")).toBeNull();
  });

  it("orb toggles listening, interrupts speech and unmutes", async () => {
    const { el, controller } = await render();
    orb(el).click();
    expect(controller.listen).toHaveBeenCalled();

    await set(el, () => voiceStore.getState().setPhase("listening"));
    expect(orb(el).classList.contains("listening")).toBe(true);
    orb(el).click();
    expect(controller.stopListening).toHaveBeenCalled();

    await set(el, () => voiceStore.getState().setPhase("speaking"));
    orb(el).click();
    await set(el, () => voiceStore.getState().setPhase("processing"));
    orb(el).click();
    expect(controller.interrupt).toHaveBeenCalledTimes(2);

    const labels = new Set<string | null>();
    for (const phase of ["idle", "listening", "speaking"] as const) {
      await set(el, () => voiceStore.getState().setPhase(phase));
      labels.add(orb(el).getAttribute("aria-label"));
    }
    expect(labels.size).toBe(3);

    await set(el, () => voiceStore.getState().setMuted(true));
    expect(orb(el).classList.contains("muted")).toBe(true);
    expect($(el, ".ctrl.mute")!.getAttribute("aria-pressed")).toBe("true");
    orb(el).click();
    expect(controller.toggleMute).toHaveBeenCalledTimes(1);
  });

  it("does nothing on the orb without a controller", async () => {
    const el = await mount<Screen>("chativa-voice-mode");
    orb(el).click();
    $<HTMLButtonElement>(el, ".ctrl.end")!.click();
  });

  it("shows the character from the theme merged with the session", async () => {
    chatStore.getState().setTheme({ voice: { character: { name: "Ava", subtitle: "Theme subtitle" } } });
    const { el } = await render();
    expect($(el, ".character-name")!.textContent).toBe("Ava");
    expect($(el, ".character-subtitle")!.textContent).toBe("Theme subtitle");

    await set(el, () => voiceStore.getState().setCharacter({ name: "Max", avatar: "https://x/a.png" }));
    expect($(el, ".character-name")!.textContent).toBe("Max");
    expect($<HTMLImageElement>(el, ".character img")!.getAttribute("src")).toBe("https://x/a.png");
  });

  it("shows captions, the live transcript and errors — honouring the theme switches", async () => {
    const { el } = await render();
    await set(el, () => {
      voiceStore.getState().setCaption("Hello from Ava");
      voiceStore.getState().setPhase("listening");
      voiceStore.getState().setTranscript("I want piz");
    });
    expect($(el, ".caption")!.textContent).toBe("Hello from Ava");
    expect($(el, ".transcript")!.textContent).toBe("I want piz");

    for (const reason of ["no-speech", "not-allowed", "unsupported", "network", "unknown"] as const) {
      await set(el, () => voiceStore.getState().setError(reason));
      expect($(el, ".error")!.textContent!.length).toBeGreaterThan(0);
    }
    await set(el, () => voiceStore.getState().setError("aborted"));
    expect($(el, ".error")).toBeNull();

    await set(el, () => chatStore.getState().setTheme({ voice: { showCaptions: false, showTranscript: false } }));
    expect($(el, ".caption")).toBeNull();
    expect($(el, ".transcript")).toBeNull();
  });

  it("renders numbered choices; clicks and digit keys pick them", async () => {
    const { el, controller } = await render();
    const choices = [{ label: "Pizza" }, { label: "Burger" }, { label: "Salad", value: "salad" }];
    await set(el, () => voiceStore.getState().setChoices(choices, "What would you like?"));
    expect($(el, ".choices-prompt")!.textContent).toBe("What would you like?");
    expect($(el, ".choices")!.getAttribute("aria-label")).toBe("What would you like?");
    const buttons = $$<HTMLButtonElement>(el, ".choice");
    expect(buttons.map((b) => b.getAttribute("aria-keyshortcuts"))).toEqual(["1", "2", "3"]);

    buttons[0].click();
    expect(controller.choose).toHaveBeenLastCalledWith(choices[0]);

    const screen = $(el, ".screen")!;
    screen.dispatchEvent(new KeyboardEvent("keydown", { key: "3", bubbles: true, cancelable: true }));
    expect(controller.choose).toHaveBeenLastCalledWith(choices[2]);
    screen.dispatchEvent(new KeyboardEvent("keydown", { key: "7", bubbles: true }));
    expect(controller.choose).toHaveBeenCalledTimes(2);

    await set(el, () => voiceStore.getState().setChoices(choices));
    expect($(el, ".choices-prompt")).toBeNull();
    expect($(el, ".choices")!.getAttribute("aria-label")).toBeTruthy();
  });

  it("ignores digits typed into a custom input", async () => {
    VoiceScreenRegistry.register("footer", () => html`<input class="custom-input" />`);
    const { el, controller } = await render();
    await set(el, () => voiceStore.getState().setChoices([{ label: "A" }]));
    $(el, ".custom-input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, composed: true }));
    expect(controller.choose).not.toHaveBeenCalled();
  });

  it("Escape and the end button end the session; mute toggles", async () => {
    const { el, controller } = await render();
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    $(el, ".screen")!.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    $<HTMLButtonElement>(el, ".ctrl.end")!.click();
    expect(controller.end).toHaveBeenCalledTimes(2);
    expect(controller.end).toHaveBeenCalledWith("user");
    $<HTMLButtonElement>(el, ".ctrl.mute")!.click();
    expect(controller.toggleMute).toHaveBeenCalled();
  });

  it("lets every region be replaced with a context-aware renderer", async () => {
    chatStore.getState().setTheme({ voice: { character: { name: "Ava" } } });
    let ctx: VoiceScreenContext | null = null;
    VoiceScreenRegistry.register("top-start", (c) => { ctx = c; return html`<span class="mine-ts">${c.state.phase}</span>`; });
    VoiceScreenRegistry.register("top-end", (c) => html`<span class="mine-te">${c.state.character.name}</span>`);
    VoiceScreenRegistry.register("center", (c) => html`<button class="mine-c" @click=${() => c.actions.say("hi")}></button>`);
    VoiceScreenRegistry.register("caption", () => html`<span class="mine-cap"></span>`);
    VoiceScreenRegistry.register("choices", (c) => html`<button class="mine-ch" @click=${() => c.actions.choose({ label: "X" })}></button>`);
    VoiceScreenRegistry.register("footer", (c) => html`
      <button class="f-end" @click=${c.actions.end}></button>
      <button class="f-mute" @click=${c.actions.toggleMute}></button>
      <button class="f-int" @click=${c.actions.interrupt}></button>
    `);
    const { el, controller } = await render();

    expect($(el, ".mine-ts")!.textContent).toBe("idle");
    expect($(el, ".mine-te")!.textContent).toBe("Ava");
    expect($(el, ".orb")).toBeNull();
    expect($(el, ".status")).toBeNull();
    expect($(el, ".mine-cap")).not.toBeNull();
    expect(ctx!.theme).toBe(chatStore.getState().theme);
    expect(Array.isArray(ctx!.messages)).toBe(true);

    $<HTMLButtonElement>(el, ".mine-c")!.click();
    $<HTMLButtonElement>(el, ".mine-ch")!.click();
    $<HTMLButtonElement>(el, ".f-end")!.click();
    $<HTMLButtonElement>(el, ".f-mute")!.click();
    $<HTMLButtonElement>(el, ".f-int")!.click();
    expect(controller.say).toHaveBeenCalledWith("hi");
    expect(controller.choose).toHaveBeenCalledWith({ label: "X" });
    expect(controller.end).toHaveBeenCalled();
    expect(controller.toggleMute).toHaveBeenCalled();
    expect(controller.interrupt).toHaveBeenCalled();
  });

  it("keeps the built-in region when a renderer returns null or throws", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    VoiceScreenRegistry.register("center", () => null);
    VoiceScreenRegistry.register("footer", () => { throw new Error("boom"); });
    const { el } = await render();
    expect($(el, ".orb")).not.toBeNull();
    expect($(el, ".ctrl.end")).not.toBeNull();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("stops re-rendering after removal", async () => {
    const { el } = await render();
    el.remove();
    const spy = vi.spyOn(el as unknown as { requestUpdate: () => void }, "requestUpdate");
    voiceStore.getState().setCaption("later");
    expect(spy).not.toHaveBeenCalled();
  });
});

// ── New regions ─────────────────────────────────────────────────────────

function fakeSynth(voices: SpeechVoice[] | (() => SpeechVoice[])): ISpeechSynthesizer {
  return {
    name: "fake-voices",
    isSupported: () => true,
    speak: () => Promise.resolve(),
    cancel: () => {},
    getVoices: typeof voices === "function" ? voices : () => voices,
  };
}

const key = (k: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent("keydown", { key: k, bubbles: true, composed: true, cancelable: true, ...init });

describe("VoiceModeScreen — banner, progress and card", () => {
  beforeEach(() => {
    resetGlobals();
    voiceStore.getState().setActive(true);
  });
  afterEach(() => resetGlobals());

  it("shows a toned status banner only while one is set", async () => {
    const { el } = await render();
    expect($(el, ".banner")).toBeNull();
    await set(el, () => voiceStore.getState().setBanner({ text: "Connecting you…", tone: "warning" }));
    const banner = $(el, ".banner")!;
    expect(banner.getAttribute("role")).toBe("status");
    expect(banner.classList.contains("tone-warning")).toBe(true);
    expect(banner.textContent).toBe("Connecting you…");
    await set(el, () => voiceStore.getState().setBanner({ text: "", tone: "info" }));
    expect($(el, ".banner")).toBeNull();
    await set(el, () => voiceStore.getState().setBanner(null));
    expect($(el, ".banner")).toBeNull();
  });

  it("shows step text and an accessible progress bar", async () => {
    const { el } = await render();
    expect($(el, ".progress")).toBeNull();
    await set(el, () => voiceStore.getState().setProgress({ step: 2, total: 4, label: "Delivery address" }));
    expect($(el, ".progress-text")!.textContent).toBe("Step 2 of 4 · Delivery address");
    const bar = $(el, "[role=progressbar]")!;
    expect(bar.getAttribute("aria-valuenow")).toBe("2");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("4");
    expect(bar.getAttribute("aria-valuetext")).toBe("Step 2 of 4 · Delivery address");
    expect(bar.getAttribute("aria-label")).toBe("Step 2 of 4");
    expect($(el, ".progress-fill")!.getAttribute("style")).toContain("50%");

    await set(el, () => voiceStore.getState().setProgress({ step: 9, total: 3 }));
    expect($(el, ".progress-text")!.textContent).toBe("Step 3 of 3");
    await set(el, () => voiceStore.getState().setProgress({ step: -1, total: 3 }));
    expect($(el, "[role=progressbar]")!.getAttribute("aria-valuenow")).toBe("0");
    await set(el, () => voiceStore.getState().setProgress({ step: 1, total: 0 }));
    expect($(el, ".progress")).toBeNull();
  });

  it("renders a card and shrinks the orb while one is shown", async () => {
    const { el } = await render();
    expect(orb(el).classList.contains("compact")).toBe(false);
    await set(el, () =>
      voiceStore.getState().setCard({
        title: "Your order",
        subtitle: "2 items",
        image: "https://x/pizza.png",
        imageAlt: "A pizza",
        body: "Arrives in 30 minutes.",
        fields: [{ label: "Total", value: "$12.50" }, { label: "", value: "" }],
      }),
    );
    expect($(el, ".card-title")!.textContent).toBe("Your order");
    expect($(el, ".card-subtitle")!.textContent).toBe("2 items");
    expect($(el, ".card-body")!.textContent).toBe("Arrives in 30 minutes.");
    expect($(el, ".card img")!.getAttribute("alt")).toBe("A pizza");
    expect($(el, ".card")!.getAttribute("aria-label")).toBe("Your order");
    expect($$(el, ".card-fields dt").map((d) => d.textContent)).toEqual(["Total"]);
    expect($$(el, ".card-fields dd").map((d) => d.textContent)).toEqual(["$12.50"]);
    expect(orb(el).classList.contains("compact")).toBe(true);
    expect($(el, ".center")!.classList.contains("compact")).toBe(true);

    await set(el, () => voiceStore.getState().setCard({ image: "https://x/deco.png" }));
    expect($(el, ".card img")!.getAttribute("alt")).toBe("");
    expect($(el, ".card")!.hasAttribute("aria-label")).toBe(false);
    expect($(el, ".card-title")).toBeNull();
    expect($(el, ".card-fields")).toBeNull();

    await set(el, () => voiceStore.getState().setCard(null));
    expect($(el, ".card")).toBeNull();
    expect(orb(el).classList.contains("compact")).toBe(false);
  });

  it("lets banner, progress, card, component and history be replaced", async () => {
    VoiceScreenRegistry.register("banner", (c) => html`<b class="my-banner">${c.state.banner?.text}</b>`);
    VoiceScreenRegistry.register("progress", (c) => html`<b class="my-progress">${c.state.progress?.step}</b>`);
    VoiceScreenRegistry.register("card", (c) => html`<b class="my-card">${c.state.card?.title}</b>`);
    VoiceScreenRegistry.register("component", (c) => html`<b class="my-comp">${c.state.component?.name}</b>`);
    VoiceScreenRegistry.register("history", (c) => html`<b class="my-history">${c.messages.length}</b>`);
    VoiceScreenRegistry.setComponentResolver(() => HTMLElement as unknown as CustomElementConstructor);
    const { el } = await render();
    await set(el, () => {
      const s = voiceStore.getState();
      s.setBanner({ text: "B", tone: "info" });
      s.setProgress({ step: 1, total: 2 });
      s.setCard({ title: "C" });
      s.setComponent({ name: "x-comp", props: {} });
    });
    expect($(el, ".my-banner")!.textContent).toBe("B");
    expect($(el, ".my-progress")!.textContent).toBe("1");
    expect($(el, ".my-card")!.textContent).toBe("C");
    expect($(el, ".my-comp")!.textContent).toBe("x-comp");
    expect($(el, ".my-history")!.textContent).toBe("0");
    expect($(el, ".banner")).toBeNull();
    expect($(el, ".card")).toBeNull();
    expect($(el, ".component")).toBeNull();
    // A custom history region brings its own UI — no built-in toggle.
    expect($(el, ".history-toggle")).toBeNull();
    VoiceScreenRegistry.setComponentResolver(null);
  });

  it("exposes listen, stopListening, setLanguage, setVoice and componentEvent to renderers", async () => {
    VoiceScreenRegistry.register("footer", (c) => html`
      <button class="a-listen" @click=${c.actions.listen}></button>
      <button class="a-stop" @click=${c.actions.stopListening}></button>
      <button class="a-lang" @click=${() => c.actions.setLanguage("tr-TR")}></button>
      <button class="a-voice" @click=${() => c.actions.setVoice("Ava")}></button>
      <button class="a-evt" @click=${() => c.actions.componentEvent("submit", { a: 1 })}></button>
    `);
    const { el, controller } = await render();
    for (const cls of ["a-listen", "a-stop", "a-lang", "a-voice", "a-evt"]) $<HTMLButtonElement>(el, `.${cls}`)!.click();
    expect(controller.listen).toHaveBeenCalled();
    expect(controller.stopListening).toHaveBeenCalled();
    expect(controller.setLanguage).toHaveBeenCalledWith("tr-TR");
    expect(controller.setVoice).toHaveBeenCalledWith("Ava");
    expect(controller.componentEvent).toHaveBeenCalledWith("submit", { a: 1 });
    // No built-in panels without the built-in footer.
    expect($(el, ".settings-toggle")).toBeNull();
    expect($(el, ".history-toggle")).toBeNull();
  });
});

describe("VoiceModeScreen — component region", () => {
  class VoiceWidget extends HTMLElement {
    static created = 0;
    sendEvent?: (type: string, payload: unknown) => void;
    listenEvent?: (type: string, cb: (p: unknown) => void) => void;
    tFn?: (key: string, fallback?: string) => string;
    onLangChange?: (cb: () => void) => () => void;
    city = "";
    constructor() {
      super();
      VoiceWidget.created++;
    }
  }
  class OtherWidget extends HTMLElement {}
  class BrokenWidget extends HTMLElement {
    constructor() {
      super();
      throw new Error("boom");
    }
  }
  if (!customElements.get("voice-widget")) {
    customElements.define("voice-widget", VoiceWidget);
    customElements.define("voice-other-widget", OtherWidget);
    customElements.define("voice-broken-widget", BrokenWidget);
  }
  const classes: Record<string, CustomElementConstructor> = {
    widget: VoiceWidget,
    other: OtherWidget,
    broken: BrokenWidget,
  };

  beforeEach(() => {
    resetGlobals();
    voiceStore.getState().setActive(true);
    VoiceWidget.created = 0;
    VoiceScreenRegistry.setComponentResolver((name) => classes[name]);
  });
  afterEach(() => {
    VoiceScreenRegistry.setComponentResolver(null);
    resetGlobals();
  });

  it("mounts the resolved element, syncs props, reuses it and routes events to the controller", async () => {
    const { el, controller } = await render();
    expect($(el, ".component")).toBeNull();
    const props = { city: "Ankara" };
    await set(el, () => voiceStore.getState().setComponent({ name: "widget", props }));
    const w = $(el, ".component voice-widget") as unknown as VoiceWidget;
    expect(w).toBeInstanceOf(VoiceWidget);
    expect(w.city).toBe("Ankara");
    expect(orb(el).classList.contains("compact")).toBe(true);

    w.sendEvent!("form_submit", { email: "a@b.c" });
    expect(controller.componentEvent).toHaveBeenCalledWith("form_submit", { email: "a@b.c" });
    expect(() => w.listenEvent!("form_success", () => {})).not.toThrow();
    expect(w.tFn!("voice.mode.you")).toBe("You");
    expect(w.tFn!("missing.key", "Fallback")).toBe("Fallback");
    expect(w.tFn!("missing.key2")).toBe("missing.key2");
    const cb = vi.fn();
    const off = w.onLangChange!(cb);
    i18next.emit("languageChanged", "en");
    expect(cb).toHaveBeenCalledTimes(1);
    off();
    i18next.emit("languageChanged", "en");
    expect(cb).toHaveBeenCalledTimes(1);

    // Unrelated re-render: same element, props untouched.
    w.city = "changed-locally";
    await set(el, () => voiceStore.getState().setCaption("hi"));
    expect($(el, ".component voice-widget")).toBe(w as unknown as HTMLElement);
    expect(w.city).toBe("changed-locally");

    // New props, same name: same element, updated.
    await set(el, () => voiceStore.getState().setComponent({ name: "widget", props: { city: "Izmir" } }));
    expect($(el, ".component voice-widget")).toBe(w as unknown as HTMLElement);
    expect(w.city).toBe("Izmir");
    expect(VoiceWidget.created).toBe(1);

    // Another name: a new element.
    await set(el, () => voiceStore.getState().setComponent({ name: "other", props: {} }));
    expect($(el, ".component voice-other-widget")).not.toBeNull();
    expect($(el, ".component voice-widget")).toBeNull();

    await set(el, () => voiceStore.getState().setComponent(null));
    expect($(el, ".component")).toBeNull();
  });

  it("works without a controller", async () => {
    const el = await mount<Screen>("chativa-voice-mode");
    await set(el, () => voiceStore.getState().setComponent({ name: "widget", props: undefined as unknown as Record<string, unknown> }));
    const w = $(el, "voice-widget") as unknown as VoiceWidget;
    expect(() => w.sendEvent!("x", null)).not.toThrow();
  });

  it("renders nothing for an unknown name, without a resolver, or when construction fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { el } = await render();
    await set(el, () => voiceStore.getState().setComponent({ name: "nope", props: {} }));
    expect($(el, ".component")).toBeNull();
    expect(orb(el).classList.contains("compact")).toBe(true);

    await set(el, () => voiceStore.getState().setComponent({ name: "broken", props: {} }));
    expect($(el, ".component")).toBeNull();
    expect(error).toHaveBeenCalled();

    VoiceScreenRegistry.setComponentResolver(null);
    await set(el, () => voiceStore.getState().setComponent({ name: "widget", props: {} }));
    expect($(el, ".component")).toBeNull();
    error.mockRestore();
  });

  it("ignores choice digits typed into a component's input", async () => {
    const { el, controller } = await render();
    await set(el, () => {
      voiceStore.getState().setChoices([{ label: "A" }]);
      voiceStore.getState().setComponent({ name: "widget", props: {} });
    });
    const host = $(el, "voice-widget")!;
    const root = host.attachShadow({ mode: "open" });
    const input = document.createElement("input");
    root.appendChild(input);
    input.dispatchEvent(key("1"));
    expect(controller.choose).not.toHaveBeenCalled();
    const editable = document.createElement("div");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    root.appendChild(editable);
    editable.dispatchEvent(key("1"));
    expect(controller.choose).not.toHaveBeenCalled();
    host.dispatchEvent(key("1"));
    expect(controller.choose).toHaveBeenCalledTimes(1);
  });
});

describe("VoiceModeScreen — conversation drawer", () => {
  beforeEach(() => {
    resetGlobals();
    voiceStore.getState().setActive(true);
  });
  afterEach(() => resetGlobals());

  const toggle = (el: Screen) => $<HTMLButtonElement>(el, ".history-toggle")!;

  it("toggles a drawer of recent turns", async () => {
    const { el } = await render();
    const btn = toggle(el);
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(btn.getAttribute("aria-controls")).toBe("chativa-voice-history");
    expect(btn.getAttribute("aria-label")).toBe("Show conversation");
    expect($(el, ".history")).toBeNull();

    btn.click();
    await el.updateComplete;
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(btn.getAttribute("aria-label")).toBe("Hide conversation");
    const drawer = $(el, "#chativa-voice-history")!;
    expect(drawer.getAttribute("aria-label")).toBe("Conversation");
    expect($(el, ".history-empty")!.textContent).toBe("Nothing said yet.");

    await set(el, () => {
      const add = messageStore.getState().addMessage;
      add({ id: "1", type: "text", from: "user", data: { text: "I want **pizza**" } });
      add({ id: "2", type: "text", from: "bot", data: { text: "Which size?" } });
      add({ id: "3", type: "image", from: "bot", data: { url: "x.png" } });
      add({ id: "4", type: "text", data: { text: "system" } });
    });
    const rows = $$(el, ".history li");
    expect(rows).toHaveLength(2);
    expect(rows[0].classList.contains("user")).toBe(true);
    expect(rows[0].querySelector(".who")!.textContent).toBe("You");
    expect(rows[0].textContent).toContain("I want pizza");
    expect(rows[1].classList.contains("bot")).toBe(true);
    expect(rows[1].querySelector(".who")!.textContent).toBe("Assistant");

    btn.click();
    await el.updateComplete;
    expect($(el, ".history")).toBeNull();
  });

  it("lists at most the last 20 turns", async () => {
    for (let i = 0; i < 25; i++) {
      messageStore.getState().addMessage({ id: `m${i}`, type: "text", from: i % 2 ? "bot" : "user", data: { text: `t${i}` } });
    }
    const { el } = await render();
    toggle(el).click();
    await el.updateComplete;
    const rows = $$(el, ".history li");
    expect(rows).toHaveLength(20);
    expect(rows[0].textContent).toContain("t5");
  });

  it("Escape closes the drawer before ending, returning focus to the toggle", async () => {
    const { el, controller } = await render();
    toggle(el).click();
    await el.updateComplete;
    $(el, ".screen")!.dispatchEvent(key("Escape"));
    await el.updateComplete;
    await el.updateComplete;
    expect($(el, ".history")).toBeNull();
    expect(controller.end).not.toHaveBeenCalled();
    expect(el.shadowRoot!.activeElement).toBe(toggle(el));
    $(el, ".screen")!.dispatchEvent(key("Escape"));
    expect(controller.end).toHaveBeenCalled();
  });

  it("is hidden when theme.voice.showHistory is false", async () => {
    chatStore.getState().setTheme({ voice: { showHistory: false } });
    const { el } = await render();
    expect($(el, ".history-toggle")).toBeNull();
  });
});

describe("VoiceModeScreen — settings", () => {
  const voices: SpeechVoice[] = [
    { name: "Ava", lang: "en-US" },
    { name: "Emma", lang: "en_GB" },
    { name: "Yelda", lang: "tr-TR" },
  ];

  beforeEach(() => {
    resetGlobals();
    voiceStore.getState().setActive(true);
  });
  afterEach(() => resetGlobals());

  const gear = (el: Screen) => $<HTMLButtonElement>(el, ".settings-toggle");

  it("has no gear when there is nothing to pick or settings are off", async () => {
    SpeechRegistry.setSynthesizer(fakeSynth([{ name: "Yelda", lang: "tr-TR" }]));
    let { el } = await render();
    expect(gear(el)).toBeNull();
    el.remove();

    SpeechRegistry.setSynthesizer(fakeSynth(() => { throw new Error("not ready"); }));
    ({ el } = await render());
    expect(gear(el)).toBeNull();
    el.remove();

    SpeechRegistry.setSynthesizer(null);
    ({ el } = await render());
    expect(gear(el)).toBeNull();
    el.remove();

    // A synthesizer without getVoices (it is optional).
    SpeechRegistry.setSynthesizer({ ...fakeSynth([]), getVoices: undefined });
    ({ el } = await render());
    expect(gear(el)).toBeNull();
    el.remove();

    SpeechRegistry.setSynthesizer(fakeSynth(voices));
    chatStore.getState().setTheme({ voice: { showSettings: false, languages: ["en-US", "tr-TR"] } });
    ({ el } = await render());
    expect(gear(el)).toBeNull();
  });

  it("opens a panel with language and voice pickers, wired to the controller", async () => {
    SpeechRegistry.setSynthesizer(fakeSynth(voices));
    chatStore.getState().setTheme({ voice: { languages: ["en-US", "tr-TR", "en-US"] } });
    const { el, controller } = await render();
    const btn = gear(el)!;
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(btn.getAttribute("aria-controls")).toBe("chativa-voice-settings");
    expect(btn.getAttribute("aria-label")).toBe("Voice settings");

    btn.click();
    await el.updateComplete;
    await el.updateComplete;
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    const panel = $(el, "#chativa-voice-settings")!;
    expect(panel.getAttribute("role")).toBe("group");
    const langSelect = $<HTMLSelectElement>(el, ".lang-select")!;
    expect(el.shadowRoot!.activeElement).toBe(langSelect);
    expect([...langSelect.options].map((o) => o.value)).toEqual(["en-US", "tr-TR"]);
    expect(langSelect.value).toBe("en-US");
    expect(langSelect.options[1].textContent!.trim().length).toBeGreaterThan(0);

    const voiceSelect = $<HTMLSelectElement>(el, ".voice-select")!;
    expect([...voiceSelect.options].map((o) => o.value)).toEqual(["", "Ava", "Emma"]);
    expect(voiceSelect.options[0].textContent).toBe("Default voice");
    expect(voiceSelect.value).toBe("");

    voiceSelect.value = "Emma";
    voiceSelect.dispatchEvent(new Event("change"));
    expect(controller.setVoice).toHaveBeenCalledWith("Emma");

    langSelect.value = "tr-TR";
    langSelect.dispatchEvent(new Event("change"));
    expect(controller.setLanguage).toHaveBeenCalledWith("tr-TR");
    // No voice picked in the store yet — nothing to reset.
    expect(controller.setVoice).toHaveBeenCalledTimes(1);

    // Digits typed in a select don't pick choices.
    await set(el, () => voiceStore.getState().setChoices([{ label: "A" }]));
    $(el, ".lang-select")!.dispatchEvent(key("1"));
    expect(controller.choose).not.toHaveBeenCalled();

    // The close button closes and returns focus to the gear.
    $<HTMLButtonElement>(el, ".settings-close")!.click();
    await el.updateComplete;
    await el.updateComplete;
    expect($(el, "#chativa-voice-settings")).toBeNull();
    expect(el.shadowRoot!.activeElement).toBe(gear(el));
  });

  it("resets a picked voice that does not speak the new language", async () => {
    SpeechRegistry.setSynthesizer(fakeSynth(voices));
    chatStore.getState().setTheme({ voice: { languages: ["en-US", "tr-TR", "de-DE"] } });
    const { el, controller } = await render();
    controller.voiceName = "Ava";
    await set(el, () => voiceStore.getState().setVoiceName("Ava"));
    gear(el)!.click();
    await el.updateComplete;
    expect($<HTMLSelectElement>(el, ".voice-select")!.value).toBe("Ava");
    const langSelect = $<HTMLSelectElement>(el, ".lang-select")!;

    langSelect.value = "en-US";
    langSelect.dispatchEvent(new Event("change"));
    expect(controller.setVoice).not.toHaveBeenCalled();

    langSelect.value = "tr-TR";
    langSelect.dispatchEvent(new Event("change"));
    expect(controller.setVoice).toHaveBeenCalledWith("");

    await set(el, () => voiceStore.getState().setVoiceName("Ghost"));
    const langSelect2 = $<HTMLSelectElement>(el, ".lang-select")!;
    langSelect2.value = "de-DE";
    langSelect2.dispatchEvent(new Event("change"));
    expect(controller.setVoice).toHaveBeenCalledTimes(2);
  });

  it("Escape closes the panel first; the gear toggles it", async () => {
    chatStore.getState().setTheme({ voice: { languages: ["en-US", "fr-FR"] } });
    SpeechRegistry.setSynthesizer(fakeSynth([]));
    const { el, controller } = await render();
    gear(el)!.click();
    await el.updateComplete;
    expect($(el, ".voice-select")).toBeNull();
    $(el, ".lang-select")!.dispatchEvent(key("Escape"));
    await el.updateComplete;
    await el.updateComplete;
    expect($(el, "#chativa-voice-settings")).toBeNull();
    expect(controller.end).not.toHaveBeenCalled();
    expect(el.shadowRoot!.activeElement).toBe(gear(el));

    gear(el)!.click();
    await el.updateComplete;
    expect($(el, "#chativa-voice-settings")).not.toBeNull();
    gear(el)!.click();
    await el.updateComplete;
    expect($(el, "#chativa-voice-settings")).toBeNull();
  });

  it("focuses the voice picker when only voices can be picked", async () => {
    SpeechRegistry.setSynthesizer(fakeSynth(voices));
    const { el } = await render();
    gear(el)!.click();
    await el.updateComplete;
    await el.updateComplete;
    expect($(el, ".lang-select")).toBeNull();
    expect(el.shadowRoot!.activeElement).toBe($(el, ".voice-select"));
  });

  it("works without a controller, using the stored / theme language", async () => {
    SpeechRegistry.setSynthesizer(fakeSynth(voices));
    chatStore.getState().setTheme({ voice: { languages: ["tr-TR", "en-US"], lang: "tr-TR", voiceName: "Yelda" } });
    const el = await mount<Screen>("chativa-voice-mode");
    gear(el)!.click();
    await el.updateComplete;
    expect($<HTMLSelectElement>(el, ".lang-select")!.value).toBe("tr-TR");
    expect($<HTMLSelectElement>(el, ".voice-select")!.value).toBe("Yelda");
    const langSelect = $<HTMLSelectElement>(el, ".lang-select")!;
    langSelect.value = "en-US";
    expect(() => langSelect.dispatchEvent(new Event("change"))).not.toThrow();
    const voiceSelect = $<HTMLSelectElement>(el, ".voice-select")!;
    expect(() => voiceSelect.dispatchEvent(new Event("change"))).not.toThrow();

    await set(el, () => voiceStore.getState().setLang("en-US"));
    expect($<HTMLSelectElement>(el, ".lang-select")!.value).toBe("en-US");
  });

  it("falls back to the raw code when a language has no display name", async () => {
    chatStore.getState().setTheme({ voice: { languages: ["en-US", "not a tag!"] } });
    const { el } = await render();
    gear(el)!.click();
    await el.updateComplete;
    const labels = [...$<HTMLSelectElement>(el, ".lang-select")!.options].map((o) => o.textContent);
    expect(labels).toContain("not a tag!");
  });

  it("falls back to codes without Intl.DisplayNames, and refreshes on voiceschanged", async () => {
    const original = Intl.DisplayNames;
    (Intl as unknown as { DisplayNames?: unknown }).DisplayNames = undefined;
    const listeners: Array<() => void> = [];
    const synth = {
      addEventListener: vi.fn((_t: string, cb: () => void) => listeners.push(cb)),
      removeEventListener: vi.fn(),
    };
    Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
    try {
      chatStore.getState().setTheme({ voice: { languages: ["en-US", "tr-TR"] } });
      SpeechRegistry.setSynthesizer(fakeSynth([]));
      const { el } = await render();
      expect(synth.addEventListener).toHaveBeenCalledWith("voiceschanged", expect.any(Function));
      gear(el)!.click();
      await el.updateComplete;
      expect([...$<HTMLSelectElement>(el, ".lang-select")!.options].map((o) => o.textContent)).toEqual(["en-US", "tr-TR"]);
      const spy = vi.spyOn(el as unknown as { requestUpdate: () => void }, "requestUpdate");
      listeners[0]();
      expect(spy).toHaveBeenCalled();
      el.remove();
      expect(synth.removeEventListener).toHaveBeenCalledWith("voiceschanged", listeners[0]);
    } finally {
      (Intl as unknown as { DisplayNames?: unknown }).DisplayNames = original;
      delete (window as unknown as Record<string, unknown>).speechSynthesis;
    }
  });
});

describe("VoiceModeScreen — push-to-talk", () => {
  beforeEach(() => {
    resetGlobals();
    voiceStore.getState().setActive(true);
  });
  afterEach(() => resetGlobals());

  const pointer = (type: string, init: MouseEventInit = {}) =>
    new MouseEvent(type, { bubbles: true, cancelable: true, ...init });

  it("holding the orb opens the microphone; releasing sends", async () => {
    chatStore.getState().setTheme({ voice: { listenMode: "push" } });
    const { el, controller } = await render();
    const o = orb(el);
    expect(o.getAttribute("aria-label")).toBe("Hold to talk");
    expect(o.getAttribute("aria-keyshortcuts")).toBe("Space");
    expect($(el, ".status")!.textContent).toContain("Hold to talk");

    const down = pointer("pointerdown");
    o.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    o.dispatchEvent(pointer("pointerdown"));
    expect(controller.pressToTalk).toHaveBeenCalledTimes(1);
    o.click(); // the click that follows a press does nothing more
    expect(controller.listen).not.toHaveBeenCalled();
    o.dispatchEvent(pointer("pointerup"));
    o.dispatchEvent(pointer("pointerleave"));
    expect(controller.releaseToTalk).toHaveBeenCalledTimes(1);

    o.dispatchEvent(pointer("pointerdown"));
    o.dispatchEvent(pointer("pointercancel"));
    expect(controller.releaseToTalk).toHaveBeenCalledTimes(2);

    o.dispatchEvent(pointer("pointerdown", { button: 2 }));
    expect(controller.pressToTalk).toHaveBeenCalledTimes(2);

    const menu = pointer("contextmenu");
    o.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);

    await set(el, () => voiceStore.getState().setPhase("listening"));
    expect($(el, ".status")!.textContent).toContain("Listening");
    expect(orb(el).getAttribute("aria-label")).toBe("Hold to talk");
  });

  it("Space or Enter held on the orb does the same; repeats are ignored", async () => {
    chatStore.getState().setTheme({ voice: { listenMode: "push" } });
    const { el, controller } = await render();
    const o = orb(el);
    for (const k of [" ", "Enter"]) {
      const d = key(k);
      o.dispatchEvent(d);
      expect(d.defaultPrevented).toBe(true);
      o.dispatchEvent(key(k, { repeat: true }));
      const u = new KeyboardEvent("keyup", { key: k, bubbles: true, cancelable: true });
      o.dispatchEvent(u);
      expect(u.defaultPrevented).toBe(true);
    }
    expect(controller.pressToTalk).toHaveBeenCalledTimes(2);
    expect(controller.releaseToTalk).toHaveBeenCalledTimes(2);

    o.dispatchEvent(key("a"));
    o.dispatchEvent(new KeyboardEvent("keyup", { key: "a", bubbles: true }));
    expect(controller.pressToTalk).toHaveBeenCalledTimes(2);
    expect(controller.end).not.toHaveBeenCalled();

    // Losing focus or the screen going away releases a held orb.
    o.dispatchEvent(key(" "));
    o.dispatchEvent(new FocusEvent("blur"));
    expect(controller.releaseToTalk).toHaveBeenCalledTimes(3);
    o.dispatchEvent(key(" "));
    el.remove();
    expect(controller.releaseToTalk).toHaveBeenCalledTimes(4);
  });

  it("in auto mode press / hold events do nothing special", async () => {
    const { el, controller } = await render();
    const o = orb(el);
    o.dispatchEvent(pointer("pointerdown"));
    o.dispatchEvent(pointer("pointerup"));
    const d = key(" ");
    o.dispatchEvent(d);
    expect(d.defaultPrevented).toBe(false);
    o.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true }));
    const menu = pointer("contextmenu");
    o.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(false);
    expect(controller.pressToTalk).not.toHaveBeenCalled();
    expect(controller.releaseToTalk).not.toHaveBeenCalled();
    expect(o.hasAttribute("aria-keyshortcuts")).toBe(false);
  });

  it("muted push mode still reads 'muted' in the status", async () => {
    chatStore.getState().setTheme({ voice: { listenMode: "push" } });
    const { el } = await render();
    await set(el, () => voiceStore.getState().setMuted(true));
    expect($(el, ".status")!.textContent).toContain("Microphone off");
    expect(orb(el).getAttribute("aria-label")).toBe("Hold to talk");
  });

  it("does nothing on press without a controller", async () => {
    chatStore.getState().setTheme({ voice: { listenMode: "push" } });
    const el = await mount<Screen>("chativa-voice-mode");
    orb(el).dispatchEvent(pointer("pointerdown"));
    orb(el).dispatchEvent(pointer("pointerup"));
  });
});

describe("VoiceModeScreen — visualizer", () => {
  let frames: Array<() => void>;
  let start: ReturnType<typeof vi.spyOn>;
  let stop: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    resetGlobals();
    voiceStore.getState().setActive(true);
    frames = [];
    vi.stubGlobal("requestAnimationFrame", vi.fn((cb: () => void) => frames.push(cb)));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    start = vi.spyOn(MicLevelMeter.prototype, "start").mockResolvedValue(undefined);
    stop = vi.spyOn(MicLevelMeter.prototype, "stop");
    vi.spyOn(MicLevelMeter.prototype, "getLevel").mockReturnValue(0.42);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetGlobals();
  });

  const level = (el: Screen) => el.style.getPropertyValue("--chativa-voice-level");

  it("meters the microphone while listening and scales the orb through a CSS variable", async () => {
    const { el } = await render();
    expect(start).not.toHaveBeenCalled();
    await set(el, () => voiceStore.getState().setPhase("listening"));
    expect(start).toHaveBeenCalledTimes(1);
    frames.shift()!();
    expect(level(el)).toBe("0.420");
    expect(frames).toHaveLength(1);

    // Further renders while listening don't restart the meter.
    await set(el, () => voiceStore.getState().setTranscript("hel"));
    expect(start).toHaveBeenCalledTimes(1);

    const pending = frames.shift()!;
    await set(el, () => voiceStore.getState().setPhase("processing"));
    expect(stop).toHaveBeenCalled();
    expect(cancelAnimationFrame).toHaveBeenCalled();
    expect(level(el)).toBe("");
    // A frame that was already queued does nothing once stopped.
    pending();
    expect(level(el)).toBe("");
  });

  it("stops on disconnect and resumes when re-attached", async () => {
    const { el } = await render();
    await set(el, () => voiceStore.getState().setPhase("listening"));
    stop.mockClear();
    el.remove();
    expect(stop).toHaveBeenCalled();
    document.body.appendChild(el);
    await el.updateComplete;
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("is off when theme.voice.visualizer is false or the user prefers reduced motion", async () => {
    chatStore.getState().setTheme({ voice: { visualizer: false } });
    const { el } = await render();
    await set(el, () => voiceStore.getState().setPhase("listening"));
    expect(start).not.toHaveBeenCalled();
    el.remove();

    chatStore.getState().setTheme({ voice: { visualizer: true } });
    const matchMedia = vi.fn(() => ({ matches: true }) as unknown as MediaQueryList);
    vi.stubGlobal("matchMedia", matchMedia);
    const { el: el2 } = await render();
    await el2.updateComplete;
    expect(matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
    expect(start).not.toHaveBeenCalled();
  });

  it("runs when motion is allowed", async () => {
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false }) as unknown as MediaQueryList));
    const { el } = await render();
    await set(el, () => voiceStore.getState().setPhase("listening"));
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("falls back to timers without requestAnimationFrame", async () => {
    vi.stubGlobal("requestAnimationFrame", undefined);
    vi.stubGlobal("cancelAnimationFrame", undefined);
    const { el } = await render();
    await set(el, () => voiceStore.getState().setPhase("listening"));
    await new Promise((r) => setTimeout(r, 40));
    expect(level(el)).toBe("0.420");
    await set(el, () => voiceStore.getState().setPhase("idle"));
    expect(level(el)).toBe("");
  });

  it("swallows a meter that fails to start", async () => {
    start.mockRejectedValue(new Error("nope"));
    const { el } = await render();
    await set(el, () => voiceStore.getState().setPhase("listening"));
    await flush();
    expect(start).toHaveBeenCalled();
  });
});

describe("VoiceModeScreen — reveals new content", () => {
  beforeEach(() => {
    resetGlobals();
    voiceStore.getState().setActive(true);
  });
  afterEach(() => {
    delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    resetGlobals();
  });

  it("scrolls a newly shown card or component into view, once", async () => {
    const scroll = vi.fn();
    (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView = scroll;
    VoiceScreenRegistry.setComponentResolver(() => undefined);
    const { el } = await render();
    await set(el, () => voiceStore.getState().setCard({ title: "Order" }));
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.calls[0][0]).toMatchObject({ block: "nearest" });
    await set(el, () => voiceStore.getState().setCaption("unrelated"));
    expect(scroll).toHaveBeenCalledTimes(1);
    await set(el, () => voiceStore.getState().setComponent({ name: "x", props: {} }));
    expect(scroll).toHaveBeenCalledTimes(2);
    VoiceScreenRegistry.setComponentResolver(null);
  });

  it("scrolls newly offered choices into view, once", async () => {
    const scroll = vi.fn();
    (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView = scroll;
    const { el } = await render();
    await set(el, () => voiceStore.getState().setChoices([{ label: "Yes" }, { label: "No" }], "Place it?"));
    expect(scroll).toHaveBeenCalledTimes(1);
    await set(el, () => voiceStore.getState().setCaption("unrelated"));
    expect(scroll).toHaveBeenCalledTimes(1);
    await set(el, () => voiceStore.getState().setChoices([]));
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it("does nothing when scrollIntoView is unavailable", async () => {
    const { el } = await render();
    await set(el, () => voiceStore.getState().setCard({ title: "Order" }));
    expect(el.shadowRoot!.querySelector('[part="card"]')).not.toBeNull();
  });
});
