#!/usr/bin/env node
/**
 * Usta showcase → web docs. Puts each scenario's media on the doc pages where
 * its feature is explained, in both doc trees (website/docs/ and docs/).
 *
 *   node scripts/usta/showcase/docs-media.mjs --write   # update the pages
 *   node scripts/usta/showcase/docs-media.mjs --check   # exit 1 if a page is stale (CI)
 *
 * A scenario opts in with `docs: [{ block, label }]`. Each block below names a
 * page and the heading it belongs under. The block is written between
 *   <!-- usta:media <block> -->  …  <!-- /usta:media -->
 * markers; everything between them is generated, so edit scenarios.mjs, not
 * the page. Images point at the `usta-showcase` branch's `latest/` folder, so
 * every release refreshes them without a docs commit.
 *
 * The first --write places the markers: `replace: true` blocks replace the
 * section body under the heading (the old hand-made "Visual reference"
 * tables), the others are inserted right below the heading.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SCENARIOS } from "./scenarios.mjs";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "..");
export const MEDIA_BASE = "https://raw.githubusercontent.com/AimTune/chativa/usta-showcase/latest";

/** Where each block lives. `page` is relative to website/docs/ and docs/. */
export const BLOCKS = {
  tour: {
    page: "intro",
    heading: "## A 60-second tour",
    intro: "This is what an agent conversation looks like: the bot calls tools, pauses for the user's approval, then streams a custom component.",
  },
  "message-types": {
    page: "message-types/built-in",
    heading: "## Visual reference",
    replace: true,
    column: "Type",
  },
  "genui-built-in": {
    page: "genui/built-in",
    heading: "## Visual reference",
    replace: true,
    column: "Component",
  },
  "genui-custom": {
    page: "genui/custom-component",
    heading: "## 1. Extend `GenUIElement`",
    before: true,
    title: "## What custom components look like",
    intro: "Components from the sandbox (`apps/sandbox/src/components/`), streamed by the dummy connector. Each one is an ordinary Web Component registered with `GenUIRegistry.register()`.",
    column: "Component",
  },
  hitl: {
    page: "connectors/mekik",
    heading: "## Human-in-the-loop",
    intro: "An interrupt that mounts the sandbox's `approval-form` component: the run waits until the user answers.",
    column: "Example",
  },
  "tool-calls": {
    page: "message-actions",
    heading: "## Tool-call cards",
    column: "Example",
  },
  "voice-mode": {
    page: "voice",
    heading: "## Voice mode",
    intro: "Voice mode in the sandbox. The dummy connector plays the backend and drives the screen with the [voice tools](#voice-tools); the speech is scripted so the release captures can run without a microphone.",
    column: "Screen",
  },
  "voice-messages": {
    page: "voice",
    heading: "## Voice messages",
  },
};

/**
 * Marker style per tree: website/docs/ is compiled as MDX, which rejects HTML
 * comments, so it gets MDX comments; docs/ is GitHub markdown.
 */
const MARKERS = {
  mdx: { start: (key) => `{/* usta:media ${key} */}`, end: "{/* /usta:media */}" },
  html: { start: (key) => `<!-- usta:media ${key} -->`, end: "<!-- /usta:media -->" },
};

function mediaFile(id) {
  const s = SCENARIOS.find((x) => x.id === id);
  return s.video ? `${id}.gif` : `${id}.desktop.png`;
}

/** The generated markdown for one block (same in both trees: absolute URLs, plain HTML images). */
export function renderBlock(key, scenarios = SCENARIOS, style = "html") {
  const { start: START, end: END } = MARKERS[style];
  const def = BLOCKS[key];
  const items = scenarios.flatMap((s) => (s.docs ?? []).filter((d) => d.block === key).map((d) => ({ s, d })));
  const lines = [START(key)];
  if (def.title) lines.push(def.title, "");
  if (def.intro) lines.push(def.intro, "");
  if (items.length === 1 && !def.column) {
    const { s } = items[0];
    lines.push(`<p align="center"><img src="${MEDIA_BASE}/${mediaFile(s.id)}" width="380" alt="${s.title}" /></p>`);
  } else if (items.length) {
    lines.push(`| ${def.column ?? "Feature"} | Preview |`, "|---|---|");
    for (const { s, d } of items) {
      lines.push(`| ${d.label ?? s.title} | <img src="${MEDIA_BASE}/${mediaFile(s.id)}" width="300" alt="${s.title}" /> |`);
    }
  }
  lines.push("", `<sub>Captured automatically from the [sandbox](https://chativa.aimtune.dev/sandbox/) on every release.</sub>`, END);
  return lines.join("\n");
}

/** Apply one block to a page's text. Returns the new text. */
export function applyBlock(text, key, block, style = "html") {
  const { start: START, end: END } = MARKERS[style];
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const body = block.split("\n").join(nl);
  const start = text.indexOf(START(key));
  if (start >= 0) {
    const end = text.indexOf(END, start);
    if (end < 0) throw new Error(`unterminated ${START(key)}`);
    return text.slice(0, start) + body + text.slice(end + END.length);
  }
  const def = BLOCKS[key];
  const lines = text.split(nl);
  const h = lines.findIndex((l) => l.trim() === def.heading);
  if (h < 0) throw new Error(`heading "${def.heading}" not found`);
  if (def.before) {
    lines.splice(h, 0, body, "");
    return lines.join(nl);
  }
  if (def.replace) {
    let next = lines.findIndex((l, i) => i > h && /^#{1,2} /.test(l));
    if (next < 0) next = lines.length;
    lines.splice(h + 1, next - h - 1, "", body, "");
    return lines.join(nl);
  }
  lines.splice(h + 1, 0, "", body);
  return lines.join(nl);
}

function pageFiles(page) {
  return [
    [join(ROOT, "website", "docs"), "mdx"],
    [join(ROOT, "docs"), "html"],
  ]
    .map(([dir, style]) => ({ style, file: [`${page}.md`, `${page}.mdx`].map((f) => join(dir, f)).find(existsSync) }))
    .filter((x) => x.file);
}

if (process.argv[1]?.endsWith("docs-media.mjs")) {
  const write = process.argv.includes("--write");
  const stale = [];
  for (const key of Object.keys(BLOCKS)) {
    const files = pageFiles(BLOCKS[key].page);
    if (!files.length) {
      console.error(`usta docs-media: no page for block "${key}" (${BLOCKS[key].page})`);
      process.exit(2);
    }
    for (const { file, style } of files) {
      const before = readFileSync(file, "utf8");
      const after = applyBlock(before, key, renderBlock(key, SCENARIOS, style), style);
      if (after !== before) {
        stale.push(file.slice(ROOT.length + 1).replace(/\\/g, "/"));
        if (write) writeFileSync(file, after);
      }
    }
  }
  if (!stale.length) console.log("usta docs-media: OK");
  else if (write) console.log(`usta docs-media: updated ${stale.length} page(s):\n  ${stale.join("\n  ")}`);
  else {
    console.error(`usta docs-media: ${stale.length} page(s) out of date — run \`node scripts/usta/showcase/docs-media.mjs --write\`:\n  ${stale.join("\n  ")}`);
    process.exit(1);
  }
}
