#!/usr/bin/env node
/**
 * Usta — docs drift check.
 *
 * Compares a base ref with HEAD and reports user-facing changes that the docs
 * do not cover yet. Deterministic and offline: no network, no LLM. The Usta
 * workflow (.github/workflows/usta.yml) and the /usta-docs command run it; an
 * LLM is only involved afterwards, when there is something to fix.
 *
 *   node scripts/usta/docs-drift.mjs                 # base = origin/main
 *   node scripts/usta/docs-drift.mjs --base <ref>
 *   node scripts/usta/docs-drift.mjs --json          # machine-readable report
 *   node scripts/usta/docs-drift.mjs --strict        # exit 1 when anything is found
 *
 * Rules (see CLAUDE.md → Documentation):
 *   new-connector     a new packages/connector-* package needs a page in both doc trees
 *   undocumented      user-facing source changed but neither doc tree did
 *   mirror            a page changed in one doc tree but not in the other
 *   missing-page      a page exists in one doc tree only
 *   sidebar           a website/docs page is not registered in website/sidebars.ts
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");

/** Pages that intentionally exist in one tree only (tracked in #95). */
export const MIRROR_EXCEPTIONS = new Set(["concepts", "intro", "assets/screenshots/README"]);

/** Source paths whose changes are user-facing (public API, config, events, schemas). */
export const USER_FACING = [
  { re: /^packages\/[^/]+\/src\/index\.ts$/, why: "public exports" },
  { re: /^packages\/angular\/src\/public-api\.ts$/, why: "public exports" },
  { re: /^packages\/core\/src\/domain\/value-objects\/Theme\.ts$/, why: "theme / widget options" },
  { re: /^packages\/core\/src\/domain\/ports\/IConnector\.ts$/, why: "connector contract" },
  { re: /^packages\/core\/src\/application\/EventBus\.ts$/, why: "events" },
  { re: /^packages\/connector-[^/]+\/src\/[^/]+Connector\.ts$/, why: "connector behaviour / options" },
  { re: /^packages\/ui\/src\/chat-ui\/[^/]+\.ts$/, why: "UI component" },
  { re: /^packages\/genui\/src\/components\/[^/]+\.ts$/, why: "GenUI component" },
  { re: /^schemas\/.+\.json$/, why: "schema (configuration shape)" },
];

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 }).trim();
}

function listPages(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.mdx?$/.test(name)) out.push(relative(dir, p).split(sep).join("/").replace(/\.mdx?$/, ""));
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

/** Page id of a doc file, or null when the path is not a doc page. */
export function pageId(file) {
  const m = /^(?:website\/docs|docs)\/(.+)\.mdx?$/.exec(file);
  return m ? m[1] : null;
}

