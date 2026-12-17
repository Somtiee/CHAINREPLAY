#!/usr/bin/env node
// Opt-in Task 06 offline replay spike. Windows cmd: node scripts\offline-replay-spike.mjs
// Sets CHAINREPLAY_RUN_SPIKE_TESTS=1 and runs the gated live test.
// It fetches one prestateTracer trace per target tx (throttled), starts a
// NON-FORKED Anvil on 127.0.0.1 with no --fork-url, seeds the prestate and
// re-executes the original transaction locally. Nothing is sent to ME.
// Make sure Foundry is on PATH: set PATH=%USERPROFILE%\.foundry\bin;%PATH%
import { mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

mkdirSync("data", { recursive: true });
const args = ["exec", "vitest", "run", "packages/core/src/replay/offline-seed.live.test.ts", "--reporter=verbose"];
const result = spawnSync(process.platform === "win32" ? "pnpm.cmd" : "pnpm", args, {
  stdio: "inherit",
  env: { ...process.env, CHAINREPLAY_RUN_SPIKE_TESTS: "1" },
  shell: process.platform === "win32"
});
if (result.error !== undefined) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
