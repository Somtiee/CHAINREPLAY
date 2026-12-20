#!/usr/bin/env node
// Responsive UI check and screenshots for the built CHAINREPLAY web console. No npm dependencies:
// it drives an installed Microsoft Edge or Google Chrome through the Chrome DevTools Protocol, using
// Node's built-in fetch and WebSocket (Node 22+).
//
// Windows cmd:
//   set API_PORT=8797 && pnpm start                      (in another window)
//   set CHAINREPLAY_WEB_URL=http://127.0.0.1:8797 && node scripts\ui-check.mjs
// Optional: set CHAINREPLAY_BROWSER=C:\path\to\msedge.exe   set UI_CHECK_SHOTS=0 (skip screenshots)
//
// For every route x width x theme it records: horizontal overflow (documentElement.scrollWidth > innerWidth),
// elements wider than the viewport, console errors, CSP violations and uncaught exceptions. Selected states are
// saved as PNGs under artifacts/final-ui/. Results go to artifacts/final-ui/ui-check-results.json.
// Exit code 0 when no check fails, 1 otherwise.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const BASE = (process.env.CHAINREPLAY_WEB_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const OUT = resolve(import.meta.dirname, "..", "artifacts", "final-ui");
// Viewport crops used by the landing page's "real workspace" section (rebuild the web app afterwards).
const PUBLIC_SHOTS = resolve(import.meta.dirname, "..", "apps", "web", "public", "shots");
const SHOTS = process.env.UI_CHECK_SHOTS !== "0";
const ONLY = process.env.UI_CHECK_ONLY ?? null; // optional: run just the shot list or just the matrix
const BROWSERS = [
  process.env.CHAINREPLAY_BROWSER,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
].filter((p) => typeof p === "string" && p.length > 0);

const REVERTED = "0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34";
const WIDTHS = [320, 375, 390, 430, 768, 1024, 1200, 1440, 1920];
const ROUTES = [
  { id: "landing", path: "/" },
  { id: "console", path: "/app" },
  { id: "inspect-revert", path: `/inspect/${REVERTED}?recorded=1`, waitFor: ".fail-banner" },
  { id: "replay", path: "/replay" },
  { id: "capsules", path: "/capsules", waitFor: "table.data" },
  { id: "guard", path: "/guard", waitFor: ".versions" },
  { id: "network", path: "/network" },
  { id: "developers", path: "/developers" },
  { id: "not-found", path: "/no-such-page" }
];

const browserPath = BROWSERS.find((p) => existsSync(p));
if (browserPath === undefined) {
  console.error("No Edge or Chrome found. Set CHAINREPLAY_BROWSER to a Chromium-based browser executable.");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), "chainreplay-ui-"));
const port = 9300 + Math.floor(Math.random() * 400);
const browser = spawn(browserPath, [`--remote-debugging-port=${port}`, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });

let ws = null;
let nextId = 1;
const pending = new Map();
const listeners = [];
// Live ME reads (network health, anchor/attestation state) are fetched once per URL per run and then replayed
// from this in-memory cache, so a full matrix run makes a handful of RPC reads instead of hundreds.
const liveCache = new Map();
const liveStats = { live: 0, replayed: 0 };

function send(method, params = {}, sessionId) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  return new Promise((res, rej) => {
    pending.set(id, { res, rej });
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        rej(new Error(`CDP timeout: ${method}`));
      }
    }, 60000);
  });
}

async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const info = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      ws = new WebSocket(info.webSocketDebuggerUrl);
      await new Promise((res, rej) => {
        ws.onopen = res;
        ws.onerror = rej;
      });
      ws.onmessage = (event) => {
        const msg = JSON.parse(String(event.data));
        if (msg.id !== undefined && pending.has(msg.id)) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) p.rej(new Error(msg.error.message));
          else p.res(msg.result);
        } else if (msg.method) {
          for (const l of listeners) l(msg);
        }
      };
      return;
    } catch {
      await sleep(200);
    }
  }
  throw new Error("Could not connect to the browser DevTools endpoint.");
}

