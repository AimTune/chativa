import * as React from "react";
import RNWebView, { type WebViewMessageEvent, type WebViewProps } from "react-native-webview";
import type { StyleProp, ViewStyle } from "react-native";
import type {
  ConnectorStatus,
  DeepPartial,
  IncomingMessage,
  OutgoingMessage,
  SurveyPayload,
  ThemeConfig,
  ToolCall,
} from "@chativa/core";
import { buildBootstrapHtml, type BuildBootstrapHtmlOptions } from "./bridge/bootstrapHtml";
import { sendToChativaWebView } from "./bridge/postMessage";
import type {
  BridgeOutMessage,
  ChativaConnectorSpec,
  GenUIComponentSummary,
  SpeechBridgeInMessage,
} from "./bridge/types";
import { requestMicrophonePermission } from "./permissions";
import { handleSpeechMessage, provideSpeechVoices } from "./speech/handleSpeechMessage";
import type { ChativaSpeechBridge } from "./speech/types";

// `react-native-webview`'s default export is `class WebView<P = undefined>
// extends Component<WebViewProps & P>` — used bare (no type argument),
// `P` defaults to `undefined` and `WebViewProps & undefined` collapses to
// `never`, rejecting every prop. Re-typing as a plain component sidesteps
// that generic-default quirk.
const WebView = RNWebView as unknown as React.ComponentType<WebViewProps & React.RefAttributes<RNWebView>>;

export interface ChativaWebViewProps {
  /** Describes which connector to construct inside the WebView — see `ChativaConnectorSpec`. */
  connector: ChativaConnectorSpec;
  theme?: DeepPartial<ThemeConfig>;
  locale?: string;
  i18n?: Record<string, unknown>;
  /** Base URL scripts are resolved against. Default: jsdelivr's `@latest` tag for each package. */
  cdnBaseUrl?: string;
  /** Pin exact versions per package instead of `@latest`. */
  versions?: BuildBootstrapHtmlOptions["versions"];
  style?: StyleProp<ViewStyle>;

  /**
   * Enable the widget's microphone features (voice messages, and voice mode /
   * dictation through the WebView's own speech recognition). Sets the WebView
   * props microphone capture and audio playback need
   * (`mediaCapturePermissionGrantType="grant"`, `allowsInlineMediaPlayback`,
   * `mediaPlaybackRequiresUserAction={false}`). Requires the native setup in
   * the README (Android `RECORD_AUDIO`, iOS `NSMicrophoneUsageDescription`).
   * Default `false`: the microphone features are switched off in the theme so
   * the page never opens the microphone — except voice mode / dictation backed
   * by a native `speechBridge.recognizer`, which doesn't use the WebView's mic.
   * Read at mount.
   */
  voice?: boolean;
  /**
   * With `voice`, ask for the Android `RECORD_AUDIO` runtime permission as soon
   * as the page is ready instead of on the first microphone tap. No-op on iOS.
   * Default `false`.
   */
  requestMicrophoneOnLoad?: boolean;
  /** Result of the `requestMicrophoneOnLoad` request. */
  onMicrophonePermission?: (granted: boolean) => void;
  /**
   * Native speech recognition and/or synthesis (e.g. wrapping
   * `@react-native-voice/voice` / `expo-speech`) that replaces the WebView's
   * Web Speech providers — needed for voice mode and dictation on Android,
   * whose System WebView has no `SpeechRecognition`. Which providers are
   * present is read at mount; the objects themselves may change later.
   */
  speechBridge?: ChativaSpeechBridge;

  /** The bootstrap page finished loading and the bridge is wired up. */
  onReady?: () => void;
  /** A bot/connector message was delivered. */
  onMessage?: (message: IncomingMessage) => void;
  /** The user sent a message. */
  onMessageSent?: (message: OutgoingMessage) => void;
  /** The connector transitioned to `"connected"`. */
  onConnect?: () => void;
  /** The connector transitioned to `"disconnected"` or `"error"`. */
  onDisconnect?: (payload: { status: ConnectorStatus }) => void;
  /** The end-of-conversation survey was submitted. */
  onSurveySubmit?: (payload: SurveyPayload) => void;
  /** The chat panel opened. Fires once immediately — the embedded widget has no launcher and opens on load. */
  onWidgetOpen?: () => void;
  onWidgetClose?: () => void;
  /**
   * The server announced GenUI component definitions and the widget registered
   * them as custom elements. Summaries only (name/version/tag) — the full
   * template renders inside the WebView.
   */
  onGenUIComponentsRegistered?: (payload: { components: GenUIComponentSummary[] }) => void;
  /** A GenUI stream started (first chunk received). */
  onGenUIStreamStarted?: (payload: { streamId: string }) => void;
  /** A GenUI stream completed. */
  onGenUIStreamCompleted?: (payload: { streamId: string }) => void;
  /** A connector tool call started or changed state (upsert by `id`). */
  onToolCallUpdated?: (toolCall: ToolCall) => void;
  /** The server rejected the connection (mekik connector's `onAuthError`). */
  onAuthError?: (payload: { code: string; message: string }) => void;
  /** An error was thrown while wiring up the bridge inside the WebView. */
  onError?: (message: string) => void;
}

/**
 * Embeds the existing Chativa web widget (`@chativa/ui` + `@chativa/genui`,
 * loaded from each package's published CDN/global build) inside a
 * `react-native-webview`, configured via the same connector/theme/locale
 * shape `@chativa/core`'s `ChativaSettings` already uses on the web.
 *
 * This is `@chativa/rn-webview`'s rendering strategy
 * (see the package README) — a from-scratch native RN UI is tracked
 * separately per platform (issues #29 iOS, #30 Android) as a conditional
 * follow-up, only if this doesn't meet the UX bar in practice.
 *
 * Because the widget itself runs inside the WebView's real browser engine,
 * *all* existing `@chativa/connector-*` packages work completely unmodified
 * — there is no connector code to port.
 */
