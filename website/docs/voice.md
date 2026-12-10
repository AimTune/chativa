---
sidebar_position: 3
title: Voice
description: Voice messages, speech-to-text dictation, read-aloud and a hands-free voice conversation mode, shown only when the connector supports them, plus the voice tools a backend can call to drive the voice screen.
---

# Voice

Chativa has four voice features. None of them needs extra packages: the browser defaults (Web Speech API, `MediaRecorder` and Web Audio) ship with `@chativa/ui`.

| Feature | What the user gets | What it needs |
|---|---|---|
| **[Voice messages](#voice-messages)** | A microphone button that records a voice message and sends it as audio, WhatsApp-style, and a player with a waveform for audio messages. | A connector with `sendAudio(audio, message)` |
| **[Dictation](#dictation)** | A speech-to-text button that types what the user says into the input. The user reviews it and sends it as a normal text message. | A connector that announces `dictation: true` through `onCapabilities` |
| **[Read aloud](#read-aloud)** | A "Read aloud" button on bot messages in the text chat. | `theme.voice.readAloud: true` and a speech synthesizer. No connector support. |
| **[Voice mode](#voice-mode)** | A full-window spoken conversation: the user talks, replies are read aloud and captioned, and choices, cards and forms are spoken and shown on screen. | A connector with `startVoiceSession(session)` (and optionally `endVoiceSession()`) |

Voice messages, dictation and voice mode are **off by default** for every built-in connector except [`DummyConnector`](./connectors/dummy.md#voice), which implements all of them so you can try them in the [sandbox](#trying-it-out). Read aloud is off until you set `theme.voice.readAloud: true`.

## Turning features on and off

A voice messages, dictation or voice-mode button shows only when all three of these hold:

1. **The connector supports it.** It implements `sendAudio` (voice messages) or `startVoiceSession` (voice mode), or announces `dictation: true` (dictation).
2. **The server has not withdrawn it.** A connector that implements `onCapabilities` can switch a feature off at runtime.
3. **The theme has not switched it off.** `theme.voice.messages`, `theme.voice.dictation` and `theme.voice.mode` default to `true`. Setting one to `false` hides that feature.

The browser must also be able to record (voice messages) or recognise speech (dictation and voice mode). See [Browser support](#browser-support-and-permissions).

The theme switches can only turn a supported feature **off**. They never force it on for a connector that doesn't support it. Read aloud is the exception: it needs no connector, so `theme.voice.readAloud` is opt-in and defaults to `false`.

```ts
chatStore.getState().setTheme({
  voice: {
    messages: true,      // microphone (record) button
    dictation: false,    // hide speech-to-text even if the connector offers it
    mode: true,          // voice-mode button
    readAloud: true,     // "Read aloud" on bot messages
  },
});
```

### Server-controlled availability

`IConnector.onCapabilities(cb)` narrows the features at runtime, the same way it does for [message actions](./message-actions.md#supporting-them-in-a-connector). Three `ConnectorCapabilities` fields cover voice:

| Field | Effect |
|---|---|
| `voiceMessage` | `false` hides the microphone button even though the connector implements `sendAudio`. |
| `dictation` | Dictation is opt-in: the button shows only after the connector announces `dictation: true`. `false` hides it again. Dictated text is sent as an ordinary message, so no connector method is needed. |
| `voiceMode` | `false` hides the voice-mode button, and closes voice mode if it is open. `true` turns voice mode on even for a connector without `startVoiceSession`: the backend then sees voice turns as plain text messages, and no tools are sent. |

```ts
onCapabilities(callback: CapabilitiesHandler): void {
  // The backend supports audio and voice mode, and opts in to dictation.
  callback({ voiceMessage: true, voiceMode: true, dictation: true });
}
```

`ChatEngine` writes the result into `chatStore.getState().voiceSupport` (`{ message, mode, dictation }`, each `"supported" | "unsupported" | "denied"`). `@chativa/ui` exports `canShowVoiceMessages()`, `canShowDictation()` and `canShowVoiceMode()`, which combine it with the theme and browser checks, if you build your own controls.

## Voice messages

{/* usta:media voice-messages */}
<p align="center"><img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/voice-message.desktop.png" width="380" alt="Voice messages: the audio player with a transcript" /></p>

<sub>Captured automatically from the [sandbox](https://chativa.aimtune.dev/sandbox/) on every release.</sub>
{/* /usta:media */}

### Recording

When the input is empty, the microphone button takes the place of the send button. Pressing it asks for microphone access and starts recording. The button works two ways:

- **Tap** (or click, or <kbd>Enter</kbd> / <kbd>Space</kbd> on the focused button): recording keeps running with a recording bar that shows the elapsed time against the limit (`theme.voice.maxRecordingSeconds`, default 120 s) and a level meter. The user then **sends** it, or **discards** it with the cancel button or <kbd>Escape</kbd>. Reaching the limit stops and sends it.
- **Press and hold** (longer than 300 ms), WhatsApp-style. The bar shows "Release to send · slide up to lock · slide left to cancel":
  - **release** to send,
  - **slide up** about 60 px to **lock** the recording. It keeps running hands-free with the send and cancel buttons, as after a tap,
  - **slide towards the start edge** about 80 px (left, or right in RTL layouts) to **cancel**.

  If the browser takes the pointer away mid-hold (a scroll or a system gesture), the recording is locked rather than lost.

Recordings shorter than 400 ms are dropped.

### Sending

The sent message shows in the transcript as an `audio` bubble that plays from a local object URL. `ChatEngine.sendAudio()` runs the extension `onBeforeSend` pipeline on the message envelope (an extension that returns `null` blocks it), then calls the connector:

```ts
sendAudio?(audio: Blob, message: OutgoingMessage): Promise<void>;
```

`message` has `type: "audio"` and `data: { mimeType, durationMs }`. Its `id` is the bubble's id, so `onMessageStatus` updates apply to it. The `Blob` is the recording itself (`audio/webm;codecs=opus` where the browser supports it; `audio/ogg` or `audio/mp4` otherwise).

### Server transcripts

If your backend transcribes voice messages, send the text back through the optional `onAudioTranscript` method. The engine registers a callback when it starts; call it with the voice message's `id` (the `message.id` passed to `sendAudio`), and the transcript appears under the user's player:

```ts
onAudioTranscript?(callback: (messageId: string, transcript: string) => void): void;
```

```ts
private transcriptHandler: ((messageId: string, transcript: string) => void) | null = null;

onAudioTranscript(callback: (messageId: string, transcript: string) => void): void {
  this.transcriptHandler = callback;
}

// When the backend's speech-to-text result arrives:
private onTranscriptFrame(frame: { messageId: string; text: string }) {
  this.transcriptHandler?.(frame.messageId, frame.text);
}
```

The engine writes the text into that message's `data.transcript` and emits [`voice_message_transcribed`](#events). A transcript for an id that is not in the message list is ignored.

### Bot voice messages and the player

Bot voice messages use the same type. Deliver an `IncomingMessage` with `type: "audio"` and a playable `url`:

```json
{
  "id": "m42",
  "type": "audio",
  "from": "bot",
  "data": {
    "url": "https://cdn.example.com/replies/m42.ogg",
    "mimeType": "audio/ogg",
    "durationMs": 5300,
    "transcript": "Your order ships tomorrow.",
    "waveform": [0.1, 0.4, 0.9, 0.6, 0.3, 0.7, 0.2]
  }
}
```

The `<audio-message>` renderer shows a play/pause button, a waveform, the time, a speed button and, when present, the `transcript` under the player:

- **Waveform.** 40 bars, with the played part highlighted. `data.waveform` is an optional array of peaks between 0 and 1, of any length; it is resampled to 40 bars. Without it the player fetches and decodes the audio in the browser (a cross-origin `url` needs CORS for that). When decoding isn't possible it draws placeholder bars, which look the same every time for a given message.
- **Seeking.** The waveform is a slider (`role="slider"`). Click it to jump. With keyboard focus, <kbd>←</kbd> / <kbd>→</kbd> (mirrored in RTL) and <kbd>↓</kbd> / <kbd>↑</kbd> move 5 seconds, and <kbd>Home</kbd> / <kbd>End</kbd> jump to the start or end.
- **Speed.** The speed button cycles through 1×, 1.5× and 2×.

See [Built-in message types](./message-types/built-in.md).

## Dictation

The dictation button starts speech recognition in the active language. What the user says is appended to anything already typed in the input and updated live as they speak. Recognition stops on its own at the end of the utterance, or when the user taps the button again or presses <kbd>Escape</kbd>. Nothing is sent automatically: the user can edit the text and send it like any other message.

Because the backend just receives a text message, dictation needs no connector method. It is still opt-in. Some backends don't want speech-recognised input, so the button shows only for connectors that announce `dictation: true` through `onCapabilities`.

## Read aloud

With `theme.voice.readAloud: true`, the [action bar](./message-actions.md) under each bot message gets a **Read aloud** button. It shows only on bot messages that have finished streaming and have something to read, and only when a speech synthesizer is available. Pressing it again (now labelled **Stop reading**) stops. Only one message is read at a time: starting another one, or opening voice mode, stops the current one.

The same rules as in voice mode decide what is read: a `data.speak` string is read instead of the visible text, and Markdown, code blocks and bare URLs are skipped. Speech uses the language and voice the user picked in the [voice settings](#settings-language-and-voice), else `theme.voice.lang` and `theme.voice.voiceName`, plus `theme.voice.rate` and `theme.voice.pitch`.

To read messages from your own controls, use the functions behind the button. They are exported by `@chativa/core`:

```ts
import { readAloud, stopReadAloud, canReadAloud, readAloudStore, messageStore } from "@chativa/core";

const last = messageStore.getState().messages.at(-1);
if (last && canReadAloud(last)) await readAloud(last); // resolves when spoken or stopped

readAloudStore.subscribe(({ messageId }) => console.log("reading:", messageId)); // null when idle
stopReadAloud();
```

The button's icon is `readAloud` in `theme.icons`. Read aloud fires [`voice_read_aloud_started` and `voice_read_aloud_ended`](#events).

## Voice mode

{/* usta:media voice-mode */}
Voice mode in the sandbox. The dummy connector plays the backend and drives the screen with the [voice tools](#voice-tools); the speech is scripted so the release captures can run without a microphone.

| Screen | Preview |
|---|---|
| A whole voice conversation | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/voice-mode-tour.gif" width="300" alt="Voice mode: choices, a card and a spoken confirmation" /> |
| Choices (`voice_show_choices`) | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/voice-mode-choices.desktop.png" width="300" alt="Voice mode: numbered choices, read aloud" /> |
| Card and progress (`voice_show_card`, `voice_set_progress`) | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/voice-mode-card.desktop.png" width="300" alt="Voice mode: a card and a step indicator" /> |
| A GenUI component (`voice_show_component`) | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/voice-mode-component.desktop.png" width="300" alt="Voice mode: a GenUI date picker on the voice screen" /> |

<sub>Captured automatically from the [sandbox](https://chativa.aimtune.dev/sandbox/) on every release.</sub>
{/* /usta:media */}

The voice-mode button opens a full-window conversation screen over the chat. The chat behind it is made inert, and focus moves to the screen.

```text
┌ top-start ─────────────── top-end ┐   top-start: status ("Listening…")
│              banner               │   top-end:   the character
│              progress             │   banner:    status line (voice_show_banner, hand-off)
│              center               │   progress:  step indicator (voice_set_progress)
│              card                 │   center:    the animated orb
│              component            │   card:      voice_show_card
│              caption              │   component: a GenUI component (voice_show_component)
│              choices              │   caption:   captions + live transcript
│              history              │   choices:   numbered choice buttons
└ footer ───────────────────────────┘   history:   the "Show conversation" drawer
                                        footer:    mute / history / settings / end
```

A turn goes round like this:

1. **Listening.** The microphone opens and what the user says appears as a live transcript (`theme.voice.showTranscript`).
2. **Processing.** The final transcript is sent as an ordinary user message through `ChatEngine.send()`, so extensions, history and `sendMessage` all see it. Its `data` carries `inputMode: "voice"`.
3. **Speaking.** Bot replies that arrive in the transcript are read aloud and captioned (`theme.voice.showCaptions`). A streaming reply is read once it is complete. A `data.speak` string, Bot Framework style, is read instead of the visible text. Markdown, code blocks and bare URLs are not read out.
4. **Listening again.** After the reply, the microphone reopens (`theme.voice.autoListen`, default `true`).

Tapping the orb stops listening and sends what was heard, or interrupts the assistant while it is speaking. While the microphone is muted, tapping the orb turns it back on.

### Push-to-talk

With `theme.voice.listenMode: "push"` the microphone never opens on its own, neither when voice mode starts nor after a reply. The user **holds** the orb (mouse, touch or pen), or holds <kbd>Space</kbd> or <kbd>Enter</kbd> while the orb has focus, and speaks. Releasing sends what was heard. Pressing while the assistant is speaking interrupts it, and pressing while muted unmutes. The status reads "Hold to talk".

Push-to-talk suits noisy places and shared rooms, where hands-free listening would pick up other voices. The default, `"auto"`, is hands-free.

### Barge-in

With `theme.voice.bargeIn: true` the microphone stays open while the assistant speaks, so the user can cut in just by talking. As soon as the recogniser hears a couple of characters, speech stops, [`voice_interrupted`](#events) fires with `by: "voice"`, and what the user says becomes the next turn. If nobody talks over the reply and the next turn is due, the open microphone simply carries on as that turn. Recognition errors while listening over speech are ignored.

Barge-in is **off by default**: on a laptop or phone speaker the microphone hears the assistant, so it can interrupt itself. Turn it on when users wear headphones or the device has good echo cancellation. It does nothing in push-to-talk mode or while muted. Tapping the orb to interrupt works either way and fires `voice_interrupted` with `by: "user"`.

### Choices

When a reply offers choices (quick-reply chips in `actions`, `data.actions` or `data.buttons`, or the [`voice_show_choices`](#voice-tools) tool), they are shown as large numbered buttons **and** read aloud: "Options: Pizza, Burger or Salad." Turn off the spoken list with `theme.voice.speakChoices: false`. Link buttons (a `MessageAction` with a `url`) are skipped.

The user can answer:

- **by voice**, with the label ("burger"), a sentence containing it ("I'll take the burger"), or an ordinal ("the second one", "two"; Turkish ordinals such as "ikinci" also work),
- **by tapping** a button, or
- **with the digit keys** <kbd>1</kbd>–<kbd>9</kbd>, matching the numbers on the buttons. Digits typed into a field (the settings pickers, a form on screen) are not taken as shortcuts.

The choice's `value` (or its `label`) is sent as the user's turn.

**Yes/no questions** asked with [`voice_confirm`](#voice-tools) show Yes and No buttons and accept spoken answers such as "yes", "sure", "yes please" or "no thanks", and their equivalents in the bundled languages (for example "evet" and "hayır"). The matcher is exported from `@chativa/core` as `matchYesNo(transcript, yesLabel?, noLabel?)`, which returns `true`, `false` or `null`.

### Cards, components, progress and banners

Besides captions and choices, the backend can put structured content on the screen through the [voice tools](#voice-tools), and a connector can do the same through [`context.voice`](#from-a-connector-contextvoice):

| On screen | Tool | Use it for |
|---|---|---|
| A **card** with a title, subtitle, image, short text and label/value rows | `voice_show_card` | An order summary, a product, a place, an appointment: details the user should see as well as hear. |
| A **GenUI component** | `voice_show_component` | Input that is hard to give by voice: a date picker, a form, a rating. Needs `@chativa/genui` (see [GenUI components on the voice screen](#genui-components-on-the-voice-screen)). |
| A **step indicator** ("Step 2 of 3 · Review your order") | `voice_set_progress` | Multi-step flows. |
| A **banner** across the top, in `info`, `success`, `warning` or `error` tone | `voice_show_banner` | Short status lines ("Payment received", "Searching flights…"). Banners are not read aloud. |

While a card or component is shown, the orb gets smaller to make room. `voice_clear` removes any of them.

### Handing off to a person

The `voice_handoff` tool shows a "Connecting you to a person…" banner (or your own `message`, which is also read aloud), fires [`voice_handoff`](#events), and, once the message has been spoken, closes voice mode so a human agent can continue in the text chat. Pass `endVoice: false` to stay in voice mode.

### Settings: language and voice

A settings button in the footer opens a panel with a **Language** picker and a **Voice** picker:

- The language picker lists `theme.voice.languages` (BCP-47 tags) plus the current language. It shows only when there is more than one.
- The voice picker lists the synthesizer's voices for the selected language, from the optional `ISpeechSynthesizer.getVoices()`, plus "Default voice". The browser default synthesizer implements it.

The settings button appears only when at least one picker has something to offer. Hide it with `theme.voice.showSettings: false`. Changing the language restarts listening in the new language, and drops a picked voice that doesn't speak it. The picks are kept for the rest of the page's life (also across voice sessions), take precedence over `theme.voice.lang` and `theme.voice.voiceName`, and are used by [read aloud](#read-aloud) too. Each change fires [`voice_settings_changed`](#events).

```ts
chatStore.getState().setTheme({
  voice: { languages: ["en-US", "tr-TR", "de-DE"] },
});
```

### Conversation history

The footer's **Show conversation** button opens a drawer with the last 20 turns of the conversation (what the user said and what the assistant answered, as plain text), so the user can check something they missed. Hide the button with `theme.voice.showHistory: false`.

### Microphone visualizer

While listening, the orb pulses with the live microphone level. The level is measured with Web Audio (`MicLevelMeter`, which opens its own `getUserMedia` stream) and exposed as the CSS custom property `--chativa-voice-level` (0–1) on the `<chativa-voice-mode>` host, so a custom `center` renderer or your own CSS can use it too:

```css
chativa-voice-mode::part(orb) {
  box-shadow: 0 0 calc(var(--chativa-voice-level, 0) * 40px) #38bdf8;
}
```

Turn it off with `theme.voice.visualizer: false`. It is also off when the user prefers reduced motion, and stays silent (level 0) where Web Audio or microphone access is unavailable.

### The character

The top-end corner shows who the user is talking to: a name, a subtitle and an avatar. Set a default in the theme, and let the backend or connector change it per session with the `voice_set_character` tool or `context.voice.setCharacter()`:

```ts
chatStore.getState().setTheme({
  voice: {
    character: { name: "Ava", subtitle: "Support assistant", avatar: "/img/ava.png" },
  },
});
```

### Leaving voice mode

Voice mode closes when the user presses the end button or <kbd>Escape</kbd>, closes the widget, or the backend calls `voice_end_session` or `voice_handoff`. It also closes when the server withdraws `voiceMode` and when the engine is destroyed. The connector's `endVoiceSession()` is then called, and focus returns to the input.

<kbd>Escape</kbd> first closes the settings panel, then the history drawer, and only then ends voice mode.

## Implementing voice in a connector

```ts
import type {
  IConnector,
  GenUIEventOptions,
  OutgoingMessage,
  VoiceSession,
} from "@chativa/core";

export class MyConnector implements IConnector {
  readonly name = "my-backend";
  private voice: VoiceSession | null = null;
  private onTranscript: ((messageId: string, transcript: string) => void) | null = null;
  // connect, disconnect, onMessage … as usual

  /** Voice messages: shows the microphone button. */
  async sendAudio(audio: Blob, message: OutgoingMessage): Promise<void> {
    const body = new FormData();
    body.append("audio", audio);
    body.append("id", message.id);
    body.append("durationMs", String(message.data.durationMs));
    await fetch("/api/chat/audio", { method: "POST", body });
  }

  /** Server-side speech-to-text for voice messages (optional). */
  onAudioTranscript(callback: (messageId: string, transcript: string) => void): void {
    this.onTranscript = callback;
  }

  /** Voice mode: shows the voice-mode button. */
  async startVoiceSession(session: VoiceSession): Promise<void> {
    this.voice = session;
    // Hand the tool definitions (name, description, JSON Schema) to the backend.
    this.socket.send(JSON.stringify({
      type: "voice_start",
      lang: session.lang,
      tools: session.tools,
    }));
  }

  async endVoiceSession(): Promise<void> {
    this.voice = null;
    this.socket.send(JSON.stringify({ type: "voice_end" })); // withdraw the tools
  }

  async sendMessage(message: OutgoingMessage): Promise<void> {
    // Spoken turns arrive here like typed ones, marked as voice input.
    const spoken = message.data.inputMode === "voice";
    this.socket.send(JSON.stringify({ type: "message", text: message.data.text, spoken }));
  }

  /** Events from a component on the voice screen arrive with streamId "voice". */
  receiveComponentEvent(streamId: string, eventType: string, payload: unknown, opts?: GenUIEventOptions): void {
    if (streamId === "voice") {
      this.socket.send(JSON.stringify({ type: "voice_component_event", component: opts?.component, eventType, payload }));
      return;
    }
    // … GenUI events from the chat
  }

  /** The backend asked for a voice tool. */
  private async onToolFrame(frame: { id: string; name: string; args?: Record<string, unknown> }) {
    if (!this.voice) return;
    try {
      const result = await this.voice.invokeTool(frame.name, frame.args);
      this.socket.send(JSON.stringify({ type: "tool_result", id: frame.id, ok: true, result }));
    } catch (err) {
      this.socket.send(JSON.stringify({ type: "tool_result", id: frame.id, ok: false, error: String(err) }));
    }
  }
}
```

The `VoiceSession` handed to `startVoiceSession` has three members:

| Member | Description |
|---|---|
| `lang` | BCP-47 language the user speaks: the language picked in the voice settings, else `theme.voice.lang`, else the active UI locale. |
| `tools` | The [voice tools](#voice-tools) as `ClientToolDefinition`s (`{ name, description, parameters }`, where `parameters` is a JSON Schema). Map them to your wire format: mekik client tools, an AG-UI tool list, a Direct Line event and so on. Empty when `theme.voice.sendTools` is `false`. |
| `invokeTool(name, args?)` | Runs a tool and resolves with a JSON-serialisable result. Rejects for an unknown tool, invalid arguments, or a session that has already ended. Send the error text back to the model so it can correct itself. |

Tips for the backend:

- Use `data.inputMode === "voice"` to switch the model to short, spoken-friendly answers, without tables or code.
- Ask the user to choose with `voice_show_choices`, and to confirm with `voice_confirm`, rather than listing options in prose, so the options can be spoken, shown and answered by number.
- `startVoiceSession` can also greet the user: any bot message that arrives while voice mode is open is read aloud.
- Tools that wait for the user (`voice_show_choices` with `waitForChoice`, `voice_confirm`, `voice_show_component` with `waitForEvent`) keep the `invokeTool` promise open until the user answers. Make sure your tool-call timeout allows for that.

## Voice tools

These tools let the backend model drive the voice screen. Their definitions are exported from `@chativa/core` as `VOICE_TOOL_DEFINITIONS`, their names as the `VOICE_TOOL` constant, and the `voice_clear` targets as `VOICE_CLEAR_TARGETS`.

| Tool | Arguments | Result | What it does |
|---|---|---|---|
| `voice_show_choices` | `choices` (1–8 `{ label, value? }`), `prompt?`, `speak?` (default `true`), `waitForChoice?` (default `false`) | `{ shown: true, count }`, or with `waitForChoice` `{ choice }` once the user picks | Shows choices as numbered buttons and reads the prompt and options aloud. Normally the pick is sent as the user's next message. With `waitForChoice: true` the tool call stays open and resolves with the picked choice instead. If the user says something that isn't a choice, it resolves with `{ choice: { label: <what they said> } }`. If voice mode closes or the choices are cleared first, it resolves with `{ choice: null, cancelled: true }`. |
| `voice_confirm` | `question`, `yesLabel?`, `noLabel?` (default: "Yes" / "No" in the user's language) | `{ confirmed: true \| false \| null, answer }` | Reads the question aloud, shows Yes/No buttons and waits. The user answers by voice ("yes", "sure", "no thanks"), by tapping or with <kbd>1</kbd> / <kbd>2</kbd>. `confirmed: null` means the answer was neither: read `answer` (what the user said) to understand it. If voice mode closes first: `{ confirmed: null, answer: "", cancelled: true }`. Fires [`voice_confirmed`](#events). |
| `voice_show_caption` | `text`, `speak?` (default `false`) | `{ shown: true }` | Puts text on screen in large type, such as an order code or an address, and optionally reads it aloud. |
| `voice_show_card` | `title?`, `subtitle?`, `image?` (URL), `imageAlt?`, `body?`, `fields?` (up to 8 `{ label, value }`), `speak?` (default `false`) | `{ shown: true }` | Shows a card. It needs at least a `title`, `body`, `image` or `fields`. Leave out `imageAlt` for a decorative image. `speak: true` reads the title and body aloud. A new card replaces the previous one. |
| `voice_show_component` | `component` (a registered GenUI component name), `props?` (object), `waitForEvent?` (default `false`) | `{ shown: true }`, or with `waitForEvent` `{ eventType, payload }` | Shows an interactive [GenUI component](#genui-components-on-the-voice-screen). Rejects when the component isn't registered on the page. Normally its events go to `connector.receiveComponentEvent("voice", …)`. With `waitForEvent: true` the tool returns the first event instead (for example a form submit). It resolves with `{ cancelled: true }` if the component is cleared or replaced, or voice mode closes first. |
| `voice_set_progress` | `step`, `total` (integers, `1 ≤ step ≤ total`), `label?` | `{ ok: true }` | Shows "Step *step* of *total*", with the label, and a progress bar. Clear it with `voice_clear` when the flow ends. |
| `voice_show_banner` | `text`, `tone?` (`"info"` (default), `"success"`, `"warning"`, `"error"`), `durationMs?` (at least 500) | `{ shown: true }` | Shows a status line across the top. It stays until cleared or replaced, or for `durationMs`. It is not read aloud. |
| `voice_handoff` | `message?`, `reason?`, `endVoice?` (default `true`) | `{ handedOff: true }` | Shows a hand-off banner (`message`, or a localised "Connecting you to a person…"), reads `message` aloud if given, fires [`voice_handoff`](#events) with `reason`, and then leaves voice mode unless `endVoice` is `false`. |
| `voice_clear` | `targets?`: any of `"card"`, `"component"`, `"progress"`, `"banner"`, `"choices"`, `"caption"` | `{ cleared: true }` | Removes items from the screen. Without `targets` it clears everything except the character. Clearing `choices` cancels a pending `waitForChoice` or `voice_confirm`; clearing `component` cancels a pending `waitForEvent`. |
| `voice_set_character` | `name?`, `subtitle?`, `avatar?` | `{ ok: true }` | Sets the character shown in the top-end corner. Fields merge over `theme.voice.character`. |
| `voice_set_context` | `data` (object) | `{ ok: true }` | Merges key/value pairs into `state.data`, which [custom screen regions](#customizing-the-voice-screen) can display (a mood, a step counter, an order number). |
| `voice_get_state` | none | `{ active, phase, muted, lang, voiceName, rate, captions, speakChoices, listenMode, canSpeak }` | Reads the user's voice settings so answers can adapt. |
| `voice_end_session` | `reason?` | `{ ended: true, reason? }` | Ends voice mode and returns to the text chat. The session closes just after the result is returned. |

Every invocation emits [`voice_tool_invoked`](#events). If you don't want the model to control the screen, set `theme.voice.sendTools: false`. Voice mode still works, with choices coming only from quick replies and buttons in ordinary messages.

A typical order flow with the new tools:

```ts
await session.invokeTool("voice_set_progress", { step: 2, total: 3, label: "Review your order" });
await session.invokeTool("voice_show_card", {
  title: "Order #4821",
  subtitle: "Pizza Margherita · Large",
  fields: [{ label: "Delivery", value: "25–35 min" }, { label: "Total", value: "$14.90" }],
});
const { confirmed } = (await session.invokeTool("voice_confirm", {
  question: "Shall I place the order?",
})) as { confirmed: boolean | null; answer: string };
if (confirmed) {
  await session.invokeTool("voice_show_banner", { text: "Order placed", tone: "success", durationMs: 4000 });
} else {
  await session.invokeTool("voice_clear", { targets: ["card", "progress"] });
}
```

## Customizing the voice screen

### Regions

`VoiceScreenRegistry` replaces any region of the screen: `"top-start"`, `"top-end"`, `"banner"`, `"progress"`, `"center"`, `"card"`, `"component"`, `"caption"`, `"choices"`, `"history"` or `"footer"`. A renderer runs on every state change and receives a `VoiceScreenContext`:

| Field | Description |
|---|---|
| `state` | The live `VoiceModeState`: `active`, `phase` (`"idle" \| "listening" \| "processing" \| "speaking"`), `muted`, `transcript`, `caption`, `choices`, `choicesPrompt`, `character` (merged with `theme.voice.character`), `data`, `error`, `card`, `component` (`{ name, props }`), `progress` (`{ step, total, label? }`), `banner` (`{ text, tone }`), `lang` and `voiceName` (the user's picks in the settings; empty for the defaults). |
| `theme` | The current `ThemeConfig`. |
| `messages` | The transcript so far, voice turns included. |
| `actions` | `end()`, `toggleMute()`, `interrupt()`, `choose(choice)`, `say(text)`, `listen()`, `stopListening()`, `setLanguage(lang)`, `setVoice(voiceName)`, `componentEvent(eventType, payload)`. |

Return a string (rendered as text, never HTML), a DOM `Node` or a Lit `TemplateResult`. Return `null` or `undefined` to keep the built-in content.

```ts
import { VoiceScreenRegistry } from "@chativa/core";
import { html } from "lit";

// Show the character with a mood the backend sets through voice_set_context.
VoiceScreenRegistry.register("top-end", ({ state }) =>
  html`<strong>${state.character.name ?? "Assistant"}</strong>
       ${state.data.mood ? html`<span> · ${String(state.data.mood)}</span>` : ""}`);

// An extra "Talk to a human" button in the footer.
VoiceScreenRegistry.register("footer", ({ actions }) =>
  html`<button @click=${() => actions.say("I want to talk to a human")}>Talk to a human</button>
       <button @click=${() => actions.end()}>End</button>`);
```

Remove a renderer with `VoiceScreenRegistry.unregister(region)`. A renderer that throws is logged, and the built-in content is shown instead.

Two regions interact with the footer:

- A custom `history` renderer is always shown (it isn't a drawer), and the built-in "Show conversation" button is hidden.
- A custom `footer` replaces the built-in buttons, so nothing can open the built-in settings panel or history drawer. Use `actions.setLanguage()` / `actions.setVoice()` or your own `history` region if you need them.

The screen is the `<chativa-voice-mode>` element. Restyle it from outside with its CSS parts: `screen`, `top-start`, `top-end`, `banner`, `progress`, `body`, `center`, `orb`, `card`, `component`, `caption`, `transcript`, `choices`, `choice`, `history`, `settings`, `footer` and `character`. The orb's live microphone level is the `--chativa-voice-level` custom property (see [Microphone visualizer](#microphone-visualizer)).

### GenUI components on the voice screen

`voice_show_component` and `context.voice.showComponent()` look component names up through a resolver: `VoiceScreenRegistry.setComponentResolver(resolver)`, where `resolver(name)` returns a custom-element class or `undefined`. **Importing `@chativa/genui` sets the resolver to its `GenUIRegistry`** on import, so every built-in GenUI component (`genui-date-picker`, `genui-rating`, `genui-form`, …) and every component you [register](./genui/custom-component.md) can be shown in voice mode. Without `@chativa/genui` on the page, `voice_show_component` rejects with "Unknown component".

```ts
import "@chativa/genui"; // registers the components and the voice-screen resolver
```

The element is created once per component name and gets the `props` as properties. Its `sendEvent(eventType, payload)` calls go to the voice controller, which emits [`voice_component_event`](#events) and then:

- resolves a pending `voice_show_component` call made with `waitForEvent: true`, or
- forwards the event to the connector as `receiveComponentEvent("voice", eventType, payload, { component: name })`.

There is no event channel from the server back to an on-screen component (its `listenEvent` does nothing). Answer with a spoken reply, or replace or clear the component. You can plug in your own resolver instead (`setComponentResolver(null)` removes it), and `VoiceScreenRegistry.resolveComponent(name)` looks a name up.

### From a connector: `context.voice`

The `ChativaContext` injected through `setContext()` has a `voice` facade. A connector can use it to drive the screen directly, without going through the tools:

| Method | Description |
|---|---|
| `getState()` | The current `VoiceModeState`. |
| `isActive()` | Whether voice mode is open. |
| `start()` / `end()` | Open or close voice mode. `start()` resolves `false` when speech recognition is unavailable. |
| `setCharacter(character)` | Merge into the character on screen. |
| `setData(patch)` | Merge into `state.data` for custom regions. |
| `showChoices(choices, prompt?, speak?)` | Show choices and, unless `speak` is `false`, read them aloud. |
| `showCaption(text)` | Put text on screen in large type. |
| `speak(text)` | Read text aloud and caption it. |
| `showCard(card)` | Show a `VoiceCard` (`{ title?, subtitle?, image?, imageAlt?, body?, fields? }`); `null` removes it. |
| `showComponent(name, props?)` | Show a GenUI component by name. Its events go to `receiveComponentEvent("voice", …)`. |
| `setProgress(progress)` | Show a step indicator (`{ step, total, label? }`); `null` removes it. |
| `showBanner(text, tone?, durationMs?)` | Show a status line. `tone` defaults to `"info"`; `durationMs` > 0 hides it again. |
| `clear(targets?)` | Remove items from the screen, like `voice_clear`. Without targets, everything but the character. |
| `setLanguage(lang)` / `setVoice(voiceName)` | Change the recognition and speech language, or the synthesizer voice (`""` for the default), as the settings panel does. |

```ts
setContext(context: ChativaContext): void {
  this.context = context;
}

private onAgentHandoff(agent: { name: string; photo: string }) {
  this.context?.voice.setCharacter({ name: agent.name, subtitle: "Live agent", avatar: agent.photo });
  this.context?.voice.showBanner(`${agent.name} joined`, "success", 3000);
}
```

Apart from `getState`, `isActive` and `start`, every call does nothing while voice mode is closed. The voice state is reset each time voice mode opens (except the language and voice the user picked), so set a lasting default character in `theme.voice.character`.

Host code can read the same state from `voiceStore` (exported by `@chativa/core` and `@chativa/ui`) and subscribe to it. The framework wrappers expose it too; see [Framework wrappers](#framework-wrappers).

### Icons

The input buttons use the icon names `microphone` (voice message), `dictation` and `voiceMode`, and the read-aloud action uses `readAloud`. Replace them through `theme.icons`, like the other icons.

## Framework wrappers

Every framework wrapper accepts a `voice` option, which is shorthand for `theme.voice` and is merged over it (it wins when both are given). Each also turns the voice events into its own event style, and exposes the voice-mode state with the `context.voice` actions plus `stopReadAloud()`.

| Wrapper | `voice` option | Events | State and actions |
|---|---|---|---|
| React | `<ChativaProvider voice={…}>` | `onVoiceModeStart`, `onVoiceModeEnd`, `onVoiceMessageSent`, `onVoiceTranscript`, `onVoiceChoiceSelect`, `onVoiceToolInvoke`, `onVoiceError`, `onVoiceHandoff`, `onReadAloudStart`, `onReadAloudEnd` props on `<ChatIva>` | `useChativaVoice()` |
| [Vue 3](./vue.md#voice) | `app.use(ChativaPlugin, { voice })` | `voiceModeStart`, `voiceModeEnd`, …, `readAloudEnd` | `useChativaVoice()` |
| [Vue 2](./vue2.md#voice) | `Vue.use(Chativa, { voice })` | `voice-mode-start`, `voice-mode-end`, …, `read-aloud-end` | `useChativaVoice()` |
| [Svelte](./svelte.md#voice) | `<ChativaProvider voice={…}>` | `onvoicemodestart`, …, `onreadaloudend` callback props, or `on:` events | `chativaVoice` and `readAloudMessageId` stores |
| [Angular](./angular.md#voice) | `ChativaConfig.voice`, `ChativaService.setVoiceConfig()` | `(voiceModeStart)`, …, `(readAloudEnd)` outputs | `ChativaService.voice`, `voiceState`, `readAloudMessageId`, `onVoiceStateChange()` |
| [React Native](./react-native.md#voice) | `<ChativaWebView voice>` (microphone access in the WebView) | — | — |

In React, `useChativaVoice()` returns the reactive `state`, `active`, `phase` and `readAloudMessageId`, plus the actions (`start`, `end`, `speak`, `showChoices`, `showCard`, `setLanguage`, `stopReadAloud`, …). It works anywhere in the app, not only under `<ChativaProvider>`:

```tsx
import { ChativaProvider, ChatIva, useChativaVoice, type VoiceConfig } from "@chativa/react";

// Hoisted: the provider re-applies `voice` whenever its identity changes.
const voice: VoiceConfig = { readAloud: true, listenMode: "push", languages: ["en-US", "tr-TR"] };

function TalkButton() {
  const v = useChativaVoice();
  return v.active
    ? <button onClick={() => void v.end()}>Stop ({v.phase})</button>
    : <button onClick={() => void v.start()}>Talk</button>;
}

export function App() {
  return (
    <ChativaProvider connector={connector} voice={voice}>
      <TalkButton />
      <ChatIva onVoiceTranscript={({ text }) => console.log("said:", text)} />
    </ChativaProvider>
  );
}
```

`start()` resolves `false` when no widget is mounted or speech recognition is unavailable.

## Voice metrics

`createVoiceMetrics()` from `@chativa/core` listens to the voice events and adds them up into numbers you can send to your analytics tool:

```ts
import { createVoiceMetrics } from "@chativa/core";

const metrics = createVoiceMetrics();

window.addEventListener("pagehide", () => {
  analytics.track("voice", metrics.snapshot());
});

// metrics.reset()   — start counting from zero
// metrics.dispose() — stop listening to the EventBus
```

`snapshot()` returns a `VoiceMetricsSnapshot`:

| Field | Description |
|---|---|
| `sessions` | Voice-mode sessions started. |
| `sessionMs` | Total time spent in voice mode, in ms. A running session counts up to now. |
| `endReasons` | How sessions ended, by reason (`{ user: 3, tool: 1 }`). |
| `turns` | Utterances the user finished in voice mode. |
| `avgResponseMs` | Average time from the end of an utterance (or a choice) until the reply starts being spoken, or `null` before the first reply. |
| `interruptions` | `{ user, voice }`: times the user cut the assistant off, by tap or by talking over it. |
| `choicesSelected` | Choices picked, by voice or tap. |
| `confirmations` | `{ yes, no, unclear }`: `voice_confirm` answers. |
| `toolsInvoked` | Voice tools the backend invoked, by name. |
| `errors` | Voice errors, by reason. |
| `voiceMessages` / `voiceMessageMs` | Voice messages sent, and their total length in ms. |
| `dictations` | Dictations started. |
| `readAlouds` | Read-aloud uses in the text chat. |
| `handoffs` | Hand-offs to a person. |

## Custom speech providers

Recording, recognition and speech go through three ports in `@chativa/core`: `IAudioRecorder`, `ISpeechRecognizer` and `ISpeechSynthesizer`. Importing `@chativa/ui` registers browser defaults in `SpeechRegistry`: `MediaAudioRecorder` (`getUserMedia` + `MediaRecorder`), `WebSpeechRecognizer` and `WebSpeechSynthesizer` (Web Speech API). Defaults never replace a provider you set yourself, so you can register yours before or after the import.

```ts
import {
  SpeechRegistry,
  type ISpeechSynthesizer,
  type SpeechSynthesizeOptions,
  type SpeechVoice,
} from "@chativa/core";

class CloudSynthesizer implements ISpeechSynthesizer {
  readonly name = "cloud-tts";
  private audio: HTMLAudioElement | null = null;
  private finish: (() => void) | null = null;

  isSupported() {
    return true;
  }

  async speak(text: string, opts: SpeechSynthesizeOptions): Promise<void> {
    const res = await fetch("/api/tts", { method: "POST", body: JSON.stringify({ text, ...opts }) });
    const audio = new Audio(URL.createObjectURL(await res.blob()));
    this.audio = audio;
    await new Promise<void>((resolve) => {
      this.finish = resolve;
      audio.onended = () => resolve();
      audio.onerror = () => resolve();
      audio.play().catch(() => resolve());
    });
  }

  cancel() {
    this.audio?.pause();
    this.finish?.(); // a cancelled speak() must still resolve
    this.finish = null;
  }

  /** Optional: offered in the voice settings. */
  getVoices(): SpeechVoice[] {
    return [
      { name: "aria", lang: "en-US" },
      { name: "emel", lang: "tr-TR" },
    ];
  }
}

SpeechRegistry.setSynthesizer(new CloudSynthesizer());
```

| Port | Methods | Used by |
|---|---|---|
| `IAudioRecorder` | `isSupported()`, `start()`, `stop()` → `RecordedAudio { blob, mimeType, durationMs }`, `cancel()`, optional `getLevel()` (0–1, for the meter) | Voice messages |
| `ISpeechRecognizer` | `isSupported()`, `start({ lang, interim })`, `stop()`, `abort()`, `onResult(cb)`, `onError(cb)`, `onEnd(cb)` | Dictation, voice mode |
| `ISpeechSynthesizer` | `isSupported()`, `speak(text, { lang, voice?, rate?, pitch? })`, `cancel()`, optional `getVoices()` → `SpeechVoice[]` (`{ name, lang }`) | Voice mode, read aloud, the voice picker |

Report failures as a `SpeechError` with a `reason`: `"not-allowed"`, `"no-speech"`, `"network"`, `"unsupported"`, `"aborted"` or `"unknown"`. The UI shows a localised message for each one. `SpeechRegistry.setRecognizer(null)` (or a provider whose `isSupported()` returns `false`) hides the features that depend on it. If no synthesizer can speak, voice mode still works with captions only, and the read-aloud button is hidden.

The synthesizer receives the language and voice (the user's picks in the voice settings, else `theme.voice.lang` and `theme.voice.voiceName`; for the Web Speech default, a `SpeechSynthesisVoice.name`), plus `theme.voice.rate` and `theme.voice.pitch`. `voice` is the `name` of one of the voices `getVoices()` returned.

## Configuration reference

All fields live under `theme.voice` and are optional. Schema: [`schemas/theme.schema.json`](https://github.com/AimTune/chativa/blob/main/schemas/theme.schema.json) → `voice`.

| Field | Default | Description |
|---|---|---|
| `messages` | `true` | Microphone button for voice messages. |
| `dictation` | `true` | Dictation button (still opt-in per connector). |
| `mode` | `true` | Voice-mode button and screen. |
| `readAloud` | `false` | "Read aloud" button on bot messages in the text chat. Needs a speech synthesizer, no connector support. |
| `lang` | active UI locale | BCP-47 language for recognition and speech. |
| `rate` | `1` | Speaking rate, 0.5–2. |
| `pitch` | `1` | Speaking pitch, 0–2. |
| `voiceName` | none | Synthesizer voice name. |
| `maxRecordingSeconds` | `120` | Longest voice message. Recording stops and sends there. |
| `listenMode` | `"auto"` | `"auto"`: hands-free, the microphone reopens after each reply. `"push"`: [push-to-talk](#push-to-talk), hold the orb or <kbd>Space</kbd>. |
| `autoListen` | `true` | Reopen the microphone after each spoken reply (in `"auto"` mode). |
| `bargeIn` | `false` | Keep listening while the assistant speaks so the user can [cut in](#barge-in). Use with headphones or echo cancellation. |
| `speakChoices` | `true` | Read choices aloud as well as showing them. |
| `showCaptions` | `true` | Show the assistant's words on the voice screen. |
| `showTranscript` | `true` | Show what the user is saying while they speak. |
| `sendTools` | `true` | Hand the voice tools to the connector in `VoiceSession.tools`. |
| `languages` | only the active language | BCP-47 languages offered in the voice [settings](#settings-language-and-voice). |
| `showSettings` | `true` | Settings button (language, voice) on the voice screen. It still shows only when there is something to pick. |
| `showHistory` | `true` | "Show conversation" drawer on the voice screen. |
| `visualizer` | `true` | Animate the orb with the live [microphone level](#microphone-visualizer). |
| `character.{name,subtitle,avatar}` | none | The character shown on the voice screen. |

## Events

| Event | Payload |
|---|---|
| `voice_message_sent` | `{ messageId, durationMs, mimeType }` |
| `voice_message_transcribed` | `{ messageId, transcript }` |
| `voice_mode_started` | `{ lang }` |
| `voice_mode_ended` | `{ reason: "user" \| "tool" \| "error" \| "destroyed" }` |
| `voice_transcript` | `{ text }` |
| `voice_speech_started` | `{ text }` |
| `voice_speech_ended` | `{ interrupted }` |
| `voice_interrupted` | `{ by: "user" \| "voice" }` |
| `voice_choice_selected` | `{ label, value }` |
| `voice_confirmed` | `{ confirmed: boolean \| null, answer }` |
| `voice_tool_invoked` | `{ name, args }` |
| `voice_component_event` | `{ component, eventType, payload }` |
| `voice_handoff` | `{ reason? }` |
| `voice_settings_changed` | `{ lang, voiceName }` |
| `voice_mute_changed` | `{ muted }` |
| `voice_dictation_started` | `undefined` |
| `voice_dictation_ended` | `{ text }` |
| `voice_read_aloud_started` | `{ messageId }` |
| `voice_read_aloud_ended` | `{ messageId }` |
| `voice_error` | `{ reason: SpeechErrorReason, source?: "recording" \| "recognition" \| "synthesis" }` |

When each one fires is described in the [EventBus reference](./events.md#events).

## Accessibility

- The voice screen is a modal dialog (`role="dialog"`, `aria-modal="true"`). Focus moves to the orb when it opens and back to the input when it closes. The chat behind it is `inert`.
- <kbd>Escape</kbd> closes the settings panel, then the history drawer, and then ends voice mode. A further <kbd>Escape</kbd> closes the widget. While recording a voice message, <kbd>Escape</kbd> discards the recording. While dictating, it stops dictation.
- <kbd>1</kbd>–<kbd>9</kbd> pick the choice with that number (`aria-keyshortcuts` is set on each button), except while focus is in a text field or picker.
- In push-to-talk mode the orb is held with <kbd>Space</kbd> or <kbd>Enter</kbd> as well as with a pointer (`aria-keyshortcuts="Space"`).
- Phase changes ("Listening…", "Thinking…", "Speaking…") are announced through an `aria-live="polite"` region, banners through `role="status"`, and errors through `role="alert"`. The step indicator is a `progressbar` with its step text as `aria-valuetext`.
- The audio player's waveform is a keyboard-operable slider, and the speed button announces the current speed.
- Choices are both read aloud and shown, so they work without sight and without hearing. Captions and the live transcript can be turned off with `showCaptions` / `showTranscript`, and the visualizer respects `prefers-reduced-motion`.
- Every label is localised in all bundled languages (the `voice.*` keys in [i18n](./i18n.md)).

## Browser support and permissions

- **Microphone permission.** Voice messages, dictation and voice mode ask for microphone access the first time they are used. If the user denies it, the input or voice screen shows "Microphone access was denied", and `voice_error` fires with `reason: "not-allowed"`.
- **HTTPS.** Browsers expose the microphone only in a secure context: HTTPS, or `http://localhost` during development. On plain HTTP `navigator.mediaDevices` is missing, so the default recorder reports itself as unsupported and the microphone button stays hidden.
- **Speech recognition.** The default recognizer needs the Web Speech API (`SpeechRecognition` or `webkitSpeechRecognition`). Chromium-based browsers and Safari provide it, but Firefox doesn't, so there the dictation and voice-mode buttons stay hidden while voice messages keep working. Some browsers send the audio to an online service for recognition, which fails offline with a `network` error. To support every browser, or to keep audio on your own servers, [register your own recognizer](#custom-speech-providers).
- **Speech synthesis** uses the voices installed on the device, so the voice and the language coverage differ between platforms. Set `lang` and, if needed, `voiceName`, offer `languages` in the settings, or register a cloud synthesizer.
- **Embedding in an iframe** requires `allow="microphone"` on the `<iframe>`.
- **React Native.** Inside `@chativa/rn-webview` the microphone needs native permissions, and Android's System WebView has no speech recognition. See [React Native → Voice](./react-native.md#voice).

## Trying it out

[`DummyConnector`](./connectors/dummy.md#voice) implements every voice feature, so the [sandbox](./sandbox.md) shows all of them:

- **Voice message:** the dummy marks your recording as read and replies with it played back as a bot `audio` message with a transcript. A moment later it sends a transcript of your own recording through `onAudioTranscript`, which appears under your bubble.
- **Dictation:** the dummy announces `dictation: true`.
- **Read aloud:** turn on "Read aloud (text chat)" in the sandbox and use the button under any bot message.
- **Voice mode:** the dummy acts as the backend. It sets the character to "Ava", greets you, and answers spoken turns using the voice tools. Say:

| Say | What happens |
|---|---|
| "options" / "menu" | `voice_show_choices` with Pizza, Burger and Salad. The pick comes back as your next message. |
| "pick" | `voice_show_choices` with `waitForChoice: true` (Small, Medium, Large). The tool returns your pick. |
| "quick" | A normal message with quick-reply chips, read and shown as choices. |
| "order" | `voice_set_progress` (step 2 of 3) and `voice_show_card` with an order summary. |
| "confirm" | `voice_confirm` "Shall I place the order?". Yes completes the progress and shows a success banner; no clears the card and progress. |
| "date" | `voice_show_component` with `genui-date-picker` and `waitForEvent: true`. The tool returns the picked date. |
| "rate" | `voice_show_component` with `genui-rating`. The rating arrives through `receiveComponentEvent("voice", …)`. |
| "code" | `voice_show_caption` puts `ORDER-4821` on screen. |
| "banner" | `voice_show_banner` "Searching flights…" for 4 seconds. |
| "agent" / "human" | `voice_handoff`: a banner, the spoken message, then back to the text chat, where a dummy agent answers. |
| "clear" | `voice_clear` with no targets. |
| "goodbye" | A farewell, then `voice_end_session`. |
| anything else | "You said: …" |

"date" and "rate" need `@chativa/genui`, which the sandbox loads.

The sandbox **Features** tab has switches for the `theme.voice` options (voice messages, speech-to-text, voice mode, auto-listen, read choices aloud, captions, send voice tools, settings button, conversation drawer, mic level visualizer, read aloud, barge-in, push-to-talk and a language picker with English, Turkish and German) and for the simulated server capabilities (`DummyConnector.setCapabilities({ voiceMessage, dictation, voiceMode })`), plus a field for the character name.
