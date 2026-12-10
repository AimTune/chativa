/**
 * Page-side half of the native speech bridge, inlined into the bootstrap page
 * by `buildBootstrapHtml` when `nativeSpeech` is set.
 *
 * Defines `installSpeechBridge(registry, post, opts)`: it registers an
 * `ISpeechRecognizer` and/or `ISpeechSynthesizer` in the widget's own
 * `SpeechRegistry` (`window.Chativa.SpeechRegistry`) that forward every call
 * to React Native as a `speech_*` bridge message, and returns
 * `{ handle(data) }` for the bootstrap's inbound listener to feed the native
 * replies back in (`handle` returns `true` when it consumed the message).
 *
 * Kept as a plain ES5 string — not a stringified TS function — because it runs
 * in the WebView, and Hermes doesn't retain function source for
 * `Function.prototype.toString()`.
 */
export const SPEECH_BRIDGE_SCRIPT = `
function installSpeechBridge(registry, post, opts) {
  var sid = 0;
  var lastSid = 0;
  var onResult = null;
  var onError = null;
  var onEnd = null;
  var pending = {};
  var lastSpeakId = 0;
  var voices = [];

  if (opts.recognizer) {
    registry.setRecognizer({
      name: "react-native",
      isSupported: function () { return true; },
      start: function (o) {
        if (sid) post({ type: "speech_recognition_abort", payload: { sessionId: sid } });
        sid = ++lastSid;
        post({ type: "speech_recognition_start", payload: { sessionId: sid, lang: o.lang, interim: o.interim !== false } });
      },
      stop: function () {
        if (sid) post({ type: "speech_recognition_stop", payload: { sessionId: sid } });
      },
      abort: function () {
        if (!sid) return;
        var s = sid;
        sid = 0;
        post({ type: "speech_recognition_abort", payload: { sessionId: s } });
      },
      onResult: function (cb) { onResult = cb; },
      onError: function (cb) { onError = cb; },
      onEnd: function (cb) { onEnd = cb; }
    });
  }

  if (opts.synthesizer) {
    registry.setSynthesizer({
      name: "react-native",
      isSupported: function () { return true; },
      speak: function (text, o) {
        if (!text || !String(text).trim()) return Promise.resolve();
        var id = ++lastSpeakId;
        return new Promise(function (resolve) {
          pending[id] = resolve;
          post({ type: "speech_synthesis_speak", payload: {
            id: id, text: String(text), lang: o.lang, voice: o.voice, rate: o.rate, pitch: o.pitch
          } });
        });
      },
      cancel: function () {
        post({ type: "speech_synthesis_cancel" });
        var ids = Object.keys(pending);
        for (var i = 0; i < ids.length; i++) {
          var done = pending[ids[i]];
          delete pending[ids[i]];
          done();
        }
      },
      getVoices: function () { return voices.slice(); }
    });
  }

  function handle(data) {
    var p = data.payload || {};
    switch (data.type) {
      case "speech_recognition_result":
        if (p.sessionId === sid && onResult) onResult({ text: String(p.text || ""), final: !!p.final });
        return true;
      case "speech_recognition_error":
        if (p.sessionId === sid && onError) onError({ reason: p.reason || "unknown", error: p.message });
        return true;
      case "speech_recognition_end":
        if (p.sessionId === sid) {
          sid = 0;
          if (onEnd) onEnd();
        }
        return true;
      case "speech_synthesis_done": {
        var done = pending[p.id];
        if (done) {
          delete pending[p.id];
          done();
        }
        return true;
      }
      case "speech_synthesis_voices":
        voices = p.voices || [];
        return true;
    }
    return false;
  }

  return { handle: handle };
}
`;
