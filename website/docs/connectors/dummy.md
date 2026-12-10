---
sidebar_position: 2
title: Dummy
description: Local mock connector for development and tests — implements every IConnector capability.
---

# DummyConnector

Local mock connector for development and tests. No network, no backend required. Implements **every** `IConnector` capability — including history pagination, GenUI streaming, multi-conversation, file upload, message status, and survey — so the sandbox can demo each feature in isolation.

```ts
import { DummyConnector } from "@chativa/connector-dummy";
import { ConnectorRegistry, chatStore } from "@chativa/core";

ConnectorRegistry.register(
  new DummyConnector({ replyDelay: 500, connectDelay: 2000 })
);
chatStore.getState().setConnector("dummy");
```

## Options

Schema: [`schemas/connectors/dummy.schema.json`](https://github.com/AimTune/chativa/blob/main/schemas/connectors/dummy.schema.json).

| Field | Default | Description |
|---|---|---|
| `name` | `"dummy"` | Override the connector identifier (lets you register multiple dummies side by side). |
| `replyDelay` | `500` | Milliseconds before the echo reply is returned after a message is sent. |
| `connectDelay` | `2000` | Milliseconds to wait before `connect()` resolves — simulates a real handshake. Set to `0` in tests. |
| `rules` | `[]` | Declarative response rules (`DummyRule[]`) — see [Scripted rules](#scripted-rules). |
| `capabilities` | `{}` | Simulated server permissions (`ConnectorCapabilities`) for the [message actions](../message-actions.md) and [voice](#voice) features: `regenerate`, `editMessage`, `voiceMessage`, `voiceMode`, `dictation`, e.g. `{ regenerate: false }`. `false` hides the feature; omit a field to allow it. Change them at runtime with `connector.setCapabilities({...})`. |

The dummy implements `regenerate()` (replays your last message, or before you have typed anything the last user message of the loaded history; the echo reads `Echo (regenerated): …`) and `editMessage()` (answers the edited text), so the sandbox shows both buttons.

The options object is exported as the `DummyConnectorOptions` type.

## Voice

The dummy implements every [voice](../voice.md) feature, so the sandbox shows all of them:

- **`sendAudio()`**: logs the recording, marks your voice message **read** and, after `replyDelay`, replies with the same recording as a bot `audio` message whose transcript reads `Echo of your 1.4 s voice message.`
- **`onAudioTranscript()`**: about 600 ms after that reply, it sends a server-side transcript for your own recording, `(dummy transcript of your 1.4 s recording)`, which appears under your voice message.
- **Dictation**: `onCapabilities` announces `dictation: true` (dictation is opt-in, and the dummy opts in) unless `capabilities.dictation` is `false`.
- **`startVoiceSession()` / `endVoiceSession()`**: the dummy plays the backend itself. It sets the character to "Ava" with `voice_set_character`, greets you, and answers spoken turns (`data.inputMode === "voice"`) through the voice tools. It also counts turns into `voice_set_context` as `{ turn }`.

| Say (in voice mode) | Reply |
|---|---|
| "options", "choice" or "menu" | `voice_show_choices` with Pizza, Burger and Salad. With `theme.voice.sendTools: false`, a text message with the same quick-reply chips instead. |
| "pick" | `voice_show_choices` with `waitForChoice: true` (Small, Medium, Large), then says which size the tool returned. |
| "quick" | A text message with Yes / No / Maybe quick-reply chips. |
| "order" | `voice_set_progress` (step 2 of 3, "Review your order") and `voice_show_card` with an order summary, then asks you to say "confirm". |
| "confirm" | `voice_confirm` "Shall I place the order?". Yes sets the progress to step 3 and shows a `success` banner for 4 seconds; no runs `voice_clear` on the card and progress; anything else is reported back. |
| "date" | `voice_show_component` with `genui-date-picker` and `waitForEvent: true`, then clears it and says the date the tool returned. Needs `@chativa/genui` on the page. |
| "rate" | `voice_show_component` with `genui-rating`. The rating arrives through `receiveComponentEvent("voice", "rating_submit", …)`, and the dummy clears the component and thanks you. |
| "code" | `voice_show_caption` with `ORDER-4821`, plus a spoken sentence. |
| "banner" | `voice_show_banner` "Searching flights…" (`info`, 4 seconds). |
| "agent", "human" or "person" | `voice_handoff` with a spoken message. Voice mode closes, and a dummy agent, Sam, answers in the text chat a few seconds later. |
| "clear" | `voice_clear` with no targets. |
| "bye" or "goodbye" | "Goodbye! Closing voice mode.", then `voice_end_session` a few seconds later. |
| anything else | `You said: …` |

Matching [rules](#scripted-rules) still take precedence over these replies. The open session is readable through the `voiceSession` getter (`null` outside voice mode), which is handy in tests: `connector.voiceSession?.invokeTool(...)`.

## Scripted rules

`rules` lets you script the dummy's replies without forking the connector — for backend-less demos, deterministic E2E fixtures, or showing a tailored flow before the real bot exists. Rules are plain data (pattern matching only, no executable code), so a rule set can live in a JSON config file.

```ts
import { DummyConnector, type DummyRule } from "@chativa/connector-dummy";
import { ConnectorRegistry } from "@chativa/core";

const rules: DummyRule[] = [
  {
    when: { textMatches: "^/(help|yardım)$" },
    then: {
      id: "help-menu",
      type: "buttons",
      from: "bot",
      data: {
        text: "How can I help?",
        buttons: [{ label: "Order status" }, { label: "Talk to a human" }],
      },
    },
  },
  {
    when: { textMatches: "(cancel|iptal)" },
    then: {
      kind: "genui",
      chunks: [
        { type: "text", content: "Sorry to see you go — which order?", id: 1 },
        {
          type: "ui",
          component: "genui-form",
          props: { title: "Cancel order", fields: [{ name: "order", label: "Order number", type: "text" }] },
          id: 2,
        },
      ],
    },
    delay: 300,
  },
];

ConnectorRegistry.register(new DummyConnector({ replyDelay: 500, rules }));
```

### `DummyRule`

| Field | Type | Description |
|---|---|---|
| `when.type` | `string?` | Matches the outgoing message `type` exactly (e.g. `"text"`). |
| `when.textMatches` | `string?` | Regular-expression **source** (no slashes, no flags) tested against `data.text`. |
| `then` | `IncomingMessage` \| `{ kind: "genui"; chunks: AIChunk[] }` | A static message delivered through `onMessage`, or a GenUI chunk script (`DummyGenUIResponse`) streamed through `onGenUIChunk`. |
| `delay` | `number?` | Milliseconds before `then` is emitted. Defaults to `replyDelay`. |

### Matching

- Rules are evaluated **in order** against every message you send; the **first match wins**.
- Every `when` field that is set must match (logical AND). An empty `when: {}` matches every message.
- No match falls through to the built-in slash commands below and then to the default echo.
- Rules run **before** the built-in demo commands (`/genui`, `/tools`, …), so a rule can override them. `/disconnect` is the exception — it is handled first so a catch-all rule can't lock you out of it.
- A `textMatches` that is not a valid regular expression doesn't throw: that rule is skipped and a `console.warn` names its index.
- A GenUI rule is skipped (falls through) while no `onGenUIChunk` handler is registered.

### What gets emitted

- **Message rules** — the `then` message is deep-copied, gets a `timestamp` if it has none, and keeps its `id` on the first emission. Later emissions of the same rule (or a template without an `id`) get a fresh unique id, so repeated matches never collide.
- **GenUI rules** — every chunk is delivered in order under a fresh stream id per emission; the last chunk is flagged `done`.
- Both behave like the echo reply: the typing indicator shows during the delay and the user's message flips to **read** when the reply lands.

The rule set an instance was built with is readable through the `rules` getter. Rules are fixed at construction — to change them, build a new `DummyConnector` and register it (that is what the sandbox **Rules** tab does).

## Demo helpers

`DummyConnector` exposes a few non-`IConnector` helpers for sandbox demos:

| Method | Purpose |
|---|---|
| `injectMessage(msg)` | Push a bot message directly into the UI without going through the extension pipeline. |
| `triggerGenUI(name)` | Fire one of the demo streams: `weather`, `form`, `alert`, `quick-replies`, `list`, `table`, `rating`, `progress`, `date-picker`, `chart`, `steps`, `image-gallery`. |
| `streamGenUI(chunks, { interval? })` | Stream your own [GenUI chunks](../genui/streaming.md) (`AIChunk[]`), `interval` ms apart (default 300). The last chunk completes the stream. Returns the stream id, or `""` when the widget is not listening for GenUI. Used by scripted demos and the release screenshots. |

These helpers keep working when `rules` are configured — rules only apply to messages the user sends.

## Built-in slash commands recognised by the connector

A matching [rule](#scripted-rules) takes precedence over every command here except `/disconnect`.

| Input | Effect |
|---|---|
| `/disconnect` | Calls `disconnect()` — useful for testing reconnect flows. |
| `/genui` | Triggers the multi-component demo stream (text + card + form + event). |
| `/genui-weather` | Streams a custom `weather` GenUI component (registered in the sandbox). |
| `/genui-form` | Streams an appointment form. |
