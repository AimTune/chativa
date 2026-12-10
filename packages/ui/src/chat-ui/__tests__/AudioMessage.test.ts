import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageTypeRegistry } from "@chativa/core";
import "../../i18n/i18n";
import {
  AudioMessage,
  decodePeaks,
  formatDuration,
  peaksFromChannel,
  placeholderPeaks,
  resamplePeaks,
  WAVEFORM_BARS,
} from "../AudioMessage";
import { $, $$, flush, mount, resetGlobals, type LitLike } from "../../__tests__/testUtils";

type El = LitLike & { messageData: Record<string, unknown>; sender: string; timestamp: number; hideAvatar: boolean };

function audioOf(el: El) {
  return $<HTMLAudioElement>(el, "audio")!;
}

/** jsdom has no media playback; stub the bits the player uses. */
function stubMedia(audio: HTMLAudioElement, opts: { duration?: number; playFails?: boolean } = {}) {
  let paused = true;
  Object.defineProperty(audio, "paused", { get: () => paused, configurable: true });
  Object.defineProperty(audio, "duration", { value: opts.duration ?? NaN, configurable: true });
  audio.play = vi.fn(() => {
    if (opts.playFails) return Promise.reject(new Error("blocked"));
    paused = false;
    audio.dispatchEvent(new Event("play"));
    return Promise.resolve();
  });
  audio.pause = vi.fn(() => {
    paused = true;
    audio.dispatchEvent(new Event("pause"));
  });
}

describe("formatDuration", () => {
  it("formats m:ss and clamps negatives", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(1609)).toBe("0:02");
    expect(formatDuration(65_000)).toBe("1:05");
    expect(formatDuration(-5)).toBe("0:00");
  });
});

describe("AudioMessage", () => {
  beforeEach(() => resetGlobals());
  afterEach(() => resetGlobals());

  it("registers the audio message type", () => {
    expect(MessageTypeRegistry.resolve("audio")).toBe(AudioMessage);
  });

  it("renders a bot player with duration, transcript, avatar and time", async () => {
    const el = await mount<El>("audio-message", {
      messageData: { url: "blob:x", durationMs: 4200, transcript: "Hello there" },
      timestamp: Date.UTC(2026, 0, 1, 10, 30),
    });
    expect($(el, ".message")!.classList.contains("bot")).toBe(true);
    expect($(el, ".avatar")).not.toBeNull();
    expect($(el, ".duration")!.textContent).toBe("0:04");
    expect($(el, ".transcript")!.textContent).toBe("Hello there");
    expect($(el, ".time")).not.toBeNull();
    expect($(el, ".player")!.getAttribute("aria-label")).toContain("0:04");
    expect($<HTMLButtonElement>(el, ".play")!.disabled).toBe(false);
  });

  it("renders a user bubble without avatar and a disabled button without url", async () => {
    const el = await mount<El>("audio-message", { sender: "user", messageData: {} });
    expect($(el, ".message")!.classList.contains("user")).toBe(true);
    expect($(el, ".avatar")).toBeNull();
    expect($<HTMLButtonElement>(el, ".play")!.disabled).toBe(true);
    expect($(el, "audio")).toBeNull();
    expect($(el, ".time")).toBeNull();
    $<HTMLButtonElement>(el, ".play")!.click(); // no audio → no-op
  });

  it("plays, pauses, tracks progress and resets at the end", async () => {
    const el = await mount<El>("audio-message", { messageData: { url: "blob:x", durationMs: 10_000 } });
    const audio = audioOf(el);
    stubMedia(audio);
    const btn = $<HTMLButtonElement>(el, ".play")!;

    btn.click();
    await el.updateComplete;
    expect(audio.play).toHaveBeenCalled();
    expect(btn.getAttribute("aria-label")).toBe("Pause voice message");

    audio.currentTime = 5;
    audio.dispatchEvent(new Event("timeupdate"));
    await el.updateComplete;
    expect($$(el, ".bar.played")).toHaveLength(WAVEFORM_BARS / 2);
    expect($(el, ".track")!.getAttribute("aria-valuenow")).toBe("5");
    expect($(el, ".duration")!.textContent).toBe("0:05");

    btn.click();
    await el.updateComplete;
    expect(audio.pause).toHaveBeenCalled();
    expect(btn.getAttribute("aria-label")).toBe("Play voice message");

    audio.dispatchEvent(new Event("ended"));
    await el.updateComplete;
    expect($(el, ".duration")!.textContent).toBe("0:10");
  });

  it("falls back to the media duration and survives a blocked play()", async () => {
    const el = await mount<El>("audio-message", { messageData: { url: "blob:x" } });
    const audio = audioOf(el);
    stubMedia(audio, { duration: 3, playFails: true });
    audio.dispatchEvent(new Event("loadedmetadata"));
    await el.updateComplete;
    expect($(el, ".duration")!.textContent).toBe("0:03");
    $<HTMLButtonElement>(el, ".play")!.click();
    await new Promise((r) => setTimeout(r, 0));
    await el.updateComplete;
    expect($(el, ".play")!.getAttribute("aria-label")).toBe("Play voice message");
  });

  it("seeks by clicking the track (LTR and RTL) and ignores clicks without a duration", async () => {
    const el = await mount<El>("audio-message", { messageData: { url: "blob:x", durationMs: 10_000 } });
    const audio = audioOf(el);
    stubMedia(audio);
    const track = $<HTMLElement>(el, ".track")!;
    track.getBoundingClientRect = () => ({ left: 0, width: 100, top: 0, height: 4, right: 100, bottom: 4, x: 0, y: 0, toJSON() {} });

    track.dispatchEvent(new MouseEvent("click", { clientX: 25 }));
    expect(audio.currentTime).toBeCloseTo(2.5);

    el.style.direction = "rtl";
    track.dispatchEvent(new MouseEvent("click", { clientX: 25 }));
    expect(audio.currentTime).toBeCloseTo(7.5);

    track.dispatchEvent(new MouseEvent("click", { clientX: 500 }));
    expect(audio.currentTime).toBeCloseTo(0);

    const empty = await mount<El>("audio-message", { messageData: { url: "blob:y" } });
    const emptyAudio = audioOf(empty);
    $<HTMLElement>(empty, ".track")!.dispatchEvent(new MouseEvent("click", { clientX: 10 }));
    expect(emptyAudio.currentTime).toBe(0);
  });

  it("pauses playback when removed", async () => {
    const el = await mount<El>("audio-message", { messageData: { url: "blob:x", durationMs: 1000 } });
    const audio = audioOf(el);
    stubMedia(audio);
    el.remove();
    expect(audio.pause).toHaveBeenCalled();
  });
});

