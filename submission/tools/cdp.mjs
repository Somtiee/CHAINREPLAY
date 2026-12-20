// Minimal Chrome DevTools Protocol helper for the submission tooling (not product code). No npm dependencies.
// Launches Edge/Chrome, opens one page, and exposes send/evaluate.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ width = 1920, height = 1080, headless = true, extraArgs = [] } = {}) {
  const browserPath = [
    process.env.CHAINREPLAY_BROWSER,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
  ].find((p) => typeof p === "string" && existsSync(p));
  if (!browserPath) throw new Error("No Edge or Chrome found; set CHAINREPLAY_BROWSER.");
  const port = 9300 + Math.floor(Math.random() * 400);
  const args = [
    `--remote-debugging-port=${port}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--autoplay-policy=no-user-gesture-required",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    `--window-size=${width},${height}`,
    `--user-data-dir=${mkdtempSync(join(tmpdir(), "chainreplay-submission-"))}`,
    ...(headless ? ["--headless=new"] : []),
    ...extraArgs,
    "about:blank"
  ];
  const proc = spawn(browserPath, args, { stdio: "ignore" });
  let ws;
  for (let i = 0; i < 80 && !ws; i++) {
    try {
      const info = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      ws = new WebSocket(info.webSocketDebuggerUrl);
      await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = rej)));
    } catch {
      ws = undefined;
      await sleep(250);
    }
  }
  if (!ws) throw new Error("Could not connect to the browser");
  let nextId = 1;
  const pending = new Map();
  const listeners = new Set();
  const errors = [];
  ws.onmessage = (event) => {
    const msg = JSON.parse(String(event.data));
    if (msg.id !== undefined && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.rej(new Error(`${p.method}: ${msg.error.message}`)) : p.res(msg.result);
      return;
    }
    if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") errors.push(msg.params.entry.text);
    for (const l of listeners) l(msg);
  };
  const send = (method, params = {}, sessionId, timeoutMs = 600000) => {
    const id = nextId++;
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((res, rej) => {
      pending.set(id, { res, rej, method });
      setTimeout(() => pending.has(id) && (pending.delete(id), rej(new Error(`CDP timeout ${method}`))), timeoutMs);
    });
  };
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  for (const d of ["Page.enable", "Runtime.enable", "Log.enable", "DOM.enable"]) await send(d, {}, sessionId);
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
  const page = {
    sessionId,
    errors,
    send: (m, p = {}, t) => send(m, p, sessionId, t),
    on: (fn) => listeners.add(fn),
    off: (fn) => listeners.delete(fn),
    async evaluate(expression) {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    async close() {
      try {
        await Promise.race([send("Browser.close"), sleep(3000)]);
      } catch {
        /* ignore */
      }
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      try {
        proc.kill();
      } catch {
        /* ignore */
      }
    }
  };
  return page;
}
