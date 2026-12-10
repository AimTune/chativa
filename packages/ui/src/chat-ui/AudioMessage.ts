import { LitElement, html, css, nothing, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { MessageTypeRegistry, t, type MessageSender } from "@chativa/core";

/** `m:ss` for a duration in milliseconds. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Bars drawn in the waveform. */
export const WAVEFORM_BARS = 40;
/** Playback speeds the speed button cycles through. */
export const PLAYBACK_RATES = [1, 1.5, 2] as const;
/** Arrow-key seek step, in seconds. */
const SEEK_STEP_S = 5;

/**
 * Reduce `values` to `bars` peaks (the loudest value of each bucket),
 * clamped to 0..1. Fewer values than bars are returned as they are.
 */
export function resamplePeaks(values: readonly number[], bars = WAVEFORM_BARS): number[] {
  const clean = values.map((v) => (Number.isFinite(v) ? Math.min(Math.max(v, 0), 1) : 0));
  if (clean.length <= bars) return clean;
  const out: number[] = [];
  for (let i = 0; i < bars; i++) {
    const start = Math.floor((i * clean.length) / bars);
    const end = Math.floor(((i + 1) * clean.length) / bars);
    let peak = 0;
    for (let j = start; j < end; j++) peak = Math.max(peak, clean[j]);
    out.push(peak);
  }
  return out;
}

/** Normalised peaks (loudest = 1) of the first channel of decoded audio. */
export function peaksFromChannel(samples: Float32Array, bars = WAVEFORM_BARS): number[] {
  const out: number[] = [];
  const size = Math.max(1, Math.floor(samples.length / bars));
  for (let i = 0; i < bars; i++) {
    let peak = 0;
    for (let j = i * size; j < Math.min((i + 1) * size, samples.length); j++) {
      peak = Math.max(peak, Math.abs(samples[j]));
    }
    out.push(peak);
  }
  const max = Math.max(...out);
  return max > 0 ? out.map((p) => p / max) : out;
}

/**
 * Stand-in bars when there is no waveform and the audio cannot be decoded:
 * pseudo-random but deterministic for a given `seed`, so a message always
 * looks the same.
 */
export function placeholderPeaks(seed: string, bars = WAVEFORM_BARS): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const next = () => {
    // mulberry32
    h = (h + 0x6d2b79f5) | 0;
    let x = Math.imul(h ^ (h >>> 15), 1 | h);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  return Array.from({ length: bars }, () => 0.25 + next() * 0.75);
}

interface DecodingContext {
  decodeAudioData(data: ArrayBuffer): Promise<{ getChannelData(channel: number): Float32Array }>;
  close?: () => Promise<void>;
}
type DecodingContextCtor = new (...args: number[]) => DecodingContext;

/** Fetch and decode `url` into waveform peaks; `null` when the browser can't. */
export async function decodePeaks(url: string): Promise<number[] | null> {
  const g = globalThis as unknown as {
    OfflineAudioContext?: DecodingContextCtor;
    AudioContext?: DecodingContextCtor;
    webkitAudioContext?: DecodingContextCtor;
  };
  if (typeof fetch !== "function") return null;
  const Offline = g.OfflineAudioContext;
  const Live = g.AudioContext ?? g.webkitAudioContext;
  if (!Offline && !Live) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.arrayBuffer();
    // An offline context needs no audio output device.
    const ctx = Offline ? new Offline(1, 1, 44100) : new Live!();
    try {
      const buffer = await ctx.decodeAudioData(data);
      return peaksFromChannel(buffer.getChannelData(0));
    } finally {
      void ctx.close?.().catch(() => {});
    }
  } catch {
    return null;
  }
}

/**
 * Voice message — a compact player for messages of type `"audio"`.
 *
 * Data: `{ url, mimeType?, durationMs?, transcript?, waveform? }` (see
 * `AudioMessageData`). `waveform` is an optional array of 0..1 peaks; without
 * it the audio is decoded in the browser, and when that is not possible
 * placeholder bars are drawn. The user's own recordings play from a local
 * object URL.
 */
