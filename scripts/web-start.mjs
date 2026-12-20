/**
 * Local start: builds whatever is missing (contracts/out, signing key, API, web), then launches the
 * built API server, which also serves apps/web/dist, on http://127.0.0.1:8787/.
 * Windows cmd:  pnpm start      (alias: pnpm dev, pnpm web:start)
 * Port override: set API_PORT=8797 && pnpm start
 * After source changes run `pnpm build` (a full rebuild); start only builds outputs that do not exist yet.
 */
import { spawn, spawnSync } from "node:child_process";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const build = spawnSync(process.execPath, [resolve(root, "scripts", "build-all.mjs"), "--if-missing"], { cwd: root, stdio: "inherit" });
if (build.status !== 0) {
  console.error("Build step failed; fix the error above, then run `pnpm start` again.");
  process.exit(build.status ?? 1);
}

const port = process.env.API_PORT ?? "8787";
const host = process.env.API_HOST ?? "127.0.0.1";
console.log(`\nStarting CHAINREPLAY on http://${host}:${port}/  (Ctrl+C to stop)`);
const child = spawn(process.execPath, [resolve(root, "apps", "api", "dist", "server.js")], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, API_PORT: port, API_HOST: host }
});
child.on("exit", (code) => {
  if (code !== 0) {
    console.error(`\nThe server exited with code ${code}. If the log above says EADDRINUSE, port ${port} is busy:`);
    console.error(`stop the other process, or pick another port:  set API_PORT=8797 && pnpm start`);
  }
  process.exit(code ?? 0);
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