async function newPage() {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const errors = [];
  listeners.push((msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === "Runtime.consoleAPICalled" && (msg.params.type === "error" || msg.params.type === "assert")) {
      errors.push(`console.${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ")}`);
    } else if (msg.method === "Runtime.exceptionThrown") {
      errors.push(`exception: ${msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text}`);
    } else if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
      const e = msg.params.entry;
      // Failed live network reads (e.g. ME RPC throttling surfaced as HTTP 5xx from our own API) are reported separately.
      errors.push(`${e.source}: ${e.text}${e.url ? ` (${e.url})` : ""}`);
    }
  });
  listeners.push((msg) => {
    if (msg.sessionId !== sessionId || msg.method !== "Fetch.requestPaused") return;
    const { requestId, request, responseStatusCode, responseHeaders } = msg.params;
    const key = `${request.method} ${request.url} ${request.postData ?? ""}`;
    void (async () => {
      if (responseStatusCode !== undefined) {
        const body = await send("Fetch.getResponseBody", { requestId }, sessionId);
        const b64 = body.base64Encoded ? body.body : Buffer.from(body.body).toString("base64");
        if (responseStatusCode === 200) liveCache.set(key, { responseCode: 200, responseHeaders, body: b64 });
        await send("Fetch.fulfillRequest", { requestId, responseCode: responseStatusCode, responseHeaders, body: b64 }, sessionId);
      } else if (liveCache.has(key)) {
        liveStats.replayed++;
        await send("Fetch.fulfillRequest", { requestId, ...liveCache.get(key) }, sessionId);
      } else {
        liveStats.live++;
        await send("Fetch.continueRequest", { requestId, interceptResponse: true }, sessionId);
      }
    })().catch(() => {});
  });
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/v1/network/health*", requestStage: "Request" }, { urlPattern: "*/v1/anchors/state*", requestStage: "Request" }, { urlPattern: "*/v1/replays*", requestStage: "Request" }, { urlPattern: "*/v1/releaseguard/runs", requestStage: "Request" }] }, sessionId);
  await send("Page.enable", {}, sessionId);
  await send("Runtime.enable", {}, sessionId);
  await send("Log.enable", {}, sessionId);
  return { sessionId, errors, targetId };
}

async function evaluate(page, expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, page.sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}

async function setViewport(page, width, height) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 }, page.sessionId);
  if (width < 768) await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }, page.sessionId);
  else await send("Emulation.setTouchEmulationEnabled", { enabled: false }, page.sessionId);
}

async function load(page, path, theme, waitFor, timeoutMs = 25000) {
  // Set the theme in localStorage on the origin before the app boots.
  await send("Page.navigate", { url: `${BASE}/healthz` }, page.sessionId);
  await sleep(150);
  await evaluate(page, `localStorage.setItem("chainreplay.theme", ${JSON.stringify(theme)}); true`);
  await send("Page.navigate", { url: `${BASE}${path}` }, page.sessionId);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(250);
    const ready = await evaluate(page, `document.readyState === "complete" && document.querySelector("#root > *") !== null && ${waitFor ? `document.querySelector(${JSON.stringify(waitFor)}) !== null` : "true"} && document.querySelector(".loading") === null`).catch(() => false);
    if (ready) break;
  }
  await sleep(450);
  // Reveal-on-scroll sections: show everything for measurement and full-page screenshots.
  await evaluate(page, `document.querySelectorAll(".reveal").forEach(e => e.classList.add("in")); true`);
  // Below-the-fold images are lazy; load them so full-page captures show what a scrolling reader sees.
  await evaluate(page, `Promise.all([...document.querySelectorAll("img")].map(i => { i.loading = "eager"; return i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; setTimeout(r, 4000); }); })).then(() => true)`);
  await sleep(100);
}

