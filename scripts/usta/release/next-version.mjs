#!/usr/bin/env node
/**
 * Usta auto-release — decide whether `main` needs a release, and which version.
 *
 *   node scripts/usta/release/next-version.mjs [--since <tag>] [--bump auto|patch|minor|major] [--json]
 *
 * --since is the last tag that was really released (it has a GitHub Release).
 * It defaults to the newest v* tag; the workflow passes the released one, so a
 * tag whose release failed is not mistaken for a shipped version.
 *
 * A release is due when a published package changed since the last `v*` tag:
 * a non-test source/config file under packages/<name>/ (docs, tests, CI, the
 * sandbox and examples never trigger one). The bump comes from the
 * Conventional Commits since that tag (`type(scope)!: subject`):
 *
 *   breaking (`!` or "BREAKING CHANGE")  → major, or minor while still 0.x
 *   feat                                 → minor
 *   anything else                        → patch
 *
 * A commit whose message contains `[skip release]` is ignored.
 */
import { execFileSync } from "node:child_process";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 << 20 }).trim();

/** Files that end up in a published @chativa/* package. */
export function isReleasable(file) {
  if (!/^packages\/[^/]+\//.test(file)) return false;
  if (/(__tests__|\.test\.|\.spec\.|\/vitest\.config\.|\/coverage\/)/.test(file)) return false;
  if (/\.mdx?$/.test(file) && !/\/README\.md$/.test(file)) return false;
  return true;
}

const CONVENTIONAL = /^(\w+)(\([^)]*\))?(!)?:\s/;

/**
 * Pure decision step.
 * @param {string} lastTag            e.g. "v0.19.1"
 * @param {{subject: string, body: string, files: string[]}[]} commits  since lastTag, oldest first
 * @param {"auto"|"patch"|"minor"|"major"} force
 */
export function decide(lastTag, commits, force = "auto") {
  const counted = commits.filter((c) => !`${c.subject}\n${c.body}`.includes("[skip release]"));
  const releasable = [...new Set(counted.flatMap((c) => c.files).filter(isReleasable))];
  const packages = [...new Set(releasable.map((f) => f.split("/")[1]))].sort();

  let bump = "patch";
  const reasons = [];
  for (const c of counted) {
    const m = CONVENTIONAL.exec(c.subject);
    const breaking = (m && m[3] === "!") || /BREAKING[ -]CHANGE/.test(c.body);
    if (breaking) { bump = "major"; reasons.push(`breaking: ${c.subject}`); }
    else if (m?.[1] === "feat" && bump !== "major") { bump = "minor"; reasons.push(`feat: ${c.subject}`); }
  }

  const [major, minor, patch] = lastTag.replace(/^v/, "").split(".").map(Number);
  if (force !== "auto") bump = force;
  else if (bump === "major" && major === 0) bump = "minor"; // 0.x: breaking changes bump minor
  const next =
    bump === "major" ? `${major + 1}.0.0` : bump === "minor" ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;

  const release = force !== "auto" || releasable.length > 0;
  return {
    release,
    lastTag,
    version: next,
    tag: `v${next}`,
    bump,
    packages,
    reasons: release ? reasons.slice(0, 10) : ["no published package changed since " + lastTag],
    commits: counted.length,
  };
}

if (process.argv[1]?.endsWith("next-version.mjs")) {
  const args = process.argv.slice(2);
  const force = args.includes("--bump") ? args[args.indexOf("--bump") + 1] : "auto";
  const lastTag = args.includes("--since") ? args[args.indexOf("--since") + 1] : git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*");
  const SEP = "\u001e";
  const log = git("log", "--reverse", "--name-only", `--format=${SEP}%s%n%b%n${SEP}`, `${lastTag}..HEAD`);
  // The log alternates: SEP message SEP files SEP message SEP files …
  const parts = log.split(SEP);
  const parsed = [];
  for (let i = 1; i < parts.length; i += 2) {
    const [subject, ...body] = parts[i].split("\n");
    const files = (parts[i + 1] ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
    parsed.push({ subject, body: body.join("\n"), files });
  }
  const result = decide(lastTag, parsed, force);
  if (args.includes("--json")) process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  else console.log(result.release ? `${result.tag} (${result.bump}; ${result.packages.join(", ")})` : `no release: ${result.reasons[0]}`);
}
