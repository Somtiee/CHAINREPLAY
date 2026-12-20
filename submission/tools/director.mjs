// Drives the real CHAINREPLAY web app (headless Edge/Chrome over CDP) like a user and records what the screen shows.
// Recording = Page.startScreencast frames (JPEG, real rendered pixels) saved with wall-clock times, plus named marks
// and element rectangles used later for narration sync and zooms. Submission tooling only, not product code.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch, sleep } from "./cdp.mjs";

export const DPR = 1.25;
export const VIEW_W = 1536;
export const VIEW_H = 864;

const CURSOR_JS = `(() => {
  if (document.getElementById("__cr_cursor") || location.protocol === "file:") return true;
  const c = document.createElement("div");
  c.id = "__cr_cursor";
  c.style.cssText = "position:fixed;left:" + (window.__crX ?? 760) + "px;top:" + (window.__crY ?? 520) + "px;width:22px;height:30px;z-index:2147483647;pointer-events:none;transition:left .6s cubic-bezier(.4,0,.2,1),top .6s cubic-bezier(.4,0,.2,1);filter:drop-shadow(0 2px 3px rgba(0,0,0,.45))";
  c.innerHTML = '<svg width="22" height="30" viewBox="0 0 22 30"><path d="M2 2 L2 24 L8 18.5 L12 28 L16 26.3 L12 17 L20 17 Z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  document.documentElement.appendChild(c);
  const st = document.createElement("style");
  st.textContent = "@keyframes __crRipple{from{transform:translate(-50%,-50%) scale(.3);opacity:.9}to{transform:translate(-50%,-50%) scale(1.6);opacity:0}}";
  document.documentElement.appendChild(st);
  return true;
})()`;

