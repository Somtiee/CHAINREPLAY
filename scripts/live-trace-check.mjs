#!/usr/bin/env node
// Opt-in live Task 04 acceptance check. Read-only; one TraceTx.
// Windows cmd: node scripts\live-trace-check.mjs
// It sets CHAINREPLAY_LIVE=1 and runs only the gated test.
import { spawnSync } from "node:child_process";

const args = ["exec", "vitest", "run", "packages/core/src/me-adapter/live-trace.test.ts"];
const result = spawnSync(process.platform === "win32" ? "pnpm.cmd" : "pnpm", args, {
  stdio: "inherit",
  env: { ...process.env, CHAINREPLAY_LIVE: "1" },
  shell: process.platform === "win32"
});
if (result.error !== undefined) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
