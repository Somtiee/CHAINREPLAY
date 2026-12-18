/**
 * Production-style local start: launches the built API server (which also
 * serves apps/web/dist) on 127.0.0.1:8787. Windows cmd: node scripts\web-start.mjs
 * Or use: pnpm api:start   (after pnpm api:build and pnpm web:build)
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const apiDist = resolve(root, "apps", "api", "dist", "server.js");
const webDist = resolve(root, "apps", "web", "dist", "index.html");
if (!existsSync(apiDist)) {
  console.error("apps/api/dist/server.js is missing. Run: pnpm api:build");
  process.exit(1);
}
if (!existsSync(webDist)) {
  console.error("apps/web/dist/index.html is missing. Run: pnpm web:build");
  process.exit(1);
}
const child = spawn(process.execPath, [apiDist], {
  stdio: "inherit",
  env: { ...process.env, API_PORT: process.env.API_PORT ?? "8787", API_HOST: process.env.API_HOST ?? "127.0.0.1" }
});
child.on("exit", (code) => process.exit(code ?? 0));
