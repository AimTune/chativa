---
sidebar_position: 2
title: EventBus reference
description: Every event on the typed EventBus — name, payload type, and exactly when it fires. The read-only hook for analytics and observability.
---

# EventBus reference

`EventBus` is Chativa's typed pub/sub channel for **read-only** hooks: analytics, logging, observability, syncing your own UI with the widget. It lives in `@chativa/core` and is keyed by the `EventBusPayloadMap` interface, so every handler gets a correctly typed payload.

```ts
import { EventBus } from "@chativa/core";

const onSent = (msg) => analytics.track("chat_message_sent", { id: msg.id });

EventBus.on("message_sent", onSent);
EventBus.on("widget_opened", () => analytics.page("chat_opened"));

// later
EventBus.off("message_sent", onSent);
```

| Method | Description |
|---|---|
| `EventBus.on(event, handler)` | Subscribe. `handler` receives `EventBusPayloadMap[event]`. |
| `EventBus.off(event, handler)` | Unsubscribe — pass the same function reference you passed to `on`. |
| `EventBus.emit(event, payload)` | Fire an event. Chativa calls this internally; you normally don't. |
| `EventBus.clear()` | Remove every listener. Intended for tests only. |

The types are exported too: `EventBusEventName` (the union of event names) and `EventBusPayloadMap`.

> **EventBus or extension?** If you only need to **observe** what happens, use `EventBus` — there is no lifecycle to install and nothing you return can block or rewrite a message. If you need to **transform or drop** messages, write an [extension](./extensions.md) instead (`onBeforeSend` / `onAfterReceive`).

## Events

