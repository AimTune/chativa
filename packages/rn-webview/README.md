# @chativa/rn-webview

Embeds the existing Chativa web chat widget inside a `react-native-webview`,
bridged to native props/callbacks — instead of re-implementing the UI as
native RN views. Tracks [AimTune/chativa#6](https://github.com/AimTune/chativa/issues/6).

## Why WebView instead of native components

The package started out scoped as a from-scratch native re-implementation
(RN `View`/`FlatList`/`Pressable` + FlashList). That was reconsidered: a
WebView wrapper around the *already-shipping* `@chativa/ui` +
`@chativa/genui` widget gets full feature parity with the web build for
free — every message type, every GenUI component, every connector — with no
UI code to port or keep in sync. The tradeoff is WebView UX limits
(keyboard resize timing, scroll/momentum feel, animation smoothness), which
are the reason a **true native UI is tracked as a separate, conditional
follow-up per platform**:

- iOS: [AimTune/chativa#29](https://github.com/AimTune/chativa/issues/29)
- Android: [AimTune/chativa#30](https://github.com/AimTune/chativa/issues/30)

Both are explicitly scoped as "only build this if the WebView approach turns
out to be insufficient in a real app" — not committed work.

## How it works

`<ChativaWebView>` renders a `react-native-webview` pointed at a
self-contained HTML document built by `buildBootstrapHtml()`. That document:

1. Loads `@chativa/ui` (which bundles `@chativa/core` + `@chativa/genui`)
   and whichever connector script the `connector` prop asks for — each from
   that package's own CDN/global (IIFE) build, via jsdelivr by default
   (`https://cdn.jsdelivr.net/npm/<pkg>@latest/dist/...`).
   Override `cdnBaseUrl`/`versions` to pin exact versions or point at bundled
   local assets for offline use. **Requires `@chativa/ui` >= 0.10** — the
   bridge binds to `window.Chativa.EventBus`/`window.Chativa.chatStore` (the
   singletons *inside* the ui bundle, i.e. the exact instances `<chat-iva>`
   uses); older ui builds don't expose them and the bridge reports a loud
   `error` instead of silently observing a second, disconnected copy of core.
2. Constructs the connector (`new window.<Global>.<ClassName>(options)`) and
   assigns `window.chativaSettings` — the *same* global-config convention
   `@chativa/core`'s `applyGlobalSettings()` already reads on the web, just
   built dynamically instead of hand-written.
3. Forces `windowMode: "inline"` and calls `chatStore.getState().open()` so
   the widget fills the WebView immediately — there's no separate launcher
   button in this embedding (the RN screen presenting the WebView *is* the
   launcher).
4. Mounts `<chat-iva>` and bridges `@chativa/core`'s `EventBus` to
   `ReactNativeWebView.postMessage`, which `<ChativaWebView>` turns back into
   the same event props `@chativa/react`'s `<ChatIva>` exposes: `onMessage`,
   `onMessageSent`, `onConnect`, `onDisconnect`, `onSurveySubmit`,
   `onWidgetOpen`, `onWidgetClose` — plus GenUI observability:
   `onGenUIComponentsRegistered`, `onGenUIStreamStarted`,
   `onGenUIStreamCompleted`, `onToolCallUpdated`, and `onAuthError`.

Because the widget's JS (core + connector + UI) genuinely runs inside the
WebView's browser engine, **every existing `@chativa/connector-*` package
works completely unmodified** — `connector-websocket`, `-signalr`,
`-directline`, `-sse`, `-http`, `-mekik` all already have CDN builds (see
each package's `jsdelivr` field / `vite.config.cdn.ts`). A private connector
still works via `{ type: "custom", scriptUrl, globalName, className, options }`.

```tsx
import { ChativaWebView } from "@chativa/rn-webview";

<ChativaWebView
  connector={{ type: "dummy", options: { replyDelay: 500 } }}
  onMessage={(m) => console.log(m)}
  style={{ flex: 1 }}
/>;
```

Live commands after mount go through the bridge rather than a prop change
(changing `connector`/`theme` props doesn't re-render the HTML — that would
fully reload the WebView and reconnect):

```tsx
import { sendToChativaWebView } from "@chativa/rn-webview";

sendToChativaWebView(webViewRef, { type: "set_theme", payload: { colors: { primary: "#000" } } });
sendToChativaWebView(webViewRef, { type: "send_message", payload: { text: "Hello" } });
sendToChativaWebView(webViewRef, { type: "open_widget" });
sendToChativaWebView(webViewRef, { type: "close_widget" });
```

## Mekik connector + server-defined GenUI components

`connector: { type: "mekik", options }` connects the WebView-hosted widget
straight to a mekik server. Server-defined GenUI components — the
`genui_components` catalog frames (`{name, template, css, props, version}`)
— render inside the WebView exactly as on the web: the widget registers each
definition as a custom element and streamed `genui` chunks instantiate them.
RN observes the flow through the GenUI callbacks:

```tsx
<ChativaWebView
  connector={{
    type: "mekik",
    options: {
      url: "ws://192.168.1.10:8790/chat", // a device can't reach your machine's `localhost`
      resumeConversation: true,
      auth: { kind: "token", token: "my-api-key" },
    },
  }}
  onGenUIComponentsRegistered={({ components }) => console.log("catalog:", components)}
  onGenUIStreamStarted={({ streamId }) => console.log("stream started", streamId)}
  onGenUIStreamCompleted={({ streamId }) => console.log("stream done", streamId)}
  onAuthError={({ code, message }) => console.warn("auth rejected:", code, message)}
  style={{ flex: 1 }}
/>
```

`onGenUIComponentsRegistered` delivers **summaries only** (`name`/`version`/
`tag`) — the full template stays inside the WebView where it renders.
Component events (`component-event`/`mekik-event`/`data-event` buttons in a
rendered widget) round-trip to the server entirely inside the WebView; RN
doesn't need to participate.

**Auth is described, not passed.** `MekikConnectorOptions.auth` normally takes
a live `TokenAuth`/`CookieAuth` instance, but a class instance can't cross the
JSON bridge. The spec's `auth` field is a plain object rebuilt into the real
adapter inside the WebView:

- `auth: { kind: "token", token, transport?, queryParam?, maxRetries? }` →
  `new TokenAuth({...})`. Only a *string* token — a token-minting function
  can't be serialized (use `@chativa/react` or a `custom` connector script if
  you need one).
- `auth: { kind: "cookie" }` → `new CookieAuth()`. The `refresh` callback is
  likewise unsupported over the bridge.
- `onAuthError` can't be passed either; the bootstrap wires it and surfaces
  rejections as the `onAuthError` prop.

## Voice: microphone, voice messages, voice mode

The widget's voice features (voice messages, dictation, hands-free voice
mode, read-aloud — see `VoiceConfig` in `@chativa/core`) run inside the
WebView like everything else, but the microphone needs native setup first,
so they are **opt-in** here:

```tsx
import { ChativaWebView, requestMicrophonePermission } from "@chativa/rn-webview";

<ChativaWebView
  connector={{ type: "websocket", options: { url: "wss://bot.example.com" } }}
  voice                      // WebView may open the microphone and play audio
  requestMicrophoneOnLoad    // Android: ask for RECORD_AUDIO as soon as the page is ready
  onMicrophonePermission={(granted) => console.log("mic:", granted)}
  style={{ flex: 1 }}
/>;

// Or ask yourself, e.g. from an onboarding screen (no-op on iOS, resolves true):
const granted = await requestMicrophonePermission({
  title: "Microphone",
  message: "Lets you send voice messages to the assistant.",
  buttonPositive: "OK",
});
```

What `voice` does:

- **`voice` (default `false`)** sets `mediaCapturePermissionGrantType="grant"`
  (iOS 15+: no extra WKWebView prompt per page load — the OS microphone
  permission still applies), `allowsInlineMediaPlayback` and
  `mediaPlaybackRequiresUserAction={false}` (spoken replies start without a
  tap).
- **Without `voice`** the page's theme switches the microphone features off
  (`voice.messages`, and `voice.mode` / `voice.dictation` unless a native
  recognizer is bridged), so the page never opens the WebView's microphone —
  on iOS an app without `NSMicrophoneUsageDescription` is terminated when it
  does. Read-aloud needs no microphone and is left alone. Theme switches can
  only turn a voice feature off; each one still also needs connector support.
- `voice`, `requestMicrophoneOnLoad` and which `speechBridge` slots exist are
  read at mount, like the rest of the bootstrap config.

### Native setup

**Android** — `android/app/src/main/AndroidManifest.xml`:

```xml
<uses-permission android:name="android.permission.RECORD_AUDIO" />
<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
```

`RECORD_AUDIO` is a runtime permission: `requestMicrophonePermission()` (or
`requestMicrophoneOnLoad`) asks for it; `react-native-webview` grants the
page's `getUserMedia` request only once the app holds it.

**iOS** — `Info.plist`:

```xml
<key>NSMicrophoneUsageDescription</key>
<string>Lets you send voice messages and talk to the assistant.</string>
<key>NSSpeechRecognitionUsageDescription</key>
<string>Turns what you say into text for the assistant.</string>
```

**Expo** — the same through `app.json` (then rebuild the dev client / run
prebuild):

```json
{
  "expo": {
    "ios": {
      "infoPlist": {
        "NSMicrophoneUsageDescription": "Lets you send voice messages and talk to the assistant.",
        "NSSpeechRecognitionUsageDescription": "Turns what you say into text for the assistant."
      }
    },
    "android": { "permissions": ["RECORD_AUDIO", "MODIFY_AUDIO_SETTINGS"] }
  }
}
```

### Platform support

| Feature | iOS (WKWebView) | Android (System WebView) |
|---|---|---|
| Voice messages (`MediaRecorder`) | yes, with `voice` | yes, with `voice` |
| Dictation / voice mode (speech recognition) | WebKit's `webkitSpeechRecognition` where available, or a native `speechBridge.recognizer` | **only with a native `speechBridge.recognizer`** — Android System WebView has no Web Speech recognition API |
| Read-aloud / spoken replies (speech synthesis) | `speechSynthesis`, or a native `speechBridge.synthesizer` | needs a native `speechBridge.synthesizer` where the WebView has no `speechSynthesis` |

Without a provider the widget hides the feature on its own (its availability
checks ask `SpeechRegistry.canRecognize()` / `canSynthesize()`), so nothing
breaks — the buttons just don't appear.

### Native speech bridge

`speechBridge` lets the app supply speech recognition and/or synthesis from
native modules (e.g. `@react-native-voice/voice`, `expo-speech-recognition`,
`expo-speech` — this package depends on none of them). For each slot present,
the bootstrap page registers a provider in the widget's own
`window.Chativa.SpeechRegistry` (`setRecognizer` / `setSynthesizer`, replacing
the Web Speech defaults) that forwards every call to RN over the bridge:

```tsx
import Voice from "@react-native-voice/voice";
import * as Speech from "expo-speech";
import type { ChativaSpeechBridge } from "@chativa/rn-webview";

const speechBridge: ChativaSpeechBridge = {
  recognizer: {
    start({ lang, interim }, sink) {
      Voice.onSpeechPartialResults = (e) => interim && sink.result({ text: e.value?.[0] ?? "", final: false });
      Voice.onSpeechResults = (e) => sink.result({ text: e.value?.[0] ?? "", final: true });
      Voice.onSpeechError = (e) => sink.error({ reason: "unknown", message: e.error?.message });
      Voice.onSpeechEnd = () => sink.end();
      return Voice.start(lang);
    },
    stop: () => Voice.stop(),       // deliver what was heard as final, then sink.end()
    abort: () => Voice.cancel(),    // discard the utterance
  },
  synthesizer: {
    speak: (text, { lang, rate, pitch }) =>
      new Promise<void>((resolve) =>
        Speech.speak(text, { language: lang, rate, pitch, onDone: resolve, onStopped: resolve, onError: () => resolve() }),
      ),
    cancel: () => Speech.stop(),
    getVoices: async () =>
      (await Speech.getAvailableVoicesAsync()).map((v) => ({ name: v.identifier, lang: v.language })),
  },
};

<ChativaWebView connector={...} speechBridge={speechBridge} style={{ flex: 1 }} />;
```

Contract:

- **Recognizer** — `start(options, sink)` opens one session; report through
  `sink.result({ text, final })`, `sink.error({ reason, message? })` and
  finally `sink.end()` (after a final result, an error, `stop()` or
  `abort()`). Calls after `end()` are ignored, and results of a session the
  widget aborted or replaced are dropped. A throwing / rejecting `start` is
  reported as an `"unknown"` error followed by `end`. `reason` is one of
  `"not-allowed" | "no-speech" | "network" | "unsupported" | "aborted" | "unknown"`.
- **Synthesizer** — `speak(text, { lang, voice?, rate?, pitch? })` resolves
  when the text has been spoken or cancelled (a rejection counts as done);
  `cancel()` stops speech and the widget settles every pending `speak`.
  `getVoices()` is read once when the page is ready and feeds the voice-mode
  settings.
- The bridge object may change between renders (the latest is used); which
  slots exist is fixed at mount.
- A native recognizer uses the native microphone, not the WebView's: voice
  mode and dictation work through it even without `voice`. The app is
  responsible for the permission its speech module needs (on iOS,
  `NSSpeechRecognitionUsageDescription` + `NSMicrophoneUsageDescription`).
- Requires an `@chativa/ui` build with voice support (`window.Chativa.SpeechRegistry`);
  with an older build `onError` reports it and the widget keeps its defaults.

## Bridge message reference

Outbound (WebView → RN), delivered as the matching callback prop:

| message | payload | prop |
|---|---|---|
| `ready` | — | `onReady` |
| `message_received` | `IncomingMessage` | `onMessage` |
| `message_sent` | `OutgoingMessage` | `onMessageSent` |
| `connector_status_changed` | `{status}` | `onConnect` / `onDisconnect` |
| `survey_submitted` | `SurveyPayload` | `onSurveySubmit` |
| `widget_opened` / `widget_closed` | — | `onWidgetOpen` / `onWidgetClose` |
| `genui_components_registered` | `{components: [{name, version?, tag?}]}` | `onGenUIComponentsRegistered` |
| `genui_stream_started` / `genui_stream_completed` | `{streamId}` | `onGenUIStreamStarted` / `onGenUIStreamCompleted` |
| `tool_call_updated` | `ToolCall` | `onToolCallUpdated` |
| `auth_error` | `{code, message}` | `onAuthError` |
| `error` | `{message}` | `onError` |
| `speech_recognition_start` | `{sessionId, lang, interim}` | `speechBridge.recognizer.start` |
| `speech_recognition_stop` / `speech_recognition_abort` | `{sessionId}` | `speechBridge.recognizer.stop` / `.abort` |
| `speech_synthesis_speak` | `{id, text, lang, voice?, rate?, pitch?}` | `speechBridge.synthesizer.speak` |
| `speech_synthesis_cancel` | — | `speechBridge.synthesizer.cancel` |

Inbound (RN → WebView), via `sendToChativaWebView(ref, msg)`:

| message | payload | effect |
|---|---|---|
| `set_theme` | `DeepPartial<ThemeConfig>` | live theme update |
| `send_message` | `{text, markdown?}` | sends a user message (same path as typing it) |
| `open_widget` / `close_widget` | — | `chatStore.open()` / `.close()` |

The speech replies — `speech_recognition_result` `{sessionId, text, final}`,
`speech_recognition_error` `{sessionId, reason, message?}`,
`speech_recognition_end` `{sessionId}`, `speech_synthesis_done` `{id}` and
`speech_synthesis_voices` `{voices}` — are sent by `<ChativaWebView>` itself
from the `speechBridge` sink; apps don't send them by hand.

## Building

`pnpm build` runs `react-native-builder-bob` (`module` + `commonjs` +
`typescript` targets). Unlike `@chativa/ui`/`@chativa/genui` — which alias
`@chativa/core` to its *source* in `tsconfig.json` so their vite +
`vite-plugin-dts` build can roll everything into one bundled `.d.ts` — this
package resolves `@chativa/core` through its normal **built** `dist/index.d.ts`
(plain `node_modules` resolution). Bob's `typescript` target is a bare `tsc`
declaration emit with no rollup step, and aliasing to source there made `tsc`
mirror `@chativa/core`'s entire source tree into this package's own
`lib/typescript` output instead of a clean `src/index.d.ts`. Practical effect:
**run `pnpm --filter @chativa/core build` at least once before this
package's `typecheck`/`build` will see local `@chativa/core` changes** — in
the release pipeline this is a non-issue since `pnpm -r build` already
builds packages in dependency order.

## Known gaps

- **File/image upload isn't bridged yet.** A plain HTML `<input type="file">`
  inside a WebView is a poor mobile experience; the intent is for the web
  side to ask RN to open `react-native-image-picker` (or the Expo
  equivalent) and inject the result back over the bridge, but that round
  trip isn't implemented — `sendFile` in the embedded widget currently only
  works with whatever the WebView's own file input gives it.
- **`i18n` per-language overrides** — only the flat format (applied to every
  language) is wired through `buildBootstrapHtml`, matching
  `@chativa/react`'s `ChativaProvider` scope decision, not the full
  per-language `ChativaSettings.i18n` shape.
- **No offline/bundled-asset story yet** — `cdnBaseUrl` accepts a local
  `file://` base in principle, but nothing here packages `dist/*.global.js`
  files as RN assets; today this requires the device to have network access
  to jsdelivr (or an override URL).
- **No RN-originated GenUI component events** — a rendered widget's buttons
  round-trip inside the WebView, but native code can't synthesize a
  component event (there's no `msgId` on the RN side to target). Part of the
  native-renderer follow-up (#29/#30) along with bridging full
  `GenUIComponentDefinition` payloads for true native rendering.

## `DOM` leaks in `@chativa/core`

No longer a blocker for *this* package specifically — `@chativa/core` runs
*inside* the WebView's real browser engine here, where `window`/`File`/
`HTMLElement` genuinely exist. It would still matter for the native-fallback
issues (#29/#30) if those end up running any core logic directly in RN's own
JS runtime (Hermes) rather than only using `@chativa/core` for types on that
side too.
