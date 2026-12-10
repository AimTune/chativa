/**
 * Read-aloud for the text chat: speak one bot message through the
 * `SpeechRegistry` synthesizer. Only one message is read at a time; starting
 * another (or voice mode) stops the current one.
 */
import i18next from "i18next";
import { createStore } from "zustand/vanilla";
import type { IncomingMessage } from "../../domain/entities/Message";
import { SpeechRegistry } from "../registries/SpeechRegistry";
import chatStore from "../stores/ChatStore";
import voiceStore from "../stores/VoiceStore";
import { EventBus } from "../EventBus";
import { speakableText } from "./speakable";

export interface ReadAloudState {
  /** The message being read aloud, or `null`. */
  messageId: string | null;
}

/** Which message is being read — the "read aloud" button subscribes to it. */
export const readAloudStore = createStore<ReadAloudState>(() => ({ messageId: null }));

let _generation = 0;

/** Whether `message` has something to read and a synthesizer is available. */
export function canReadAloud(message: Pick<IncomingMessage, "type" | "data">): boolean {
  return SpeechRegistry.canSynthesize() && speakableText(message) !== "";
}

/**
 * Read `message` aloud. Resolves when it has been spoken, or was stopped.
 * Does nothing when no synthesizer is available or there is nothing to say.
 */
export async function readAloud(message: Pick<IncomingMessage, "id" | "type" | "data">): Promise<void> {
  stopReadAloud();
  const synth = SpeechRegistry.getSynthesizer();
  const text = speakableText(message);
  if (!synth?.isSupported() || !text) return;
  const generation = ++_generation;
  const cfg = chatStore.getState().theme.voice ?? {};
  const lang = voiceStore.getState().lang || cfg.lang || i18next.language || "en";
  const voice = voiceStore.getState().voiceName || cfg.voiceName;
  readAloudStore.setState({ messageId: message.id });
  EventBus.emit("voice_read_aloud_started", { messageId: message.id });
  try {
    await synth.speak(text, {
      lang,
      ...(voice ? { voice } : {}),
      ...(cfg.rate !== undefined ? { rate: cfg.rate } : {}),
      ...(cfg.pitch !== undefined ? { pitch: cfg.pitch } : {}),
    });
  } catch (err) {
    console.warn("[Chativa] Read aloud failed:", err);
    EventBus.emit("voice_error", { reason: "unknown", source: "synthesis" });
  }
  if (generation !== _generation) return;
  readAloudStore.setState({ messageId: null });
  EventBus.emit("voice_read_aloud_ended", { messageId: message.id });
}

/** Stop reading. No-op when nothing is being read. */
export function stopReadAloud(): void {
  const messageId = readAloudStore.getState().messageId;
  if (!messageId) return;
  _generation++;
  readAloudStore.setState({ messageId: null });
  SpeechRegistry.getSynthesizer()?.cancel();
  EventBus.emit("voice_read_aloud_ended", { messageId });
}
