// Run: node --test scripts/usta/
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, sidebarIds } from "./docs-drift.mjs";

const SIDEBARS = `export default { docs: ["intro", "voice", { type: "doc", id: "connectors/dummy" }] };`;
const base = { sitePages: ["intro", "voice", "connectors/dummy"], sidebars: SIDEBARS };
const rules = (r) => r.findings.map((f) => `${f.rule}:${f.file}`);

test("clean diff has no findings", () => {
  assert.deepEqual(analyze({ ...base, changes: [] }).findings, []);
});

test("user-facing change without docs is flagged", () => {
  const r = analyze({ ...base, changes: [{ status: "M", path: "packages/core/src/domain/value-objects/Theme.ts" }], addedLines: { "packages/core/src/domain/value-objects/Theme.ts": "  voice?: VoiceConfig;" } });
  assert.deepEqual(rules(r), ["undocumented:packages/core/src/domain/value-objects/Theme.ts"]);
});

test("comment-only or deletion-only edits are not flagged", () => {
  const r = analyze({ ...base, changes: [{ status: "M", path: "packages/ui/src/index.ts" }], addedLines: { "packages/ui/src/index.ts": "  // reorder\n" } });
  assert.deepEqual(r.findings, []);
});

test("tests are never user-facing", () => {
  const r = analyze({ ...base, changes: [{ status: "A", path: "schemas/__tests__/x.test.json" }] });
  assert.deepEqual(r.findings, []);
});

test("documented change passes", () => {
  const r = analyze({ ...base, changes: [
    { status: "M", path: "packages/core/src/application/EventBus.ts" },
    { status: "M", path: "website/docs/voice.md" },
  ] });
  assert.deepEqual(r.findings, []);
});

test("a page added under the retired docs/ folder is an error and does not count as docs", () => {
  const r = analyze({ ...base, changes: [
    { status: "M", path: "packages/core/src/application/EventBus.ts" },
    { status: "A", path: "docs/voice.md" },
  ], addedLines: { "packages/core/src/application/EventBus.ts": "  voice_x: {};" } });
  assert.deepEqual(rules(r).sort(), ["retired-tree:docs/voice.md", "undocumented:packages/core/src/application/EventBus.ts"]);
});

test("new connector needs a page", () => {
  const r = analyze({ ...base, changes: [
    { status: "A", path: "packages/connector-agui/package.json" },
    { status: "A", path: "packages/connector-agui/src/AguiConnector.ts" },
  ] });
  assert.deepEqual(rules(r), [
    "new-connector:packages/connector-agui/package.json",
    "undocumented:packages/connector-agui/src/AguiConnector.ts",
  ]);
});

test("pages missing from the sidebar are errors", () => {
  const r = analyze({ sitePages: ["intro", "voice", "new-page"], sidebars: SIDEBARS, changes: [] });
  assert.deepEqual(rules(r), ["sidebar:website/sidebars.ts"]);
});

test("sidebarIds reads string items and id fields", () => {
  assert.deepEqual([...sidebarIds(SIDEBARS)].filter((x) => x !== "doc"), ["intro", "voice", "connectors/dummy"]);
});
