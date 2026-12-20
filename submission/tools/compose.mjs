#!/usr/bin/env node
// Edits the recorded footage into the final demo video. Builds one timeline (footage + narration + subtitles + zooms),
// renders it in headless Edge/Chrome on a canvas, and records canvas + narration with MediaRecorder as H.264/AAC MP4.
// Also writes the matching .srt and the timeline JSON used by the script document. Submission tooling only.
// Usage (cmd):  node submission\tools\compose.mjs [--plan]
import { createServer } from "node:http";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, sleep } from "./cdp.mjs";
import { writeMp4 } from "./mux.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");
const WORK = join(HERE, "work");
const previewArg = process.argv.find((a) => a.startsWith("--preview="));
const preview = previewArg ? previewArg.slice(10).split(",").map(Number) : null;
const OUT_MP4 = preview ? join(HERE, "work", "preview.mp4") : join(REPO, "submission", "CHAINREPLAY_HARBOR_DEMO.mp4");
const OUT_SRT = join(REPO, "submission", "CHAINREPLAY_SUBTITLES.srt");
const planOnly = process.argv.includes("--plan");

const narration = JSON.parse(readFileSync(join(HERE, "narration.json"), "utf8"));
const FF_OUT = 1.1; // seconds of screen time for a fast-forwarded live wait
const MAX_RATE = 1.5;
const LEAD_IN = 0.6;

// Real routes shown in the browser bar (the app is an SPA; these are the URLs it was on).
const PATHS = {
  "s1.d": "/",
  "s2.a": "/app",
  "s2.b": "/network",
  "s2.c": "/inspect",
  "s2.d": "/inspect/0x64606111…758b2f34",
  "s2.e": "/inspect/0x64606111…758b2f34",
  "s2.f": "/inspect/0x64606111…758b2f34",
  "s3.a": "/replay",
  "s3.b": "/replay/0x57a8196d…88209b2f",
  "s3.c": "/replay/0x57a8196d…88209b2f",
  "s3.d": "/replay/0x64606111…758b2f34",
  "s3.e": "/replay/0x64606111…758b2f34",
  "s4.a": "/capsules",
  "s4.b": "/capsules",
  "s4.c": "/capsules",
  "s4.d": "/capsules",
  "s4.e": "/capsules",
  "s4.f": "/capsules",
  "s5.a": "/guard",
  "s5.b": "/guard",
  "s5.c": "/guard",
  "s5.d": "/guard",
  "s6.a": "/network",
  "s6.b": "/app"
};
const FULL = new Set(["s1.a", "s1.b", "s1.c", "s4.g", "s5.e", "s6.c", "s6.d"]);

function wavSeconds(file) {
  const b = readFileSync(file);
  let i = 12;
  let rate = 48000;
  let channels = 1;
  let bits = 16;
  while (i < b.length) {
    const id = b.toString("ascii", i, i + 4);
    const size = b.readUInt32LE(i + 4);
    if (id === "fmt ") {
      channels = b.readUInt16LE(i + 10);
      rate = b.readUInt32LE(i + 12);
      bits = b.readUInt16LE(i + 22);
    }
    if (id === "data") return size / (rate * channels * (bits / 8));
    i += 8 + size + (size % 2);
  }
  throw new Error(`no data chunk in ${file}`);
}

function splitSub(text) {
  const max = 96;
  const parts = text.match(/[^.:;!?]+[.:;!?]*(\s|$)/g)?.map((s) => s.trim()).filter(Boolean) ?? [text];
  const chunks = [];
  let cur = "";
  for (const p of parts) {
    if (cur === "") cur = p;
    else if ((cur + " " + p).length <= max) cur += " " + p;
    else {
      chunks.push(cur);
      cur = p;
    }
  }
  if (cur !== "") chunks.push(cur);
  // Long single sentences: split at commas.
  return chunks.flatMap((c) => {
    if (c.length <= max + 20) return [c];
    const words = c.split(" ");
    const out = [];
    let s = "";
    for (const w of words) {
      if ((s + " " + w).trim().length > max && /,$/.test(s)) {
        out.push(s.trim());
        s = w;
      } else s = (s + " " + w).trim();
    }
    if (s) out.push(s);
    return out;
  });
}

// ---------- build the timeline ----------
const clips = {};
const OVERRIDES = JSON.parse(readFileSync(join(HERE, "zoom-overrides.json"), "utf8"));
for (const scene of narration.scenes) {
  clips[scene.id] = JSON.parse(readFileSync(join(WORK, "clips", scene.id, "meta.json"), "utf8"));
  for (const mk of clips[scene.id].marks) if (mk.type === "zoom" && OVERRIDES[`${scene.id}/${mk.name}`]) mk.rect = OVERRIDES[`${scene.id}/${mk.name}`];
}

