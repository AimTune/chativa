import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MicLevelMeter } from "../MicLevelMeter";

type Win = Record<string, unknown>;
const win = window as unknown as Win;

class FakeTrack {
  stop = vi.fn();
}

function fakeStream() {
  const track = new FakeTrack();
  return { stream: { getTracks: () => [track] } as unknown as MediaStream, track };
}

class FakeAnalyser {
  fftSize = 0;
  sample = 128;
  getByteTimeDomainData = vi.fn((arr: Uint8Array) => {
    arr.fill(128);
    arr[3] = this.sample;
  });
}

class FakeAudioContext {
  static last: FakeAudioContext | null = null;
  static throwOnCreate = false;
  static closeThrows = false;
  static closeRejects = false;
  analyser = new FakeAnalyser();
  source = { connect: vi.fn() };
  close = vi.fn(() => {
    if (FakeAudioContext.closeThrows) throw new Error("closed");
    return FakeAudioContext.closeRejects ? Promise.reject(new Error("closed")) : Promise.resolve();
  });
  constructor() {
    FakeAudioContext.last = this;
  }
  createMediaStreamSource() {
    if (FakeAudioContext.throwOnCreate) throw new Error("no source");
    return this.source;
  }
  createAnalyser() {
    return this.analyser;
  }
}

let getUserMedia: ReturnType<typeof vi.fn>;

function installMedia() {
  getUserMedia = vi.fn();
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  win.AudioContext = FakeAudioContext;
}

describe("MicLevelMeter", () => {
  beforeEach(() => {
    FakeAudioContext.last = null;
    FakeAudioContext.throwOnCreate = false;
    FakeAudioContext.closeThrows = false;
    FakeAudioContext.closeRejects = false;
  });
  afterEach(() => {
    delete (navigator as unknown as Win).mediaDevices;
    delete win.AudioContext;
    delete win.webkitAudioContext;
  });

  it("is a silent no-op without microphone APIs (jsdom)", async () => {
    expect(MicLevelMeter.isSupported()).toBe(false);
    const m = new MicLevelMeter();
    await expect(m.start()).resolves.toBeUndefined();
    expect(m.running).toBe(false);
    expect(m.getLevel()).toBe(0);
    m.stop();
  });

  it("needs an AudioContext as well as getUserMedia", () => {
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn() }, configurable: true });
    expect(MicLevelMeter.isSupported()).toBe(false);
    win.webkitAudioContext = FakeAudioContext;
    expect(MicLevelMeter.isSupported()).toBe(true);
  });

  it("measures the peak level of the stream and releases it on stop", async () => {
    installMedia();
    const { stream, track } = fakeStream();
    getUserMedia.mockResolvedValue(stream);
    const m = new MicLevelMeter();
    await m.start();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(m.running).toBe(true);
    const ctx = FakeAudioContext.last!;
    expect(ctx.source.connect).toHaveBeenCalledWith(ctx.analyser);
    expect(ctx.analyser.fftSize).toBe(256);

    expect(m.getLevel()).toBe(0);
    ctx.analyser.sample = 192;
    expect(m.getLevel()).toBeCloseTo(0.5);
    ctx.analyser.sample = 0;
    expect(m.getLevel()).toBe(1);

    m.stop();
    expect(track.stop).toHaveBeenCalled();
    expect(ctx.close).toHaveBeenCalled();
    expect(m.running).toBe(false);
    expect(m.getLevel()).toBe(0);
  });

  it("stays silent when access is denied", async () => {
    installMedia();
    getUserMedia.mockRejectedValue(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
    const m = new MicLevelMeter();
    await m.start();
    expect(m.running).toBe(false);
    expect(m.getLevel()).toBe(0);
  });

  it("drops a stream that arrives after stop()", async () => {
    installMedia();
    const { stream, track } = fakeStream();
    let resolve!: (s: MediaStream) => void;
    getUserMedia.mockReturnValue(new Promise<MediaStream>((r) => { resolve = r; }));
    const m = new MicLevelMeter();
    const started = m.start();
    m.stop();
    resolve(stream);
    await started;
    expect(track.stop).toHaveBeenCalled();
    expect(m.running).toBe(false);
    expect(FakeAudioContext.last).toBeNull();
  });

  it("releases the stream when the audio graph cannot be built, and tolerates a failing close", async () => {
    installMedia();
    const { stream, track } = fakeStream();
    getUserMedia.mockResolvedValue(stream);
    FakeAudioContext.throwOnCreate = true;
    FakeAudioContext.closeThrows = true;
    const m = new MicLevelMeter();
    await m.start();
    expect(m.running).toBe(false);
    expect(track.stop).toHaveBeenCalled();
    expect(FakeAudioContext.last!.close).toHaveBeenCalled();
  });

  it("restarting stops the previous stream", async () => {
    installMedia();
    const first = fakeStream();
    const second = fakeStream();
    getUserMedia.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(second.stream);
    FakeAudioContext.closeRejects = true;
    const m = new MicLevelMeter();
    await m.start();
    await m.start();
    expect(first.track.stop).toHaveBeenCalled();
    expect(second.track.stop).not.toHaveBeenCalled();
    expect(m.running).toBe(true);
    m.stop();
  });
});
