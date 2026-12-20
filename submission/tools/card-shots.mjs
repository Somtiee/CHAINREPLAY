// Renders title cards from cards.html as 1920x1080 images for the X thread (after their entry animation).
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launch, sleep } from "./cdp.mjs";
const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.argv[2]; mkdirSync(OUT, { recursive: true });
const p = await launch({ width: 1920, height: 1080 });
for (const c of process.argv.slice(3)) {
  await p.send("Page.navigate", { url: pathToFileURL(join(HERE, "cards.html")).href + "?c=" + c });
  await sleep(4000);
  const r = await p.send("Page.captureScreenshot", { format: "jpeg", quality: 92 });
  writeFileSync(join(OUT, "card-" + c + ".jpg"), Buffer.from(r.data, "base64"));
  console.log("card", c);
}
await p.close(); process.exit(0);