const lines = [];
const subs = [];
const zooms = [];
const chapters = [];
let t = LEAD_IN;
narration.scenes.forEach((scene, si) => {
  const meta = clips[scene.id];
  const lineMarks = meta.marks.filter((m) => m.type === "line");
  chapters.push({ start: t, n: si + 1, title: scene.title, label: scene.label });
  scene.lines.forEach((line, li) => {
    const mi = lineMarks.findIndex((m) => m.name === line.m);
    if (mi < 0) throw new Error(`no mark for ${line.m}`);
    const a = lineMarks[mi].t;
    const b = mi + 1 < lineMarks.length ? lineMarks[mi + 1].t : meta.end;
    // Source pieces: normal / ff (compressed live wait) / cut (static, removed).
    const inner = meta.marks.filter((m) => m.t >= a && m.t <= b);
    const pieces = [];
    let cursor = a;
    let mode = "normal";
    let ffReal = 0;
    for (const m of inner) {
      if (m.type === "ffStart" || m.type === "cutStart") {
        if (m.t > cursor) pieces.push({ kind: "normal", s0: cursor, s1: m.t });
        cursor = m.t;
        mode = m.type === "ffStart" ? "ff" : "cut";
      } else if ((m.type === "ffEnd" && mode === "ff") || (m.type === "cutEnd" && mode === "cut")) {
        ffReal = m.realSeconds ?? m.t - cursor;
        pieces.push({ kind: mode, s0: cursor, s1: m.t, real: ffReal });
        cursor = m.t;
        mode = "normal";
      }
    }
    if (b > cursor) pieces.push({ kind: "normal", s0: cursor, s1: b });
    const natural = pieces.reduce((acc, p) => acc + (p.kind === "normal" ? p.s1 - p.s0 : p.kind === "ff" ? Math.min(FF_OUT, p.s1 - p.s0) : 0), 0);
    const audioFile = join(WORK, "audio", `${line.m}.wav`);
    const audio = wavSeconds(audioFile);
    const lastInScene = li === scene.lines.length - 1;
    let slot = audio + narration.gapMs / 1000 + (lastInScene ? narration.sceneGapMs / 1000 : 0);
    let rate = 1;
    if (natural > slot) {
      rate = Math.min(MAX_RATE, natural / slot);
      slot = Math.max(slot, natural / rate);
    }
    // Map pieces to output time.
    const out = [];
    let o = t;
    for (const p of pieces) {
      const len = p.kind === "normal" ? (p.s1 - p.s0) / rate : p.kind === "ff" ? Math.min(FF_OUT, p.s1 - p.s0) : 0;
      if (len <= 0) continue;
      out.push({ o0: o, o1: o + len, s0: p.s0, s1: p.s1, kind: p.kind, real: p.real ?? null });
      o += len;
    }
    if (o < t + slot) out.push({ o0: o, o1: t + slot, s0: b, s1: b, kind: "hold" });
    const toOut = (st) => {
      for (const p of out) if (st >= p.s0 && st <= p.s1 && p.kind !== "hold") return p.s1 === p.s0 ? p.o0 : p.o0 + ((st - p.s0) / (p.s1 - p.s0)) * (p.o1 - p.o0);
      return st <= a ? t : out.at(-1).o0;
    };
    // Zooms that start inside this line.
    const zs = meta.marks.filter((m) => m.type === "zoom" && m.t >= a && m.t < b);
    for (const z of zs) {
      const endMark = meta.marks.find((m) => m.t > z.t && ["unzoom", "zoom", "click", "url"].includes(m.type));
      const endOut = endMark === undefined || endMark.t >= b ? null : toOut(endMark.t);
      zooms.push({ line: line.m, name: z.name, start: toOut(z.t), end: endOut ?? t + slot, rect: z.rect, crossLine: endMark !== undefined && endMark.t >= b ? endMark : null });
    }
    // Subtitles: chunks across the spoken part.
    const chunks = splitSub(line.sub);
    const total = chunks.reduce((acc, c) => acc + c.length, 0);
    let s = t;
    for (const c of chunks) {
      const d = (audio * c.length) / total;
      subs.push({ start: s, end: s + d, text: c });
      s += d;
    }
    lines.push({ m: line.m, scene: scene.id, start: t, slot, audio, audioFile: `audio/${line.m}.wav`, rate: Number(rate.toFixed(3)), natural: Number(natural.toFixed(2)), mode: FULL.has(line.m) ? "full" : "browser", path: PATHS[line.m] ?? null, pieces: out, sub: line.sub, say: line.say, label: scene.label });
    t += slot;
  });
});
const total = t + 0.8;
// Zooms that continue into the next line keep going until their end mark (if inside the same clip).
for (const z of zooms) {
  if (z.crossLine !== null) {
    const ln = lines.find((l) => l.pieces.some((p) => p.kind !== "hold" && z.crossLine.t >= p.s0 && z.crossLine.t <= p.s1));
    if (ln) {
      const p = ln.pieces.find((q) => q.kind !== "hold" && z.crossLine.t >= q.s0 && z.crossLine.t <= q.s1);
      z.end = p.o0 + ((z.crossLine.t - p.s0) / Math.max(1e-6, p.s1 - p.s0)) * (p.o1 - p.o0);
    }
  }
  delete z.crossLine;
}
const timeline = { total, width: 1920, height: 1080, fps: 30, lines, subs, zooms, chapters, clips: Object.fromEntries(Object.entries(clips).map(([k, v]) => [k, { frames: v.frames, width: 1536, height: 864 }])) };
writeFileSync(join(WORK, "timeline.json"), JSON.stringify(timeline));

