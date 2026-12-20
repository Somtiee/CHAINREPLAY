#!/usr/bin/env node
// Checks a rendered MP4 in a real browser decoder: metadata, frame grabs at given times, and (with --play) a full
// playback from start to end. Usage: node submission\tools\verify-video.mjs <file.mp4> <outDir> [t1,t2,...] [--play]
import { createServer } from "node:http";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { launch, sleep } from "./cdp.mjs";

const file = resolve(process.argv[2]);
const outDir = resolve(process.argv[3]);
const times = (process.argv[4] && !process.argv[4].startsWith("--") ? process.argv[4] : "").split(",").filter(Boolean).map(Number);
const play = process.argv.includes("--play");
mkdirSync(outDir, { recursive: true });
const size = statSync(file).size;
const server = createServer((req, res) => {
  if (req.url.startsWith("/v.mp4")) {
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
    const buf = readFileSync(file);
    if (range) {
      const a = Number(range[1]);
      const b = range[2] ? Number(range[2]) : size - 1;
      res.writeHead(206, { "content-type": "video/mp4", "content-range": `bytes ${a}-${b}/${size}`, "accept-ranges": "bytes", "content-length": b - a + 1 });
      res.end(buf.subarray(a, b + 1));
    } else {
      res.writeHead(200, { "content-type": "video/mp4", "accept-ranges": "bytes", "content-length": size });
      res.end(buf);
    }
    return;
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<!doctype html><body style="margin:0;background:#000"><video id="v" src="/v.mp4" muted preload="auto" style="width:1920px;height:1080px"></video><canvas id="c" width="1920" height="1080" style="display:none"></canvas></body>`);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const page = await launch({ width: 1920, height: 1080 });
await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
await sleep(1500);
const meta = await page.evaluate(`new Promise((res) => { const v = document.getElementById("v"); const done = () => res({ duration: v.duration, width: v.videoWidth, height: v.videoHeight, error: v.error && v.error.message }); if (v.readyState >= 1) done(); else { v.onloadedmetadata = done; v.onerror = done; } })`);
console.log("metadata", JSON.stringify(meta));
for (const t of times) {
  const data = await page.evaluate(`new Promise((res) => { const v = document.getElementById("v"); v.onseeked = () => { const c = document.getElementById("c"); c.getContext("2d").drawImage(v, 0, 0, 1920, 1080); res(c.toDataURL("image/jpeg", 0.8).split(",")[1]); }; v.currentTime = ${t}; })`);
  writeFileSync(join(outDir, `t${String(t).padStart(6, "0")}.jpg`), Buffer.from(data, "base64"));
}
if (play) {
  const r = await page.evaluate(`new Promise((res) => { const v = document.getElementById("v"); let frames = 0; const cb = () => { frames++; v.requestVideoFrameCallback(cb); }; v.requestVideoFrameCallback(cb);
    v.currentTime = 0; v.playbackRate = 8; v.onended = () => res({ ended: true, at: v.currentTime, frames, error: v.error && v.error.message }); v.onerror = () => res({ ended: false, error: v.error && v.error.message }); v.play(); })`);
  console.log("playback", JSON.stringify(r));
}
await page.close();
server.close();
process.exit(0);
