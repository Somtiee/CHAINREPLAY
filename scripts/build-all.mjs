#!/usr/bin/env node
// Build everything a fresh clone needs to run CHAINREPLAY locally, in order:
//   1. forge build                (contracts/out: ABIs + bytecode used by the API, CLI and ReleaseGuard)
//   2. local attestation key      (.secrets/capsule-ed25519.pem, generated once if absent; never a wallet key)
//   3. CLI bundle                 (apps/cli/dist/index.js)
//   4. API bundle                 (apps/api/dist/server.js)
//   5. Web console                (apps/web/dist)
// Windows Command Prompt:  pnpm build      (or: node scripts\build-all.mjs)
// Flags: --if-missing  only build the pieces whose output does not exist yet (used by `pnpm dev` / `pnpm start`).
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const IS_WIN = process.platform === "win32";
const ifMissing = process.argv.includes("--if-missing");

function resolveFoundryBin(name, envVar) {
  if (process.env[envVar]) return process.env[envVar];
  const exe = IS_WIN ? `${name}.exe` : name;
  const homes = [homedir(), process.env.USERPROFILE].filter((home) => typeof home === "string" && home !== "");
  for (const home of homes) {
    const candidate = join(home, ".foundry", "bin", exe);
    if (existsSync(candidate)) return candidate;
  }
  return exe; // fall back to PATH
}

function run(label, cmd, args, cwd) {
  console.log(`\n=== ${label} ===`);
  const res = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: false });
  if (res.error) {
    console.error(`${label}: could not start ${cmd} (${res.error.message})`);
    return false;
  }
  if (res.status !== 0) {
    console.error(`${label}: FAILED (exit ${res.status})`);
    return false;
  }
  return true;
}

function need(path) {
  return !ifMissing || !existsSync(path);
}

const outputs = {
  contracts: join(ROOT, "contracts", "out", "VaultV2Fixed.sol", "VaultV2Fixed.json"),
  key: join(ROOT, ".secrets", "capsule-ed25519.pem"),
  cli: join(ROOT, "apps", "cli", "dist", "index.js"),
  api: join(ROOT, "apps", "api", "dist", "server.js"),
  web: join(ROOT, "apps", "web", "dist", "index.html")
};

const major = Number(process.versions.node.split(".")[0]);
if (major < 22) {
  console.error(`Node ${process.versions.node} is too old. CHAINREPLAY needs Node 22 or newer.`);
  process.exit(1);
}

if (need(outputs.contracts)) {
  const forge = resolveFoundryBin("forge", "FORGE_BIN");
  if (!run("forge build (contracts/out)", forge, ["build"], join(ROOT, "contracts"))) {
    console.error(
      "\nFoundry is required. Install it from https://book.getfoundry.sh/getting-started/installation, then either add\n" +
        "%USERPROFILE%\\.foundry\\bin to PATH or set FORGE_BIN=C:\\path\\to\\forge.exe and run this again."
    );
    process.exit(1);
  }
}

if (!existsSync(outputs.key)) {
  // Local, non-wallet Ed25519 key that signs capsules and ReleaseGuard reports produced by THIS install.
  mkdirSync(join(ROOT, ".secrets"), { recursive: true, mode: 0o700 });
  const { privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(outputs.key, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  console.log("\n=== attestation key ===\nGenerated a local Ed25519 signing key at .secrets\\capsule-ed25519.pem (gitignored, not a wallet key).");
}

if (need(outputs.cli) && !run("CLI bundle", process.execPath, [join(ROOT, "apps", "cli", "scripts", "build.mjs")], join(ROOT, "apps", "cli"))) process.exit(1);
if (need(outputs.api) && !run("API bundle", process.execPath, [join(ROOT, "apps", "api", "scripts", "build.mjs")], join(ROOT, "apps", "api"))) process.exit(1);
if (need(outputs.web)) {
  const vite = join(ROOT, "apps", "web", "node_modules", "vite", "bin", "vite.js");
  if (!existsSync(vite)) {
    console.error("Vite is not installed. Run `pnpm install` in the repository root first.");
    process.exit(1);
  }
  if (!run("Web console (vite build)", process.execPath, [vite, "build"], join(ROOT, "apps", "web"))) process.exit(1);
}

const anvil = resolveFoundryBin("anvil", "ANVIL_BIN");
const anvilCheck = spawnSync(anvil, ["--version"], { stdio: "ignore", shell: false });
if (anvilCheck.error || anvilCheck.status !== 0) {
  console.warn("\nWarning: anvil was not found. Inspect works, but replay, capsule replay and ReleaseGuard need Foundry's anvil.");
}

console.log(ifMissing ? "\nBuild outputs are present." : "\nBuild complete. Start with: pnpm start   (then open http://127.0.0.1:8787/)");
