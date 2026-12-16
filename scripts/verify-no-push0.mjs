#!/usr/bin/env node
// Verifies that no executable PUSH0 (0x5F) opcode appears in any compiled runtime or creation bytecode.
// Opcodes are decoded properly: PUSH1..PUSH32 (0x60..0x7F) consume their immediate data bytes, so a 0x5F
// appearing inside push data is NOT treated as PUSH0. Exits non-zero when an executable PUSH0 is found.
// Works in Windows Command Prompt: node scripts\verify-no-push0.mjs

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const PUSH0 = 0x5f;
const PUSH1 = 0x60;
const PUSH32 = 0x7f;

function walk(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) files.push(...walk(full));
    else if (name.endsWith(".json")) files.push(full);
  }
  return files;
}

function hexToBytes(hex) {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) throw new Error(`odd-length hex (${clean.length})`);
  if (!/^[0-9a-fA-F]*$/.test(clean)) throw new Error("non-hex characters in bytecode");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Decodes evm bytecode into executable opcodes, skipping PUSH immediate data.
 * Returns { push0Offsets: number[], decodedCount: number, truncated: boolean }.
 */
export function decode(bytecodeHex) {
  const bytes = hexToBytes(bytecodeHex);
  const push0Offsets = [];
  let i = 0;
  let decodedCount = 0;
  while (i < bytes.length) {
    const op = bytes[i];
    decodedCount++;
    if (op === PUSH0) {
      push0Offsets.push(i);
      i += 1;
    } else if (op >= PUSH1 && op <= PUSH32) {
      const n = op - PUSH1 + 1;
      i += 1 + n;
    } else {
      i += 1;
    }
  }
  return { push0Offsets, decodedCount, truncated: i > bytes.length };
}

/** Collects every checkable bytecode string from a Foundry artifact JSON. */
function artifactBytecodes(artifact) {
  const found = [];
  const bc = artifact?.bytecode;
  if (bc && typeof bc === "object") {
    if (typeof bc.object === "string") found.push(["bytecode.object", bc.object]);
    const link = bc.linkReferences ?? {};
    for (const [file, refs] of Object.entries(link)) {
      for (const [name, [start, len]] of Object.entries(refs)) {
        found.push([`bytecode.linkReferences[${file}:${name}]`, { unlinked: true, start, length: len }]);
      }
    }
  } else if (typeof bc === "string") {
    found.push(["bytecode", bc]);
  }
  const dbc = artifact?.deployedBytecode;
  if (dbc && typeof dbc === "object") {
    if (typeof dbc.object === "string") found.push(["deployedBytecode.object", dbc.object]);
  } else if (typeof dbc === "string") {
    found.push(["deployedBytecode", dbc]);
  }
  return found;
}

function resolveOutDir() {
  const explicit = process.argv[2] ?? process.env.CHAINREPLAY_OUT_DIR;
  if (explicit) return resolve(explicit);
  for (const candidate of ["contracts/out", "out"]) {
    const full = resolve(candidate);
    if (existsSync(full)) return full;
  }
  return resolve("contracts/out");
}

function main() {
  const OUT_DIR = resolveOutDir();
  let entries;
  try {
    entries = readdirSync(OUT_DIR);
  } catch {
    console.error(`No out/ directory at ${OUT_DIR}. Run "forge build" first.`);
    process.exit(2);
  }

  const failures = [];
  let checked = 0;

  for (const file of walk(OUT_DIR)) {
    let artifact;
    try {
      artifact = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    if (!artifact || typeof artifact !== "object" || !artifact.abi || !artifact.bytecode) continue;

    const rel = relative(process.cwd(), file);
    for (const [label, value] of artifactBytecodes(artifact)) {
      if (typeof value !== "string") continue;
      if (value.length <= 2) continue; // empty bytecode
      checked++;
      let result;
      try {
        result = decode(value);
      } catch (err) {
        failures.push(`${rel} [${label}]: cannot decode (${err.message})`);
        continue;
      }
      if (result.push0Offsets.length > 0) {
        failures.push(
          `${rel} [${label}]: executable PUSH0 at byte offset(s) ${result.push0Offsets.join(", ")}`
        );
      }
    }
  }

  if (checked === 0) {
    console.error("No compiled bytecode found in out/. Run \"forge build\" first.");
    process.exit(2);
  }

  console.log(`Decoded ${checked} bytecode streams under out/.`);
  if (failures.length > 0) {
    console.error(`FAIL: executable PUSH0 found in ${failures.length} stream(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log("PASS: no executable PUSH0 (0x5F) opcode in any runtime or creation bytecode.");
  process.exit(0);
}

// Only run main when invoked as a script (not when imported by the self-test).
const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) main();
