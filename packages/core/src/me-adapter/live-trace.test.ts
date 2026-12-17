/**
 * OPT-IN LIVE CHECK — not part of the offline suite.
 *
 * Run it explicitly with CHAINREPLAY_LIVE=1 (Windows cmd):
 *   set "CHAINREPLAY_LIVE=1" && pnpm exec vitest run packages/core/src/me-adapter/live-trace.test.ts
 * or:
 *   node scripts\live-trace-check.mjs
 *
 * It performs one read-only TraceTx of the known-good ME testnet transaction
 * and asserts that the node-produced trace gas equals the receipt gasUsed
 * (70,379). The test is skipped unless CHAINREPLAY_LIVE=1.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createMeAdapter } from "./adapter.js";
import { DiskCache } from "./cache.js";

const KNOWN_GOOD_HASH = "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f";
const EXPECTED_GAS = 70_379;
const live = process.env["CHAINREPLAY_LIVE"] === "1";

describe.skipIf(!live)("LIVE TraceTx acceptance check", () => {
  it(
    "traces the known-good hash and matches the receipt gas",
    async () => {
      // A fresh cache directory guarantees this really performs one live trace.
      const cacheDir = mkdtempSync(join(tmpdir(), "chainreplay-live-trace-"));
      try {
        const adapter = createMeAdapter({ cache: new DiskCache({ dir: cacheDir }) });
        const receipt = await adapter.evm.getTransactionReceipt(KNOWN_GOOD_HASH);
        expect(receipt).not.toBeNull();
        expect(receipt?.gasUsed).toBe(BigInt(EXPECTED_GAS));

        const trace = await adapter.trace.traceTransaction(KNOWN_GOOD_HASH, {
          tracer: "structLogger",
          stepLimit: 200
        });
        if (!trace.ok) {
          throw new Error(`TraceTx UNAVAILABLE: ${JSON.stringify(trace.error)}`);
        }
        expect(trace.cached).toBe(false);

        console.log("LIVE TRACE CHECK");
        console.log(`  txHash            ${KNOWN_GOOD_HASH}`);
        console.log(`  block             ${trace.blockNumber}`);
        console.log(`  queryHeight (H-1) ${trace.queryHeight}`);
        console.log(`  traceGas          ${trace.traceGas}`);
        console.log(`  receipt gasUsed   ${receipt?.gasUsed.toString()}`);
        console.log(`  tracer            ${trace.tracer}`);
        console.log(`  source            ${trace.source.endpoints.map((endpoint) => `${endpoint.transport}://${endpoint.host}`).join(", ")}`);

        expect(trace.traceGas).toBe(EXPECTED_GAS);
        expect(BigInt(trace.traceGas ?? -1)).toBe(receipt?.gasUsed);
        expect(trace.source.recorded).toBe(false);
      } finally {
        rmSync(cacheDir, { recursive: true, force: true });
      }
    },
    60_000
  );
});
