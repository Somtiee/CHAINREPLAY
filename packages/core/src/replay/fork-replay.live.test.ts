/**
 * OPT-IN LIVE FORK CHECK — not part of the offline suite.
 *
 * Run explicitly (Windows cmd):
 *   set "CHAINREPLAY_RUN_FORK_TESTS=1" && pnpm exec vitest run packages/core/src/replay/fork-replay.live.test.ts --reporter=verbose
 * or:
 *   node scripts\live-fork-check.mjs
 *
 * It performs two fork replays, each a short read-only fork of ME testnet
 * (chain 400) against the raw-IP EVM RPC, then re-executes locally on Anvil.
 * Nothing is signed or broadcast to ME; the only state-changing calls go to
 * 127.0.0.1. Skipped unless CHAINREPLAY_RUN_FORK_TESTS=1 (and refused when
 * CHAINREPLAY_OFFLINE=1).
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createMeAdapter } from "../me-adapter/adapter.js";
import { DiskCache } from "../me-adapter/cache.js";
import { replayForkTransaction } from "./fork-replay.js";

const KNOWN_GOOD_HASH = "0x429340bae453b8a2ec8374b446785ba675f183ff676ff45dc78b88b73fdf6e30";
const REVERTED_VAULT_HASH = "0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34";
const gated = process.env["CHAINREPLAY_RUN_FORK_TESTS"] === "1" && process.env["CHAINREPLAY_OFFLINE"] !== "1";

function logResult(label: string, result: Awaited<ReturnType<typeof replayForkTransaction>>): void {
  console.log(`LIVE FORK CHECK — ${label}`);
  console.log(`  txHash           ${result.txHash}`);
  console.log(`  comparison       ${result.comparison}`);
  console.log(`  tier             ${result.tier}`);
  console.log(`  elapsedMs        ${result.elapsedMs}`);
  console.log(`  anvil            ${result.anvil?.version ?? "unknown"} host ${result.anvil?.host ?? "?"} port ${result.anvil?.port ?? "?"} stopped ${result.anvil?.stopped ?? "?"}`);
  console.log(`  forkRpc          ${result.anvil?.forkRpcHost ?? "?"} (${result.anvil?.forkRpcFingerprint ?? "?"})`);
  console.log(`  args             ${(result.anvil?.args ?? []).join(" ")}`);
  console.log(`  chainStatus      ${result.chainTx?.receipt?.status ?? "none"}  chainGasUsed ${result.chainTx?.receipt?.gasUsed?.toString() ?? "none"}  chainLogs ${result.chainTx?.receipt?.logs.length ?? "none"}`);
  console.log(`  localStatus      ${result.localReceipt?.status ?? "none"}  localGasUsed ${result.localReceipt?.gasUsed?.toString() ?? "none"}  localLogs ${result.localReceipt?.logs.length ?? "none"}`);
  console.log(`  env              tsSet ${result.environment?.timestampSet ?? "?"} requested ${result.environment?.requestedTimestamp ?? "?"} applied ${result.environment?.localBlockTimestamp ?? "?"} coinbaseSet ${result.environment?.coinbaseSet ?? "?"} baseFeeSet ${result.environment?.baseFeeSet ?? "?"} balanceToppedUp ${result.environment?.balanceToppedUp ?? "?"}`);
  for (const reason of result.reasons) console.log(`  reason[${reason.kind}] ${reason.code}: ${reason.message}`);
  for (const reason of result.divergenceSources) console.log(`  divergenceSource[${reason.kind}] ${reason.code}: ${reason.message}`);
}

describe.skipIf(!gated)("LIVE fork replay check (opt-in)", () => {
  it(
    "replays the known-good tx and compares against the on-chain receipt",
    async () => {
      const cacheDir = mkdtempSync(join(tmpdir(), "chainreplay-live-fork-"));
      try {
        const adapter = createMeAdapter({ cache: new DiskCache({ dir: cacheDir }) });
        const result = await replayForkTransaction(KNOWN_GOOD_HASH, { evm: adapter.evm });
        logResult("known-good", result);
        expect(result.tier).toBe("C");
        expect(result.evidence.recorded).toBe(false);
        expect(result.chainTx?.receipt?.gasUsed).toBe(40_683n);
        expect(result.chainTx?.receipt?.status).toBe("success");
        expect(result.comparison).toBe("MATCH");
        expect(result.reasons.filter((reason) => reason.kind === "mismatch")).toEqual([]);
        expect(result.localReceipt?.status).toBe("success");
        expect(result.localReceipt?.gasUsed).toBe(40_683n);
        expect(result.localReceipt?.logs).toHaveLength(1);
        expect(result.environment?.timestampSet).toBe(true);
        expect(result.environment?.localBlockTimestamp).toBe(result.environment?.requestedTimestamp);
        expect(result.environment?.balanceToppedUp).toBe(false);
        expect(result.anvil?.stopped).toBe(true);
      } finally {
        rmSync(cacheDir, { recursive: true, force: true });
      }
    },
    90_000
  );

  it(
    "replays the Task 03 reverted vault tx and reports truthfully",
    async () => {
      const cacheDir = mkdtempSync(join(tmpdir(), "chainreplay-live-fork-"));
      try {
        const adapter = createMeAdapter({ cache: new DiskCache({ dir: cacheDir }) });
        const result = await replayForkTransaction(REVERTED_VAULT_HASH, { evm: adapter.evm });
        logResult("reverted vault tx", result);
        expect(result.tier).toBe("C");
        expect(result.chainTx?.receipt?.status).toBe("reverted");
        expect(result.chainTx?.receipt?.gasUsed).toBe(1_000_000n);
        // The replay itself must succeed as a reverted transaction, not error.
        expect(result.localReceipt).not.toBeNull();
        expect(result.localReceipt?.status).toBe("reverted");
        expect(result.localReceipt?.logs).toEqual([]);
        expect(result.anvil?.stopped).toBe(true);
        // Truthful outcome: the status and logs match, but Ethermint's reverted
        // receipt reports gasUsed = gas limit (1,000,000) while local London
        // execution charges only the executed gas. Either MATCH (if a future
        // node fixes accounting) or DIVERGENT with the explicit reason is valid;
        // a fabricated MATCH is not.
        if (result.comparison === "MATCH") {
          expect(result.localReceipt?.gasUsed).toBe(1_000_000n);
        } else {
          expect(result.comparison).toBe("DIVERGENT");
          expect(result.reasons.some((reason) => reason.code === "gas-used-mismatch" && reason.kind === "mismatch")).toBe(true);
          expect(result.divergenceSources.some((reason) => reason.code === "ethermint-failed-tx-gas-accounting")).toBe(true);
        }
        expect(result.environment?.timestampSet).toBe(true);
        expect(result.environment?.balanceToppedUp).toBe(false);
      } finally {
        rmSync(cacheDir, { recursive: true, force: true });
      }
    },
    90_000
  );
});
