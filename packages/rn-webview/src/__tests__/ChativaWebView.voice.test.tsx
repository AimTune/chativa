import { describe, it, expect, vi, beforeEach } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type RNWebView from "react-native-webview";

const captured: { props: Record<string, unknown> | null } = { props: null };

vi.mock("react-native-webview", () => ({
  default: (props: Record<string, unknown>) => {
    captured.props = props;
    return null;
  },
}));

const permission = vi.hoisted(() => ({ request: vi.fn<() => Promise<boolean>>() }));
vi.mock("../permissions", () => ({ requestMicrophonePermission: permission.request }));

import { ChativaWebView, type ChativaWebViewProps } from "../ChativaWebView";
import type { NativeSpeechRecognitionSink } from "../speech/types";

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

type Props = Record<string, unknown>;

function render(props: Partial<ChativaWebViewProps> = {}, ref?: React.Ref<RNWebView>): Props {
  renderToStaticMarkup(<ChativaWebView ref={ref} connector={{ type: "dummy" }} {...props} />);
  if (!captured.props) throw new Error("WebView was not rendered");
  return captured.props;
}

/** Attach a fake native WebView through the ref the component handed down. */
function attach(props: Props) {
  const injectJavaScript = vi.fn();
  const instance = { injectJavaScript } as unknown as RNWebView;
  (props.ref as (i: RNWebView | null) => void)(instance);
  return { instance, injectJavaScript };
}

function send(props: Props, data: unknown) {
  (props.onMessage as (e: { nativeEvent: { data: string } }) => void)({
    nativeEvent: { data: JSON.stringify(data) },
  });
}

/** The bridge messages injected into the page, decoded. */
function injected(fn: ReturnType<typeof vi.fn>): Array<{ type: string; payload?: unknown }> {
  return fn.mock.calls.map(([js]) => {
    const m = /data: (".*") \}\)\); true;$/.exec(js as string);
    return JSON.parse(JSON.parse(m![1]));
  });
}

function html(props: Props): string {
  return (props.source as { html: string }).html;
}

beforeEach(() => {
  captured.props = null;
  permission.request.mockReset();
  permission.request.mockResolvedValue(true);
});

describe("ChativaWebView — voice WebView props", () => {
  it("by default sets no media props and switches the microphone features off", () => {
    const props = render();
    expect(props.mediaCapturePermissionGrantType).toBeUndefined();
    expect(props.allowsInlineMediaPlayback).toBeUndefined();
    expect(props.mediaPlaybackRequiresUserAction).toBeUndefined();
    expect(html(props)).toContain('"voice":{"messages":false,"mode":false,"dictation":false}');
  });

  it("voice enables microphone capture and unprompted playback, leaving the theme alone", () => {
    const props = render({ voice: true, theme: { colors: { primary: "#f00" } } });
    expect(props.mediaCapturePermissionGrantType).toBe("grant");
    expect(props.allowsInlineMediaPlayback).toBe(true);
    expect(props.mediaPlaybackRequiresUserAction).toBe(false);
    expect(html(props)).not.toContain('"voice":');
  });

  it("installs page-side providers for the bridged speech slots", () => {
    const props = render({ speechBridge: { recognizer: { start: vi.fn(), stop: vi.fn(), abort: vi.fn() } } });
    expect(html(props)).toContain('installSpeechBridge(C.SpeechRegistry, post, {"recognizer":true,"synthesizer":false})');
    // A native recognizer doesn't use the WebView mic, so voice mode / dictation stay available.
    expect(html(props)).toContain('"voice":{"messages":false}');
  });

  it("installs no speech bridge without a speechBridge", () => {
    expect(html(render())).not.toContain("installSpeechBridge");
  });
});

describe("ChativaWebView — ref forwarding", () => {
  it("forwards the WebView instance to an object ref", () => {
    const ref = React.createRef<RNWebView>();
    const { instance } = attach(render({}, ref));
    expect(ref.current).toBe(instance);
  });

  it("forwards the WebView instance to a callback ref", () => {
    const ref = vi.fn();
    const { instance } = attach(render({}, ref));
    expect(ref).toHaveBeenCalledWith(instance);
  });

  it("works without a ref", () => {
    expect(() => attach(render())).not.toThrow();
  });
});

