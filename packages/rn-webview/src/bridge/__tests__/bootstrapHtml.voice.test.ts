import { describe, it, expect, vi } from "vitest";
import { buildBootstrapHtml, type BuildBootstrapHtmlOptions } from "../bootstrapHtml";

function build(opts: Partial<BuildBootstrapHtmlOptions> = {}) {
  return buildBootstrapHtml({ settings: { connector: { type: "dummy" } }, ...opts });
}

/** The page's inline bridge script (the one `<script>` without a `src`). */
function inlineScript(html: string): string {
  const m = /<script>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error("no inline script");
  return m[1];
}

/**
 * Run the bootstrap script against a fake page: `window.Chativa` holds the
 * widget singletons, `ReactNativeWebView.postMessage` collects what the page
 * sends to RN. Returns a way to deliver inbound bridge messages.
 */
function runPage(html: string, chativa: Record<string, unknown>) {
  const posted: Array<{ type: string; payload?: unknown }> = [];
  const listeners: Array<(e: { data: string }) => void> = [];
  const window: Record<string, unknown> = {
    Chativa: chativa,
    ChativaDummy: { DummyConnector: class {} },
    ReactNativeWebView: { postMessage: (s: string) => posted.push(JSON.parse(s)) },
    addEventListener: (_t: string, fn: (e: { data: string }) => void) => listeners.push(fn),
  };
  const document = { addEventListener: vi.fn(), querySelector: () => null };
  new Function("window", "document", inlineScript(html))(window, document);
  return {
    window,
    posted,
    deliver: (data: unknown) => listeners.forEach((fn) => fn({ data: JSON.stringify(data) })),
  };
}

function fakeChativa(withSpeech = true) {
  const state = { open: vi.fn(), close: vi.fn(), setTheme: vi.fn() };
  const SpeechRegistry = { setRecognizer: vi.fn(), setSynthesizer: vi.fn() };
  return {
    state,
    SpeechRegistry,
    chativa: {
      EventBus: { on: vi.fn() },
      chatStore: { getState: () => state },
      ...(withSpeech ? { SpeechRegistry } : {}),
    },
  };
}

function themeOf(html: string): Record<string, unknown> {
  const { window } = runPage(html, fakeChativa().chativa);
  return (window.chativaSettings as { theme: Record<string, unknown> }).theme;
}

describe("buildBootstrapHtml — voice theme gating", () => {
  it("switches the microphone features off by default, keeping other voice settings", () => {
    const theme = themeOf(build({ settings: { connector: { type: "dummy" }, theme: { voice: { readAloud: true, mode: true } } as never } }));
    expect(theme.voice).toEqual({ readAloud: true, mode: false, messages: false, dictation: false });
    expect(theme.windowMode).toBe("inline");
  });

  it("keeps voice mode / dictation available when a native recognizer is bridged", () => {
    expect(themeOf(build({ nativeSpeech: { recognizer: true } })).voice).toEqual({ messages: false });
  });

  it("leaves the theme's voice settings untouched when voice is enabled", () => {
    expect(themeOf(build({ voice: true })).voice).toBeUndefined();
  });
});

describe("buildBootstrapHtml — native speech bridge", () => {
  it("omits the speech bridge when no native provider is configured", () => {
    for (const nativeSpeech of [undefined, {}, { recognizer: false, synthesizer: false }]) {
      expect(build({ nativeSpeech })).not.toContain("installSpeechBridge");
    }
  });

  it("registers the bridged providers in the widget's SpeechRegistry and feeds it inbound replies", () => {
    const { chativa, SpeechRegistry } = fakeChativa();
    const page = runPage(build({ nativeSpeech: { recognizer: true, synthesizer: true } }), chativa);
    expect(page.posted).toEqual([{ type: "ready" }]);
    expect(SpeechRegistry.setRecognizer).toHaveBeenCalledTimes(1);
    expect(SpeechRegistry.setSynthesizer).toHaveBeenCalledTimes(1);

    const rec = SpeechRegistry.setRecognizer.mock.calls[0][0];
    const onResult = vi.fn();
    rec.onResult(onResult);
    rec.start({ lang: "en" });
    expect(page.posted[1]).toEqual({
      type: "speech_recognition_start",
      payload: { sessionId: 1, lang: "en", interim: true },
    });
    page.deliver({ type: "speech_recognition_result", payload: { sessionId: 1, text: "hi", final: true } });
    expect(onResult).toHaveBeenCalledWith({ text: "hi", final: true });
  });

  it("only installs the requested slot", () => {
    const { chativa, SpeechRegistry } = fakeChativa();
    runPage(build({ nativeSpeech: { synthesizer: true } }), chativa);
    expect(SpeechRegistry.setRecognizer).not.toHaveBeenCalled();
    expect(SpeechRegistry.setSynthesizer).toHaveBeenCalledTimes(1);
  });

  it("reports an error (and still becomes ready) when the ui build has no SpeechRegistry", () => {
    const { chativa } = fakeChativa(false);
    const page = runPage(build({ nativeSpeech: { recognizer: true } }), chativa);
    expect(page.posted[0]).toMatchObject({ type: "error" });
    expect(JSON.stringify(page.posted[0])).toContain("SpeechRegistry missing");
    expect(page.posted[1]).toEqual({ type: "ready" });
    // Speech replies are then ignored rather than throwing.
    expect(() => page.deliver({ type: "speech_recognition_end", payload: { sessionId: 1 } })).not.toThrow();
  });

  it("still handles the existing inbound commands with the speech bridge installed", () => {
    const { chativa, state } = fakeChativa();
    const page = runPage(build({ nativeSpeech: { recognizer: true } }), chativa);
    page.deliver({ type: "close_widget" });
    page.deliver({ type: "set_theme", payload: { colors: { primary: "#000" } } });
    expect(state.close).toHaveBeenCalledTimes(1);
    expect(state.setTheme).toHaveBeenCalledWith({ colors: { primary: "#000" } });
  });

  it("ignores unknown inbound messages without a speech bridge", () => {
    const { chativa } = fakeChativa();
    const page = runPage(build(), chativa);
    expect(() => page.deliver({ type: "speech_synthesis_done", payload: { id: 1 } })).not.toThrow();
  });
});