// ── Waveform ─────────────────────────────────────────────────────────

describe("waveform helpers", () => {
  it("resamplePeaks keeps short input, downsamples to the loudest value per bucket and clamps", () => {
    expect(resamplePeaks([0.2, 1.5, -1, NaN])).toEqual([0.2, 1, 0, 0]);
    const many = Array.from({ length: 80 }, (_, i) => (i % 2 ? 0.9 : 0.1));
    const out = resamplePeaks(many);
    expect(out).toHaveLength(WAVEFORM_BARS);
    expect(out.every((p) => p === 0.9)).toBe(true);
  });

  it("peaksFromChannel normalises to the loudest bar, and leaves silence at zero", () => {
    const samples = new Float32Array(80);
    samples[0] = -0.5;
    samples[79] = 0.25;
    const peaks = peaksFromChannel(samples);
    expect(peaks).toHaveLength(WAVEFORM_BARS);
    expect(peaks[0]).toBe(1);
    expect(peaks[WAVEFORM_BARS - 1]).toBe(0.5);
    expect(peaksFromChannel(new Float32Array(10), 4)).toEqual([0, 0, 0, 0]);
  });

  it("placeholderPeaks is deterministic per seed and stays in range", () => {
    const a = placeholderPeaks("blob:a|1000");
    expect(a).toEqual(placeholderPeaks("blob:a|1000"));
    expect(a).not.toEqual(placeholderPeaks("blob:b|1000"));
    expect(a.every((p) => p >= 0.25 && p <= 1)).toBe(true);
  });
});

function fakeContext(opts: { fail?: boolean; withClose?: boolean } = {}) {
  const close = vi.fn(() => Promise.resolve());
  const ctor = vi.fn();
  class Ctx {
    constructor(...args: number[]) {
      ctor(...args);
      if (opts.withClose) (this as unknown as { close: typeof close }).close = close;
    }
    decodeAudioData() {
      if (opts.fail) return Promise.reject(new Error("bad audio"));
      const data = new Float32Array(WAVEFORM_BARS);
      data[0] = 1;
      data[1] = 0.5;
      return Promise.resolve({ getChannelData: () => data });
    }
  }
  return { Ctx, close, ctor };
}

function stubFetch(ok = true) {
  const fetchFn = vi.fn(() => Promise.resolve({ ok, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }));
  vi.stubGlobal("fetch", fetchFn);
  return fetchFn;
}

