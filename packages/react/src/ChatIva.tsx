"use client";

import * as React from "react";
import { chatStore } from "@chativa/core";
import type {
  IConnector,
  IncomingMessage,
  OutgoingMessage,
  SurveyPayload,
  ConnectorStatus,
  EventBusPayloadMap,
} from "@chativa/core";
import { loadChativaUi } from "./internal/loadChativaUi";
import { createLazyElementComponent } from "./internal/createLazyElementComponent";
import { resolveConnectorName } from "./internal/resolveConnector";
import { useChativaEvent } from "./hooks/useChativaEvent";

export interface ChatIvaProps {
  /** Connector name (already registered elsewhere) or an `IConnector` instance to auto-register and use. Defaults to whatever `<ChativaProvider>` (or `window.chativaSettings`) has activated. */
  connector?: string | IConnector;
  /**
   * Start in fullscreen and hide the fullscreen toggle. Equivalent to the
   * `fullscreen-only` HTML attribute on `<chat-iva>`.
   */
  fullscreenOnly?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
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
  /** The chat panel opened. */
  onWidgetOpen?: () => void;
  /** The chat panel closed. */
  onWidgetClose?: () => void;
  /** Voice mode opened (`voice_mode_started`). */
  onVoiceModeStart?: (payload: EventBusPayloadMap["voice_mode_started"]) => void;
  /** Voice mode closed — by the user, a backend tool, an error or teardown (`voice_mode_ended`). */
  onVoiceModeEnd?: (payload: EventBusPayloadMap["voice_mode_ended"]) => void;
  /** The user recorded and sent a voice message (`voice_message_sent`). */
  onVoiceMessageSent?: (payload: EventBusPayloadMap["voice_message_sent"]) => void;
  /** The user finished an utterance in voice mode — the final transcript (`voice_transcript`). */
  onVoiceTranscript?: (payload: EventBusPayloadMap["voice_transcript"]) => void;
  /** The user picked a voice-mode choice, by voice or by tap (`voice_choice_selected`). */
  onVoiceChoiceSelect?: (payload: EventBusPayloadMap["voice_choice_selected"]) => void;
  /** The backend invoked a voice-mode tool (`voice_tool_invoked`). */
  onVoiceToolInvoke?: (payload: EventBusPayloadMap["voice_tool_invoked"]) => void;
  /** Recording, recognition or speech failed (`voice_error`). */
  onVoiceError?: (payload: EventBusPayloadMap["voice_error"]) => void;
  /** The backend handed the voice conversation to a person (`voice_handoff`). */
  onVoiceHandoff?: (payload: EventBusPayloadMap["voice_handoff"]) => void;
  /** A chat message started being read aloud (`voice_read_aloud_started`). */
  onReadAloudStart?: (payload: EventBusPayloadMap["voice_read_aloud_started"]) => void;
  /** Reading a chat message aloud finished or was stopped (`voice_read_aloud_ended`). */
  onReadAloudEnd?: (payload: EventBusPayloadMap["voice_read_aloud_ended"]) => void;
}

