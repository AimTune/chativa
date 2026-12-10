---
sidebar_position: 3
title: Built-in components
description: Out-of-the-box GenUI components — text, card, form, alert, table, chart, list, rating, progress, and more.
---

# Built-in GenUI components

Auto-registered by importing `@chativa/genui`.

| Component name | Purpose | Key props | Emits |
|---|---|---|---|
| `genui-text` | Markdown text block | `content: string` | — |
| `genui-card` | Card with title, description, optional actions | `title, description, image?, actions[]` | `chat-action` (when an action is tapped) |
| `genui-form` | Dynamic form with validation | `title?, buttonText?, fields: { name, label, type, placeholder?, required? }[]` | `form_submit` → connector; on success injects `form_success` |
| `genui-alert` | Styled alert box | `variant: "info" \| "success" \| "warning" \| "error", title?, message` | — |
| `genui-quick-replies` | Quick-reply chip group | `label?, items: { label, value?, icon? }[]` | `chat-action` |
| `genui-list` | Scrollable item list | `title?, ordered?, items: { text, secondary?, icon? }[]` | — |
| `genui-table` | Data table | `title?, columns?, rows[][]` | — |
| `genui-rating` | Star rating | `title?, maxStars?` | `rating_submit` |
| `genui-progress` | Progress bar | `label?, value (0-100), caption?, variant?` | — |
| `genui-date-picker` | Date input | `label?, min?, max?` | `date_submit` |
| `genui-chart` | Bar / line / pie chart | `type: "bar" \| "line" \| "pie", title?, labels?, datasets` | — |
| `genui-steps` | Vertical step list | `steps: { label, status, description? }[]` | — |
| `genui-image-gallery` | Grid of images | `columns?, images: { src, alt?, caption? }[]` | — |
| `genui-appointment-form` | Specialised appointment form | `fields[]` | `form_submit` |
| `genui-html` / `html` | Backend-authored raw markup ([details](./custom-component.md)) | `html: string, css?: string, unsafe?: boolean` | any `data-event` on a clicked element or submitted `<form>` |

## Visual reference

{/* usta:media genui-built-in */}
| Component | Preview |
|---|---|
| `genui-chart` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/genui-chart.desktop.png" width="300" alt="Generative UI: chart" /> |
| `genui-table` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/genui-table.desktop.png" width="300" alt="Generative UI: table" /> |
| `genui-card` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/genui-card.desktop.png" width="300" alt="Generative UI: card" /> |
| `genui-form` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/genui-form-builtin.desktop.png" width="300" alt="Generative UI: form" /> |
| `genui-alert` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/genui-alert.desktop.png" width="300" alt="Generative UI: alert" /> |
| `genui-quick-replies` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/genui-quick-replies.desktop.png" width="300" alt="Generative UI: quick replies" /> |
| `genui-list` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/genui-list.desktop.png" width="300" alt="Generative UI: list" /> |
| `genui-rating` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/genui-rating.desktop.png" width="300" alt="Generative UI: rating" /> |
| `genui-progress` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/genui-progress.desktop.png" width="300" alt="Generative UI: progress" /> |
| `genui-steps` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/genui-steps.desktop.png" width="300" alt="Generative UI: steps" /> |
| `genui-image-gallery` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/genui-image-gallery.desktop.png" width="300" alt="Generative UI: image gallery" /> |
| `genui-date-picker` | <img src="https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest/genui-date-picker.desktop.png" width="300" alt="Generative UI: date picker" /> |

<sub>Captured automatically from the [sandbox](https://chativa.aimtune.dev/sandbox/) on every release.</sub>
{/* /usta:media */}

## Using a built-in from the bot side

```ts
genUICallback(streamId, {
  type: "ui",
  component: "genui-form",
  props: {
    title: "Get in touch",
    buttonText: "Send",
    fields: [
      { name: "name",  label: "Full Name", type: "text",  placeholder: "Jane Doe", required: true },
      { name: "email", label: "Email",     type: "email", placeholder: "jane@example.com", required: true },
    ],
  },
  id: 1,
}, false);
```

When the user taps Submit, the form fires `form_submit` with `{ name, email }`. Your connector receives it via `receiveComponentEvent(streamId, "form_submit", payload)` and can stream back a `form_success` event chunk to swap the form for a success view.
