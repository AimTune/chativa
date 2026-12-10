#!/usr/bin/env node
/**
 * Usta showcase — decide which scenarios a release has to capture again.
 *
 *   node scripts/usta/showcase/select.mjs --from v0.19.1 --to v0.20.0 [--previous <dir>] [--json]
 *
 * A scenario is captured again when
 *   - a GLOBAL_PATHS file changed (shared UI, core, sandbox, the showcase
 *     scripts themselves) → every scenario ("all"),
 *   - one of the scenario's own `paths` changed ("changed"),
 *   - it has no media from the previous release, e.g. a new scenario ("new"),
 *   - or there is no previous release at all (first run → "all").
 * Otherwise its previous media is carried over unchanged ("unchanged").
 *
 * Prints the ids to capture, comma separated (feed it to capture.mjs --only),
 * or the full plan with --json.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { GLOBAL_PATHS, SCENARIOS } from "./scenarios.mjs";

const matches = (file, prefixes) => prefixes.some((p) => file === p || file.startsWith(p));

/**
 * Pure planning step.
 * @param {string[]} changedFiles     files changed between the two tags
 * @param {object[]} scenarios        SCENARIOS
 * @param {string[]} globalPaths      GLOBAL_PATHS
 * @param {Set<string>|null} previous scenario ids with media in the previous release; null = none
 */
export function plan(allChangedFiles, scenarios, globalPaths, previous) {
  // Tests and docs never change how a feature looks.
  const changedFiles = allChangedFiles.filter((f) => !/(__tests__|\.test\.|\.spec\.)/.test(f) && !/\.mdx?$/.test(f));
  const globalHits = changedFiles.filter((f) => matches(f, globalPaths));
  return scenarios.map((s) => {
    if (!previous) return { id: s.id, capture: true, reason: "all", because: ["first showcase"] };
    if (globalHits.length) return { id: s.id, capture: true, reason: "all", because: globalHits.slice(0, 5) };
    if (!previous.has(s.id)) return { id: s.id, capture: true, reason: "new", because: [] };
    const own = changedFiles.filter((f) => matches(f, s.paths ?? []));
    if (own.length) return { id: s.id, capture: true, reason: "changed", because: own };
    return { id: s.id, capture: false, reason: "unchanged", because: [] };
  });
}

if (process.argv[1]?.endsWith("select.mjs")) {
  const args = process.argv.slice(2);
  const arg = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
  const to = arg("--to") ?? "HEAD";
  const prevDir = arg("--previous");

  // The previous media set says which commit it was captured from; diff from there.
  let previous = null;
  let from = arg("--from");
  const manifest = prevDir && join(prevDir, "manifest.json");
  if (manifest && existsSync(manifest)) {
    const m = JSON.parse(readFileSync(manifest, "utf8"));
    previous = new Set(m.scenarios.filter((s) => !s.failure).map((s) => s.id));
    from ??= m.commit;
  }
  let changed = [];
  if (from) {
    try {
      changed = execFileSync("git", ["diff", "--name-only", `${from}...${to}`], { encoding: "utf8" }).split("\n").filter(Boolean);
    } catch {
      previous = null; // unknown commit (e.g. shallow clone) → capture everything
    }
  } else {
    previous = null;
  }

  const result = plan(changed, SCENARIOS, GLOBAL_PATHS, previous);
  if (args.includes("--json")) {
    process.stdout.write(JSON.stringify({ from: from ?? null, to, plan: result }, null, 2) + "\n");
  } else {
    process.stdout.write(result.filter((r) => r.capture).map((r) => r.id).join(",") + "\n");
  }
}
