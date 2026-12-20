// Renders the built project HTML in print media, reports any page whose content overflows A4, and saves page images.
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launch, sleep } from "./cdp.mjs";
const HERE = dirname(fileURLToPath(import.meta.url));
const out = process.argv[2]; mkdirSync(out, { recursive: true });
const p = await launch({ width: 794, height: 1123 });
await p.send("Emulation.setEmulatedMedia", { media: "print" });
await p.send("Page.navigate", { url: pathToFileURL(join(HERE, "work", "project.built.html")).href });
await sleep(2000);
const rep = await p.evaluate(`[...document.querySelectorAll(".page")].map((pg, i) => { const r = pg.getBoundingClientRect(); const foot = pg.querySelector(".foot"); let maxBottom = 0; for (const el of pg.querySelectorAll("*")) { if (el.closest(".foot") || el === foot) continue; const b = el.getBoundingClientRect().bottom; if (b > maxBottom) maxBottom = b; } const limit = (foot ? foot.getBoundingClientRect().top : r.bottom) - 2; return { page: i + 1, overflowPx: Math.round(maxBottom - limit), imgs: [...pg.querySelectorAll("img")].map(im => im.naturalWidth) }; })`);
console.log(JSON.stringify(rep));
const n = rep.length;
for (let i = 0; i < n; i++) {
  const y = await p.evaluate(`document.querySelectorAll(".page")[${i}].getBoundingClientRect().top + scrollY`);
  const r = await p.send("Page.captureScreenshot", { format: "jpeg", quality: 75, clip: { x: 0, y, width: 794, height: 1123, scale: 1.4 }, captureBeyondViewport: true });
  writeFileSync(join(out, `page${String(i + 1).padStart(2, "0")}.jpg`), Buffer.from(r.data, "base64"));
}
await p.close(); process.exit(0);
