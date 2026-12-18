#!/usr/bin/env node
// Bundles apps/api/src/server.ts (+ @chainreplay/core) into dist/server.js.
// Windows cmd: pnpm api:build
import { mkdirSync, chmodSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outFile = resolve(root, "dist", "server.js");
mkdirSync(resolve(root, "dist"), { recursive: true });
const bundle = await rolldown({
  input: resolve(root, "src", "server.ts"),
  platform: "node",
  resolve: { mainFields: ["module", "main"] }
});
await bundle.write({
  format: "esm",
  file: outFile,
  banner: "#!/usr/bin/env node",
  sourcemap: false,
  codeSplitting: false
});
if (process.platform !== "win32") {
  try {
    chmodSync(outFile, 0o755);
  } catch {
    // ignore
  }
}
console.log(`built ${outFile}`);
