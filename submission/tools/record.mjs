#!/usr/bin/env node
// Records the CHAINREPLAY demo footage from the real, running app (default: the live Render deployment).
// Every click, keystroke and result is real; nothing is mocked. Output: submission/tools/work/clips/<scene>/.
// Usage (cmd):  node submission\tools\record.mjs [s1,s2,...]
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { createDirector } from "./director.mjs";
import { sleep } from "./cdp.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");
const WORK = join(HERE, "work");
const EVIDENCE = join(REPO, "submission", "evidence");
mkdirSync(EVIDENCE, { recursive: true });
const BASE = (process.env.CHAINREPLAY_WEB_URL ?? "https://chainreplay.onrender.com").replace(/\/$/, "");
const CARDS = pathToFileURL(join(HERE, "cards.html")).href;
const TERMINAL = pathToFileURL(join(HERE, "terminal.html")).href;
const only = process.argv[2] ? process.argv[2].split(",") : null;

const TX_REVERT = "0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34";
const TX_GOOD = "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f";

const d = await createDirector({ baseUrl: BASE, workDir: WORK });
const runs = {};

/** Runs a real CLI command from the repo root and returns what the terminal view will replay verbatim. */
function cli(display, args) {
  const r = spawnSync(process.execPath, ["apps/cli/dist/index.js", ...args], { cwd: REPO, encoding: "utf8", timeout: 180000 });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  return { cmd: display, out, exit: r.status };
}

async function terminal(steps) {
  await d.nav(TERMINAL);
  await d.page.evaluate(`window.__run(${JSON.stringify(steps)}), true`);
  const end = Date.now() + 120000;
  while (Date.now() < end && !(await d.page.evaluate("window.__done === true"))) await sleep(200);
  await d.pause(1500);
}

async function setup() {
  await d.nav(`${BASE}/healthz`);
  await d.page.evaluate(`localStorage.setItem("chainreplay.theme", "dark"), true`);
}