export async function createDirector({ baseUrl, workDir, headless = true }) {
  const page = await launch({ width: VIEW_W, height: VIEW_H, headless });
  await page.send("Emulation.setDeviceMetricsOverride", { width: VIEW_W, height: VIEW_H, deviceScaleFactor: DPR, mobile: false });
  const downloads = join(workDir, "downloads");
  mkdirSync(downloads, { recursive: true });
  await page.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads, eventsEnabled: true }).catch(() => {});
  await page.send("Page.setInterceptFileChooserDialog", { enabled: true });

  let clip = null;
  let pendingFile = null;
  page.on(async (msg) => {
    if (msg.method === "Page.screencastFrame" && msg.sessionId === page.sessionId) {
      const { data, sessionId: frameSession } = msg.params;
      page.send("Page.screencastFrameAck", { sessionId: frameSession }).catch(() => {});
      if (clip !== null) {
        const n = clip.frames.length;
        const file = `${String(n).padStart(5, "0")}.jpg`;
        writeFileSync(join(clip.dir, file), Buffer.from(data, "base64"));
        clip.frames.push({ f: file, t: Date.now() / 1000 });
      }
    }
    if (msg.method === "Page.fileChooserOpened" && pendingFile !== null) {
      const files = [pendingFile];
      pendingFile = null;
      await page.send("DOM.setFileInputFiles", { files, backendNodeId: msg.params.backendNodeId });
    }
  });

  const d = {
    page,
    log: [],
    async ensureCursor() {
      await page.evaluate(CURSOR_JS).catch(() => {});
    },
    async startClip(name) {
      const dir = join(workDir, "clips", name);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      clip = { name, dir, frames: [], marks: [], start: Date.now() / 1000, url: null };
      await page.send("Page.startScreencast", { format: "jpeg", quality: 82, maxWidth: VIEW_W * DPR, maxHeight: VIEW_H * DPR, everyNthFrame: 1 });
      await d.nudge();
      await sleep(300);
    },
    async nudge() {
      // Forces a fresh frame even when nothing on the page changes (screencast only emits on damage).
      await page.evaluate(`(() => { let n = document.getElementById("__cr_nudge"); if (!n) { n = document.createElement("div"); n.id = "__cr_nudge"; n.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;z-index:2147483646;pointer-events:none"; document.documentElement.appendChild(n); } n.style.background = n.style.background === "rgba(0, 0, 0, 0.01)" ? "rgba(0, 0, 0, 0.02)" : "rgba(0, 0, 0, 0.01)"; return true; })()`).catch(() => {});
    },
    async stopClip() {
      await d.nudge();
      await sleep(400);
      await page.send("Page.stopScreencast");
      await sleep(200);
      const c = clip;
      clip = null;
      c.end = Date.now() / 1000;
      writeFileSync(join(c.dir, "meta.json"), JSON.stringify({ name: c.name, start: c.start, end: c.end, frames: c.frames, marks: c.marks, dpr: DPR, width: VIEW_W * DPR, height: VIEW_H * DPR }, null, 1));
      console.log(`  clip ${c.name}: ${c.frames.length} frames, ${(c.end - c.start).toFixed(1)} s, marks ${c.marks.map((m) => m.type + (m.name ? ":" + m.name : "")).join(" ")}`);
      return c;
    },
    mark(type, extra = {}) {
      if (clip !== null) clip.marks.push({ type, t: Date.now() / 1000, ...extra });
    },
    async url() {
      return page.evaluate("location.href");
    },
    async nav(url) {
      await page.send("Page.navigate", { url });
      await sleep(600);
      await d.idle();
      await d.ensureCursor();
      d.mark("url", { url: await d.url() });
    },
    async idle(timeout = 120000) {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        const ok = await page
          .evaluate(`document.readyState === "complete" && (document.querySelector("#root > *") !== null || !document.getElementById("root")) && document.querySelector(".loading, [aria-busy=true]") === null`)
          .catch(() => false);
        if (ok) return true;
        await sleep(300);
      }
      return false;
    },
    async text() {
      return page.evaluate(`(document.querySelector("main") ?? document.body).innerText`);
    },
    /** Finds a visible element by selector or by its text; returns its viewport rect in CSS px. */
    async rect(target, { scroll = false, within = null } = {}) {
      const spec = typeof target === "object" && target !== null ? target : { t: target };
      return page.evaluate(`(() => {
        const t = ${JSON.stringify(spec.t)};
        const closest = ${JSON.stringify(spec.closest ?? null)};
        const scope = ${JSON.stringify(within)} ? document.querySelector(${JSON.stringify(within)}) : document;
        if (!scope) return null;
        let el = null;
        if (!t.startsWith("text=")) { try { el = [...scope.querySelectorAll(t)].find(e => e.getClientRects().length > 0) ?? null; } catch { el = null; } }
        if (el === null) {
          const want = String(t).replace(/^text=/, "").toLowerCase();
          const cands = [...scope.querySelectorAll("button, a, [role=tab], summary, label, input, h1, h2, h3, h4, th, td, span, p, div, li, code, strong, dd, dt, pre")].filter(e => e.getClientRects().length > 0 && e.id !== "__cr_cursor" && !e.closest("#__cr_cursor"));
          const txt = (e) => e.textContent.trim().replace(/\\s+/g, " ").toLowerCase();
          const exact = cands.filter(e => txt(e) === want);
          const starts = cands.filter(e => txt(e).startsWith(want));
          const incl = cands.filter(e => txt(e).includes(want));
          const pick = (list) => list.sort((a, b) => a.textContent.length - b.textContent.length)[0] ?? null;
          el = pick(exact) ?? pick(starts) ?? pick(incl);
        }
        if (el !== null && closest !== null) el = el.closest(closest) ?? el;
        if (el === null) return null;
        if (${scroll}) el.scrollIntoView({ block: "center", behavior: "instant" });
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      })()`);
    },
    async moveTo(x, y) {
      await d.ensureCursor();
      await page.evaluate(`(() => { window.__crX = ${x}; window.__crY = ${y}; const c = document.getElementById("__cr_cursor"); c.style.left = "${x}px"; c.style.top = "${y}px"; return true; })()`);
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await sleep(700);
    },
    async click(target, opts = {}) {
      let r = await d.rect(target, opts);
      if (r === null) throw new Error(`click: not found ${JSON.stringify(target)}`);
      if (r.y < 60 || r.y + r.h > VIEW_H - 20) {
        await d.scrollTo(target, opts);
        r = await d.rect(target, opts);
      }
      const x = Math.round(r.x + Math.min(r.w / 2, 60));
      const y = Math.round(r.y + r.h / 2);
      await d.moveTo(x, y);
      await page.evaluate(`(() => { const p = document.createElement("div"); p.style.cssText = "position:fixed;left:${x}px;top:${y}px;width:44px;height:44px;border-radius:50%;border:3px solid #7cc4ff;z-index:2147483646;pointer-events:none;animation:__crRipple .55s ease-out forwards"; document.documentElement.appendChild(p); setTimeout(() => p.remove(), 700); return true; })()`);
      await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
      await sleep(60);
      await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
      d.mark("click", { target: String(target) });
      await sleep(500);
      await d.idle(30000);
      await d.ensureCursor();
    },
    async type(selector, text, { clear = true, delay = 22 } = {}) {
      await d.click(selector);
      if (clear) {
        await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.select?.(); return true; })()`);
        await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
        await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
      }
      for (const ch of text) {
        await page.send("Input.insertText", { text: ch });
        await sleep(delay);
      }
      await sleep(300);
    },
    async scrollTo(target, opts = {}) {
      await page.evaluate(`(() => {
        const r = ${JSON.stringify(target)};
        return true; })()`);
      const r = await d.rect(target, opts);
      if (r === null) throw new Error(`scrollTo: not found ${JSON.stringify(target)}`);
      const delta = r.y + r.h / 2 - VIEW_H * (opts.at ?? 0.45);
      await page.evaluate(`window.scrollBy({ top: ${Math.round(delta)}, behavior: "smooth" }), true`);
      await sleep(Math.min(1400, 450 + Math.abs(delta) * 0.6));
    },
    async scrollTop() {
      await page.evaluate(`window.scrollTo({ top: 0, behavior: "smooth" }), true`);
      await sleep(900);
    },
    /** Waits for any of the texts. With ff, the wait is marked so the editor can fast-forward it (and say so on screen). */
    async waitText(texts, { timeout = 120000, ff = false } = {}) {
      const wants = [].concat(texts);
      const t0 = Date.now();
      if (ff) d.mark("ffStart");
      while (Date.now() - t0 < timeout) {
        const t = await d.text().catch(() => "");
        const hit = wants.find((w) => t.toLowerCase().includes(w.toLowerCase()));
        if (hit !== undefined) {
          await d.idle(30000);
          if (ff) d.mark("ffEnd", { realSeconds: (Date.now() - t0) / 1000 });
          await sleep(250);
          return hit;
        }
        await sleep(400);
      }
      throw new Error(`waitText timed out: ${JSON.stringify(wants)}`);
    },
    /** Records an element rectangle (device px) for a zoom; name it so the editor can refer to it. */
    async zoom(target, { name = String(target), pad = 18, scale = null, opts = {} } = {}) {
      const r = await d.rect(target, opts);
      if (r === null) throw new Error(`zoom: not found ${JSON.stringify(target)}`);
      d.mark("zoom", { name, rect: [(r.x - pad) * DPR, (r.y - pad) * DPR, (r.w + 2 * pad) * DPR, (r.h + 2 * pad) * DPR], scale });
      return r;
    },
    /** Zoom on the union of several targets. */
    async zoomUnion(targets, { name, pad = 18, scale = null } = {}) {
      const rs = [];
      for (const t of targets) {
        const r = await d.rect(t);
        if (r === null) throw new Error(`zoomUnion: not found ${JSON.stringify(t)}`);
        rs.push(r);
      }
      const x0 = Math.min(...rs.map((r) => r.x)) - pad;
      const y0 = Math.min(...rs.map((r) => r.y)) - pad;
      const x1 = Math.max(...rs.map((r) => r.x + r.w)) + pad;
      const y1 = Math.max(...rs.map((r) => r.y + r.h)) + pad;
      d.mark("zoom", { name, rect: [x0 * DPR, y0 * DPR, (x1 - x0) * DPR, (y1 - y0) * DPR], scale });
    },
    unzoom() {
      d.mark("unzoom");
    },
    line(name) {
      d.mark("line", { name });
    },
    async pause(ms) {
      await d.nudge();
      await sleep(ms);
      await d.nudge();
    },
    /** Next file chooser opened by the page gets this file (the page's own click opens the chooser). */
    armFile(path) {
      pendingFile = path;
    }
  };
  return d;
}
