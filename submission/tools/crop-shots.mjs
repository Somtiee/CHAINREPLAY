// Makes the PDF screenshots: for each, takes the recorded frame shown during a video zoom and crops it to that
// zoom's region (16:9, at most 2x), using the browser's canvas. Frames are real recorded screen pixels.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "./cdp.mjs";
const HERE = dirname(fileURLToPath(import.meta.url));
// SHOTS_OUT / SHOTS_MINW: other output folder and minimum crop width (the X image set uses 1100 px).
const OUT = process.env.SHOTS_OUT ?? join(HERE, "work", "pdf-img"); const MINW = Number(process.env.SHOTS_MINW ?? 768); mkdirSync(OUT, { recursive: true });
const JOBS = [
  ["inspect-revert", "s2", "revert-banner"], ["call-tree", "s2", "call-tree"], ["network", "s2", "network-health"],
  ["replay-match", "s3", "match-table"], ["replay-divergent", "s3", "divergent-table"],
  ["capsule-valid", "s4", "verify-valid"], ["capsule-offline", "s4", "offline-replay"], ["capsule-tampered", "s4", "verify-tampered"],
  ["guard-fail", "s5", "fail-table"], ["guard-pass", "s5", "pass-table"], ["onchain", "s6", "onchain-evidence"], ["contracts", "s6", "contracts"],
  ["cli-capsule", "s4", null], ["cli-guard", "s5", null], ["landing", "s1", "@full"]
];
const p = await launch({ width: 800, height: 600 });
for (const [name, clip, zoom] of JOBS) {
  const meta = JSON.parse(readFileSync(join(HERE, "work", "clips", clip, "meta.json"), "utf8"));
  let t, rect;
  if (zoom === "@full") { t = meta.end - 0.5; rect = [0, 0, 1536, 864]; }
  else if (zoom) { const z = meta.marks.find((m) => m.type === "zoom" && m.name === zoom); if (!z) throw new Error(`no zoom ${zoom}`); t = z.t + 0.8; const ov = JSON.parse(readFileSync(join(HERE, "zoom-overrides.json"), "utf8"))[`${clip}/${zoom}`]; rect = (ov ?? z.rect).map((v) => v * 0.8); }
  else { t = meta.end - 0.5; rect = [40, 40, 1456, 560]; }
  const f = [...meta.frames].reverse().find((x) => x.t <= t) ?? meta.frames[0];
  const b64 = readFileSync(join(HERE, "work", "clips", clip, f.f)).toString("base64");
  const data = await p.evaluate(`new Promise((res) => { const im = new Image(); im.onload = () => {
    let [x, y, w, h] = ${JSON.stringify(rect)}; const cx = x + w / 2, cy = y + h / 2;
    if (w / h > 16 / 9) h = w * 9 / 16; else w = h * 16 / 9; if (w < ${MINW}) { w = ${MINW}; h = w * 9 / 16; } if (w > 1536) { w = 1536; h = 864; }
    x = Math.min(Math.max(0, cx - w / 2), 1536 - w); y = Math.min(Math.max(0, cy - h / 2), 864 - h);
    const c = document.createElement("canvas"); c.width = Math.round(w); c.height = Math.round(h); c.getContext("2d").drawImage(im, x, y, w, h, 0, 0, c.width, c.height);
    res(c.toDataURL("image/jpeg", 0.92).split(",")[1]); }; im.src = "data:image/jpeg;base64,${b64}"; })`);
  writeFileSync(join(OUT, name + ".jpg"), Buffer.from(data, "base64"));
  console.log(name, clip, f.f);
}
await p.close(); process.exit(0);