// SRT
const ts = (x) => {
  const ms = Math.round(x * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
};
const twoLines = (text) => {
  if (text.length <= 52) return text;
  const words = text.split(" ");
  let best = text, bestDiff = Infinity;
  for (let k = 1; k < words.length; k++) {
    const l1 = words.slice(0, k).join(" "), l2 = words.slice(k).join(" ");
    const d = Math.abs(l1.length - l2.length);
    if (d < bestDiff) { bestDiff = d; best = l1 + "\n" + l2; }
  }
  return best;
};
if (!preview) writeFileSync(OUT_SRT, subs.map((s, i) => `${i + 1}\n${ts(s.start)} --> ${ts(s.end)}\n${twoLines(s.text)}\n`).join("\n"), "utf8");

console.log(`timeline: ${lines.length} lines, ${subs.length} subtitles, ${zooms.length} zooms, total ${total.toFixed(1)} s (${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, "0")})`);
for (const l of lines) if (l.rate > 1 || l.slot > l.audio + 1.5) console.log(`  ${l.m}: audio ${l.audio.toFixed(1)} slot ${l.slot.toFixed(1)} natural ${l.natural} rate ${l.rate}`);
if (planOnly) process.exit(0);

// ---------- serve + render ----------
const TYPES = { ".html": "text/html", ".json": "application/json", ".jpg": "image/jpeg", ".wav": "audio/wav", ".mp4": "video/mp4", ".js": "text/javascript" };
rmSync(OUT_MP4, { force: true });
let bytes = 0;
let finished = false;
const enc = { vdesc: null, adesc: null, v: [], a: [], stats: null };
const readBody = (req) => new Promise((res) => { const parts = []; req.on("data", (c) => parts.push(c)); req.on("end", () => res(Buffer.concat(parts))); });
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "POST") {
    readBody(req).then((body) => {
      if (url.pathname === "/vdesc") enc.vdesc = body;
      else if (url.pathname === "/adesc") enc.adesc = body;
      else if (url.pathname === "/v") { enc.v.push({ data: body, dur: 1000, key: url.searchParams.get("key") === "1", ts: Number(url.searchParams.get("ts")) }); bytes += body.length; }
      else if (url.pathname === "/a") { enc.a.push({ data: body, dur: Number(url.searchParams.get("dur")) }); bytes += body.length; }
      else if (url.pathname === "/done") { enc.stats = JSON.parse(body.toString() || "null"); finished = true; }
      res.end("ok");
    });
    return;
  }
  if (url.pathname === "/out.mp4") {
    res.writeHead(200, { "content-type": "video/mp4" });
    res.end(readFileSync(OUT_MP4));
    return;
  }
  const rel = url.pathname === "/" ? "compose.html" : decodeURIComponent(url.pathname.slice(1));
  const file = normalize(join(rel.startsWith("work/") ? HERE : HERE, rel));
  if (!file.startsWith(HERE) || !existsSync(file)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const page = await launch({ width: 1920, height: 1080, headless: true });
page.on((msg) => {
  if (msg.method === "Runtime.consoleAPICalled") console.log("  [page]", msg.params.args.map((a) => a.value ?? a.description).join(" "));
});
await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/${preview ? `?start=${preview[0]}&dur=${preview[1]}` : ""}` });
const startedAt = Date.now();
while (!finished && Date.now() - startedAt < 3600 * 1000) {
  await sleep(2000);
  const p = await page.evaluate("window.__progress ?? null").catch(() => null);
  if (p) process.stdout.write(`\r  rendering frame ${p.n}/${p.NF} (${p.t.toFixed(1)} s) · ${(bytes / 1e6).toFixed(1)} MB   `);
}
console.log("");
if (!finished) console.error("render did not finish");
const stats = await page.evaluate("JSON.stringify(window.__stats ?? null)").catch(() => null);
console.log("  stats", stats);
console.log("  errors", page.errors.slice(0, 5));
await page.close();
server.close();
if (finished) {
  if (enc.vdesc === null || enc.adesc === null) throw new Error("missing decoder config");
  const r = writeMp4(OUT_MP4, { width: 1920, height: 1080, timescale: 30000, avcC: enc.vdesc, samples: enc.v }, { sampleRate: 48000, channels: 2, asc: enc.adesc, bitrate: 160000, samples: enc.a });
  console.log("  mux", JSON.stringify(r), "render seconds", ((Date.now() - startedAt) / 1000).toFixed(0));
}
console.log(`wrote ${OUT_MP4} and ${preview ? "(no srt in preview)" : OUT_SRT}`);
process.exit(finished ? 0 : 1);
