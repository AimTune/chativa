#!/usr/bin/env node
/**
 * Usta showcase — photograph and film every scenario in scenarios.mjs.
 *
 *   node scripts/usta/showcase/capture.mjs --url http://localhost:4173 --out showcase --tag v0.20.0 [--only a,b]
 *
 * Only the widget is captured, never the page around it: every image is a
 * screenshot of the widget element with a transparent background, so the
 * corners outside its rounded border are transparent.
 *
 * Output (keyed by scenario id, so the same file name means the same feature
 * across releases):
 *   <out>/<id>.<viewport>.png       stills, one per viewport
 *   <out>/<id>.gif                  `video: true` scenarios: an animated GIF
 *                                   built from widget frames (transparent corners)
 *   <out>/<id>.frame-NN-<label>.png key moments of a video (`snap()` in the
 *                                   scenario, plus a final "end" frame) — what
 *                                   the AI review compares
 *   <out>/manifest.json             tag, commit, files, console / page errors, failures
 *
 * Tools (not workspace dependencies — heavy, and only Usta uses them). Install
 * once into .usta-tools, or point USTA_TOOLS at a folder that has them:
 *   npm install --no-save --prefix .usta-tools playwright@1.57.0 gifenc@1.0.3 pngjs@7.0.0
 *   npx --prefix .usta-tools playwright install chromium
 */