const scenes = {
  async s1() {
    await d.nav(`${CARDS}?c=blank`);
    await d.startClip("s1");
    d.line("s1.a");
    await d.nav(`${CARDS}?c=s1a`);
    await d.pause(6500);
    d.line("s1.b");
    await d.nav(`${CARDS}?c=s1b`);
    await d.pause(6500);
    d.line("s1.c");
    await d.nav(`${CARDS}?c=s1c`);
    await d.pause(6500);
    d.line("s1.d");
    await d.nav(`${BASE}/`);
    await d.pause(5000);
    await d.stopClip();
  },

  async s2() {
    await d.nav(`${BASE}/`);
    await d.startClip("s2");
    d.line("s2.a");
    await d.pause(600);
    await d.click("Open the console");
    await d.pause(1200);
    await d.zoomUnion([{ t: "ME testnet", closest: "section, .card" }], { name: "console-network", pad: 10 });
    await d.pause(3500);
    d.line("s2.b");
    d.unzoom();
    await d.click('a[href="/network"]');
    await d.waitText(["Operational", "Degraded", "Unreachable"], { ff: true });
    await d.pause(600);
    await d.zoomUnion(["MetaEarth testnet", "TraceTx (ABCI)", "Hub node"], { name: "network-health", pad: 26 });
    await d.pause(3500);
    d.line("s2.c");
    d.unzoom();
    await d.click('a[href="/inspect"]');
    await d.pause(500);
    await d.type("#inspect-hash", TX_REVERT);
    await d.pause(800);
    d.line("s2.d");
    await d.click('form[aria-label="Transaction lookup"] button[type=submit]');
    await d.waitText(["ZeroAmount"], { ff: true, timeout: 90000 });
    await d.pause(500);
    await d.zoomUnion(["Reverted with a custom error", "Recovered by re-running the call"], { name: "revert-banner", pad: 70 });
    await d.pause(5500);
    d.line("s2.e");
    await d.zoomUnion(["Reverted", "LIVE", "#5,879,289"], { name: "tier-a-facts", pad: 14 });
    await d.pause(3000);
    d.line("s2.f");
    d.unzoom();
    await d.click("Call tree");
    await d.pause(400);
    await d.click("Fetch call tree");
    await d.waitText(["node TraceTx", "Tier C"], { ff: true, timeout: 90000 });
    await d.pause(500);
    await d.zoomUnion(["Tier B · node TraceTx", "Source LIVE"], { name: "call-tree", pad: 26 });
    await d.pause(5000);
    await d.stopClip();
  },

  async s3() {
    await d.nav(`${BASE}/inspect/${TX_REVERT}`);
    await d.waitText(["ZeroAmount"], { timeout: 90000 });
    await d.startClip("s3");
    d.line("s3.a");
    await d.click('a[href="/replay"]');
    await d.pause(600);
    await d.zoomUnion(["What the replay applies", "Loopback only; nothing is signed or sent to ME"], { name: "replay-applies", pad: 24 });
    await d.pause(2500);
    d.line("s3.b");
    d.unzoom();
    await d.type("#replay-hash", TX_GOOD);
    await d.click("form button[type=submit]");
    await d.waitText(["The local replay reproduced", "DIVERGENT", "NOT_COMPARABLE", "Replay failed"], { ff: true, timeout: 180000 });
    await d.pause(400);
    d.line("s3.c");
    await d.scrollTo({ t: "gasUsed", closest: "table" }, { at: 0.55 });
    await d.zoomUnion(["The local replay reproduced", { t: "gasUsed", closest: "table" }], { name: "match-table", pad: 22 });
    await d.pause(5500);
    d.line("s3.d");
    d.unzoom();
    await d.scrollTop();
    await d.type("#replay-hash", TX_REVERT);
    await d.click("form button[type=submit]");
    await d.waitText(["ethermint-failed-tx-gas-accounting", "Replay failed"], { ff: true, timeout: 180000 });
    await d.pause(400);
    await d.scrollTo({ t: "gasUsed", closest: "table" }, { at: 0.5 });
    await d.zoomUnion([{ t: "gasUsed", closest: "table" }, "ethermint-failed-tx-gas-accounting"], { name: "divergent-table", pad: 22 });
    await d.pause(6500);
    d.line("s3.e");
    await d.zoomUnion(["On-chain · Tier A", "Local replay · Tier C"], { name: "tier-columns", pad: 40 });
    await d.pause(3500);
    await d.stopClip();
  },

  async s4() {
    await d.nav(`${BASE}/replay/${TX_GOOD}`);
    await d.waitText(["The local replay reproduced", "DIVERGENT"], { timeout: 180000 });
    await d.startClip("s4");
    d.line("s4.a");
    await d.click('a[href="/capsules"]');
    await d.pause(500);
    await d.click("New capsule");
    await d.pause(300);
    await d.type("#cap-tx", TX_GOOD);
    await d.type("#cap-title", "HARBOR demo: known-good call 0x57a8");
    await d.type("#cap-tags", "harbor, demo");
    d.line("s4.b");
    await d.click("Create capsule");
    await d.waitText(["Created", "Capsule creation failed"], { ff: true, timeout: 180000 });
    await d.pause(300);
    await d.zoom({ t: "signed · Ed25519", closest: ".okbox" }, { name: "created", pad: 26 });
    await d.pause(2500);
    const before = new Set(readdirSync(join(WORK, "downloads")));
    await d.click({ t: "Download", closest: "a" });
    let downloaded = null;
    for (let i = 0; i < 60 && downloaded === null; i++) {
      const fresh = readdirSync(join(WORK, "downloads")).filter((f) => !before.has(f) && f.endsWith(".rcap.json.gz"));
      if (fresh.length > 0) downloaded = join(WORK, "downloads", fresh[0]);
      else await sleep(250);
    }
    if (downloaded === null) throw new Error("capsule download did not arrive");
    await sleep(500);
    runs.capsuleFile = downloaded;
    await d.pause(1200);

    d.line("s4.c");
    d.unzoom();
    await d.scrollTop();
    d.armFile(downloaded);
    await d.click("Import & verify");
    await d.waitText(["Content hash verified", "Content hash mismatch"], { ff: true, timeout: 60000 });
    await d.pause(300);
    await d.scrollTo({ t: "Content hash verified", closest: "section" }, { at: 0.5 });
    await d.zoom({ t: "Content hash verified", closest: "section" }, { name: "verify-valid", pad: 10 });
    await d.pause(4000);

    d.line("s4.d");
    d.unzoom();
    await d.click({ t: "Open", closest: "button" }, { within: ".okbox" });
    await d.pause(800);
    await d.click("Replay offline");
    await d.waitText(["Tier C · offline Anvil", "Capsule replay failed"], { ff: true, timeout: 120000 });
    await d.pause(500);
    await d.scrollTo({ t: "Tier C · offline Anvil", closest: ".card, section" }, { at: 0.45 });
    await d.zoom({ t: "Tier C · offline Anvil", closest: ".card, section" }, { name: "offline-replay", pad: 10 });
    await d.pause(4500);

    // Evidence files for the rejection steps, derived from the capsule just downloaded.
    d.mark("cutStart");
    const json = gunzipSync(readFileSync(downloaded)).toString("utf8");
    const m = /"gasUsed":"(0x[0-9a-f]+)"/.exec(json);
    let tampered;
    let what;
    if (m !== null) {
      const v = m[1];
      const changed = v.slice(0, -1) + (v.endsWith("0") ? "1" : "0");
      tampered = json.replace(`"gasUsed":"${v}"`, `"gasUsed":"${changed}"`);
      what = `receipt gasUsed ${v} -> ${changed}`;
    } else {
      tampered = json.replace("HARBOR demo", "HARBOR dem0");
      what = "title HARBOR demo -> HARBOR dem0";
    }
    const tamperedPath = join(EVIDENCE, "tampered.rcap.json.gz");
    const bombPath = join(EVIDENCE, "oversized.rcap.json.gz");
    writeFileSync(tamperedPath, gzipSync(tampered));
    writeFileSync(bombPath, gzipSync(Buffer.alloc(8 * 1024 * 1024, 32), { level: 9 }));
    copyFileSync(downloaded, join(EVIDENCE, "original.rcap.json.gz"));
    runs.tamper = what;
    runs.cliCapsule = [
      cli("node apps\\cli\\dist\\index.js capsule verify submission\\evidence\\tampered.rcap.json.gz", ["capsule", "verify", "submission/evidence/tampered.rcap.json.gz"]),
      cli("node apps\\cli\\dist\\index.js capsule verify submission\\evidence\\oversized.rcap.json.gz", ["capsule", "verify", "submission/evidence/oversized.rcap.json.gz"])
    ];
    d.mark("cutEnd");

    d.line("s4.e");
    d.unzoom();
    await d.scrollTop();
    d.armFile(tamperedPath);
    await d.click("Import & verify");
    await d.waitText(["tampered.rcap.json.gz was rejected"], { ff: true, timeout: 60000 });
    await d.pause(300);
    await d.scrollTo({ t: "tampered.rcap.json.gz was rejected", closest: "section" }, { at: 0.5 });
    await d.zoom({ t: "tampered.rcap.json.gz was rejected", closest: "section" }, { name: "verify-tampered", pad: 10 });
    await d.pause(4000);

    d.line("s4.f");
    d.unzoom();
    await d.scrollTop();
    d.armFile(bombPath);
    await d.click("Import & verify");
    await d.waitText(["oversized.rcap.json.gz was rejected"], { ff: true, timeout: 60000 });
    await d.pause(300);
    await d.scrollTo({ t: "oversized.rcap.json.gz was rejected", closest: "section" }, { at: 0.5 });
    await d.zoom({ t: "oversized.rcap.json.gz was rejected", closest: "section" }, { name: "verify-bomb", pad: 10 });
    await d.pause(3500);

    d.line("s4.g");
    await terminal(runs.cliCapsule);
    await d.stopClip();
  },

  async s5() {
    await d.nav(`${BASE}/capsules`);
    await d.pause(500);
    runs.cliGuard = [
      cli("node apps\\cli\\dist\\index.js guard --baseline contracts\\out\\VaultV1.sol\\VaultV1.json --candidate contracts\\out\\VaultV2Broken.sol\\VaultV2Broken.json", [
        "guard",
        "--baseline",
        "contracts/out/VaultV1.sol/VaultV1.json",
        "--candidate",
        "contracts/out/VaultV2Broken.sol/VaultV2Broken.json"
      ])
    ];
    await d.startClip("s5");
    d.line("s5.a");
    await d.click('a[href="/guard"]');
    await d.pause(800);
    await d.zoom({ t: "Compare builds", closest: "section" }, { name: "compare-builds", pad: 10 });
    await d.pause(2500);
    d.line("s5.b");
    d.unzoom();
    await d.click("Broken fix");
    await d.pause(600);
    await d.zoom({ t: "Compare builds", closest: "section" }, { name: "broken-config", pad: 10 });
    await d.pause(3500);
    d.line("s5.c");
    d.unzoom();
    await d.click("Run ReleaseGuard");
    await d.waitText(["Do not release this build", "No regressions found", "ReleaseGuard failed"], { ff: true, timeout: 180000 });
    await d.pause(500);
    await d.zoom({ t: "Do not release this build", closest: "section, .card, [class*=verdict]" }, { name: "fail-verdict", pad: 14 });
    await d.pause(3000);
    d.unzoom();
    await d.scrollTo({ t: "Differential replay", closest: "section" }, { at: 0.5 });
    await d.zoom({ t: "Differential replay", closest: "section" }, { name: "fail-table", pad: 10 });
    await d.pause(5000);
    d.line("s5.d");
    d.unzoom();
    await d.scrollTop();
    await d.click("Correct fix");
    await d.pause(400);
    await d.click("Run ReleaseGuard");
    await d.waitText(["No regressions found", "Do not release this build", "ReleaseGuard failed"], { ff: true, timeout: 180000 });
    await d.pause(500);
    await d.zoom({ t: "No regressions found", closest: "section, .card, [class*=verdict]" }, { name: "pass-verdict", pad: 14 });
    await d.pause(2500);
    d.unzoom();
    await d.scrollTo({ t: "Differential replay", closest: "section" }, { at: 0.5 });
    await d.zoom({ t: "Differential replay", closest: "section" }, { name: "pass-table", pad: 10 });
    await d.pause(3500);
    d.line("s5.e");
    await terminal(runs.cliGuard);
    await d.stopClip();
  },

  async s6() {
    await d.nav(`${BASE}/guard`);
    await d.startClip("s6");
    d.line("s6.a");
    await d.click('a[href="/network"]');
    await d.waitText(["Operational", "Degraded", "Unreachable"], { ff: true });
    await d.scrollTo({ t: "Contracts deployed on chain 400", closest: "section" }, { at: 0.45 });
    await d.zoom({ t: "Contracts deployed on chain 400", closest: "section" }, { name: "contracts", pad: 10 });
    await d.pause(5000);
    d.line("s6.b");
    d.unzoom();
    await d.click('a[href="/app"]');
    await d.waitText(["on-chain · block"], { ff: true, timeout: 60000 });
    await d.pause(400);
    await d.scrollTo({ t: "On-chain evidence", closest: "section, .card" }, { at: 0.45 });
    await d.zoom({ t: "On-chain evidence", closest: "section, .card" }, { name: "onchain-evidence", pad: 10 });
    await d.pause(5000);
    d.line("s6.c");
    d.unzoom();
    await d.nav(`${CARDS}?c=s6c`);
    await d.pause(6500);
    d.line("s6.d");
    await d.nav(`${CARDS}?c=end`);
    await d.pause(7000);
    await d.stopClip();
  }
};

try {
  await setup();
  for (const [name, fn] of Object.entries(scenes)) {
    if (only !== null && !only.includes(name)) continue;
    console.log(`== ${name}`);
    await fn();
  }
} catch (e) {
  console.error("RECORD ERROR:", e.message);
  const r = await d.page.send("Page.captureScreenshot", { format: "jpeg", quality: 70 }).catch(() => null);
  if (r) writeFileSync(join(WORK, "error.jpg"), Buffer.from(r.data, "base64"));
  process.exitCode = 1;
} finally {
  const prev = existsSync(join(WORK, "runs.json")) ? JSON.parse(readFileSync(join(WORK, "runs.json"), "utf8")) : {};
  writeFileSync(join(WORK, "runs.json"), JSON.stringify({ ...prev, ...runs, recordedAt: new Date().toISOString(), base: BASE, pageErrors: d.page.errors.slice(0, 20) }, null, 1));
  await d.page.close();
  setTimeout(() => process.exit(process.exitCode ?? 0), 500);
}