describe("ChativaWebView — microphone permission on load", () => {
  it("requests it when the page is ready with voice + requestMicrophoneOnLoad", async () => {
    const onMicrophonePermission = vi.fn();
    const onReady = vi.fn();
    permission.request.mockResolvedValue(false);
    send(render({ voice: true, requestMicrophoneOnLoad: true, onMicrophonePermission, onReady }), { type: "ready" });
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(permission.request).toHaveBeenCalledTimes(1);
    await flush();
    expect(onMicrophonePermission).toHaveBeenCalledWith(false);
  });

  it("tolerates a missing onMicrophonePermission", async () => {
    send(render({ voice: true, requestMicrophoneOnLoad: true }), { type: "ready" });
    await flush();
    expect(permission.request).toHaveBeenCalledTimes(1);
  });

  it("does not request it without voice or without requestMicrophoneOnLoad", () => {
    send(render({ requestMicrophoneOnLoad: true }), { type: "ready" });
    send(render({ voice: true }), { type: "ready" });
    expect(permission.request).not.toHaveBeenCalled();
  });
});

describe("ChativaWebView — native speech bridge", () => {
  it("sends the native synthesizer's voices once the page is ready", async () => {
    const voices = [{ name: "Ava", lang: "en-US" }];
    const props = render({ speechBridge: { synthesizer: { speak: vi.fn(), cancel: vi.fn(), getVoices: () => voices } } });
    const { injectJavaScript } = attach(props);
    send(props, { type: "ready" });
    await flush();
    expect(injected(injectJavaScript)).toEqual([{ type: "speech_synthesis_voices", payload: { voices } }]);
  });

  it("routes recognition requests to the native recognizer and injects its results", () => {
    let sink: NativeSpeechRecognitionSink | null = null;
    const recognizer = {
      start: vi.fn((_o, s: NativeSpeechRecognitionSink) => {
        sink = s;
      }),
      stop: vi.fn(),
      abort: vi.fn(),
    };
    const props = render({ speechBridge: { recognizer } });
    const { injectJavaScript } = attach(props);

    send(props, { type: "speech_recognition_start", payload: { sessionId: 1, lang: "en", interim: true } });
    expect(recognizer.start).toHaveBeenCalledWith({ lang: "en", interim: true }, expect.any(Object));
    sink!.result({ text: "hi", final: true });
    sink!.end();
    send(props, { type: "speech_recognition_stop", payload: { sessionId: 1 } });
    send(props, { type: "speech_recognition_abort", payload: { sessionId: 1 } });
    expect(recognizer.stop).toHaveBeenCalledTimes(1);
    expect(recognizer.abort).toHaveBeenCalledTimes(1);
    expect(injected(injectJavaScript)).toEqual([
      { type: "speech_recognition_result", payload: { sessionId: 1, text: "hi", final: true } },
      { type: "speech_recognition_end", payload: { sessionId: 1 } },
    ]);
  });

  it("routes synthesis requests and reports done", async () => {
    const synthesizer = { speak: vi.fn(async () => {}), cancel: vi.fn() };
    const props = render({ speechBridge: { synthesizer } });
    const { injectJavaScript } = attach(props);
    send(props, { type: "speech_synthesis_speak", payload: { id: 4, text: "Yo", lang: "en" } });
    send(props, { type: "speech_synthesis_cancel" });
    await flush();
    expect(synthesizer.speak).toHaveBeenCalledWith("Yo", { lang: "en" });
    expect(synthesizer.cancel).toHaveBeenCalledTimes(1);
    expect(injected(injectJavaScript)).toEqual([{ type: "speech_synthesis_done", payload: { id: 4 } }]);
  });

  it("settles speech requests without a speechBridge (and without an attached WebView)", () => {
    const props = render();
    expect(() =>
      send(props, { type: "speech_recognition_start", payload: { sessionId: 1, lang: "en", interim: true } }),
    ).not.toThrow();
    const { injectJavaScript } = attach(props);
    send(props, { type: "speech_synthesis_speak", payload: { id: 1, text: "a", lang: "en" } });
    expect(injected(injectJavaScript)).toEqual([{ type: "speech_synthesis_done", payload: { id: 1 } }]);
  });
});
