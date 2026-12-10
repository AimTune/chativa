// Run: node --test scripts/usta/showcase/select.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { plan } from "./select.mjs";
import { SCENARIOS, GLOBAL_PATHS, TAGS } from "./scenarios.mjs";

const scenarios = [
  { id: "approval", paths: ["apps/sandbox/src/components/ApprovalForm.ts"] },
  { id: "chart", paths: ["packages/genui/src/components/GenUIChart.ts"] },
  { id: "open", paths: [] },
];
const globals = ["packages/core/src/", "packages/ui/src/chat-ui/ChatWidget.ts"];
const prev = new Set(["approval", "chart", "open"]);
const byId = (r) => Object.fromEntries(r.map((x) => [x.id, x.reason]));

test("a feature-only change recaptures just that feature", () => {
  const r = plan(["packages/genui/src/components/GenUIChart.ts", "README.md"], scenarios, globals, prev);
  assert.deepEqual(byId(r), { approval: "unchanged", chart: "changed", open: "unchanged" });
});

test("a shared file recaptures everything", () => {
  const r = plan(["packages/ui/src/chat-ui/ChatWidget.ts"], scenarios, globals, prev);
  assert.ok(r.every((x) => x.capture && x.reason === "all"));
});

test("a directory prefix in GLOBAL_PATHS matches files below it", () => {
  const r = plan(["packages/core/src/application/ChatEngine.ts"], scenarios, globals, prev);
  assert.ok(r.every((x) => x.reason === "all"));
});

test("scenarios without previous media are new; nothing changed → nothing captured", () => {
  assert.deepEqual(byId(plan([], scenarios, globals, new Set(["approval", "open"]))), { approval: "unchanged", chart: "new", open: "unchanged" });
  assert.ok(plan(["docs/intro.md"], scenarios, globals, prev).every((x) => !x.capture));
});

test("tests and docs under shared paths do not trigger a recapture", () => {
  const r = plan(["packages/core/src/__tests__/x.test.ts", "packages/core/src/README.md"], scenarios, globals, prev);
  assert.ok(r.every((x) => !x.capture));
});

test("first showcase captures everything", () => {
  assert.ok(plan([], scenarios, globals, null).every((x) => x.capture && x.reason === "all"));
});

test("real scenarios: unique ids, known tags, paths and run present", () => {
  const ids = SCENARIOS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of SCENARIOS) {
    assert.ok(Array.isArray(s.paths), `${s.id}: paths`);
    assert.equal(typeof s.run, "function", `${s.id}: run`);
    assert.ok(s.tags?.length, `${s.id}: tags`);
    for (const t of s.tags) assert.ok(t in TAGS, `${s.id}: unknown tag ${t}`);
    for (const p of s.paths) assert.ok(!GLOBAL_PATHS.includes(p), `${s.id}: ${p} is global`);
  }
  assert.ok(SCENARIOS.some((s) => s.readme && s.video), "a README video exists");
});
