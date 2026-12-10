---
sidebar_position: 4
title: React Native
description: Embed the Chativa widget in a React Native app with @chativa/rn-webview — a WebView bridge with full web feature parity, mekik support and GenUI observability.
---

# React Native

`@chativa/rn-webview` embeds the existing web widget (`@chativa/ui` + `@chativa/genui`) inside a [`react-native-webview`](https://github.com/react-native-webview/react-native-webview), bridged to native props and callbacks. Because the widget's JavaScript genuinely runs inside the WebView's browser engine, you get **full feature parity with the web build** — every message type, every GenUI component, and **every existing `@chativa/connector-*` package works completely unmodified**.

> A from-scratch native RN UI is tracked separately per platform ([#29](https://github.com/AimTune/chativa/issues/29) iOS, [#30](https://github.com/AimTune/chativa/issues/30) Android) as a conditional follow-up — only if the WebView approach doesn't meet the UX bar in practice.

## Install

```bash
pnpm add @chativa/rn-webview react-native-webview
```

Peer dependencies: `react >= 18.2`, `react-native >= 0.74`, `react-native-webview >= 13`. The widget scripts themselves are loaded from a CDN inside the WebView (jsdelivr by default) — see [CDN and versions](#cdn-and-versions). The loaded `@chativa/ui` build must be **>= 0.10**: the bridge binds `window.Chativa.EventBus` / `window.Chativa.chatStore` (the singletons inside the ui bundle), and older builds don't expose them — the bridge then reports a loud `onError` instead of silently observing a disconnected copy of core.

## Quick start

```tsx
import { ChativaWebView } from "@chativa/rn-webview";

<ChativaWebView
  connector={{ type: "dummy", options: { replyDelay: 500 } }}
  theme={{ colors: { primary: "#4f46e5" } }}
  onMessage={(m) => console.log(m)}
  style={{ flex: 1 }}
/>;
```

The widget always renders in `inline` window mode and opens immediately — there is no launcher button in this embedding; the RN screen presenting the WebView *is* the launcher.

## Connector spec

A live `IConnector` instance can't cross the native/web bridge, so the `connector` prop *describes* which connector to construct inside the WebView (`ChativaConnectorSpec`). `options` must be JSON-serializable.

Built-in types (loaded from each connector package's CDN build): `dummy`, `websocket`, `signalr`, `directline`, `http`, `sse`, `mekik`.

A private connector works via `type: "custom"`:

```tsx
<ChativaWebView
  connector={{
    type: "custom",
    scriptUrl: "https://cdn.example.com/my-connector.global.js",
    globalName: "MyConnector",       // window.<globalName> the script assigns itself to
    className: "MyConnector",        // exported class to instantiate from that global
    options: { url: "wss://bot.example.com" },
  }}
/>
```

## Mekik and server-defined GenUI

`connector: { type: "mekik", options }` connects the WebView-hosted widget straight to a [mekik](./connectors/mekik.md) server. [Server-defined GenUI components](./genui/custom-component.md#3-let-the-backend-define-the-component-mekik) render inside the WebView exactly as on the web; React Native observes the flow through the GenUI callbacks:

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

- `onGenUIComponentsRegistered` delivers **summaries only** (`{ name, version?, tag? }`) — the full template stays inside the WebView where it renders.
- Component events (`component-event` / `mekik-event` / `data-event` buttons in a rendered widget) round-trip to the server entirely inside the WebView; RN doesn't need to participate.

**Auth is described, not passed.** [`MekikConnectorOptions.auth`](./connectors/mekik.md#authentication) normally takes a live `TokenAuth` / `CookieAuth` instance, but a class instance can't cross the JSON bridge. The spec's `auth` field (`MekikAuthSpec`) is a plain object rebuilt into the real adapter inside the WebView:

| Spec | Rebuilt as | Notes |
|---|---|---|
| `{ kind: "token", token, transport?, queryParam?, maxRetries? }` | `new TokenAuth({...})` | Only a *string* token — a token-minting function can't be serialized. |
| `{ kind: "cookie" }` | `new CookieAuth()` | The `refresh` callback is likewise unsupported over the bridge. |

`onAuthError` can't be passed inside `options` either; the bootstrap wires it and surfaces rejections as the `onAuthError` prop. Apps that need function credentials should host the widget with `@chativa/react` or supply a `custom` connector script that builds its own provider.

## Props

| Prop | Description |
|---|---|
| `connector` | `ChativaConnectorSpec` — required, see above. |
| `theme` | `DeepPartial<ThemeConfig>` applied on load. |
| `locale`, `i18n` | Same shape as `ChativaSettings` (flat `i18n` overrides only). |
| `cdnBaseUrl` | Base URL scripts are resolved against. Default: jsdelivr `@latest` per package. |
| `versions` | Pin exact versions per package (`{ ui?, dummy?, websocket?, ... }`) instead of `@latest`. |
| `style` | `StyleProp<ViewStyle>` for the underlying WebView. |
| `voice` | Default `false`. Lets the WebView use the microphone and start audio without a tap. Without it the page switches the microphone features off. See [Voice](#voice). |
| `requestMicrophoneOnLoad` | With `voice`, ask for Android's `RECORD_AUDIO` permission as soon as the page is ready. No-op on iOS. |
| `speechBridge` | `ChativaSpeechBridge`: native speech recognition and/or synthesis that replaces the WebView's Web Speech providers. |

Callback props (each is the bridge event it maps to — see the [bridge reference](#bridge-message-reference)): `onReady`, `onMessage`, `onMessageSent`, `onConnect`, `onDisconnect`, `onSurveySubmit`, `onWidgetOpen`, `onWidgetClose`, `onGenUIComponentsRegistered`, `onGenUIStreamStarted`, `onGenUIStreamCompleted`, `onToolCallUpdated`, `onAuthError`, `onError`, plus `onMicrophonePermission(granted)` with the result of `requestMicrophoneOnLoad`.

## Voice

The widget's [voice features](./voice.md) (voice messages, dictation, voice mode, read aloud) run inside the WebView, but the microphone needs native setup first, so they are **opt-in**:

```tsx
import { ChativaWebView, requestMicrophonePermission } from "@chativa/rn-webview";

<ChativaWebView
  connector={{ type: "websocket", options: { url: "wss://bot.example.com" } }}
  voice                      // the WebView may open the microphone and play audio
  requestMicrophoneOnLoad    // Android: ask for RECORD_AUDIO as soon as the page is ready
  onMicrophonePermission={(granted) => console.log("mic:", granted)}
  style={{ flex: 1 }}
/>;

// Or ask yourself, e.g. from an onboarding screen (resolves true on iOS without asking):
const granted = await requestMicrophonePermission({
  title: "Microphone",
  message: "Lets you send voice messages to the assistant.",
  buttonPositive: "OK",
});
```

- **`voice` (default `false`)** sets `mediaCapturePermissionGrantType="grant"` (iOS 15+: no extra WKWebView prompt on each page load; the OS microphone permission still applies), `allowsInlineMediaPlayback` and `mediaPlaybackRequiresUserAction={false}`, so spoken replies start without a tap.
- **Without `voice`** the page's theme switches the microphone features off (`voice.messages`, and `voice.mode` / `voice.dictation` unless a native recognizer is bridged), so the page never opens the WebView's microphone. On iOS an app without `NSMicrophoneUsageDescription` is terminated when it does. Read aloud needs no microphone and is left alone. As everywhere, each feature also needs connector support.
- `voice`, `requestMicrophoneOnLoad` and which `speechBridge` slots exist are read at mount, like the rest of the bootstrap config.

### Native setup

**Android**: `android/app/src/main/AndroidManifest.xml`:

```xml
<uses-permission android:name="android.permission.RECORD_AUDIO" />
<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
```

`RECORD_AUDIO` is a runtime permission: `requestMicrophonePermission()` (or `requestMicrophoneOnLoad`) asks for it, and `react-native-webview` grants the page's `getUserMedia` request only once the app holds it.

**iOS**: `Info.plist`:

```xml
<key>NSMicrophoneUsageDescription</key>
<string>Lets you send voice messages and talk to the assistant.</string>
<key>NSSpeechRecognitionUsageDescription</key>
<string>Turns what you say into text for the assistant.</string>
```

**Expo**: the same through `app.json`, then rebuild the dev client or run prebuild:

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
| Voice messages (`MediaRecorder`) | Yes, with `voice` | Yes, with `voice` |
| Dictation and voice mode (speech recognition) | WebKit's `webkitSpeechRecognition` where available, or a native `speechBridge.recognizer` | Only with a native `speechBridge.recognizer`: Android's System WebView does not provide the Web Speech recognition API |
| Read aloud and spoken replies (speech synthesis) | `speechSynthesis`, or a native `speechBridge.synthesizer` | A native `speechBridge.synthesizer` where the WebView has no `speechSynthesis` |

The Android column reflects the WebView's API surface; it has not been checked on every device and WebView version. Where no provider is available, the widget hides the feature on its own (it checks `SpeechRegistry.canRecognize()` / `canSynthesize()`), so nothing breaks: the buttons just don't appear.

### Native speech bridge

`speechBridge` lets the app supply speech recognition and/or synthesis from native modules (for example `@react-native-voice/voice`, `expo-speech-recognition` or `expo-speech`; this package depends on none of them). For each slot you provide, the page registers a provider in the widget's `SpeechRegistry` that forwards every call to React Native over the bridge:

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

- **Recognizer.** `start(options, sink)` opens one session. Report through `sink.result({ text, final })`, `sink.error({ reason, message? })` and finally `sink.end()` (after a final result, an error, `stop()` or `abort()`). Calls after `end()` are ignored, and results of a session the widget aborted or replaced are dropped. A `start` that throws or rejects is reported as an `"unknown"` error followed by `end`. `reason` is one of `"not-allowed" | "no-speech" | "network" | "unsupported" | "aborted" | "unknown"`.
- **Synthesizer.** `speak(text, { lang, voice?, rate?, pitch? })` resolves when the text has been spoken or cancelled (a rejection counts as done). `cancel()` stops speech, and the widget settles every pending `speak`. `getVoices()` is read once when the page is ready and feeds the voice picker in the voice-mode settings.
- The bridge object may change between renders (the latest is used), but which slots exist is fixed at mount.
- A native recognizer uses the native microphone, not the WebView's, so voice mode and dictation work through it even without `voice`. The app is responsible for the permission its speech module needs (on iOS, `NSSpeechRecognitionUsageDescription` and `NSMicrophoneUsageDescription`).
- It needs an `@chativa/ui` build with voice support (`window.Chativa.SpeechRegistry`). With an older build, `onError` reports it and the widget keeps its defaults.

## Live commands after mount

Changing `connector` / `theme` props does **not** re-render the HTML — that would fully reload the WebView and reconnect. Live updates go through the bridge instead, via `sendToChativaWebView(ref, msg)`:

```tsx
import { useRef } from "react";
import type WebView from "react-native-webview";
import { ChativaWebView, sendToChativaWebView } from "@chativa/rn-webview";

const webViewRef = useRef<WebView>(null);

sendToChativaWebView(webViewRef, { type: "set_theme", payload: { colors: { primary: "#000" } } });
sendToChativaWebView(webViewRef, { type: "send_message", payload: { text: "Hello" } });
sendToChativaWebView(webViewRef, { type: "open_widget" });
sendToChativaWebView(webViewRef, { type: "close_widget" });
```

## Bridge message reference

Outbound (WebView → RN), delivered as the matching callback prop:

| message | payload | prop |
|---|---|---|
| `ready` | — | `onReady` |
| `message_received` | `IncomingMessage` | `onMessage` |
| `message_sent` | `OutgoingMessage` | `onMessageSent` |
| `connector_status_changed` | `{ status }` | `onConnect` / `onDisconnect` |
| `survey_submitted` | `SurveyPayload` | `onSurveySubmit` |
| `widget_opened` / `widget_closed` | — | `onWidgetOpen` / `onWidgetClose` |
| `genui_components_registered` | `{ components: [{ name, version?, tag? }] }` | `onGenUIComponentsRegistered` |
| `genui_stream_started` / `genui_stream_completed` | `{ streamId }` | `onGenUIStreamStarted` / `onGenUIStreamCompleted` |
| `tool_call_updated` | `ToolCall` | `onToolCallUpdated` |
| `auth_error` | `{ code, message }` | `onAuthError` |
| `error` | `{ message }` | `onError` |
| `speech_recognition_start` | `{ sessionId, lang, interim }` | `speechBridge.recognizer.start` |
| `speech_recognition_stop` / `speech_recognition_abort` | `{ sessionId }` | `speechBridge.recognizer.stop` / `.abort` |
| `speech_synthesis_speak` | `{ id, text, lang, voice?, rate?, pitch? }` | `speechBridge.synthesizer.speak` |
| `speech_synthesis_cancel` | — | `speechBridge.synthesizer.cancel` |

Inbound (RN → WebView), via `sendToChativaWebView(ref, msg)`:

| message | payload | effect |
|---|---|---|
| `set_theme` | `DeepPartial<ThemeConfig>` | Live theme update. |
| `send_message` | `{ text, markdown? }` | Sends a user message (same path as typing it). |
| `open_widget` / `close_widget` | — | `chatStore.open()` / `.close()`. |

The speech replies (`speech_recognition_result` `{ sessionId, text, final }`, `speech_recognition_error` `{ sessionId, reason, message? }`, `speech_recognition_end` `{ sessionId }`, `speech_synthesis_done` `{ id }` and `speech_synthesis_voices` `{ voices }`) are sent by `<ChativaWebView>` itself from the `speechBridge` sink. Apps don't send them by hand.

## CDN and versions

The bootstrap page (built by the exported `buildBootstrapHtml()`) loads `@chativa/ui` and the requested connector from each package's CDN/global (IIFE) build — `https://cdn.jsdelivr.net/npm/<pkg>@latest/dist/...` by default. Override `cdnBaseUrl` and/or `versions` to pin exact versions or point at bundled local assets for offline use.

## Known gaps

- **File/image upload isn't bridged yet** — `sendFile` in the embedded widget only works with whatever the WebView's own file input gives it.
- **`i18n` per-language overrides** — only the flat format (applied to every language) is wired through, matching `@chativa/react`'s scope decision.
- **No offline/bundled-asset story yet** — the device needs network access to jsdelivr (or an override URL).
- **No RN-originated GenUI component events** — a rendered widget's buttons round-trip inside the WebView, but native code can't synthesize a component event.

## Example app

[`examples/rn-webview-expo`](https://github.com/AimTune/chativa/tree/main/examples/rn-webview-expo) is a runnable Expo app with a dummy/mekik connector toggle, GenUI event logging and bridge command buttons.
