import type {
  IAudioRecorder,
  ISpeechRecognizer,
  ISpeechSynthesizer,
} from "../../domain/ports/ISpeech";

let _recognizer: ISpeechRecognizer | null = null;
let _synthesizer: ISpeechSynthesizer | null = null;
let _recorder: IAudioRecorder | null = null;
/** Which slots hold a default (replaceable by `setDefaults`) rather than a host choice. */
const _isDefault = { recognizer: false, synthesizer: false, recorder: false };

export interface SpeechProviders {
  recognizer?: ISpeechRecognizer;
  synthesizer?: ISpeechSynthesizer;
  recorder?: IAudioRecorder;
}

/**
 * Holds the speech providers voice messages and voice mode use.
 *
 * `@chativa/ui` registers browser defaults (Web Speech API + MediaRecorder)
 * with `setDefaults`, which never replaces a provider the host set. Swap one
 * for a cloud service with `setRecognizer` / `setSynthesizer` / `setRecorder`.
 *
 * @example
 * ```ts
 * SpeechRegistry.setRecognizer(new WhisperRecognizer({ endpoint: "/stt" }));
 * ```
 */
export const SpeechRegistry = {
  setRecognizer(recognizer: ISpeechRecognizer | null): void {
    _recognizer = recognizer;
    _isDefault.recognizer = false;
  },
  setSynthesizer(synthesizer: ISpeechSynthesizer | null): void {
    _synthesizer = synthesizer;
    _isDefault.synthesizer = false;
  },
  setRecorder(recorder: IAudioRecorder | null): void {
    _recorder = recorder;
    _isDefault.recorder = false;
  },

  /** Fill empty slots (or slots holding an earlier default). Host-set providers win. */
  setDefaults(providers: SpeechProviders): void {
    if (providers.recognizer && (!_recognizer || _isDefault.recognizer)) {
      _recognizer = providers.recognizer;
      _isDefault.recognizer = true;
    }
    if (providers.synthesizer && (!_synthesizer || _isDefault.synthesizer)) {
      _synthesizer = providers.synthesizer;
      _isDefault.synthesizer = true;
    }
    if (providers.recorder && (!_recorder || _isDefault.recorder)) {
      _recorder = providers.recorder;
      _isDefault.recorder = true;
    }
  },

  getRecognizer(): ISpeechRecognizer | null {
    return _recognizer;
  },
  getSynthesizer(): ISpeechSynthesizer | null {
    return _synthesizer;
  },
  getRecorder(): IAudioRecorder | null {
    return _recorder;
  },

  /** A recognizer is registered and the platform supports it. */
  canRecognize(): boolean {
    return _recognizer?.isSupported() === true;
  },
  /** A synthesizer is registered and the platform supports it. */
  canSynthesize(): boolean {
    return _synthesizer?.isSupported() === true;
  },
  /** A recorder is registered and the platform supports it. */
  canRecord(): boolean {
    return _recorder?.isSupported() === true;
  },

  /** Remove every provider — for use in tests only. */
  clear(): void {
    _recognizer = null;
    _synthesizer = null;
    _recorder = null;
    _isDefault.recognizer = false;
    _isDefault.synthesizer = false;
    _isDefault.recorder = false;
  },
};