export const ChativaWebView = React.forwardRef<RNWebView, ChativaWebViewProps>(function ChativaWebView(
  {
    connector,
    theme,
    locale,
    i18n,
    cdnBaseUrl,
    versions,
    style,
    voice = false,
    requestMicrophoneOnLoad = false,
    onMicrophonePermission,
    speechBridge,
    onReady,
    onMessage,
    onMessageSent,
    onConnect,
    onDisconnect,
    onSurveySubmit,
    onWidgetOpen,
    onWidgetClose,
    onGenUIComponentsRegistered,
    onGenUIStreamStarted,
    onGenUIStreamCompleted,
    onToolCallUpdated,
    onAuthError,
    onError,
  },
  ref,
) {
  // Built once per mount, not on every prop change: changing it would force
  // a full WebView reload (new page load, connector reconnects from
  // scratch). For a live theme update after mount, use
  // `sendToChativaWebView(ref, { type: "set_theme", payload })` instead.
  const html = React.useMemo(
    () =>
      buildBootstrapHtml({
        settings: { connector, theme, locale, i18n },
        cdnBaseUrl,
        versions,
        voice,
        nativeSpeech: { recognizer: !!speechBridge?.recognizer, synthesizer: !!speechBridge?.synthesizer },
      }),
    [],
  );

  // Our own handle on the WebView (speech replies are injected through it),
  // forwarded to the consumer's ref as well.
  const webViewRef = React.useRef<RNWebView | null>(null);
  const setWebViewRef = React.useCallback(
    (instance: RNWebView | null) => {
      webViewRef.current = instance;
      if (typeof ref === "function") ref(instance);
      else if (ref) ref.current = instance;
    },
    [ref],
  );

  // Latest bridge object, so speech requests reach it even if the app passes a new one.
  const speechBridgeRef = React.useRef(speechBridge);
  speechBridgeRef.current = speechBridge;
  const sendSpeech = React.useCallback(
    (message: SpeechBridgeInMessage) => sendToChativaWebView(webViewRef, message),
    [],
  );

  const handleMessage = React.useCallback(
    (event: WebViewMessageEvent) => {
      let data: BridgeOutMessage;
      try {
        data = JSON.parse(event.nativeEvent.data);
      } catch {
        return;
      }
      switch (data.type) {
        case "ready":
          onReady?.();
          if (voice && requestMicrophoneOnLoad) {
            void requestMicrophonePermission().then((granted) => onMicrophonePermission?.(granted));
          }
          provideSpeechVoices(speechBridgeRef.current, sendSpeech);
          break;
        case "message_received":
          onMessage?.(data.payload);
          break;
        case "message_sent":
          onMessageSent?.(data.payload);
          break;
        case "connector_status_changed":
          if (data.payload.status === "connected") onConnect?.();
          else if (data.payload.status === "disconnected" || data.payload.status === "error")
            onDisconnect?.(data.payload);
          break;
        case "survey_submitted":
          onSurveySubmit?.(data.payload);
          break;
        case "widget_opened":
          onWidgetOpen?.();
          break;
        case "widget_closed":
          onWidgetClose?.();
          break;
        case "genui_components_registered":
          onGenUIComponentsRegistered?.(data.payload);
          break;
        case "genui_stream_started":
          onGenUIStreamStarted?.(data.payload);
          break;
        case "genui_stream_completed":
          onGenUIStreamCompleted?.(data.payload);
          break;
        case "tool_call_updated":
          onToolCallUpdated?.(data.payload);
          break;
        case "auth_error":
          onAuthError?.(data.payload);
          break;
        case "error":
          onError?.(data.payload.message);
          break;
        case "speech_recognition_start":
        case "speech_recognition_stop":
        case "speech_recognition_abort":
        case "speech_synthesis_speak":
        case "speech_synthesis_cancel":
          handleSpeechMessage(data, speechBridgeRef.current, sendSpeech);
          break;
      }
    },
    [
      onReady,
      onMessage,
      onMessageSent,
      onConnect,
      onDisconnect,
      onSurveySubmit,
      onWidgetOpen,
      onWidgetClose,
      onGenUIComponentsRegistered,
      onGenUIStreamStarted,
      onGenUIStreamCompleted,
      onToolCallUpdated,
      onAuthError,
      onError,
      voice,
      requestMicrophoneOnLoad,
      onMicrophonePermission,
      sendSpeech,
    ],
  );

  return (
    <WebView
      ref={setWebViewRef}
      source={{ html }}
      onMessage={handleMessage}
      style={style}
      originWhitelist={["*"]}
      javaScriptEnabled
      domStorageEnabled
      // The bootstrap page loads its scripts from a CDN — needed unless the
      // consumer overrides `cdnBaseUrl` to point at bundled local assets.
      mixedContentMode="always"
      {...(voice
        ? {
            // iOS 15+: grant the page's getUserMedia without WKWebView's own
            // per-load prompt — the OS microphone permission still applies.
            mediaCapturePermissionGrantType: "grant" as const,
            allowsInlineMediaPlayback: true,
            // Spoken replies start without a tap (voice mode reads answers aloud).
            mediaPlaybackRequiresUserAction: false,
          }
        : {})}
    />
  );
});