import { createRequire } from "node:module";
import { mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { SCENARIOS, VIEWPORTS } from "./scenarios.mjs";
import { framesToGif } from "./gif.mjs";

const args = process.argv.slice(2);
const arg = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const URL_ = arg("--url", "http://localhost:4173");
const OUT = resolve(arg("--out", "showcase"));
const TAG = arg("--tag", "local");
const ONLY = arg("--only", "");
/** Target frame interval for GIFs; real timing is kept per frame. */
const FRAME_MS = 120;

export function loadTool(name) {
  const dirs = [process.env.USTA_TOOLS, process.env.PLAYWRIGHT_DIR, ".usta-tools", process.cwd()].filter(Boolean);
  for (const dir of dirs) {
    try {
      return createRequire(join(resolve(dir), "package.json"))(name);
    } catch {
      /* try the next one */
    }
  }
  console.error(`usta showcase: "${name}" not found. See the header of capture.mjs for the one-line install.`);
  process.exit(2);
}

/**
 * Page CSS for capturing: nothing but the widget is painted and the page
 * background is transparent. `visibility` (not `display`) keeps the layout —
 * and therefore the widget's size and position — exactly as users see it.
 */
const CAPTURE_CSS = `
  html, body { background: transparent !important; }
  body { visibility: hidden !important; }
  chat-iva { visibility: visible !important; }
`;

const widgetOf = (page) => page.locator("chat-iva .widget").first();

/** Screenshot of the widget only, transparent outside its rounded corners. */
async function shoot(page, path) {
  await widgetOf(page).screenshot({ path, omitBackground: true, animations: "allow" });
}

/** Records widget frames in the background until stop() is called. */
function recorder(page, dir) {
  mkdirSync(dir, { recursive: true });
  const frames = [];
  let running = true;
  const loop = (async () => {
    let last = Date.now();
    while (running) {
      const path = join(dir, `${String(frames.length).padStart(4, "0")}.png`);
      try {
        await shoot(page, path);
        const now = Date.now();
        if (frames.length) frames[frames.length - 1].delay = now - last;
        frames.push({ path, delay: FRAME_MS });
        last = now;
      } catch {
        /* widget re-rendering; try again */
      }
      const spent = Date.now() - last;
      if (spent < FRAME_MS) await page.waitForTimeout(FRAME_MS - spent).catch(() => {});
    }
  })();
  return {
    stop: async () => {
      running = false;
      await loop;
      if (frames.length) frames[frames.length - 1].delay = 1500; // hold the last frame
      return frames;
    },
  };
}

/** Helpers each scenario gets. They wait for the widget to settle afterwards. */
function helpers(page, { scenario, result }) {
  const settle = () => page.waitForTimeout(800);
  let frameNo = 0;
  return {
    page,
    /** Still of a key moment inside a video scenario (what the AI review compares). */
    snap: async (label) => {
      const file = `${scenario.id}.frame-${String(++frameNo).padStart(2, "0")}-${label}.png`;
      await shoot(page, join(OUT, file));
      result.files.push(file);
    },
    wait: (ms) => page.waitForTimeout(ms),
    inject: async (msg) => {
      await page.evaluate((m) => window.chativaInject(m), msg);
      await settle();
    },
    genui: async (cmd) => {
      await page.evaluate((c) => window.chativaGenUI(c), cmd);
      await settle();
    },
    stream: async (chunks, interval = 350) => {
      await page.evaluate(([c, i]) => window.chativaStream(c, i), [chunks, interval]);
      await page.waitForTimeout(interval * chunks.length);
      await settle();
    },
    click: async (selector) => {
      await page.locator(selector).first().click();
      await settle();
    },
    tools: async (s) => {
      await page.evaluate((x) => window.chativaToolDemo(x), s);
      await settle();
    },
    send: async (text) => {
      const box = page.locator("chat-input textarea").first();
      await box.fill(text);
      await box.press("Enter");
      await settle();
    },
  };
}

async function openWidget(page) {
  await page.goto(URL_, { waitUntil: "networkidle" });
  await page.waitForFunction(() => typeof window.chativaInject === "function", null, { timeout: 15000 });
  await page.locator("chat-bot-button button").first().click();
  await page.locator("chat-input textarea").first().waitFor({ state: "visible", timeout: 10000 });
  // Wait until the connector is connected (header says "Online", no reconnect
  // banner), otherwise the first frames show "Connecting…".
  await page.locator("chat-iva").getByText("Online", { exact: true }).first().waitFor({ state: "visible", timeout: 15000 });
  await page.locator("chat-iva").getByText(/Reconnecting/).first().waitFor({ state: "hidden", timeout: 15000 });
  await page.addStyleTag({ content: CAPTURE_CSS });
  await page.waitForTimeout(600); // open animation
}

async function runScenario(browser, scenario) {
  const result = { id: scenario.id, title: scenario.title, files: [], consoleErrors: [], pageErrors: [], failure: null };
  const viewports = scenario.video ? [VIEWPORTS[0]] : VIEWPORTS;

  for (const vp of viewports) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      isMobile: !!vp.isMobile,
      hasTouch: !!vp.isMobile,
      deviceScaleFactor: scenario.video ? 1 : 2, // GIF frames stay small; stills stay sharp
      // Same clock format on every machine, so releases compare cleanly.
      locale: "en-US",
      timezoneId: "UTC",
      reducedMotion: scenario.video ? "no-preference" : "reduce",
    });
    if (scenario.rules) {
      await context.addInitScript((rules) => { window.chativaDemoRules = rules; }, scenario.rules);
    }
    const page = await context.newPage();
    page.on("console", (m) => m.type() === "error" && result.consoleErrors.push(m.text()));
    page.on("pageerror", (e) => result.pageErrors.push(String(e)));
    const framesDir = join(OUT, `.frames-${scenario.id}`);
    let rec = null;
    try {
      await openWidget(page);
      if (scenario.video) rec = recorder(page, framesDir);
      const h = helpers(page, { scenario, result });
      await scenario.run(h);
      if (scenario.video) {
        await h.snap("end");
        const frames = await rec.stop();
        rec = null;
        const file = `${scenario.id}.gif`;
        framesToGif(frames, join(OUT, file), loadTool("gifenc"), loadTool("pngjs"));
        result.files.push(file);
      } else {
        const file = `${scenario.id}.${vp.id}.png`;
        await shoot(page, join(OUT, file));
        result.files.push(file);
      }
    } catch (e) {
      result.failure = `${vp.id}: ${e.message.split("\n")[0]}`;
      await rec?.stop().catch(() => {});
      // Failures show the whole page: the problem may be outside the widget.
      await page.addStyleTag({ content: "body { visibility: visible !important; }" }).catch(() => {});
      const file = `${scenario.id}.${vp.id}.failure.png`;
      await page.screenshot({ path: join(OUT, file) }).catch(() => {});
      result.files.push(file);
    }
    rmSync(framesDir, { recursive: true, force: true });
    await context.close();
  }
  return result;
}

if (process.argv[1]?.endsWith("capture.mjs")) {
  const { chromium } = loadTool("playwright");
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const scenarios = ONLY ? SCENARIOS.filter((s) => ONLY.split(",").includes(s.id)) : SCENARIOS;
  const results = [];
  for (const s of scenarios) {
    process.stdout.write(`usta showcase: ${s.id} … `);
    const r = await runScenario(browser, s);
    results.push(r);
    console.log(r.failure ? `FAILED (${r.failure})` : `ok (${r.files.length} file(s)${r.consoleErrors.length ? `, ${r.consoleErrors.length} console error(s)` : ""})`);
  }
  await browser.close();

  let commit = "unknown";
  try {
    commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    /* not a git checkout */
  }
  const manifest = { tag: TAG, commit, capturedAt: new Date().toISOString(), url: URL_, viewports: VIEWPORTS, scenarios: results };
  writeFileSync(join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

  const failed = results.filter((r) => r.failure).length;
  console.log(`usta showcase: ${results.length} scenario(s), ${failed} failed → ${OUT}`);
  process.exit(failed || !existsSync(join(OUT, "manifest.json")) ? 1 : 0);
}
