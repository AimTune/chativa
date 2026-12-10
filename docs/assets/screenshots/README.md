# Screenshots

Drop-in target for every image referenced from the docs. Filenames are pinned — once you save a PNG with the listed name in the listed folder, the matching `![…](…)` in the docs starts rendering automatically.

> Capture at 2× pixel density when you can. Recommended formats: `.png` for UI, `.gif`/`.mp4` only when motion really helps.

## Hero (used by README + landing docs)

`docs/assets/screenshots/hero/`

| Filename | Where it's used | What it should show |
|---|---|---|
| `hero-closed-open.png` | [README](../../../README.md), [docs/getting-started.md](../../getting-started.md) | The widget closed (just the launcher button) on the left, the same widget open with a sample conversation on the right. Light background, default theme. |
| `architecture.png` | [docs/architecture.md](../../architecture.md) | The hexagonal architecture diagram exported from a Figma/draw.io render. PNG export of the same mermaid diagram is fine if you'd rather skip Figma. |
| `window-modes.png` | [docs/theming.md](../../theming.md#window-modes) | Four panels side by side: `popup`, `side-panel`, `fullscreen`, `inline`. |

## Sandbox (used by docs/sandbox.md and feature pages)

`docs/assets/screenshots/sandbox/`

| Filename | Where it's used | What it should show |
|---|---|---|
| `overview.png` | [docs/sandbox.md](../../sandbox.md) | Full sandbox view with the customisation panel + injected widget visible. |
| `survey-screen.png` | [docs/survey.md](../../survey.md) | The survey overlay (`mode: "screen"`) with stars + comment field. |
| `multi-conversation.png` | [docs/multi-conversation.md](../../multi-conversation.md) | The conversation list view inside the popup. |

## Built-in message types, GenUI components, custom components, tool calls, human in the loop

These are no longer captured by hand. Usta (`.github/workflows/usta-showcase.yml`) drives the sandbox on every release and publishes the images to the [`usta-showcase`](https://github.com/AimTune/chativa/tree/usta-showcase/latest) branch. The doc pages show them through generated `usta:media` blocks.

To add or change one:

1. Edit the scenario in `scripts/usta/showcase/scenarios.mjs`. Its `docs: [{ block, label }]` field says which page shows it; the blocks are defined in `scripts/usta/showcase/docs-media.mjs`.
2. Run `node scripts/usta/showcase/docs-media.mjs --write` and commit the pages. CI fails if they are out of date.
3. The images appear on the next release, or on the PR's showcase dry run.

## Chrome extension

`docs/assets/screenshots/extension/`

| Filename | Used in |
|---|---|
| `popup.png` | [docs/chrome-extension.md](../../chrome-extension.md) — opening shot. |
| `load-unpacked.png` | [docs/chrome-extension.md](../../chrome-extension.md#install) — the `chrome://extensions` page right after Load Unpacked. |
| `inject.png` | [docs/chrome-extension.md](../../chrome-extension.md#usage) — popup on one side, host page with injected widget on the other. |

## Chrome extension — toolbar icons

`apps/chrome-extension/public/icons/`

These are not docs screenshots — they're shipped inside the built extension and referenced from `manifest.json`. Drop the four PNGs and the build copies them into `dist/icons/` automatically (see [vite.config.ts](../../../apps/chrome-extension/vite.config.ts)).

| Filename | Size | Used by |
|---|---|---|
| `icon-16.png` | 16 × 16 | Toolbar icon (browser action). |
| `icon-32.png` | 32 × 32 | High-DPI toolbar. |
| `icon-48.png` | 48 × 48 | `chrome://extensions` listing. |
| `icon-128.png` | 128 × 128 | Chrome Web Store listing + install dialog. |

Square, transparent background, the same brand mark on every size — Chrome rejects mismatched icon styles in the Web Store review.

## Chrome Web Store assets (when you publish)

Not committed to the repo, but useful to keep in sync. The Web Store needs:

- 1 small promo tile (440 × 280)
- 1 large promo tile (920 × 680)
- 1 marquee promo tile (1400 × 560) _(only required for featured listings)_
- 1–5 screenshots (1280 × 800 or 640 × 400)

You can re-use the hero / sandbox screenshots above for the listing screenshots — just resize.

## GitHub social card

`public/og-cover.png` (1280 × 640) — referenced from `<meta property="og:image">` if you add OG tags to the GitHub Pages build later. Optional but a nice touch for shared links.