const MEASURE = `(() => {
  const vw = window.innerWidth;
  const doc = document.documentElement;
  const wide = [];
  for (const el of document.querySelectorAll("body *")) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right > vw + 1 || r.left < -1) {
      let p = el.parentElement, clipped = false;
      while (p && p !== document.body) {
        const s = getComputedStyle(p);
        if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) { const pr = p.getBoundingClientRect(); if (pr.right <= vw + 1 && pr.left >= -1) { clipped = true; break; } }
        p = p.parentElement;
      }
      const st = getComputedStyle(el);
      if (!clipped && st.position !== "fixed" && st.visibility !== "hidden" && !el.closest("[inert]") && !el.closest(".sr-only")) {
        wide.push((el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\\s+/).join(".") : "")).slice(0, 80) + " right=" + Math.round(r.right));
      }
    }
  }
  const smallTargets = [];
  if (vw < 768) {
    for (const el of document.querySelectorAll("a[href], button, input, select, textarea, [role=tab]")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || el.closest("[inert]") || el.closest(".sr-only")) continue;
      const inline = getComputedStyle(el).display === "inline" && el.closest("p, li, dd, td, span.small, .hint");
      // A control inside a <label> is hit through the whole label, which is the real target (WCAG 2.5.8).
      const label = el.closest("label");
      if (label !== null && label.getBoundingClientRect().height >= 24) continue;
      if (!inline && (r.height < 24 || r.width < 24)) smallTargets.push(el.tagName.toLowerCase() + ":" + (el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 30) + " " + Math.round(r.width) + "x" + Math.round(r.height));
    }
  }
  // Content spilling out of a visible box (card, badge, button, cell): text or children wider than the box itself.
  const spill = [];
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("[inert]") || el.closest(".sr-only") || el.closest("svg")) continue;
    const st = getComputedStyle(el);
    if (st.display === "inline" || st.display === "contents" || st.overflowX !== "visible") continue;
    const boxed = st.borderLeftWidth !== "0px" || st.borderRightWidth !== "0px" || (st.backgroundColor !== "rgba(0, 0, 0, 0)" && st.backgroundColor !== "transparent");
    if (!boxed) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0) {
      spill.push((el.tagName.toLowerCase() + (typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\\s+/).slice(0, 3).join(".") : "")).slice(0, 60) + " +" + (el.scrollWidth - el.clientWidth) + "px \\"" + (el.textContent || "").trim().slice(0, 40) + "\\"");
    }
  }
  return {
    spill: spill.slice(0, 12),
    scrollWidth: doc.scrollWidth, innerWidth: vw, overflow: doc.scrollWidth > vw,
    wide: wide.slice(0, 8), smallTargets: smallTargets.slice(0, 8),
    theme: doc.dataset.theme, title: document.title,
    h1: document.querySelector("h1")?.textContent?.trim() ?? null
  };
})()`;

async function waitForSelector(page, selector, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(page, `document.querySelector(${JSON.stringify(selector)}) !== null`).catch(() => false)) return true;
    await sleep(500);
  }
  return false;
}

async function waitForIdle(page, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(page, `document.querySelector(".loading, [aria-busy=true]") === null`).catch(() => false)) return true;
    await sleep(400);
  }
  return false;
}

async function screenshot(page, file, fullPage, dir = OUT) {
  let clip;
  if (fullPage) {
    const size = await evaluate(page, `({ w: document.documentElement.clientWidth, h: Math.min(document.documentElement.scrollHeight, 9000) })`);
    clip = { x: 0, y: 0, width: size.w, height: size.h, scale: 1 };
  }
  const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: fullPage, ...(clip ? { clip } : {}) }, page.sessionId);
  writeFileSync(join(dir, file), Buffer.from(data, "base64"));
}

const results = { base: BASE, browser: browserPath, startedAt: new Date().toISOString(), matrix: [], shots: [], interactions: [] };
let failures = 0;

