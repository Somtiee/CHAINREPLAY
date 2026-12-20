#!/usr/bin/env node
// Evidence capture for the external-contract compatibility sprint (not product code).
// Drives the running CHAINREPLAY web console in headless Edge/Chrome through the Chrome DevTools Protocol, exactly as
// a user would (navigate, type, click), and saves full-page PNGs plus the page text of each step. No npm dependencies.
//
// Windows cmd:
//   set CHAINREPLAY_WEB_URL=http://127.0.0.1:8797
//   node artifacts\external-contract-tests\tools\capture-flow.mjs artifacts\external-contract-tests\tools\flows.json
//
// flows.json: [{ "id": "s1", "steps": [ {"nav": "/inspect/0x.."}, {"waitText": "Executed", "timeout": 60000},
//   {"shot": "s1-inspect"}, {"click": "Call tree"}, {"type": ["input[name=x]", "text"]}, {"file": ["input[type=file]", "C:/path"]},
//   {"text": "s1-inspect"} ] }]
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const BASE = (process.env.CHAINREPLAY_WEB_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const OUT = resolve(import.meta.dirname, "..");
const SHOTS = join(OUT, "screens");
const TEXT = join(OUT, "page-text");
mkdirSync(SHOTS, { recursive: true });
mkdirSync(TEXT, { recursive: true });
const flows = JSON.parse(readFileSync(process.argv[2], "utf8"));
const only = process.argv[3] ? process.argv[3].split(",") : null;
const WIDTH = Number(process.env.CAPTURE_WIDTH ?? 1440);

const browserPath = [
  process.env.CHAINREPLAY_BROWSER,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
].find((p) => typeof p === "string" && existsSync(p));
if (!browserPath) throw new Error("No Edge or Chrome found; set CHAINREPLAY_BROWSER.");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = 9700 + Math.floor(Math.random() * 200);
const browser = spawn(browserPath, [`--remote-debugging-port=${port}`, "--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", `--user-data-dir=${mkdtempSync(join(tmpdir(), "chainreplay-evidence-"))}`, "about:blank"], { stdio: "ignore" });

let ws;
let nextId = 1;
const pending = new Map();
const errors = [];
function send(method, params = {}, sessionId) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  return new Promise((res, rej) => {
    pending.set(id, { res, rej });
    setTimeout(() => pending.has(id) && (pending.delete(id), rej(new Error(`CDP timeout ${method}`))), 120000);
  });
}
for (let i = 0; i < 60 && !ws; i++) {
  try {
    const info = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    ws = new WebSocket(info.webSocketDebuggerUrl);
    await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = rej)));
  } catch {
    ws = undefined;
    await sleep(250);
  }
}
ws.onmessage = (event) => {
  const msg = JSON.parse(String(event.data));
  if (msg.id !== undefined && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result);
  } else if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.text);
  else if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") errors.push(msg.params.entry.text);
};

const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
for (const d of ["Page.enable", "Runtime.enable", "Log.enable", "DOM.enable"]) await send(d, {}, sessionId);
await send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
};
const bodyText = () => evaluate(`(document.querySelector("main") ?? document.body).innerText`);
const idle = async (timeout = 90000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await evaluate(`document.readyState === "complete" && document.querySelector("#root > *") !== null && document.querySelector(".loading, [aria-busy=true]") === null`).catch(() => false)) return true;
    await sleep(500);
  }
  return false;
};

const log = [];
for (const flow of flows.filter((f) => only === null || only.includes(f.id))) {
  console.log(`== ${flow.id}: ${flow.title ?? ""}`);
  for (const step of flow.steps) {
    const started = Date.now();
    let note = "";
    try {
      if (step.nav) {
        await send("Page.navigate", { url: `${BASE}/healthz` }, sessionId);
        await sleep(150);
        await evaluate(`localStorage.setItem("chainreplay.theme", "dark"); true`);
        await send("Page.navigate", { url: BASE + step.nav }, sessionId);
        await sleep(800);
        await idle();
      } else if (step.click) {
        const ok = await evaluate(`(() => { const want = ${JSON.stringify(step.click)}; const els = [...document.querySelectorAll("button, a, [role=tab], summary")].filter(e => e.offsetParent !== null);
          const el = els.find(e => e.textContent.trim() === want) ?? els.find(e => e.textContent.trim().startsWith(want)) ?? els.find(e => e.textContent.includes(want)); if (!el) return false; el.scrollIntoView({block:"center"}); el.click(); return true; })()`);
        if (!ok) throw new Error(`no clickable element "${step.click}"`);
        await sleep(400);
      } else if (step.type) {
        const [selector, value] = step.type;
        const ok = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.focus();
          const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
          el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
        if (!ok) throw new Error(`no input ${selector}`);
      } else if (step.file) {
        const [selector, path] = step.file;
        const { root } = await send("DOM.getDocument", {}, sessionId);
        const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector }, sessionId);
        await send("DOM.setFileInputFiles", { nodeId, files: [path] }, sessionId);
        await sleep(500);
      } else if (step.waitText) {
        const end = Date.now() + (step.timeout ?? 60000);
        const wants = [].concat(step.waitText);
        let found = null;
        while (Date.now() < end && found === null) {
          const t = await bodyText();
          found = wants.find((w) => t.includes(w)) ?? null;
          if (found === null) await sleep(1000);
        }
        if (found === null) throw new Error(`timed out waiting for ${JSON.stringify(wants)}`);
        note = `found "${found}"`;
        await idle(30000);
        await sleep(300);
      } else if (step.wait) {
        await sleep(step.wait);
      } else if (step.shot) {
        const size = await evaluate(`({ w: document.documentElement.clientWidth, h: Math.min(document.documentElement.scrollHeight, 7000) })`);
        const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 } }, sessionId);
        writeFileSync(join(SHOTS, step.shot + ".png"), Buffer.from(data, "base64"));
        writeFileSync(join(TEXT, step.shot + ".txt"), `URL: ${await evaluate("location.href")}\nCaptured: ${new Date().toISOString()}\n\n${await bodyText()}`);
        note = `${step.shot}.png ${size.w}x${size.h}`;
      } else if (step.eval) {
        note = JSON.stringify(await evaluate(step.eval)).slice(0, 300);
      }
      log.push({ flow: flow.id, step, ok: true, ms: Date.now() - started, note });
      console.log(`  ok   ${JSON.stringify(step).slice(0, 90)} ${note}`);
    } catch (e) {
      log.push({ flow: flow.id, step, ok: false, ms: Date.now() - started, error: e.message });
      console.log(`  FAIL ${JSON.stringify(step).slice(0, 90)} ${e.message}`);
      const { data } = await send("Page.captureScreenshot", { format: "png" }, sessionId).catch(() => ({ data: "" }));
      if (data) writeFileSync(join(SHOTS, `${flow.id}-failure.png`), Buffer.from(data, "base64"));
      if (!step.optional) break;
    }
  }
}
const runFile = join(OUT, "capture-log-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json");
writeFileSync(runFile, JSON.stringify({ base: BASE, browser: browserPath, consoleErrors: errors, log }, null, 2));
console.log(`log: ${runFile}; console errors: ${errors.length}`);
browser.kill();
process.exit(0);
