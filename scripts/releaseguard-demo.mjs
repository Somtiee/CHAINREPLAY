#!/usr/bin/env node
// ReleaseGuard demo: runs the real-Anvil differential replay integration tests
// with verbose output (baseline VaultV1 vs VaultV2Broken -> FAIL, vs VaultV2Fixed -> PASS).
// Windows Command Prompt:
//   set PATH=%USERPROFILE%\.foundry\bin;%PATH%
//   node scripts\releaseguard-demo.mjs
// Fully offline: Anvil binds to 127.0.0.1 on a random port and is seeded with
// anvil_setCode; no network, no broadcast, no wallet keys.
import { spawnSync } from "node:child_process";

const args = [
  "exec",
  "vitest",
  "run",
  "packages/core/src/releaseguard/releaseguard.anvil.test.ts",
  "--reporter=verbose"
];
const result = spawnSync(process.platform === "win32" ? "pnpm.cmd" : "pnpm", args, {
  stdio: "inherit",
  shell: process.platform === "win32"
});
if (result.error !== undefined) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
