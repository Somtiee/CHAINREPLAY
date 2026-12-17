// Test fixtures for ReleaseGuard.
//
// Vault artifacts come from `forge build` output when present
// (contracts/out/<Name>.sol/<Name>.json) and otherwise from the committed
// snapshot in __fixtures__/vaults.json, compiled from the same sources with
// Solidity 0.8.24, evm_version = "paris", optimizer 200, bytecode_hash = none.
// Public demo fixtures only; no secrets.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

interface Snapshot {
  readonly [name: string]: {
    readonly abi: readonly unknown[];
    readonly bytecode: string;
    readonly deployedBytecode: string;
    readonly metadata?: unknown;
  };
}

let snapshotCache: Snapshot | null = null;

function snapshot(): Snapshot {
  if (snapshotCache === null) {
    const path = join(import.meta.dirname, "__fixtures__", "vaults.json");
    snapshotCache = JSON.parse(readFileSync(path, "utf8")) as Snapshot;
  }
  return snapshotCache;
}

export type VaultName = "VaultV1" | "VaultV2Broken" | "VaultV2Fixed" | "ReleaseAttestor";

/** Load a Foundry artifact JSON object for a vault fixture. */
export function vaultArtifactObject(name: VaultName): Record<string, unknown> {
  const repoRoot = join(import.meta.dirname, "..", "..", "..", "..", "..");
  const outPath = join(repoRoot, "contracts", "out", `${name}.sol`, `${name}.json`);
  if (existsSync(outPath)) {
    try {
      const parsed = JSON.parse(readFileSync(outPath, "utf8")) as Record<string, unknown>;
      if (parsed["abi"] !== undefined && parsed["deployedBytecode"] !== undefined) return parsed;
    } catch {
      // fall through to snapshot
    }
  }
  const entry = snapshot()[name];
  if (entry === undefined) throw new Error(`Missing fixture ${name}`);
  return {
    contractName: name,
    abi: entry.abi,
    bytecode: { object: entry.bytecode },
    deployedBytecode: { object: entry.deployedBytecode },
    metadata: entry.metadata
  };
}

export function vaultArtifactText(name: VaultName): string {
  return JSON.stringify(vaultArtifactObject(name));
}

export const EXPECTED_CODE_HASHES: Readonly<Record<"VaultV1" | "VaultV2Broken" | "VaultV2Fixed", string>> = {
  VaultV1: "0x6435d22ed08d886d990038b76c570ed2f590158b3ad6a901ddefcfbdaa0fa5cb",
  VaultV2Broken: "0xba953b05453d723dc4ced06388a729a9f69498467c0734e6ac73bb13555d7269",
  VaultV2Fixed: "0xf2cf10e8b6b3c3b76499b6fd6f53046bc9515c237fcdc7a0677bb2f4a9db2b39"
};

/** A fake Shanghai-style artifact: PUSH0 (0x5f) inserted at the start of runtime and creation code (executable position). */
export function withExecutablePush0(artifact: Record<string, unknown>, offsetInRuntime = 0): Record<string, unknown> {
  const deployed = (artifact["deployedBytecode"] as { object: string }).object;
  const clean = deployed.slice(2);
  const injected = clean.slice(0, offsetInRuntime * 2) + "5f" + clean.slice(offsetInRuntime * 2);
  const creation = (artifact["bytecode"] as { object: string }).object;
  const injectedCreation = "0x5f" + creation.slice(2);
  return {
    ...artifact,
    deployedBytecode: { object: "0x" + injected },
    bytecode: { object: injectedCreation },
    metadata: {
      compiler: { version: "0.8.24+commit.e11b9ed9" },
      settings: { evmVersion: "shanghai", optimizer: { enabled: true, runs: 200 } }
    }
  };
}

/** Synthetic test signer seeds (not wallet keys; no funds). */
export const TEST_SIGNER_SEED = "44".repeat(32);
