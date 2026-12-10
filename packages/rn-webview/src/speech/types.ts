/**
 * Native speech bridge — lets the React Native app supply speech recognition
 * and/or synthesis (e.g. `@react-native-voice/voice`, `expo-speech`) to the
 * widget running inside the WebView.
 *
 * The shapes below are JSON-safe mirrors of `@chativa/core`'s `ISpeech` port
 * types, defined locally (not type-imported) so the published `.d.ts` gains no
 * new dependency on a recent core build; `speechTypesCompat.test.ts` fails the
 * typecheck if they drift from core.
 */

/** Mirror of core's `SpeechErrorReason`. */
export type NativeSpeechErrorReason =
  | "not-allowed"
  | "no-speech"
  | "network"
  | "unsupported"
  | "aborted"
  | "unknown";

/** Mirror of core's `SpeechRecognitionResult`. `final: false` results are interim. */
export interface NativeSpeechResult {
  text: string;
  final: boolean;
}

/** Mirror of core's `SpeechRecognizeOptions` (always fully populated by the bridge). */
export interface NativeSpeechRecognizeOptions {
  /** BCP-47 language tag, e.g. `"en-US"`. */
  lang: string;
  /** Deliver interim (non-final) results. */
  interim: boolean;
}

/** Mirror of core's `SpeechSynthesizeOptions`. */
export interface NativeSpeechSynthesizeOptions {
  lang: string;
  voice?: string;
  rate?: number;
  pitch?: number;
}

/** Mirror of core's `SpeechVoice`. */
export interface NativeSpeechVoice {
  name: string;
  lang: string;
}

/**
 * Where a native recognizer reports back for one recognition session. Calls
 * after `end()` (or after the widget aborted the session) are ignored.
 */
export interface NativeSpeechRecognitionSink {
  /** An interim or final result. A final result ends the utterance; call `end()` afterwards. */
  result(result: NativeSpeechResult): void;
  error(error: { reason: NativeSpeechErrorReason; message?: string }): void;
  /** Recognition ended (after a final result, an error, `stop()` or `abort()`). */
  end(): void;
}

/** Speech-to-text implemented by the React Native app. */
export interface NativeSpeechRecognizer {
  /** Start listening. A rejection / throw is reported to the widget as an `"unknown"` error. */
  start(options: NativeSpeechRecognizeOptions, sink: NativeSpeechRecognitionSink): void | Promise<void>;
  /** Stop listening and deliver what was heard as a final result, then `sink.end()`. */
  stop(): void | Promise<void>;
  /** Stop listening and discard the utterance. */
  abort(): void | Promise<void>;
}

/** Text-to-speech implemented by the React Native app. */
export interface NativeSpeechSynthesizer {
  /** Speak `text`; resolve when it has been spoken or cancelled. */
  speak(text: string, options: NativeSpeechSynthesizeOptions): void | Promise<void>;
  /** Stop speaking immediately. */
  cancel(): void | Promise<void>;
  /** Optional: voices offered in the widget's voice settings. Read once, when the page is ready. */
  getVoices?(): NativeSpeechVoice[] | Promise<NativeSpeechVoice[]>;
}

/**
 * Native speech providers for `<ChativaWebView speechBridge={...}>`. Each one
 * that is present replaces the WebView's own Web Speech provider (via
 * `SpeechRegistry.setRecognizer` / `setSynthesizer` inside the page). Which
 * slots are present is read once, at mount.
 */
export interface ChativaSpeechBridge {
  recognizer?: NativeSpeechRecognizer;
  synthesizer?: NativeSpeechSynthesizer;
}
