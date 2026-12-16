#!/usr/bin/env node
// Single repeatable contract workflow for Windows Command Prompt and CI-less local runs:
//   1. forge fmt --check
//   2. forge build
//   3. forge test -vvv
//   4. scripts/verify-no-push0.mjs (fails on any executable PUSH0 opcode in compiled bytecode)
// Resolves forge from FORGE_BIN, PATH, or the default Foundry user install directory.
// Usage: node scripts\contracts-check.mjs

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const CONTRACTS = join(ROOT, "contracts");
const IS_WIN = process.platform === "win32";

function resolveForge() {
  if (process.env.FORGE_BIN) return process.env.FORGE_BIN;
  const candidates = [
    join(homedir(), ".foundry", "bin", IS_WIN ? "forge.exe" : "forge"),
    join(process.env.USERPROFILE ?? "", ".foundry", "bin", IS_WIN ? "forge.exe" : "forge")
  ];
  for (const c of candidates) {
    if (c && existsSync(c)) return c;
  }
  return IS_WIN ? "forge.exe" : "forge";
}

const forgeBin = resolveForge();

function run(label, cmd, args, cwd) {
  console.log(`\n=== ${label} ===`);
  console.log(`$ ${cmd} ${args.join(" ")}`);
  const res = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: false });
  if (res.error) {
    console.error(`${label}: failed to launch (${res.error.message})`);
    process.exit(1);
  }
  if (res.status !== 0) {
    console.error(`${label}: FAILED (exit ${res.status})`);
    process.exit(res.status ?? 1);
  }
  console.log(`${label}: OK`);
}

run("forge fmt --check", forgeBin, ["fmt", "--check"], CONTRACTS);
run("forge build", forgeBin, ["build"], CONTRACTS);
run("forge test -vvv", forgeBin, ["test", "-vvv"], CONTRACTS);
run("verify-no-push0", process.execPath, [join(ROOT, "scripts", "verify-no-push0.mjs")], ROOT);
run("verify-no-push0 decoder self-test", process.execPath, [join(ROOT, "scripts", "verify-no-push0.test.mjs")], ROOT);

console.log("\nAll contract checks passed.");
