---
sidebar_position: 2
title: Built-in
description: text, image, card, buttons, quick-reply, carousel, file, video, audio, genui — and their data shapes.
---

# Built-in message types

All registered automatically by importing `@chativa/ui`.

| `type` | Component | `data` shape |
|---|---|---|
| `text` | `DefaultTextMessage` | `{ text: string }` — Markdown via `marked`. |
| `image` | `ImageMessage` | `{ src: string, alt?: string, caption?: string }` |
| `card` | `CardMessage` | `{ title: string, subtitle?: string, image?: string, buttons?: MessageAction[] }` |
| `buttons` | `ButtonsMessage` | `{ buttons: MessageAction[] }` |
| `quick-reply` | `QuickReplyMessage` | `{ actions: MessageAction[], keepActions?: boolean }` |
| `carousel` | `CarouselMessage` | `{ cards: { title, image?, actions? }[] }` |
| `file` | `FileMessage` | `{ name, size?, url?, type? }` |
| `video` | `VideoMessage` | `{ src, poster?, caption? }` |
| `audio` | `AudioMessage` (`<audio-message>`) | `{ url, mimeType?, durationMs?, transcript?, waveform? }` (`AudioMessageData`). A voice message with a play/pause button, a seekable waveform, the time, a 1× / 1.5× / 2× speed button and an optional transcript. `waveform` is an optional array of peaks between 0 and 1; without it the player decodes the audio itself, or draws placeholder bars. The user's own recordings play from a local object URL; see [Voice → Voice messages](../voice.md#voice-messages). |
| `genui` | `GenUIMessage` | `{ streamId: string }` — see [GenUI overview](../genui/overview.md). |

Numeric asterisks such as `8x4*4` are rendered literally, including inside Markdown emphasis.

`MessageAction` shape: `{ label: string, value?: string, url?: string }`. See [`schemas/messages/message-action.schema.json`](https://github.com/AimTune/chativa/blob/main/schemas/messages/message-action.schema.json).

Bot-authored `buttons` and `quick-reply` bubbles show the bot avatar, honouring the theme's `avatar.bot` URL and `showBot` flag — see [Theming → Avatars](../theming.md#avatars).

## Visual reference

{/* usta:media message-types */}
| Type | Preview |
|---|---|
| `text` (markdown, code) | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/markdown-code.desktop.png" width="300" alt="Markdown and code blocks" /> |
| `quick-reply` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/quick-reply.desktop.png" width="300" alt="Quick replies" /> |
| `buttons` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/buttons.desktop.png" width="300" alt="Buttons" /> |
| `card` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/card.desktop.png" width="300" alt="Card" /> |
| `carousel` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/carousel.desktop.png" width="300" alt="Carousel" /> |
| `file` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/file.desktop.png" width="300" alt="File attachment" /> |
| `text` with a link preview | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/link-preview.desktop.png" width="300" alt="Link preview" /> |
| `image` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/image.desktop.png" width="300" alt="Image" /> |
| `video` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/video.desktop.png" width="300" alt="Video" /> |

<sub>Captured automatically from the [sandbox](https://chativa.aimtune.dev/sandbox/) on every release.</sub>
{/* /usta:media */}

## Examples

### text

```json
{ "id": "1", "type": "text", "from": "bot", "data": { "text": "**Hi!**\n\nHow can I help?" } }
```

### card

```json
{
  "id": "2",
  "type": "card",
  "from": "bot",
  "data": {
    "title": "Pro Plan",
    "subtitle": "Best for teams",
    "image": "https://example.com/pro.png",
    "buttons": [
      { "label": "Choose Pro", "value": "select_pro" },
      { "label": "Learn more", "url": "https://example.com/pro" }
    ]
  }
}
```

### quick-reply

```json
{
  "id": "3",
  "type": "quick-reply",
  "from": "bot",
  "data": {
    "actions": [
      { "label": "Track my order", "value": "track" },
      { "label": "Talk to a human", "value": "agent" }
    ]
  }
}
```

#### `keepActions: true` — chips stay visible after selection

By default, tapping a chip dispatches `chat-action` and the chip group disappears (one-time use). Set `keepActions: true` and the chips remain in the message bubble, with the tapped one rendered as **selected** (filled with the primary color, prefixed by ✓) and the rest disabled and dimmed:

```json
{
  "id": "3",
  "type": "quick-reply",
  "from": "bot",
  "data": {
    "keepActions": true,
    "actions": [
      { "label": "📦 Track my order", "value": "track_order" },
      { "label": "↩️ Returns & refunds", "value": "returns" },
      { "label": "💬 Talk to a human", "value": "human" }
    ]
  }
}
```

Pressing the chip still fires `chat-action` and sends the message — `keepActions` only changes the visual persistence of the chip group, not the action behaviour.

### carousel

```json
{
  "id": "4",
  "type": "carousel",
  "from": "bot",
  "data": {
    "cards": [
      { "title": "Card A", "image": "https://example.com/a.png", "actions": [...] },
      { "title": "Card B", "image": "https://example.com/b.png", "actions": [...] }
    ]
  }
}
```