try {
  await connect();
  const page = await newPage();

  if (process.env.UI_CHECK_AUDIT_DIR) {
    // Audit mode: every route at several widths, captured as viewport-height slices so details stay legible.
    const dir = process.env.UI_CHECK_AUDIT_DIR;
    mkdirSync(dir, { recursive: true });
    const widths = (process.env.UI_CHECK_AUDIT_WIDTHS ?? "1440,1024,768,390").split(",").map(Number);
    const routeFilter = process.env.UI_CHECK_AUDIT_ROUTES ? process.env.UI_CHECK_AUDIT_ROUTES.split(",") : null;
    for (const route of ROUTES.filter((r) => routeFilter === null || routeFilter.includes(r.id))) {
      for (const width of widths) {
        const height = width >= 1024 ? 1000 : width >= 768 ? 1100 : 1300;
        await setViewport(page, width, 900);
        await load(page, route.path, process.env.UI_CHECK_AUDIT_THEME ?? "dark", route.waitFor);
        await waitForIdle(page, 15000);
        const m = await evaluate(page, MEASURE);
        const total = await evaluate(page, "document.documentElement.scrollHeight");
        let n = 0;
        for (let y = 0; y < total && n < 12; y += height, n++) {
          const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y, width, height: Math.min(height, total - y), scale: 1 } }, page.sessionId);
          writeFileSync(join(dir, `${route.id}-${width}-${String(n).padStart(2, "0")}.png`), Buffer.from(data, "base64"));
        }
        console.log(`audit ${route.id} ${width}: ${n} slices, scrollWidth=${m.scrollWidth}${m.spill.length ? " spill=" + m.spill.join(" | ") : ""}`);
      }
    }
    process.exitCode = 0;
  } else if (ONLY !== "shots") {
    for (const route of ROUTES) {
      for (const theme of ["dark", "light"]) {
        for (const width of WIDTHS) {
          if (theme === "light" && ![320, 768, 1280, 1440].includes(width) && width !== 1024) continue;
          page.errors.length = 0;
          await setViewport(page, width, 900);
          await load(page, route.path, theme, route.waitFor);
          await waitForIdle(page, 15000);
          const m = await evaluate(page, MEASURE);
          const errors = [...page.errors];
          const ok = !m.overflow && m.wide.length === 0 && m.spill.length === 0 && errors.length === 0 && m.theme === theme;
          if (!ok) failures++;
          results.matrix.push({ route: route.id, theme, width, ok, ...m, errors });
          console.log(`${ok ? "ok  " : "FAIL"} ${route.id.padEnd(15)} ${theme.padEnd(5)} ${String(width).padStart(4)}  scrollWidth=${m.scrollWidth}${m.wide.length ? ` wide=${m.wide.join(" | ")}` : ""}${m.spill.length ? ` spill=${m.spill.join(" | ")}` : ""}${errors.length ? ` errors=${errors.join(" | ")}` : ""}${m.smallTargets.length ? ` small-targets=${m.smallTargets.length}` : ""}`);
        }
      }
    }
  }

  if (ONLY !== "matrix") {
    // Interaction checks: keyboard tabs, mobile drawer, dialog.
    page.errors.length = 0;
    await setViewport(page, 1440, 900);
    await load(page, `/inspect/${REVERTED}?recorded=1`, "dark", ".fail-banner");
    const tabs = await evaluate(page, `(() => { const t = [...document.querySelectorAll('[role=tab]')]; if (!t.length) return null; t[0].focus(); t[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); return { count: t.length, focused: document.activeElement?.textContent?.trim() ?? null, selected: document.activeElement?.getAttribute('aria-selected') }; })()`);
    await sleep(200);
    const tabsAfter = await evaluate(page, `({ selected: document.querySelector('[role=tab][aria-selected=true]')?.textContent?.trim(), panel: !!document.querySelector('[role=tabpanel]:not([hidden])') })`);
    results.interactions.push({ check: "tabs arrow-key navigation", before: tabs, after: tabsAfter, ok: tabs !== null && tabsAfter.selected !== undefined && tabsAfter.panel });

    await setViewport(page, 375, 812);
    await load(page, "/app", "dark");
    const drawer = await evaluate(page, `(() => { const b = document.querySelector('.menu-btn'); if (!b) return { ok: false, reason: 'no menu button' }; const vis = getComputedStyle(b).display !== 'none'; b.click(); return { visible: vis }; })()`);
    await sleep(350);
    const drawerOpen = await evaluate(page, `(() => { const d = document.querySelector('.drawer'); return { open: !!d && !d.hasAttribute('inert'), focusInside: !!d && d.contains(document.activeElement) }; })()`);
    if (SHOTS) await screenshot(page, "console-mobile-nav-open.png", false);
    await evaluate(page, `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
    await sleep(300);
    const drawerClosed = await evaluate(page, `(() => { const d = document.querySelector('.drawer'); return { closed: !d || d.hasAttribute('inert') }; })()`);
    results.interactions.push({ check: "mobile navigation drawer (open, focus, Escape)", drawer, drawerOpen, drawerClosed, ok: drawer.visible === true && drawerOpen.open && drawerOpen.focusInside && drawerClosed.closed });

    // Wallet, no provider (this headless browser has no wallet): the button offers details, nothing is requested.
    await setViewport(page, 1440, 900);
    await load(page, "/app", "dark");
    const noWallet = await evaluate(page, `(() => { const b = document.querySelector(".wallet-btn"); if (!b) return { ok: false, reason: "no wallet button" }; const label = b.textContent.trim(); b.click(); return { label }; })()`);
    await sleep(300);
    const noWalletPanel = await evaluate(page, `(() => { const d = document.querySelector('[role=dialog]'); return { dialog: !!d, text: d ? d.textContent.includes("No browser wallet detected") : false, focusInside: !!d && d.contains(document.activeElement) }; })()`);
    if (SHOTS) await screenshot(page, "wallet-none-detected.png", false);
    await evaluate(page, `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
    await sleep(200);
    const noWalletClosed = await evaluate(page, `document.querySelector('[role=dialog]') === null`);
    results.interactions.push({ check: "wallet button without a provider (details dialog, Escape closes)", noWallet, noWalletPanel, noWalletClosed, ok: noWallet.label === "Connect wallet" && noWalletPanel.dialog && noWalletPanel.text && noWalletPanel.focusInside && noWalletClosed });

    // Wallet, MOCK provider: a stand-in EIP-1193 object injected only into this test page. It starts on chain 0x1 to
    // exercise "Wrong network", supports switching to 0x190, reports a fixed balance, and REJECTS every transaction.
    const mockPage = await newPage();
    const MOCK = `(() => {
      const listeners = {}; let chainId = "0x1"; let connected = false;
      const emit = (ev, v) => (listeners[ev] || []).forEach((fn) => fn(v));
      window.__walletCalls = [];
      window.ethereum = {
        isMockForTests: true,
        on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
        removeListener(ev, fn) { listeners[ev] = (listeners[ev] || []).filter((x) => x !== fn); },
        async request({ method, params }) {
          window.__walletCalls.push(method);
          switch (method) {
            case "eth_accounts": return connected || sessionStorage.getItem("mockConnected") ? ["0x1111111111111111111111111111111111111111"] : [];
            case "eth_requestAccounts": connected = true; sessionStorage.setItem("mockConnected", "1"); return ["0x1111111111111111111111111111111111111111"];
            case "eth_chainId": return sessionStorage.getItem("mockChain") || chainId;
            case "wallet_switchEthereumChain": chainId = params[0].chainId; sessionStorage.setItem("mockChain", chainId); emit("chainChanged", chainId); return null;
            case "eth_getBalance": return "0x14d1120d7b160000";
            case "eth_sendTransaction": throw Object.assign(new Error("mock wallet: transactions are always rejected in tests"), { code: 4001 });
            default: throw Object.assign(new Error("mock wallet: unsupported " + method), { code: 4200 });
          }
        }
      };
    })();`;
    await send("Page.addScriptToEvaluateOnNewDocument", { source: MOCK }, mockPage.sessionId);
    await setViewport(mockPage, 1440, 900);
    await load(mockPage, "/app", "dark");
    const before = await evaluate(mockPage, `({ label: document.querySelector(".wallet-btn")?.textContent.trim(), calls: [...window.__walletCalls] })`);
    await evaluate(mockPage, `document.querySelector(".wallet-btn").click(); true`);
    await sleep(400);
    const afterConnect = await evaluate(mockPage, `({ label: document.querySelector(".wallet-btn")?.textContent.trim(), dialog: !!document.querySelector('[role=dialog]') })`);
    await evaluate(mockPage, `document.querySelector(".wallet-btn").click(); true`);
    await sleep(300);
    const wrongPanel = await evaluate(mockPage, `(() => { const d = document.querySelector('[role=dialog]'); return { switchBtn: !!d && [...d.querySelectorAll('button')].some((b) => b.textContent.includes('Switch to ME testnet')) }; })()`);
    await evaluate(mockPage, `[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.includes('Switch to ME testnet')).click(); true`);
    await sleep(900);
    const rightPanel = await evaluate(mockPage, `(() => { const d = document.querySelector('[role=dialog]'); return { network: d?.textContent.includes('ME testnet · chain 400') ?? false, balance: d?.textContent.includes('1.5') ?? false, label: document.querySelector('.wallet-btn')?.textContent.trim() }; })()`);
    if (SHOTS) await screenshot(mockPage, "wallet-connected-mock.png", false);
    await evaluate(mockPage, `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
    await setViewport(mockPage, 375, 812);
    await load(mockPage, "/guard", "dark", ".versions");
    const otherPage = await evaluate(mockPage, `({ label: document.querySelector(".wallet-btn")?.textContent.trim(), overflow: document.documentElement.scrollWidth > innerWidth, sent: window.__walletCalls.includes("eth_sendTransaction") })`);
    if (SHOTS) await screenshot(mockPage, "wallet-connected-mock-mobile.png", false);
    await setViewport(mockPage, 1440, 900);
    await load(mockPage, "/app", "dark");
    await evaluate(mockPage, `document.querySelector(".wallet-btn").click(); true`);
    await sleep(300);
    await evaluate(mockPage, `[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.includes('Disconnect from this app')).click(); true`);
    await sleep(300);
    await load(mockPage, "/app", "dark");
    const afterForget = await evaluate(mockPage, `({ label: document.querySelector(".wallet-btn")?.textContent.trim() })`);
    results.interactions.push({
      check: "wallet button with a MOCK provider (connect, wrong network, switch, shared across pages, disconnect persists)",
      before, afterConnect, wrongPanel, rightPanel, otherPage, afterForget, errors: [...mockPage.errors],
      ok: before.label === "Connect wallet" && !before.calls.includes("eth_requestAccounts") && /Wrong network/.test(afterConnect.label ?? "") && wrongPanel.switchBtn && rightPanel.network && rightPanel.balance && /0x1111/.test(rightPanel.label ?? "") && /0x1111/.test(otherPage.label ?? "") && !otherPage.overflow && !otherPage.sent && afterForget.label === "Connect wallet" && mockPage.errors.length === 0
    });
    await send("Target.closeTarget", { targetId: mockPage.targetId });

    const cspProbe = page.errors.filter((e) => /Content Security Policy|CSP|Refused to/i.test(e));
    results.interactions.push({ check: "no CSP violations during interactions", errors: cspProbe, ok: cspProbe.length === 0 });
    for (const i of results.interactions) {
      if (!i.ok) failures++;
      console.log(`${i.ok ? "ok  " : "FAIL"} interaction: ${i.check}`);
    }
  }

  if (process.env.UI_CHECK_LIVE === "1") {
    // Live states: two fork replays (light, read-only ME RPC use) and two local ReleaseGuard runs (no RPC).
    const KNOWN_GOOD = "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f";
    const clickByText = (text) => `(() => { const b = [...document.querySelectorAll("button")].find(x => x.textContent.trim().startsWith(${JSON.stringify(text)})); if (!b) return false; b.click(); return true; })()`;
    const live = [
      { file: "replay-studio-match.png", path: `/replay/${KNOWN_GOOD}`, wait: ".verdict-banner, .errorbox" },
      { file: "replay-studio-divergent.png", path: `/replay/${REVERTED}`, wait: ".verdict-banner, .errorbox" },
      { file: "releaseguard-fail.png", path: "/guard", ready: ".versions", actions: ["Broken fix", "Run ReleaseGuard"], wait: ".verdict-banner, .errorbox", publicAs: "releaseguard.png" },
      { file: "releaseguard-pass.png", path: "/guard", ready: ".versions", actions: ["Correct fix", "Run ReleaseGuard"], wait: ".verdict-banner .verdict-label, .errorbox" }
    ];
    const liveFilter = process.env.UI_CHECK_LIVE_FILTER ?? ""; // e.g. "releaseguard" to skip the fork replays
    for (const width of [1440, 320]) {
      for (const l of live.filter((x) => x.file.includes(liveFilter))) {
        page.errors.length = 0;
        await setViewport(page, width, width < 768 ? 812 : 900);
        await load(page, l.path, "dark", l.ready);
        for (const a of l.actions ?? []) {
          await evaluate(page, clickByText(a));
          await sleep(300);
        }
        const done = await waitForSelector(page, l.wait, 120000);
        await waitForIdle(page, 30000); // let the live attestation/anchor read finish
        await sleep(400);
        await evaluate(page, `document.querySelectorAll(".reveal").forEach(e => e.classList.add("in")); true`);
        const m = await evaluate(page, MEASURE);
        const verdict = await evaluate(page, `document.querySelector(".verdict-label")?.textContent?.trim() ?? document.querySelector(".errorbox")?.textContent?.trim()?.slice(0, 160) ?? null`);
        const file = width === 1440 ? l.file : l.file.replace(".png", "-320.png");
        if (SHOTS) await screenshot(page, file, true);
        if (SHOTS && width === 1440 && l.publicAs) {
          mkdirSync(PUBLIC_SHOTS, { recursive: true });
          await evaluate(page, `window.scrollTo(0, (document.querySelector(".verdict-banner")?.getBoundingClientRect().top ?? 0) + scrollY - 260); true`);
          await sleep(300);
          await screenshot(page, l.publicAs, false, PUBLIC_SHOTS);
        }
        const ok = done && !m.overflow && m.wide.length === 0 && page.errors.length === 0;
        if (!ok) failures++;
        results.interactions.push({ check: `live ${file}`, width, verdict, ok, scrollWidth: m.scrollWidth, wide: m.wide, errors: [...page.errors] });
        results.shots.push(file);
        console.log(`${ok ? "ok  " : "FAIL"} live ${file.padEnd(34)} verdict=${verdict} scrollWidth=${m.scrollWidth}${page.errors.length ? " errors=" + page.errors.join(" | ") : ""}`);
      }
    }
  }

  if (SHOTS && ONLY !== "matrix") {
    const shots = [
      { file: "landing-desktop.png", path: "/", width: 1440, height: 900, theme: "dark", full: true },
      { file: "landing-desktop-light.png", path: "/", width: 1440, height: 900, theme: "light", full: true },
      { file: "landing-mobile.png", path: "/", width: 390, height: 844, theme: "dark", full: true },
      { file: "console-desktop.png", path: "/app", width: 1440, height: 900, theme: "dark", full: true, publicAs: "console.png" },
      { file: "console-desktop-light.png", path: "/app", width: 1440, height: 900, theme: "light", full: true },
      { file: "console-laptop-1024.png", path: "/app", width: 1024, height: 768, theme: "dark", full: true },
      { file: "console-laptop-1280.png", path: "/app", width: 1280, height: 800, theme: "dark", full: true },
      { file: "console-mobile.png", path: "/app", width: 375, height: 812, theme: "dark", full: true },
      { file: "transaction-detail-revert.png", path: `/inspect/${REVERTED}?recorded=1`, width: 1440, height: 900, theme: "dark", full: true, waitFor: ".fail-banner", publicAs: "inspect-revert.png" },
      { file: "transaction-detail-revert-light.png", path: `/inspect/${REVERTED}?recorded=1`, width: 1280, height: 900, theme: "light", full: true, waitFor: ".fail-banner" },
      { file: "transaction-detail-revert-mobile.png", path: `/inspect/${REVERTED}?recorded=1`, width: 375, height: 812, theme: "dark", full: true, waitFor: ".fail-banner" },
      { file: "capsules.png", path: "/capsules", width: 1440, height: 900, theme: "dark", full: true, waitFor: "table.data" },
      { file: "capsules-mobile.png", path: "/capsules", width: 375, height: 812, theme: "dark", full: true, waitFor: "table.data" },
      { file: "network.png", path: "/network", width: 1280, height: 900, theme: "dark", full: true },
      { file: "developers.png", path: "/developers", width: 1280, height: 900, theme: "light", full: true },
      { file: "not-found.png", path: "/no-such-page", width: 1024, height: 700, theme: "dark", full: false }
    ];
    for (const s of shots) {
      await setViewport(page, s.width, s.height);
      await load(page, s.path, s.theme, s.waitFor);
      await waitForIdle(page, 20000);
      await screenshot(page, s.file, s.full);
      if (s.publicAs) {
        mkdirSync(PUBLIC_SHOTS, { recursive: true });
        await evaluate(page, "window.scrollTo(0, 0); true");
        await screenshot(page, s.publicAs, false, PUBLIC_SHOTS);
      }
      results.shots.push(s.file);
      console.log(`shot ${s.file}`);
    }
  }
} catch (error) {
  failures++;
  results.fatal = error instanceof Error ? error.stack : String(error);
  console.error(results.fatal);
} finally {
  results.finishedAt = new Date().toISOString();
  results.liveReads = { ...liveStats, note: "live ME reads made once per URL; later identical requests replayed from the run cache" };
  results.failures = failures;
  if (!process.env.UI_CHECK_AUDIT_DIR) writeFileSync(join(OUT, "ui-check-results.json"), JSON.stringify(results, null, 2));
  try {
    ws?.close();
  } catch {}
  browser.kill();
  await sleep(500);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
}
console.log(`\n${failures === 0 ? "PASS" : "FAIL"}: ${results.matrix.length} route/width/theme checks, ${results.interactions.length} interaction checks, ${results.shots.length} screenshots, ${failures} failure(s). Live ME reads: ${liveStats.live} (replayed ${liveStats.replayed}).`);
process.exit(failures === 0 ? 0 : 1);
