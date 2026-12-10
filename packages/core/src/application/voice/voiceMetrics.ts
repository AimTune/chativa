/**
 * Voice analytics: aggregates the `voice_*` EventBus events into numbers a
 * host can send to its analytics tool — how many voice sessions, how long,
 * how fast replies start, how often the user cuts in, which tools the backend
 * uses, which errors happen.
 *
 * @example
 * ```ts
 * const metrics = createVoiceMetrics();
 * window.addEventListener("pagehide", () => analytics.track("voice", metrics.snapshot()));
 * ```
 */
import { EventBus, type EventBusEventName, type EventBusPayloadMap } from "../EventBus";

export interface VoiceMetricsSnapshot {
  /** Voice-mode sessions started. */
  sessions: number;
  /** Total time spent in voice mode, ms (a running session counts up to now). */
  sessionMs: number;
  /** How sessions ended, by reason. */
  endReasons: Record<string, number>;
  /** Utterances the user finished in voice mode. */
  turns: number;
  /** Average ms from the end of an utterance until the reply starts being spoken. */
  avgResponseMs: number | null;
  /** Times the user cut the assistant off, by tap or by voice. */
  interruptions: { user: number; voice: number };
  /** Choices picked (voice or tap). */
  choicesSelected: number;
  /** `voice_confirm` answers. */
  confirmations: { yes: number; no: number; unclear: number };
  /** Voice tools the backend invoked, by name. */
  toolsInvoked: Record<string, number>;
  /** Voice errors, by reason. */
  errors: Record<string, number>;
  /** Voice messages sent, and their total length in ms. */
  voiceMessages: number;
  voiceMessageMs: number;
  /** Dictations started. */
  dictations: number;
  /** "Read aloud" uses in the text chat. */
  readAlouds: number;
  /** Hand-offs to a person. */
  handoffs: number;
}

export interface VoiceMetrics {
  /** The numbers so far. */
  snapshot(): VoiceMetricsSnapshot;
  /** Start counting from zero. */
  reset(): void;
  /** Stop listening to the EventBus. */
  dispose(): void;
}

function empty(): VoiceMetricsSnapshot {
  return {
    sessions: 0,
    sessionMs: 0,
    endReasons: {},
    turns: 0,
    avgResponseMs: null,
    interruptions: { user: 0, voice: 0 },
    choicesSelected: 0,
    confirmations: { yes: 0, no: 0, unclear: 0 },
    toolsInvoked: {},
    errors: {},
    voiceMessages: 0,
    voiceMessageMs: 0,
    dictations: 0,
    readAlouds: 0,
    handoffs: 0,
  };
}

const bump = (map: Record<string, number>, key: string) => {
  map[key] = (map[key] ?? 0) + 1;
};

/** Start collecting voice metrics. `now` is injectable for tests. */
export function createVoiceMetrics(now: () => number = () => Date.now()): VoiceMetrics {
  let m = empty();
  let sessionStart: number | null = null;
  let utteranceAt: number | null = null;
  let responseTotal = 0;
  let responses = 0;

  const handlers: { [K in EventBusEventName]?: (p: EventBusPayloadMap[K]) => void } = {
    voice_mode_started: () => {
      m.sessions++;
      sessionStart = now();
    },
    voice_mode_ended: ({ reason }) => {
      if (sessionStart !== null) m.sessionMs += now() - sessionStart;
      sessionStart = null;
      utteranceAt = null;
      bump(m.endReasons, reason);
    },
    voice_transcript: () => {
      m.turns++;
      utteranceAt = now();
    },
    voice_choice_selected: () => {
      m.choicesSelected++;
      utteranceAt = now();
    },
    voice_speech_started: () => {
      if (utteranceAt === null) return;
      responseTotal += now() - utteranceAt;
      responses++;
      utteranceAt = null;
    },
    voice_interrupted: ({ by }) => {
      m.interruptions[by]++;
    },
    voice_confirmed: ({ confirmed }) => {
      if (confirmed === true) m.confirmations.yes++;
      else if (confirmed === false) m.confirmations.no++;
      else m.confirmations.unclear++;
    },
    voice_tool_invoked: ({ name }) => bump(m.toolsInvoked, name),
    voice_error: ({ reason }) => bump(m.errors, reason),
    voice_message_sent: ({ durationMs }) => {
      m.voiceMessages++;
      m.voiceMessageMs += durationMs;
    },
    voice_dictation_started: () => {
      m.dictations++;
    },
    voice_read_aloud_started: () => {
      m.readAlouds++;
    },
    voice_handoff: () => {
      m.handoffs++;
    },
  };

  const entries = Object.entries(handlers) as Array<[EventBusEventName, (p: unknown) => void]>;
  for (const [event, handler] of entries) EventBus.on(event, handler);

  return {
    snapshot() {
      const out: VoiceMetricsSnapshot = JSON.parse(JSON.stringify(m)) as VoiceMetricsSnapshot;
      if (sessionStart !== null) out.sessionMs += now() - sessionStart;
      out.avgResponseMs = responses > 0 ? Math.round(responseTotal / responses) : null;
      return out;
    },
    reset() {
      m = empty();
      sessionStart = null;
      utteranceAt = null;
      responseTotal = 0;
      responses = 0;
    },
    dispose() {
      for (const [event, handler] of entries) EventBus.off(event, handler);
    },
  };
}
