#!/usr/bin/env node
// Prints submission/tools/project.html to submission/CHAINREPLAY_HARBOR_PROJECT.pdf with headless Edge/Chrome.
// The video duration is read from the rendered MP4 so the PDF always states the real length.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { launch, sleep } from "./cdp.mjs";
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");
const info = JSON.parse(execFileSync(process.execPath, [join(HERE, "mp4info.mjs"), join(REPO, "submission", "CHAINREPLAY_HARBOR_DEMO.mp4")], { encoding: "utf8" }));
const secs = info.mvhd.seconds;
const dur = `${Math.floor(secs / 60)} min ${Math.round(secs % 60)} s`;
const html = readFileSync(join(HERE, "project.html"), "utf8").replaceAll("{{VIDEO_DURATION}}", dur);
const built = join(HERE, "work", "project.built.html");
writeFileSync(built, html.replaceAll('src="work/', 'src="'));
const page = await launch({ width: 1200, height: 1600 });
await page.send("Page.navigate", { url: pathToFileURL(built).href });
await sleep(2500);
const r = await page.send("Page.printToPDF", { printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0 });
const out = join(REPO, "submission", "CHAINREPLAY_HARBOR_PROJECT.pdf");
writeFileSync(out, Buffer.from(r.data, "base64"));
await page.close();
console.log(`wrote ${out} (video duration stated: ${dur})`);
process.exit(0);