interface ChatIvaElementProps {
  connector?: string;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

let cachedChatIva: React.ComponentType<
  ChatIvaElementProps & React.RefAttributes<HTMLElement>
> | null = null;

async function loadChatIvaElement() {
  if (cachedChatIva) return cachedChatIva;
  const [{ createComponent }, { ChatWidget }] = await Promise.all([
    import("@lit/react"),
    loadChativaUi(),
  ]);
  cachedChatIva = createComponent({
    react: React,
    tagName: "chat-iva",
    elementClass: ChatWidget,
  }) as unknown as React.ComponentType<ChatIvaElementProps & React.RefAttributes<HTMLElement>>;
  return cachedChatIva;
}

const LazyChatIva = createLazyElementComponent<ChatIvaElementProps, HTMLElement>(
  loadChatIvaElement,
  "LazyChatIva",
);

/**
 * React wrapper for `<chat-iva>` — the main Chativa chat widget (launcher +
 * panel). Renders nothing until the underlying `@chativa/ui` module has
 * loaded on the client, so it's safe to render from a Server Component tree.
 *
 * @example
 * ```tsx
 * import { ChatIva } from "@chativa/react";
 * import { DummyConnector } from "@chativa/connector-dummy";
 *
 * const dummy = new DummyConnector();
 *
 * <ChatIva connector={dummy} onMessage={(m) => console.log(m)} />
 * ```
 */
export const ChatIva = React.forwardRef<HTMLElement, ChatIvaProps>(function ChatIva(
  {
    connector,
    fullscreenOnly,
    onMessage,
    onMessageSent,
    onConnect,
    onDisconnect,
    onSurveySubmit,
    onWidgetOpen,
    onWidgetClose,
    onVoiceModeStart,
    onVoiceModeEnd,
    onVoiceMessageSent,
    onVoiceTranscript,
    onVoiceChoiceSelect,
    onVoiceToolInvoke,
    onVoiceError,
    onVoiceHandoff,
    onReadAloudStart,
    onReadAloudEnd,
    ...rest
  },
  ref,
) {
  // Idempotent registry write — safe during render (mirrors how
  // ChatWidget.connectedCallback itself resolves the active connector), and
  // must complete before the underlying element connects.
  const connectorName = resolveConnectorName(connector);

  // `@lit/react` sets element properties via a ref, which React only runs
  // *after* the DOM node is inserted — but `ChatWidget.connectedCallback`
  // reads `this.connector` synchronously at connect time, before that ref
  // fires. Pushing the resolved name into the shared `chatStore` instead
  // works: `ChatWidget` prefers `themeState.activeConnector` over its own
  // `connector` property whenever the former isn't the default "dummy".
  if (connectorName !== undefined && chatStore.getState().activeConnector !== connectorName) {
    chatStore.getState().setConnector(connectorName);
  }

  // Same reasoning as the connector above, and the same reason it is applied
  // here rather than handed to the element as a `fullscreenOnly` property:
  // `<chat-iva>` decides its window mode while connecting, and `@lit/react`
  // only assigns element properties afterwards — late enough to render one
  // non-fullscreen frame first, and not at all in its `node` build. Writing to
  // the shared store is the one path that works before the element connects.
  // `false` is deliberately not the inverse: it means "no opinion", so it never
  // re-enables a fullscreen toggle the theme turned off.
  if (fullscreenOnly) {
    const theme = chatStore.getState();
    if (!theme.isFullscreen) theme.setFullscreen(true);
    if (theme.allowFullscreen) theme.setAllowFullscreen(false);
  }

  useChativaEvent("message_received", onMessage);
  useChativaEvent("message_sent", onMessageSent);
  useChativaEvent("survey_submitted", onSurveySubmit);
  useChativaEvent("widget_opened", onWidgetOpen);
  useChativaEvent("widget_closed", onWidgetClose);
  useChativaEvent("voice_mode_started", onVoiceModeStart);
  useChativaEvent("voice_mode_ended", onVoiceModeEnd);
  useChativaEvent("voice_message_sent", onVoiceMessageSent);
  useChativaEvent("voice_transcript", onVoiceTranscript);
  useChativaEvent("voice_choice_selected", onVoiceChoiceSelect);
  useChativaEvent("voice_tool_invoked", onVoiceToolInvoke);
  useChativaEvent("voice_error", onVoiceError);
  useChativaEvent("voice_handoff", onVoiceHandoff);
  useChativaEvent("voice_read_aloud_started", onReadAloudStart);
  useChativaEvent("voice_read_aloud_ended", onReadAloudEnd);
  useChativaEvent("connector_status_changed", (payload) => {
    if (payload.status === "connected") onConnect?.();
    else if (payload.status === "disconnected" || payload.status === "error") onDisconnect?.(payload);
  });

  const elementProps: ChatIvaElementProps = { ...rest };
  if (connectorName !== undefined) elementProps.connector = connectorName;

  return <LazyChatIva ref={ref} {...elementProps} />;
});
