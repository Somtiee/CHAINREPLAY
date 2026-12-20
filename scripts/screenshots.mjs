#!/usr/bin/env node
// Visual QA screenshots for the built CHAINREPLAY console served by the API on 127.0.0.1:8787.
// Usage (Windows cmd):
//   node scripts\screenshots.mjs
// OPTIONAL developer tool (not needed to build, test or run CHAINREPLAY).
// Requires the app on http://127.0.0.1:8787 (pnpm start) and playwright-core with a Chromium build. It is not a
// project dependency. Point the script at an existing install:
//   set CHAINREPLAY_PLAYWRIGHT_CORE=C:\path\to\node_modules\playwright-core\index.mjs
// or install it yourself in a scratch folder (npm i playwright-core && npx playwright-core install chromium).
// Saves PNGs under docs/screenshots/.
import { mkdirSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.CHAINREPLAY_WEB_URL ?? "http://127.0.0.1:8787";
const OUT = resolve(import.meta.dirname, "..", "docs", "screenshots");
const PW_CANDIDATES = [process.env.CHAINREPLAY_PLAYWRIGHT_CORE, "playwright-core"].filter(Boolean);

let chromium = null;
for (const candidate of PW_CANDIDATES) {
  try {
    const mod = isAbsolute(candidate) ? await import(pathToFileURL(candidate).href) : await import(candidate);
    chromium = mod.chromium ?? mod.default?.chromium ?? null;
    if (chromium !== null) break;
  } catch {
    // try next
  }
}
if (chromium === null) {
  console.error(
    "playwright-core not found; screenshots are optional and skipped.\n" +
      "Set CHAINREPLAY_PLAYWRIGHT_CORE to the absolute path of playwright-core\\index.mjs to enable them."
  );
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

const RECORDED_VAULT = "0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34";
const RECORDED_GOOD = "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f";

async function main() {
  const browser = await chromium.launch({ headless: true });
  const shots = [];
  async function capture(name, path, viewport, prepare) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto(`${BASE}${path}`, { waitUntil: "networkidle", timeout: 60000 });
    if (prepare !== undefined) await prepare(page);
    await page.waitForTimeout(400);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth
    }));
    await page.screenshot({ path: resolve(OUT, name), fullPage: true });
    shots.push({ name, viewport, overflow, horizontalOverflow: overflow.scrollWidth > overflow.clientWidth + 1 });
    await context.close();
  }

  const desktop = { width: 1440, height: 900 };
  const tablet = { width: 768, height: 1024 };
  const mobile390 = { width: 390, height: 844 };
  const mobile320 = { width: 320, height: 640 };

  await capture("01-landing-desktop.png", "/", desktop);
  await capture("02-landing-mobile-390.png", "/", mobile390);
  await capture("03-landing-mobile-320.png", "/", mobile320);
  await capture("04-console-desktop.png", "/app", desktop);
  await capture("05-console-mobile-390.png", "/app", mobile390);
  await capture("06-inspect-recorded-desktop.png", `/inspect/${RECORDED_VAULT}`, desktop, async (page) => {
    // Toggle the recorded checkbox state via the UI button for recorded fixtures.
    await page.getByText("Use recorded fixtures only", { exact: false }).click().catch(() => {});
    await page.waitForTimeout(500);
  });
  await capture("07-inspect-recorded-mobile-390.png", `/inspect/${RECORDED_VAULT}`, mobile390, async (page) => {
    await page.getByText("Use recorded fixtures only", { exact: false }).click().catch(() => {});
    await page.waitForTimeout(500);
  });
  await capture("08-inspect-recorded-320.png", `/inspect/${RECORDED_VAULT}`, mobile320, async (page) => {
    await page.getByText("Use recorded fixtures only", { exact: false }).click().catch(() => {});
    await page.waitForTimeout(500);
  });
  await capture("09-replay-desktop.png", "/replay", desktop);
  await capture("10-replay-mobile-390.png", "/replay", mobile390);
  await capture("11-capsules-desktop.png", "/capsules", desktop);
  await capture("12-capsules-mobile-390.png", "/capsules", mobile390);
  await capture("13-guard-desktop.png", "/guard", desktop);
  await capture("14-guard-mobile-390.png", "/guard", mobile390);
  await capture("15-network-desktop.png", "/network", desktop);
  await capture("16-network-mobile-390.png", "/network", mobile390);
  await capture("17-console-tablet-768.png", "/app", tablet);

  // Light theme check on the landing page + console.
  await capture("18-landing-light-desktop.png", "/", desktop, async (page) => {
    await page.evaluate(() => {
      localStorage.setItem("chainreplay.theme", "light");
    });
    await page.reload({ waitUntil: "networkidle" });
  });

  // Decoded tab: the recorded VaultV2Fixed withdraw(0) revert decoded against the deployed ABI.
  await capture("19-inspect-decoded-desktop.png", `/inspect/${RECORDED_VAULT}`, desktop, async (page) => {
    await page.getByText("Use recorded fixtures only", { exact: false }).click().catch(() => {});
    await page.waitForTimeout(600);
    await page.getByRole("tab", { name: /Decoded/ }).click().catch(() => {});
    await page.waitForTimeout(300);
  });

  await browser.close();
  console.log(JSON.stringify({ base: BASE, out: OUT, shots }, null, 2));
  const bad = shots.filter((shot) => shot.horizontalOverflow);
  if (bad.length > 0) {
    console.error(`horizontal overflow detected at: ${bad.map((b) => `${b.name} (${b.overflow.scrollWidth}>${b.overflow.clientWidth})`).join(", ")}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