describe("decodePeaks", () => {
  beforeEach(() => {
    vi.stubGlobal("OfflineAudioContext", undefined);
    vi.stubGlobal("AudioContext", undefined);
    vi.stubGlobal("webkitAudioContext", undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("returns null without fetch or an audio context", async () => {
    const fetchFn = stubFetch();
    expect(await decodePeaks("blob:x")).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
    vi.stubGlobal("fetch", undefined);
    vi.stubGlobal("OfflineAudioContext", fakeContext().Ctx);
    expect(await decodePeaks("blob:x")).toBeNull();
  });

  it("decodes with an OfflineAudioContext", async () => {
    stubFetch();
    const { Ctx, ctor } = fakeContext();
    vi.stubGlobal("OfflineAudioContext", Ctx);
    const peaks = await decodePeaks("blob:x");
    expect(ctor).toHaveBeenCalledWith(1, 1, 44100);
    expect(peaks![0]).toBe(1);
    expect(peaks![1]).toBe(0.5);
  });

  it("falls back to (webkit)AudioContext and closes it", async () => {
    stubFetch();
    const live = fakeContext({ withClose: true });
    vi.stubGlobal("AudioContext", live.Ctx);
    expect(await decodePeaks("blob:x")).toHaveLength(WAVEFORM_BARS);
    expect(live.close).toHaveBeenCalled();

    vi.stubGlobal("AudioContext", undefined);
    const webkit = fakeContext({ withClose: true });
    vi.stubGlobal("webkitAudioContext", webkit.Ctx);
    expect(await decodePeaks("blob:x")).toHaveLength(WAVEFORM_BARS);
    expect(webkit.ctor).toHaveBeenCalled();
  });

  it("returns null on an HTTP error or undecodable audio", async () => {
    vi.stubGlobal("OfflineAudioContext", fakeContext().Ctx);
    stubFetch(false);
    expect(await decodePeaks("blob:x")).toBeNull();
    stubFetch();
    vi.stubGlobal("OfflineAudioContext", fakeContext({ fail: true }).Ctx);
    expect(await decodePeaks("blob:x")).toBeNull();
  });
});

describe("AudioMessage — waveform, seeking and speed", () => {
  beforeEach(() => {
    resetGlobals();
    vi.stubGlobal("OfflineAudioContext", undefined);
    vi.stubGlobal("AudioContext", undefined);
    vi.stubGlobal("webkitAudioContext", undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetGlobals();
  });

  const heights = (el: El) => $$<HTMLElement>(el, ".bar").map((b) => b.style.height);

  it("draws the waveform the server sent without decoding", async () => {
    const fetchFn = stubFetch();
    vi.stubGlobal("OfflineAudioContext", fakeContext().Ctx);
    const el = await mount<El>("audio-message", { messageData: { url: "blob:x", waveform: [0, 0.5, 1] } });
    await flush();
    expect(heights(el)).toEqual(["10%", "50%", "100%"]);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("draws placeholder bars when the audio cannot be decoded (and without a url)", async () => {
    const el = await mount<El>("audio-message", { messageData: { url: "blob:x", durationMs: 1000 } });
    await flush();
    expect($$(el, ".bar")).toHaveLength(WAVEFORM_BARS);
    const expected = placeholderPeaks("blob:x|1000").map((p) => `${Math.round(p * 100)}%`);
    expect(heights(el)).toEqual(expected);

    const empty = await mount<El>("audio-message", { messageData: {} });
    expect($$(empty, ".bar")).toHaveLength(WAVEFORM_BARS);
    expect($(empty, ".track")!.getAttribute("tabindex")).toBe("-1");
    expect($(empty, ".track")!.getAttribute("aria-disabled")).toBe("true");
  });

  it("decodes once per url and re-renders new data (e.g. a transcript) without decoding again", async () => {
    const fetchFn = stubFetch();
    vi.stubGlobal("OfflineAudioContext", fakeContext().Ctx);
    const el = await mount<El>("audio-message", { messageData: { url: "blob:x", durationMs: 2000 } });
    await flush();
    await el.updateComplete;
    expect(heights(el)[0]).toBe("100%");
    expect(heights(el)[1]).toBe("50%");
    expect(fetchFn).toHaveBeenCalledTimes(1);

    el.messageData = { url: "blob:x", durationMs: 2000, transcript: "Hi there" };
    await el.updateComplete;
    await flush();
    expect($(el, ".transcript")!.textContent).toBe("Hi there");
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(heights(el)[0]).toBe("100%");

    el.messageData = { url: "blob:y", durationMs: 2000 };
    await el.updateComplete;
    await flush();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("ignores a decode that finishes after the url changed", async () => {
    let resolveFirst!: (v: unknown) => void;
    const fetchFn = vi.fn((url: string) =>
      url === "blob:old"
        ? new Promise((r) => { resolveFirst = r; })
        : Promise.resolve({ ok: false }),
    );
    vi.stubGlobal("fetch", fetchFn);
    vi.stubGlobal("OfflineAudioContext", fakeContext().Ctx);
    const el = await mount<El>("audio-message", { messageData: { url: "blob:old", durationMs: 1000 } });
    el.messageData = { url: "blob:new", durationMs: 1000 };
    await el.updateComplete;
    resolveFirst({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) });
    await flush();
    await el.updateComplete;
    const expected = placeholderPeaks("blob:new|1000").map((p) => `${Math.round(p * 100)}%`);
    expect(heights(el)).toEqual(expected);
  });

  it("exposes the track as a slider and seeks with the keyboard (LTR and RTL)", async () => {
    const el = await mount<El>("audio-message", { messageData: { url: "blob:x", durationMs: 20_000 } });
    const audio = audioOf(el);
    stubMedia(audio);
    const track = $<HTMLElement>(el, ".track")!;
    expect(track.getAttribute("role")).toBe("slider");
    expect(track.getAttribute("tabindex")).toBe("0");
    expect(track.getAttribute("aria-valuemin")).toBe("0");
    expect(track.getAttribute("aria-valuemax")).toBe("20");
    expect(track.getAttribute("aria-valuenow")).toBe("0");
    expect(track.getAttribute("aria-label")).toBe("Voice message, 0:20");

    const key = async (k: string) => {
      const ev = new KeyboardEvent("keydown", { key: k, cancelable: true });
      track.dispatchEvent(ev);
      await el.updateComplete;
      return ev;
    };

    expect((await key("ArrowRight")).defaultPrevented).toBe(true);
    expect(audio.currentTime).toBe(5);
    expect(track.getAttribute("aria-valuenow")).toBe("5");
    expect(track.getAttribute("aria-valuetext")).toBe("0:05 / 0:20");
    await key("ArrowUp");
    expect(audio.currentTime).toBe(10);
    await key("ArrowLeft");
    expect(audio.currentTime).toBe(5);
    await key("ArrowDown");
    await key("ArrowDown");
    expect(audio.currentTime).toBe(0); // clamped
    await key("End");
    expect(audio.currentTime).toBe(20);
    await key("ArrowRight");
    expect(audio.currentTime).toBe(20); // clamped
    await key("Home");
    expect(audio.currentTime).toBe(0);
    expect((await key("a")).defaultPrevented).toBe(false);

    el.style.direction = "rtl";
    await key("ArrowLeft");
    expect(audio.currentTime).toBe(5);
    await key("ArrowRight");
    expect(audio.currentTime).toBe(0);
  });

  it("ignores keyboard seeking without audio or a duration", async () => {
    const el = await mount<El>("audio-message", { messageData: {} });
    $<HTMLElement>(el, ".track")!.dispatchEvent(new KeyboardEvent("keydown", { key: "End" }));
    await el.updateComplete;
    expect($(el, ".track")!.getAttribute("aria-valuenow")).toBe("0");
    expect($(el, ".speed")).toBeNull();
  });

  it("cycles the playback speed 1× → 1.5× → 2× → 1× and applies it when playing", async () => {
    const el = await mount<El>("audio-message", { messageData: { url: "blob:x", durationMs: 1000 } });
    const audio = audioOf(el);
    stubMedia(audio);
    const speed = $<HTMLButtonElement>(el, ".speed")!;
    expect(speed.textContent).toBe("1×");
    expect(speed.getAttribute("aria-label")).toBe("Playback speed 1×");

    speed.click();
    await el.updateComplete;
    expect(speed.textContent).toBe("1.5×");
    expect(speed.getAttribute("aria-label")).toBe("Playback speed 1.5×");
    expect(audio.playbackRate).toBe(1.5);
    expect(audio.defaultPlaybackRate).toBe(1.5);

    speed.click();
    await el.updateComplete;
    expect(speed.textContent).toBe("2×");
    audio.playbackRate = 1; // a media reload resets it
    $<HTMLButtonElement>(el, ".play")!.click();
    expect(audio.playbackRate).toBe(2);

    speed.click();
    await el.updateComplete;
    expect(speed.textContent).toBe("1×");
    expect(audio.playbackRate).toBe(1);
  });
});