@customElement("audio-message")
export class AudioMessage extends LitElement {
  static override styles = css`
    :host { display: block; }

    .message {
      display: flex;
      align-items: flex-end;
      gap: 8px;
      max-width: 82%;
      margin-bottom: 2px;
    }
    .message.bot { margin-inline-end: auto; }
    .message.user { margin-inline-start: auto; flex-direction: row-reverse; }

    .avatar {
      width: 28px;
      height: 28px;
      border-radius: 50%;
      background: #ede9fe;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .avatar.hidden { visibility: hidden; }
    .avatar svg { width: 16px; height: 16px; color: #7c3aed; }

    .content { display: flex; flex-direction: column; gap: 3px; min-width: 0; }

    .player {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 12px 8px 8px;
      border-radius: 18px;
      border-start-start-radius: 4px;
      background: #f1f5f9;
      color: #0f172a;
      min-width: 220px;
    }
    .message.user .player {
      border-radius: 18px;
      border-start-end-radius: 4px;
      background: var(--chativa-primary-color, #4f46e5);
      color: #ffffff;
    }

    .play {
      width: 34px;
      height: 34px;
      border-radius: 50%;
      border: none;
      flex-shrink: 0;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      background: var(--chativa-primary-color, #4f46e5);
      color: #ffffff;
    }
    .message.user .play { background: rgba(255, 255, 255, 0.22); }
    .play:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
    .play svg { width: 16px; height: 16px; }

    .track {
      flex: 1;
      min-width: 80px;
      height: 28px;
      display: flex;
      align-items: center;
      gap: 2px;
      cursor: pointer;
      border-radius: 4px;
    }
    .track:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }

    .bar {
      flex: 1;
      min-height: 3px;
      border-radius: 2px;
      background: rgba(100, 116, 139, 0.35);
    }
    .bar.played { background: var(--chativa-primary-color, #4f46e5); }
    .message.user .bar { background: rgba(255, 255, 255, 0.4); }
    .message.user .bar.played { background: #ffffff; }

    .duration {
      font-size: 0.75rem;
      font-variant-numeric: tabular-nums;
      opacity: 0.8;
      flex-shrink: 0;
    }

    .speed {
      flex-shrink: 0;
      min-width: 34px;
      height: 22px;
      padding: 0 6px;
      border: none;
      border-radius: 11px;
      background: rgba(100, 116, 139, 0.18);
      color: inherit;
      font: inherit;
      font-size: 0.6875rem;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
    }
    .message.user .speed { background: rgba(255, 255, 255, 0.22); }
    .speed:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }

    .transcript {
      font-size: 0.8125rem;
      color: #64748b;
      padding: 0 4px;
      line-height: 1.4;
      max-width: 280px;
    }

    .time {
      font-size: 0.6875rem;
      color: #94a3b8;
      padding: 0 4px;
    }
    .message.user .time { text-align: end; }

    audio { display: none; }

    @media (prefers-reduced-motion: no-preference) {
      .bar { transition: background-color 0.15s linear; }
    }
  `;

  @property({ type: Object }) messageData: Record<string, unknown> = {};
  @property({ type: String }) sender: MessageSender = "bot";
  @property({ type: Number }) timestamp = 0;
  @property({ type: Boolean }) hideAvatar = false;

  @state() private _playing = false;
  @state() private _current = 0;
  /** Duration reported by the media element, when the data had none. */
  @state() private _mediaDuration = 0;
  @state() private _rate: number = PLAYBACK_RATES[0];
  /** Peaks decoded from `_decodedUrl`. */
  @state() private _decoded: number[] | null = null;
  /** The url decoded (or being decoded) — decoding runs once per url. */
  private _decodedUrl: string | null = null;

  private get _audio(): HTMLAudioElement | null {
    return this.shadowRoot?.querySelector("audio") ?? null;
  }

  private get _url(): string {
    return typeof this.messageData?.url === "string" ? this.messageData.url : "";
  }

  private get _durationMs(): number {
    const d = Number(this.messageData?.durationMs);
    return Number.isFinite(d) && d > 0 ? d : this._mediaDuration;
  }

  /** Waveform peaks sent with the message, if any. */
  private get _serverPeaks(): number[] | null {
    const w = this.messageData?.waveform;
    if (!Array.isArray(w) || w.length === 0) return null;
    return resamplePeaks(w.map(Number));
  }

  private get _peaks(): number[] {
    return (
      this._serverPeaks ??
      (this._decodedUrl === this._url ? this._decoded : null) ??
      placeholderPeaks(`${this._url}|${this.messageData?.durationMs ?? ""}`)
    );
  }

