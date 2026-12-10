import type { SpeechBridgeInMessage, SpeechBridgeOutMessage } from "../bridge/types";
import type { ChativaSpeechBridge, NativeSpeechRecognitionSink } from "./types";

type Send = (message: SpeechBridgeInMessage) => void;

/** Run a sync-or-async provider call, turning a synchronous throw into a rejection. */
function attempt<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return Promise.resolve(fn());
  } catch (error) {
    return Promise.reject(error);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const ignore = () => {};

/**
 * React Native half of the native speech bridge: carries out a `speech_*`
 * request from the page-side providers on the app's `ChativaSpeechBridge`
 * and reports back through `send`.
 *
 * A request for a provider the bridge doesn't have (e.g. the prop changed
 * after mount) settles immediately — recognition with an `"unsupported"`
 * error, synthesis as done — so the widget never waits forever.
 */
export function handleSpeechMessage(
  message: SpeechBridgeOutMessage,
  bridge: ChativaSpeechBridge | undefined,
  send: Send,
): void {
  switch (message.type) {
    case "speech_recognition_start": {
      const { sessionId, lang, interim } = message.payload;
      let ended = false;
      const sink: NativeSpeechRecognitionSink = {
        result(result) {
          if (!ended)
            send({ type: "speech_recognition_result", payload: { sessionId, text: result.text, final: result.final } });
        },
        error(error) {
          if (ended) return;
          const payload: Extract<SpeechBridgeInMessage, { type: "speech_recognition_error" }>["payload"] = {
            sessionId,
            reason: error.reason,
          };
          if (error.message !== undefined) payload.message = error.message;
          send({ type: "speech_recognition_error", payload });
        },
        end() {
          if (ended) return;
          ended = true;
          send({ type: "speech_recognition_end", payload: { sessionId } });
        },
      };
      const recognizer = bridge?.recognizer;
      if (!recognizer) {
        sink.error({ reason: "unsupported" });
        sink.end();
        return;
      }
      attempt(() => recognizer.start({ lang, interim }, sink)).catch((error: unknown) => {
        sink.error({ reason: "unknown", message: errorMessage(error) });
        sink.end();
      });
      return;
    }
    case "speech_recognition_stop": {
      const recognizer = bridge?.recognizer;
      if (recognizer) attempt(() => recognizer.stop()).catch(ignore);
      return;
    }
    case "speech_recognition_abort": {
      const recognizer = bridge?.recognizer;
      if (recognizer) attempt(() => recognizer.abort()).catch(ignore);
      return;
    }
    case "speech_synthesis_speak": {
      const { id, text, ...options } = message.payload;
      const done = () => send({ type: "speech_synthesis_done", payload: { id } });
      const synthesizer = bridge?.synthesizer;
      if (!synthesizer) {
        done();
        return;
      }
      attempt(() => synthesizer.speak(text, options)).then(done, done);
      return;
    }
    case "speech_synthesis_cancel": {
      const synthesizer = bridge?.synthesizer;
      if (synthesizer) attempt(() => synthesizer.cancel()).catch(ignore);
      return;
    }
  }
}

/** Send the native synthesizer's voices (if it lists any) into the page. */
export function provideSpeechVoices(bridge: ChativaSpeechBridge | undefined, send: Send): void {
  const synthesizer = bridge?.synthesizer;
  if (!synthesizer?.getVoices) return;
  const getVoices = synthesizer.getVoices.bind(synthesizer);
  attempt(getVoices).then((voices) => {
    if (Array.isArray(voices)) send({ type: "speech_synthesis_voices", payload: { voices } });
  }, ignore);
}
