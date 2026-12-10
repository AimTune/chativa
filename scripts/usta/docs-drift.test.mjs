// Run: node --test scripts/usta/
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, sidebarIds } from "./docs-drift.mjs";

const SIDEBARS = `export default { docs: ["intro", "voice", { type: "doc", id: "connectors/dummy" }] };`;
const base = { sitePages: ["intro", "voice", "connectors/dummy"], mirrorPages: ["voice", "connectors/dummy"], sidebars: SIDEBARS };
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

test("change documented in both trees passes", () => {
  const r = analyze({ ...base, changes: [
    { status: "M", path: "packages/core/src/application/EventBus.ts" },
    { status: "M", path: "website/docs/voice.md" },
    { status: "M", path: "docs/voice.md" },
  ] });
  assert.deepEqual(r.findings, []);
});

test("page changed in one tree only is a mirror finding", () => {
  const r = analyze({ ...base, changes: [{ status: "M", path: "website/docs/voice.md" }] });
  assert.deepEqual(rules(r), ["mirror:website/docs/voice.md"]);
});

test("new connector needs pages in both trees", () => {
  const r = analyze({ ...base, changes: [
    { status: "A", path: "packages/connector-agui/package.json" },
    { status: "A", path: "packages/connector-agui/src/AguiConnector.ts" },
  ] });
  assert.deepEqual(rules(r), [
    "new-connector:packages/connector-agui/package.json",
    "undocumented:packages/connector-agui/src/AguiConnector.ts",
  ]);
});

test("orphan pages and missing sidebar entries are errors; #95 exceptions are ignored", () => {
  const r = analyze({ sitePages: ["intro", "voice", "new-page"], mirrorPages: ["voice", "old-page"], sidebars: SIDEBARS, changes: [] });
  assert.deepEqual(rules(r).sort(), ["missing-page:docs/old-page.md", "missing-page:website/docs/new-page.md", "sidebar:website/sidebars.ts"]);
});

test("sidebarIds reads string items and id fields", () => {
  assert.deepEqual([...sidebarIds(SIDEBARS)].filter((x) => x !== "doc"), ["intro", "voice", "connectors/dummy"]);
});
