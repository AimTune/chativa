/**
 * Browser speech defaults. Importing this module (as `@chativa/ui` does)
 * registers them in `SpeechRegistry` — without replacing a provider the host
 * already set.
 */
import { SpeechRegistry } from "@chativa/core";
import { WebSpeechRecognizer } from "./WebSpeechRecognizer";
import { WebSpeechSynthesizer } from "./WebSpeechSynthesizer";
import { MediaAudioRecorder } from "./MediaAudioRecorder";

export { WebSpeechRecognizer } from "./WebSpeechRecognizer";
export { WebSpeechSynthesizer } from "./WebSpeechSynthesizer";
export { MediaAudioRecorder, RecorderError } from "./MediaAudioRecorder";

/** (Re-)register the browser defaults. Called on import; tests call it after `SpeechRegistry.clear()`. */
export function registerDefaultSpeechProviders(): void {
  SpeechRegistry.setDefaults({
    recognizer: new WebSpeechRecognizer(),
    synthesizer: new WebSpeechSynthesizer(),
    recorder: new MediaAudioRecorder(),
  });
}

registerDefaultSpeechProviders();
