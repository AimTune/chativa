// Run: node --test scripts/usta/release/next-version.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, isReleasable } from "./next-version.mjs";

const c = (subject, files, body = "") => ({ subject, body, files });

test("only published package files count", () => {
  assert.equal(isReleasable("packages/ui/src/chat-ui/ChatWidget.ts"), true);
  assert.equal(isReleasable("packages/ui/package.json"), true);
  assert.equal(isReleasable("packages/ui/README.md"), true);
  assert.equal(isReleasable("packages/ui/src/__tests__/x.test.ts"), false);
  assert.equal(isReleasable("packages/ui/vitest.config.ts"), false);
  assert.equal(isReleasable("website/docs/voice.md"), false);
  assert.equal(isReleasable("apps/sandbox/src/main.ts"), false);
  assert.equal(isReleasable(".github/workflows/ci.yml"), false);
});

test("docs, CI and tests only → no release", () => {
  const r = decide("v0.20.0", [c("docs: x", ["docs/a.md", "website/docs/a.md"]), c("ci: y", [".github/workflows/x.yml"]), c("test: z", ["packages/ui/src/__tests__/a.test.ts"])]);
  assert.equal(r.release, false);
});

test("fix → patch, feat → minor", () => {
  assert.equal(decide("v0.20.0", [c("fix(ui): a", ["packages/ui/src/a.ts"])]).tag, "v0.20.1");
  assert.equal(decide("v0.20.0", [c("fix(ui): a", ["packages/ui/src/a.ts"]), c("feat(voice): b", ["packages/core/src/b.ts"])]).tag, "v0.21.0");
});

test("a feat that only touches docs still bumps minor once something publishable changed", () => {
  const r = decide("v0.20.0", [c("feat(docs): gallery", ["website/docs/a.md"]), c("fix(ui): a", ["packages/ui/src/a.ts"])]);
  assert.equal(r.tag, "v0.21.0");
  assert.deepEqual(r.packages, ["ui"]);
});

test("breaking change → minor while 0.x, major from 1.0", () => {
  assert.equal(decide("v0.20.0", [c("feat(core)!: drop x", ["packages/core/src/a.ts"])]).tag, "v0.21.0");
  assert.equal(decide("v1.4.2", [c("refactor(core): y", ["packages/core/src/a.ts"], "BREAKING CHANGE: z")]).tag, "v2.0.0");
});

test("[skip release] commits are ignored; a forced bump always releases", () => {
  assert.equal(decide("v0.20.0", [c("fix(ui): a [skip release]", ["packages/ui/src/a.ts"])]).release, false);
  const r = decide("v0.20.0", [], "patch");
  assert.equal(r.release, true);
  assert.equal(r.tag, "v0.20.1");
});
