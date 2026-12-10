/**
 * Speech ports — speech-to-text, text-to-speech and audio recording.
 *
 * Chativa's voice features (voice messages, voice mode) only talk to these
 * interfaces. `@chativa/ui` registers browser defaults (Web Speech API,
 * MediaRecorder) through `SpeechRegistry`; a host can swap any of them for a
 * cloud provider (Whisper, Deepgram, Azure, ElevenLabs, …) without touching
 * the UI.
 *
 * No external dependencies allowed in this file.
 */

/** Why recognition, synthesis or recording failed. */
export type SpeechErrorReason =
  | "not-allowed"
  | "no-speech"
  | "network"
  | "unsupported"
  | "aborted"
  | "unknown";

export interface SpeechError {
  reason: SpeechErrorReason;
  /** The provider's original error, when there is one. */
  error?: unknown;
}

/** One recognition result. `final: false` results are interim and may still change. */
export interface SpeechRecognitionResult {
  text: string;
  final: boolean;
}

export interface SpeechRecognizeOptions {
  /** BCP-47 language tag, e.g. `"en-US"`, `"tr-TR"`. */
  lang: string;
  /** Deliver interim (non-final) results. Default `true`. */
  interim?: boolean;
}

/** Speech-to-text. */
export interface ISpeechRecognizer {
  readonly name: string;
  /** False when the platform cannot recognise speech (the UI then hides voice mode). */
  isSupported(): boolean;
  /** Start listening. A final result ends the utterance; `onEnd` fires afterwards. */
  start(opts: SpeechRecognizeOptions): void;
  /** Stop listening and deliver whatever was heard as a final result. */
  stop(): void;
  /** Stop listening and discard the utterance. */
  abort(): void;
  onResult(cb: (result: SpeechRecognitionResult) => void): void;
  onError(cb: (error: SpeechError) => void): void;
  /** Recognition ended (after a final result, an error, `stop()` or `abort()`). */
  onEnd(cb: () => void): void;
}

export interface SpeechSynthesizeOptions {
  /** BCP-47 language tag. */
  lang: string;
  /** Provider-specific voice name. */
  voice?: string;
  /** Speaking rate, 1 = normal. */
  rate?: number;
  /** Pitch, 1 = normal. */
  pitch?: number;
}

/** A synthesizer voice the user can pick in the voice settings. */
export interface SpeechVoice {
  name: string;
  /** BCP-47 language of the voice. */
  lang: string;
}

/** Text-to-speech. */
export interface ISpeechSynthesizer {
  readonly name: string;
  isSupported(): boolean;
  /** Speak `text`. Resolves when it has been spoken (or was cancelled). */
  speak(text: string, opts: SpeechSynthesizeOptions): Promise<void>;
  /** Stop speaking immediately; pending `speak()` promises resolve. */
  cancel(): void;
  /** Optional: voices the user can choose from (shown in the voice settings). */
  getVoices?(): SpeechVoice[];
}

/** A finished recording. */
export interface RecordedAudio {
  blob: Blob;
  mimeType: string;
  durationMs: number;
}

/** Microphone recording, used for voice messages. */
export interface IAudioRecorder {
  readonly name: string;
  isSupported(): boolean;
  /** Ask for microphone access and start recording. Rejects with a {@link SpeechError}-shaped error. */
  start(): Promise<void>;
  /** Stop and return the recording. */
  stop(): Promise<RecordedAudio>;
  /** Stop and throw the recording away. */
  cancel(): void;
  /** Optional: current input level between 0 and 1, for a level meter. */
  getLevel?(): number;
}