| Event | Payload | When it fires |
|---|---|---|
| `widget_opened` | `undefined` | The chat panel was opened — `chatStore.getState().open()`, or `toggle()` from a closed state (the launcher button, `ChativaContext.chat.open()`, …). |
| `widget_closed` | `undefined` | The chat panel was closed — `chatStore.getState().close()`, or `toggle()` from an open state. |
| `message_sent` | `OutgoingMessage` | `ChatEngine.send()` handed a message to the connector and `connector.sendMessage()` resolved. The payload is the message **after** the extension `onBeforeSend` pipeline; a message an extension blocked never fires this. |
| `message_received` | `IncomingMessage` | The connector delivered a message through `onMessage`, it passed the extension `onAfterReceive` pipeline, and it was added to `messageStore`. Streamed GenUI / text chunks (`onGenUIChunk`) and history pages do **not** fire this — see `genui_stream_*` and `history_loaded`. |
| `file_uploaded` | `{ name: string; size: number }` | `ChatEngine.sendFile()` finished `connector.sendFile()`. Fires once per file. Never fires for connectors without `sendFile`. |
| `connector_status_changed` | `{ status: ConnectorStatus }` | The engine changed the connection state: `"connecting"` on `init()` and each reconnect attempt, `"connected"` on success, `"disconnected"` when the connector reports a drop or on `destroy()`, `"error"` when `connect()` throws or the 3 reconnect attempts are exhausted. |
| `genui_stream_started` | `{ streamId: string }` | The first chunk of a GenUI stream arrived through `onGenUIChunk` (`text`, `ui` or `event`). |
| `genui_stream_completed` | `{ streamId: string }` | The connector sent a chunk with `done = true` (or the closing `stream_done` event). Every message the stream opened is closed at this point. |
| `history_loaded` | `{ count: number }` | `ChatEngine.loadHistory()` prepended a page of history — on connect for connectors that implement `loadHistory`, and on each "load more" scroll. `count` is the number of messages in that page. |
| `search_query_changed` | `{ query: string }` | The in-chat search query changed via `chatStore.getState().setSearchQuery()`. An empty string means search was cleared (`clearSearch()`, or `resetSession()` while a query was active). |
| `survey_submitted` | `SurveyPayload` | The user submitted the [end-of-conversation survey](./survey.md) and `ChatEngine.sendSurvey()` returned. Fires even if the connector has no `sendSurvey`. |
| `genui_components_registered` | `{ definitions: GenUIComponentDefinition[] }` | The connector announced server-defined GenUI components via `onGenUIComponents` and at least one was new. `definitions` holds only the newly published ones. |
| `tool_call_updated` | `ToolCall` | The connector reported a tool-call lifecycle update via `onToolCall` (upsert by `id`: `running` → `completed` / `error`). Fires for calls still in the live buffer and for calls already attached to a delivered message. |
| `message_copied` | `{ messageId: string; format: "text" \| "markdown" \| "code" }` | The user copied a bot message from its [action bar](./message-actions.md) (`"text"`, or `"markdown"` with <kbd>Shift</kbd>) or a code block inside one (`"code"`). Does not fire when the clipboard write fails. |
| `tool_call_copied` | `{ toolCallId: string; part: "params" \| "result" \| "error" }` | The user copied a section of a [tool-call card](./message-actions.md#tool-call-cards). Does not fire when the clipboard write fails. |
| `message_regenerated` | `{ messageId: string; mode: "native" \| "fallback" }` | `ChatEngine.regenerate()` removed the latest reply and asked for a new one: through `connector.regenerate()` (`"native"`), or by re-sending the user's message (`"fallback"`). `messageId` is the bubble the user clicked. Fires after the connector call resolves. |
| `message_edited` | `{ messageId: string; text: string; mode: "native" \| "fallback" }` | `ChatEngine.editMessage()` replaced the latest user message and re-ran the turn: through `connector.editMessage()` (`"native"`), or as a new message (`"fallback"`). `messageId` is the original message's id. |
| `voice_message_sent` | `{ messageId: string; durationMs: number; mimeType: string }` | `ChatEngine.sendAudio()` delivered a recorded [voice message](./voice.md#voice-messages) through `connector.sendAudio()`. Never fires when an extension blocked the message or the connector has no `sendAudio`. |
| `voice_mode_started` | `{ lang: string }` | [Voice mode](./voice.md#voice-mode) opened. `lang` is the BCP-47 language used for recognition and speech. Fires before `connector.startVoiceSession()` is called. |
| `voice_mode_ended` | `{ reason: "user" \| "tool" \| "error" \| "destroyed" }` | Voice mode closed: by the user (end button, <kbd>Escape</kbd>, closing the widget), by the backend's `voice_end_session` or `voice_handoff` tool, because the server withdrew `voiceMode` through `onCapabilities`, or on engine teardown. |
| `voice_transcript` | `{ text: string }` | The user finished an utterance in voice mode (final recognition result). Fires before it is matched against the choices on screen or sent. |
| `voice_choice_selected` | `{ label: string; value: string }` | The user picked a voice-mode choice, by voice, by tap or with a digit key. `value` falls back to `label`. |
| `voice_tool_invoked` | `{ name: string; args: Record<string, unknown> }` | The backend invoked a [voice tool](./voice.md#voice-tools) through `session.invokeTool()`. Fires before the tool runs, so it also fires for unknown names and invalid arguments. |
| `voice_mute_changed` | `{ muted: boolean }` | The microphone was muted or unmuted in voice mode. |
| `voice_dictation_started` | `undefined` | [Dictation](./voice.md#dictation) began listening. |
| `voice_dictation_ended` | `{ text: string }` | Dictation stopped. `text` is the whole input value afterwards (what was typed before plus what was heard). |
| `voice_message_transcribed` | `{ messageId: string; transcript: string }` | The connector sent a server-side transcript for a voice message through [`onAudioTranscript`](./voice.md#server-transcripts), and the engine wrote it into that message's `data.transcript`. Does not fire for an id that is not in the message list. |
| `voice_speech_started` | `{ text: string }` | Voice mode started reading a piece of text aloud: a reply, a prompt with its choices, a card. Fires once per text, and only when a synthesizer can speak. |
| `voice_speech_ended` | `{ interrupted: boolean }` | Voice mode stopped speaking. `interrupted` is `false` when everything queued was read, and `true` when speech was cut off (a tap, barge-in, a choice, leaving voice mode). |
| `voice_interrupted` | `{ by: "user" \| "voice" }` | The user cut the assistant off while it was speaking: by tapping the orb or pressing to talk (`"user"`), or by talking over it with `theme.voice.bargeIn` (`"voice"`). |
| `voice_confirmed` | `{ confirmed: boolean \| null; answer: string }` | A [`voice_confirm`](./voice.md#voice-tools) question was answered by voice, tap or digit key. `confirmed` is `null` when a spoken answer was neither yes nor no. `answer` is the button label or what the user said. |
| `voice_component_event` | `{ component: string; eventType: string; payload: unknown }` | A GenUI component on the voice screen (`voice_show_component`) sent an event. Fires before the event resolves a waiting tool call or goes to `connector.receiveComponentEvent("voice", …)`. |
| `voice_handoff` | `{ reason?: string }` | The backend's `voice_handoff` tool handed the conversation to a person. `voice_mode_ended` with `reason: "tool"` follows unless the tool was called with `endVoice: false`. |
| `voice_settings_changed` | `{ lang: string; voiceName: string }` | The voice-mode language or voice changed, in the [voice settings](./voice.md#settings-language-and-voice) or through `context.voice.setLanguage()` / `setVoice()`. The payload has the values in effect afterwards; `voiceName` is `""` for the default voice. |
| `voice_read_aloud_started` | `{ messageId: string }` | [Read aloud](./voice.md#read-aloud) started on a message in the text chat. |
| `voice_read_aloud_ended` | `{ messageId: string }` | Read aloud finished, or was stopped: by the button, by reading another message, or by opening voice mode. |
| `voice_error` | `{ reason: SpeechErrorReason; source?: "recording" \| "recognition" \| "synthesis" }` | Recording, speech recognition or speech synthesis failed, or voice mode could not start because recognition is unavailable. `reason` is `"not-allowed" \| "no-speech" \| "network" \| "unsupported" \| "aborted" \| "unknown"`. `source` says which part failed: `"recording"` when a voice message could not start recording, `"recognition"` for dictation and voice-mode recognition errors (including a voice-mode start without recognition), `"synthesis"` (with `reason: "unknown"`) when speaking failed in voice mode or read aloud. |

`ConnectorStatus` is `"idle" | "connecting" | "connected" | "error" | "disconnected"`. `"idle"` is the store's initial value and is never emitted.

The payload types are all exported from `@chativa/core`: `OutgoingMessage` and `IncomingMessage` ([JSON Schemas](https://github.com/AimTune/chativa/tree/main/schemas/messages)), `SurveyPayload`, `ToolCall`, `GenUIComponentDefinition`, `SpeechErrorReason`.

## Where to subscribe

- **Your app code** — `import { EventBus } from "@chativa/core"`. With the CDN build (`chativa.global.js`) core is bundled inside, so use `window.Chativa.EventBus` — a second copy of core would have its own, silent bus.
- **Inside a connector** — the `ChativaContext` that `ChatEngine` injects through `setContext()` exposes the same bus as `context.events`. Extensions import `EventBus` from `@chativa/core` like app code does.
- **React** — `@chativa/react` ships `useChativaEvent(event, handler)`, which subscribes for the component's lifetime. `<ChatIva>`'s `onMessage`, `onMessageSent`, `onConnect`, `onDisconnect`, `onSurveySubmit`, `onWidgetOpen` and `onWidgetClose` props are thin wrappers over the events above.

## Notes

- **Handlers run synchronously**, inside the code path that emitted the event. Keep them cheap and never throw — a throwing handler bubbles into the engine call that fired it. Defer heavy work (`queueMicrotask`, `requestIdleCallback`).
- **The bus is a module-level singleton.** In [multi-conversation](./multi-conversation.md) mode every conversation's engine emits on the same bus; correlate by message id if you need to tell them apart.
- **Don't emit Chativa's own events from app code** — listeners (including `@chativa/react`'s callbacks) would treat them as real.

The source of truth is [`packages/core/src/application/EventBus.ts`](https://github.com/AimTune/chativa/blob/main/packages/core/src/application/EventBus.ts).
