#!/usr/bin/env node
// Bundles apps/cli/src/index.ts (+ @chainreplay/core) into dist/index.js with a shebang.
// Windows cmd: pnpm cli:build   (or: pnpm --filter @chainreplay/cli build)
import { mkdirSync, chmodSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outFile = resolve(root, "dist", "index.js");
mkdirSync(resolve(root, "dist"), { recursive: true });

const bundle = await rolldown({
  input: resolve(root, "src", "index.ts"),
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
