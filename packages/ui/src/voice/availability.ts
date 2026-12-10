import { chatStore, SpeechRegistry } from "@chativa/core";

/**
 * The microphone (voice message) button shows when the connector supports
 * `sendAudio`, the backend has not denied it, `theme.voice.messages` is not
 * `false`, and the browser can record.
 */
export function canShowVoiceMessages(): boolean {
  const { theme, voiceSupport } = chatStore.getState();
  return (
    theme.voice?.messages !== false &&
    voiceSupport.message === "supported" &&
    SpeechRegistry.canRecord()
  );
}

/**
 * The dictation (speech-to-text) button shows when the connector opted in
 * (`onCapabilities` announced `dictation: true`), `theme.voice.dictation` is
 * not `false`, and the browser can recognise speech.
 */
export function canShowDictation(): boolean {
  const { theme, voiceSupport } = chatStore.getState();
  return (
    theme.voice?.dictation !== false &&
    voiceSupport.dictation === "supported" &&
    SpeechRegistry.canRecognize()
  );
}

/**
 * The voice-mode button shows when the connector supports voice mode, the
 * backend has not denied it, `theme.voice.mode` is not `false`, and the
 * browser can recognise speech.
 */
export function canShowVoiceMode(): boolean {
  const { theme, voiceSupport } = chatStore.getState();
  return (
    theme.voice?.mode !== false &&
    voiceSupport.mode === "supported" &&
    SpeechRegistry.canRecognize()
  );
}
