#!/usr/bin/env node
/**
 * Usta showcase — assemble a release's media set.
 *
 *   node scripts/usta/showcase/publish.mjs --tag v0.20.0 --captured <dir> --previous <dir> --plan plan.json --out <dir>
 *
 * - Copies every freshly captured file from --captured.
 * - Carries over the previous release's files for scenarios the plan marked
 *   "unchanged", so every release folder is complete on its own.
 * - Writes <out>/manifest.json (merged, each entry says captured or carried
 *   over and why), <out>/GALLERY.md (every feature, grouped by tag) and
 *   <out>/RELEASE_NOTES.md (only the features this release changed; empty
 *   when nothing changed visually).
 *
 * Media URLs in GALLERY.md point at the `usta-showcase` branch:
 *   https://raw.githubusercontent.com/<repo>/usta-showcase/<tag>/<file>
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SCENARIOS, TAGS } from "./scenarios.mjs";

const args = process.argv.slice(2);
const arg = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const TAG = arg("--tag");
const CAPTURED = arg("--captured");
const PREVIOUS = arg("--previous");
const OUT = arg("--out");
const REPO = arg("--repo", process.env.GITHUB_REPOSITORY ?? "AimTune/chativa");
const BRANCH = arg("--branch", "usta-showcase");
if (!TAG || !CAPTURED || !OUT) {
  console.error("usage: publish.mjs --tag <tag> --captured <dir> --out <dir> [--previous <dir>] [--plan plan.json]");
  process.exit(2);
}

const readJson = (p) => (p && existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);
const captured = readJson(join(CAPTURED, "manifest.json")) ?? { scenarios: [] };
const previous = PREVIOUS ? readJson(join(PREVIOUS, "manifest.json")) : null;
const planDoc = readJson(arg("--plan"));
const reasonOf = Object.fromEntries((planDoc?.plan ?? []).map((p) => [p.id, p]));

mkdirSync(OUT, { recursive: true });
const entries = [];
for (const s of SCENARIOS) {
  const fresh = captured.scenarios.find((c) => c.id === s.id);
  const old = previous?.scenarios.find((c) => c.id === s.id);
  const why = reasonOf[s.id];
  let entry;
  if (fresh) {
    for (const f of fresh.files) copyFileSync(join(CAPTURED, f), join(OUT, f));
    entry = { ...fresh, status: "captured", reason: why?.reason ?? "captured", because: why?.because ?? [] };
  } else if (old) {
    const files = old.files.filter((f) => existsSync(join(PREVIOUS, f)));
    for (const f of files) copyFileSync(join(PREVIOUS, f), join(OUT, f));
    entry = { ...old, files, status: "carried", reason: "unchanged", carriedFrom: old.carriedFrom ?? previous.tag };
  } else {
    continue; // not captured and nothing to carry (e.g. it failed last time too)
  }
  // Keep the GIF next to the video when CI made one.
  for (const f of [...entry.files]) {
    const gif = f.replace(/\.webm$/, ".gif");
    if (gif !== f && existsSync(join(OUT, gif)) && !entry.files.includes(gif)) entry.files.push(gif);
  }
  entries.push({ ...entry, title: s.title, tags: s.tags, readme: !!s.readme, video: !!s.video });
}

const manifest = {
  tag: TAG,
  previousTag: previous?.tag ?? null,
  commit: captured.commit,
  capturedAt: captured.capturedAt,
  viewports: captured.viewports,
  scenarios: entries,
};
writeFileSync(join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

// ── Release-notes gallery ───────────────────────────────────────────────────
const url = (f) => `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${TAG}/${f}`;
const still = (e) => e.files.find((f) => f.endsWith(".desktop.png")) ?? e.files.find((f) => /frame-.*\.png$/.test(f)) ?? e.files.find((f) => f.endsWith(".png"));
const media = (e) => e.files.find((f) => f.endsWith(".gif")) ?? still(e);
const badge = (e) => (e.status === "captured" ? (e.reason === "new" ? "🆕 new" : "🔄 updated") : `unchanged since ${e.carriedFrom}`);

const lines = [
  `## 📸 Feature showcase (${TAG})`,
  "",
  `Captured automatically by Usta from the sandbox${manifest.previousTag ? `; compared with ${manifest.previousTag}` : ""}.`,
  "",
];
const tour = entries.find((e) => e.readme && e.video && media(e));
if (tour) lines.push(`![${tour.title}](${url(media(tour))})`, "");

for (const [tag, label] of Object.entries(TAGS)) {
  const inTag = entries.filter((e) => e.tags[0] === tag && e !== tour);
  if (!inTag.length) continue;
  lines.push(`<details${inTag.some((e) => e.status === "captured") ? " open" : ""}><summary><b>${label}</b> (${inTag.length})</summary>`, "");
  lines.push("| Feature | Preview |", "|---|---|");
  for (const e of inTag) {
    const m = media(e);
    const mobile = e.files.find((f) => f.endsWith(".mobile.png"));
    const cell = m ? `<img src="${url(m)}" width="320" alt="${e.title}">` : "_no media_";
    const extra = mobile ? ` <a href="${url(mobile)}">mobile</a>` : "";
    lines.push(`| **${e.title}**<br><sub>${badge(e)}${e.failure ? " · ⚠️ capture failed" : ""}</sub>${extra} | ${cell} |`);
  }
  lines.push("", "</details>", "");
}
writeFileSync(join(OUT, "GALLERY.md"), lines.join("\n"));

// ── Release notes: only what this release changed ──────────────────────────
// Features captured again because their own files changed (or that are new)
// go into the GitHub Release. A shared-code change ("all") recaptures every
// feature, so then all of them are shown. Nothing changed visually → no
// section at all; the full set stays on the usta-showcase branch.
const changed = entries.filter((e) => e.status === "captured" && !e.failure);
const notes = [];
if (changed.length) {
  const onlyShared = changed.every((e) => e.reason === "all");
  notes.push(
    `## 📸 What changed, visually`,
    "",
    onlyShared
      ? `Shared UI code changed in this release, so every feature was captured again${manifest.previousTag ? ` and compared with ${manifest.previousTag}` : ""}.`
      : `Features whose code changed in this release${manifest.previousTag ? `, compared with ${manifest.previousTag}` : ""}.`,
    "",
  );
  const show = changed.filter((e) => media(e));
  const tourChanged = show.find((e) => e === tour);
  if (tourChanged) notes.push(`![${tour.title}](${url(media(tour))})`, "");
  const rest = show.filter((e) => e !== tour);
  if (rest.length) {
    notes.push("| Feature | Preview |", "|---|---|");
    for (const e of rest) notes.push(`| **${e.title}**<br><sub>${badge(e)}</sub> | <img src="${url(media(e))}" width="320" alt="${e.title}"> |`);
    notes.push("");
  }
  notes.push(`<sub>All features: [${TAG} gallery](https://github.com/${REPO}/blob/${BRANCH}/${TAG}/GALLERY.md) · captured and reviewed by Usta.</sub>`, "");
}
writeFileSync(join(OUT, "RELEASE_NOTES.md"), notes.join("\n"));

const n = (st) => entries.filter((e) => e.status === st).length;
console.log(`usta showcase: ${TAG}: ${n("captured")} captured, ${n("carried")} carried over → ${OUT}`);