/** Ids referenced from website/sidebars.ts (string items and `id:` fields). */
export function sidebarIds(source) {
  const ids = new Set();
  for (const m of source.matchAll(/(?:id:\s*)?["']([a-z0-9][\w./-]*)["']/gi)) ids.add(m[1]);
  return ids;
}

/**
 * Pure core of the check: everything it needs comes in as data, so it can be
 * tested without a git repository.
 *
 * @param {object} input
 * @param {{status: string, path: string}[]} input.changes  name-status diff base...HEAD
 * @param {Record<string, string>} input.addedLines         path → added lines of its diff
 * @param {string[]} input.sitePages                         page ids under website/docs
 * @param {string[]} input.mirrorPages                       page ids under docs
 * @param {string} input.sidebars                            website/sidebars.ts source
 */
export function analyze({ changes, addedLines = {}, sitePages, mirrorPages, sidebars }) {
  const findings = [];
  const changed = new Set(changes.map((c) => c.path));
  const siteChanged = new Set(changes.map((c) => c.path).filter((p) => p.startsWith("website/docs/")).map(pageId).filter(Boolean));
  const mirrorChanged = new Set(changes.map((c) => c.path).filter((p) => p.startsWith("docs/")).map(pageId).filter(Boolean));
  const site = new Set(sitePages);
  const mirror = new Set(mirrorPages);

  // 1. New connector packages.
  const newConnectors = new Set();
  for (const c of changes) {
    const m = /^packages\/connector-([^/]+)\/package\.json$/.exec(c.path);
    if (m && c.status.startsWith("A")) newConnectors.add(m[1]);
  }
  for (const name of newConnectors) {
    const id = `connectors/${name}`;
    const missing = [!site.has(id) && `website/docs/${id}.md`, !mirror.has(id) && `docs/${id}.md`].filter(Boolean);
    if (missing.length) {
      findings.push({ rule: "new-connector", severity: "error", file: `packages/connector-${name}/package.json`, message: `New connector "${name}" has no doc page: add ${missing.join(" and ")} and list it in docs/connectors/overview.md.` });
    }
  }

  // 2. User-facing source changes with no doc change at all.
  const docsTouched = siteChanged.size > 0 || mirrorChanged.size > 0;
  if (!docsTouched) {
    for (const c of changes) {
      if (c.status.startsWith("D")) continue;
      const rule = USER_FACING.find((r) => r.re.test(c.path));
      if (!rule) continue;
      if (/__tests__|\.test\.|\.spec\./.test(c.path)) continue;
      const added = addedLines[c.path];
      // An edit that adds nothing (pure deletion / whitespace) is not a new feature.
      if (added !== undefined && !added.split("\n").some((l) => l.trim() && !/^\s*(\/\/|\*|\/\*)/.test(l))) continue;
      findings.push({ rule: "undocumented", severity: "warning", file: c.path, message: `${rule.why} changed, but neither website/docs/ nor docs/ was updated.` });
    }
  }

  // 3. Mirror parity for pages changed in this diff.
  for (const id of new Set([...siteChanged, ...mirrorChanged])) {
    if (MIRROR_EXCEPTIONS.has(id)) continue;
    const inSite = siteChanged.has(id);
    const inMirror = mirrorChanged.has(id);
    if (inSite && !inMirror && mirror.has(id)) findings.push({ rule: "mirror", severity: "warning", file: `website/docs/${id}.md`, message: `Changed in website/docs/ but docs/${id}.md was not updated.` });
    if (inMirror && !inSite && site.has(id)) findings.push({ rule: "mirror", severity: "warning", file: `docs/${id}.md`, message: `Changed in docs/ but website/docs/${id}.md was not updated.` });
  }

  // 4. Pages that exist in one tree only (whole repo).
  for (const id of site) if (!mirror.has(id) && !MIRROR_EXCEPTIONS.has(id)) findings.push({ rule: "missing-page", severity: "error", file: `website/docs/${id}.md`, message: `No docs/${id}.md mirror.` });
  for (const id of mirror) if (!site.has(id) && !MIRROR_EXCEPTIONS.has(id)) findings.push({ rule: "missing-page", severity: "error", file: `docs/${id}.md`, message: `No website/docs/${id}.md page (not published on the site).` });

  // 5. Every site page must be in the sidebar.
  const ids = sidebarIds(sidebars);
  for (const id of site) if (!ids.has(id)) findings.push({ rule: "sidebar", severity: "error", file: "website/sidebars.ts", message: `Page "${id}" is not registered in website/sidebars.ts.` });

  return { findings, changedFiles: changed.size };
}

function collect(base) {
  const mergeBase = git(["merge-base", base, "HEAD"]);
  const nameStatus = git(["diff", "--name-status", "--no-renames", mergeBase, "HEAD"]);
  // Include uncommitted work too, so /usta-docs works before committing.
  const worktree = git(["diff", "--name-status", "--no-renames", "HEAD"]);
  const untracked = git(["ls-files", "--others", "--exclude-standard"]);
  const byPath = new Map();
  for (const line of [nameStatus, worktree].join("\n").split("\n").filter(Boolean)) {
    const [status, path] = line.split("\t");
    if (!byPath.has(path) || status.startsWith("A")) byPath.set(path, status);
  }
  for (const path of untracked.split("\n").filter(Boolean)) byPath.set(path, "A");
  const changes = [...byPath].map(([path, status]) => ({ path, status }));

  const addedLines = {};
  for (const { path, status } of changes) {
    if (!USER_FACING.some((r) => r.re.test(path))) continue;
    if (status.startsWith("A")) continue; // whole file is new: counts as added
    const diff = git(["diff", "--unified=0", mergeBase, "--", path]);
    addedLines[path] = diff.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1)).join("\n");
  }
  return {
    mergeBase,
    changes,
    addedLines,
    sitePages: listPages(join(ROOT, "website", "docs")),
    mirrorPages: listPages(join(ROOT, "docs")),
    sidebars: readFileSync(join(ROOT, "website", "sidebars.ts"), "utf8"),
  };
}

function format({ findings, changedFiles }, base) {
  if (!findings.length) return `usta docs-drift: OK (${changedFiles} changed files vs ${base})`;
  const lines = [`usta docs-drift: ${findings.length} finding(s) vs ${base}`];
  for (const f of findings) lines.push(`  [${f.severity}] ${f.rule.padEnd(13)} ${f.file}\n      ${f.message}`);
  return lines.join("\n");
}

if (process.argv[1]?.endsWith("docs-drift.mjs")) {
  const args = process.argv.slice(2);
  const base = args.includes("--base") ? args[args.indexOf("--base") + 1] : "origin/main";
  const data = collect(base);
  const report = analyze(data);
  if (args.includes("--json")) process.stdout.write(JSON.stringify({ base, mergeBase: data.mergeBase, ...report }, null, 2) + "\n");
  else console.log(format(report, base));
  if (args.includes("--strict") && report.findings.length) process.exit(1);
}