  private get _time(): string {
    if (!this.timestamp) return "";
    return new Date(this.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  private get _rtl(): boolean {
    return getComputedStyle(this).direction === "rtl";
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    super.willUpdate(changed);
    if (changed.has("messageData")) this._maybeDecode();
  }

  /** Decode the audio for its waveform once per url, unless the server sent one. */
  private _maybeDecode() {
    const url = this._url;
    if (!url || url === this._decodedUrl || this._serverPeaks) return;
    this._decodedUrl = url;
    this._decoded = null;
    void decodePeaks(url).then((peaks) => {
      if (peaks && this._decodedUrl === url) this._decoded = peaks;
    });
  }

  private _toggle() {
    const audio = this._audio;
    if (!audio) return;
    if (audio.paused) {
      audio.playbackRate = this._rate;
      void audio.play().catch(() => {
        this._playing = false;
      });
    } else {
      audio.pause();
    }
  }

  private _cycleRate() {
    const i = PLAYBACK_RATES.indexOf(this._rate as (typeof PLAYBACK_RATES)[number]);
    this._rate = PLAYBACK_RATES[(i + 1) % PLAYBACK_RATES.length];
    const audio = this._audio;
    if (audio) {
      audio.defaultPlaybackRate = this._rate;
      audio.playbackRate = this._rate;
    }
  }

  /** Move playback to `seconds`, clamped to the message length. */
  private _seekTo(seconds: number) {
    const audio = this._audio;
    const duration = this._durationMs / 1000;
    if (!audio || !duration) return;
    const to = Math.min(Math.max(seconds, 0), duration);
    audio.currentTime = to;
    this._current = to * 1000;
  }

  private _seek(e: MouseEvent) {
    const track = e.currentTarget as HTMLElement;
    const duration = this._durationMs / 1000;
    if (!this._audio || !duration) return;
    const rect = track.getBoundingClientRect();
    let ratio = (e.clientX - rect.left) / rect.width;
    if (this._rtl) ratio = 1 - ratio;
    this._seekTo(Math.min(Math.max(ratio, 0), 1) * duration);
  }

  /** Slider keys: arrows ±5 s (mirrored in RTL), Home / End. */
  private _onTrackKeyDown(e: KeyboardEvent) {
    const now = this._current / 1000;
    const forward = this._rtl ? "ArrowLeft" : "ArrowRight";
    const back = this._rtl ? "ArrowRight" : "ArrowLeft";
    let to: number;
    if (e.key === forward || e.key === "ArrowUp") to = now + SEEK_STEP_S;
    else if (e.key === back || e.key === "ArrowDown") to = now - SEEK_STEP_S;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = this._durationMs / 1000;
    else return;
    e.preventDefault();
    this._seekTo(to);
  }

  private _onTime = () => {
    this._current = (this._audio?.currentTime ?? 0) * 1000;
  };

  private _onMeta = () => {
    const d = this._audio?.duration;
    if (d && Number.isFinite(d)) this._mediaDuration = d * 1000;
  };

  override disconnectedCallback(): void {
    this._audio?.pause();
    super.disconnectedCallback();
  }

  private _renderTrack(duration: number) {
    const peaks = this._peaks;
    const ratio = duration ? Math.min(1, this._current / duration) : 0;
    const seconds = Math.round(duration / 1000);
    const now = Math.min(seconds, Math.round(this._current / 1000));
    return html`
      <div
        class="track"
        role="slider"
        tabindex=${this._url ? "0" : "-1"}
        aria-label=${t("voice.message.label", { duration: formatDuration(duration) })}
        aria-valuemin="0"
        aria-valuemax=${seconds}
        aria-valuenow=${now}
        aria-valuetext=${`${formatDuration(this._current)} / ${formatDuration(duration)}`}
        aria-disabled=${this._url ? "false" : "true"}
        @click=${this._seek}
        @keydown=${this._onTrackKeyDown}
      >
        ${peaks.map(
          (p, i) => html`<span
            class="bar ${(i + 0.5) / peaks.length <= ratio ? "played" : ""}"
            style="height: ${Math.round(Math.max(p, 0.1) * 100)}%"
          ></span>`,
        )}
      </div>
    `;
  }

  render() {
    const isUser = this.sender === "user";
    const url = this._url;
    const transcript = typeof this.messageData?.transcript === "string" ? this.messageData.transcript : "";
    const duration = this._durationMs;
    const shown = this._playing || this._current > 0 ? this._current : duration;
    const speed = String(this._rate);

    return html`
      <div class="message ${isUser ? "user" : "bot"}">
        ${!isUser
          ? html`
              <div class="avatar ${this.hideAvatar ? "hidden" : ""}" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="8" width="14" height="12" rx="2.5" /><circle cx="9.5" cy="13" r="1.5" fill="white" /><circle cx="14.5" cy="13" r="1.5" fill="white" /></svg>
              </div>
            `
          : nothing}
        <div class="content">
          <div class="player" role="group" aria-label=${t("voice.message.label", { duration: formatDuration(duration) })}>
            <button
              class="play"
              type="button"
              ?disabled=${!url}
              aria-label=${this._playing ? t("voice.message.pause") : t("voice.message.play")}
              @click=${this._toggle}
            >
              ${this._playing
                ? html`<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>`
                : html`<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14z"/></svg>`}
            </button>
            ${this._renderTrack(duration)}
            <span class="duration">${formatDuration(shown)}</span>
            ${url
              ? html`
                  <button
                    class="speed"
                    type="button"
                    aria-label=${t("voice.message.speed", { speed })}
                    title=${t("voice.message.speed", { speed })}
                    @click=${this._cycleRate}
                  >${speed}×</button>
                  <audio
                    src=${url}
                    preload="metadata"
                    @play=${() => (this._playing = true)}
                    @pause=${() => (this._playing = false)}
                    @ended=${() => { this._playing = false; this._current = 0; }}
                    @timeupdate=${this._onTime}
                    @loadedmetadata=${this._onMeta}
                  ></audio>
                `
              : nothing}
          </div>
          ${transcript ? html`<span class="transcript" dir="auto">${transcript}</span>` : nothing}
          ${this._time ? html`<span class="time"><bdi>${this._time}</bdi></span>` : nothing}
        </div>
      </div>
    `;
  }
}

MessageTypeRegistry.register("audio", AudioMessage as unknown as typeof HTMLElement);

export default AudioMessage;
