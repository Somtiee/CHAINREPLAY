#!/usr/bin/env node
// Opt-in live Task 05 fork-replay check. Windows cmd: node scripts\live-fork-check.mjs
// Sets CHAINREPLAY_RUN_FORK_TESTS=1 and runs only the gated live test.
// It forks ME testnet read-only at the known-good tx and the Task 03 reverted
// vault tx, re-executes both on local Anvil (127.0.0.1 only), and compares.
// Never signs or broadcasts to ME. Make sure Foundry is on PATH:
//   set PATH=%USERPROFILE%\.foundry\bin;%PATH%
import { spawnSync } from "node:child_process";

const args = ["exec", "vitest", "run", "packages/core/src/replay/fork-replay.live.test.ts", "--reporter=verbose"];
const result = spawnSync(process.platform === "win32" ? "pnpm.cmd" : "pnpm", args, {
  stdio: "inherit",
  env: { ...process.env, CHAINREPLAY_RUN_FORK_TESTS: "1" },
  shell: process.platform === "win32"
});
if (result.error !== undefined) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
