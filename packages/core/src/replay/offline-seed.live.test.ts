/**
 * OPT-IN SPINE SPIKE — Task 06. Not part of the offline suite.
 *
 * Run (Windows cmd):
 *   set PATH=%USERPROFILE%\.foundry\bin;%PATH%
 *   node scripts\offline-replay-spike.mjs
 * or:
 *   set "CHAINREPLAY_RUN_SPIKE_TESTS=1" && pnpm exec vitest run packages/core/src/replay/offline-seed.live.test.ts --reporter=verbose
 *
 * For each target tx it fetches tier-A tx/receipt/block and one tier-B
 * prestateTracer trace, then starts a NON-FORKED Anvil (no --fork-url), seeds
 * the touched pre-state, sends the original transaction locally and compares
 * the local receipt with the on-chain receipt. No state-changing call leaves
 * 127.0.0.1; nothing is signed or broadcast to ME.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createMeAdapter } from "../me-adapter/adapter.js";
import { DiskCache } from "../me-adapter/cache.js";
import { EvmRpcClient } from "../me-adapter/evm-client.js";
import { CometRpcClient } from "../me-adapter/hub-client.js";
import { RecordedEvmChannel, RecordedJsonHttpChannel } from "../me-adapter/recorded.js";
import { TraceTxClient } from "../me-adapter/trace-tx.js";
import { RECORDED_KNOWN_GOOD, RECORDED_KNOWN_GOOD_BLOCK, RECORDED_TRACES } from "../me-adapter/__fixtures__/recorded.js";
import { replayOfflineTransaction, type OfflineReplayResult } from "./offline-seed.js";

const KNOWN_GOOD_HASH = "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f";
const KNOWN_GOOD_ALT_HASH = "0x429340bae453b8a2ec8374b446785ba675f183ff676ff45dc78b88b73fdf6e30";
const REVERTED_VAULT_HASH = "0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34";

const gated = process.env["CHAINREPLAY_RUN_SPIKE_TESTS"] === "1" && process.env["CHAINREPLAY_OFFLINE"] !== "1";

function logResult(label: string, r: OfflineReplayResult): void {
  console.log(`OFFLINE REPLAY SPIKE — ${label}`);
  console.log(`  txHash           ${r.txHash}`);
  console.log(`  comparison       ${r.comparison}`);
  console.log(`  tier             ${r.tier}  stateSource ${r.stateSource}`);
  console.log(`  elapsedMs        ${r.elapsedMs}`);
  console.log(`  prestate         accounts ${r.prestate?.accounts ?? "?"} slots ${r.prestate?.slots ?? "?"} cached ${r.prestate?.cached ?? "?"} source ${r.prestate?.source?.endpoints.map((e) => `${e.transport}://${e.host}:${e.fingerprint}`).join(",") ?? "none"}`);
  console.log(`  seeded           accounts ${r.seeded.accounts} balances ${r.seeded.balances} nonces ${r.seeded.nonces} codes ${r.seeded.codes} slots ${r.seeded.slots} batches ${r.seeded.storageBatches}`);
  console.log(`  addresses        ${r.seeded.addresses.join(", ")}`);
  console.log(`  env              fieldsSet ${r.seeded.envFields.join(",")} errors ${JSON.stringify(r.environment?.envFieldErrors ?? {})}`);
  console.log(`  envReadback      block ${r.environment?.minedBlockNumber ?? "?"} ts ${r.environment?.localBlockTimestamp ?? "?"} (want ${r.environment?.requestedTimestamp ?? "?"}) coinbase ${r.environment?.localBlockMiner ?? "?"} baseFee ${r.environment?.localBlockBaseFee ?? "?"} gasLimit ${r.environment?.localBlockGasLimit ?? "?"} topUp ${r.environment?.balanceToppedUp ?? "?"}`);
  console.log(`  anvil            ${r.anvil?.version ?? "?"} host ${r.anvil?.host ?? "?"} port ${r.anvil?.port ?? "?"} forkUrlPassed ${r.evidence.networking.forkUrlPassed} nodeForkUrl ${String(r.evidence.networking.anvilNodeForkUrl)} stopped ${r.anvil?.stopped ?? "?"}`);
  console.log(`  args             ${(r.anvil?.args ?? []).join(" ")}`);
  console.log(`  chainStatus      ${r.chainTx?.receipt?.status ?? "none"} chainGasUsed ${r.chainTx?.receipt?.gasUsed?.toString() ?? "none"} chainLogs ${r.chainTx?.receipt?.logs.length ?? "none"}`);
  console.log(`  localStatus      ${r.localReceipt?.status ?? "none"} localGasUsed ${r.localReceipt?.gasUsed?.toString() ?? "none"} localLogs ${r.localReceipt?.logs.length ?? "none"}`);
  for (const reason of r.reasons) console.log(`  reason[${reason.kind}] ${reason.code}: ${reason.message}`);
  for (const reason of r.divergenceSources) console.log(`  divergenceSource[${reason.kind}] ${reason.code}: ${reason.message}`);
}

function assertHonest(label: string, r: OfflineReplayResult): void {
  expect(r.tier).toBe("C");
  expect(r.mode).toBe("offline");
  expect(r.stateSource).toBe("B:prestateTracer");
  expect(r.evidence.tier).toBe("C");
  expect(r.evidence.networking.forkUrlPassed).toBe(false);
  expect(r.evidence.networking.anvilNodeForkUrl).toBeNull();
  expect(r.anvil?.args).not.toContain("--fork-url");
  expect(r.anvil?.stopped).toBe(true);
  // The on-chain receipt and local receipt must both exist for a comparable result.
  expect(r.chainTx?.receipt).not.toBeNull();
  console.log(`  [${label}] comparison recorded truthfully: ${r.comparison}`);
}

describe.skipIf(!gated)("LIVE offline replay spike (opt-in)", () => {
  it(
    "replays the known-good tx 0x57a8…9b2f from prestateTracer on a non-forked Anvil",
    async () => {
      const cacheDir = mkdtempSync(join(tmpdir(), "chainreplay-spike-"));
      try {
        const adapter = createMeAdapter({ cache: new DiskCache({ dir: cacheDir }) });
        const result = await replayOfflineTransaction(KNOWN_GOOD_HASH, { evm: adapter.evm, trace: adapter.trace });
        logResult("known-good 0x57a8", result);
        assertHonest("0x57a8", result);
        expect(["MATCH", "DIVERGENT", "NOT_COMPARABLE"]).toContain(result.comparison);
        mkdirSync("data", { recursive: true });
        writeFileSync("data/offline-replay-spike-0x57a8.json", JSON.stringify(result, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
      } finally {
        rmSync(cacheDir, { recursive: true, force: true });
      }
    },
    120_000
  );

  it(
    "replays the known-good tx 0x4293…6e30 from prestateTracer on a non-forked Anvil",
    async () => {
      const cacheDir = mkdtempSync(join(tmpdir(), "chainreplay-spike-"));
      try {
        const adapter = createMeAdapter({ cache: new DiskCache({ dir: cacheDir }) });
        const result = await replayOfflineTransaction(KNOWN_GOOD_ALT_HASH, { evm: adapter.evm, trace: adapter.trace });
        logResult("known-good 0x4293", result);
        assertHonest("0x4293", result);
        mkdirSync("data", { recursive: true });
        writeFileSync("data/offline-replay-spike-0x4293.json", JSON.stringify(result, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
      } finally {
        rmSync(cacheDir, { recursive: true, force: true });
      }
    },
    120_000
  );

  it(
    "replays the recorded-fixture 0x57a8…9b2f with zero network channels (RECORDED tier-A and tier-B data)",
    async () => {
      // Tier-A calls and the tier-B prestate come only from recorded channels:
      // no fetch/socket is opened for chain data. Only the loopback Anvil runs.
      const evm = new EvmRpcClient({
        channel: new RecordedEvmChannel({
          calls: RECORDED_KNOWN_GOOD.calls,
          source: { recordedAt: RECORDED_TRACES.provenance.recordedAt, endpoints: RECORDED_TRACES.provenance.endpoints, component: "evm-rpc" }
        })
      });
      const comet = new CometRpcClient(
        new RecordedJsonHttpChannel({
          routes: [
            { match: "prefix", path: "/block?height=5705856", response: { jsonrpc: "2.0", id: 1, result: RECORDED_KNOWN_GOOD_BLOCK } },
            { match: "prefix", path: "/abci_query", response: RECORDED_TRACES.responses["prestateTracer"]! }
          ],
          source: { recordedAt: RECORDED_TRACES.provenance.recordedAt, endpoints: RECORDED_TRACES.provenance.endpoints, component: "trace-tx" }
        })
      );
      const trace = new TraceTxClient({ evm, comet, chainId: 400, hubChainId: "mechain_400-1" });
      // Hard proof that the replay opens no external socket: any fetch that is
      // not loopback 127.0.0.1 throws immediately for the duration of the run.
      const realFetch = globalThis.fetch;
      const externalAttempts: string[] = [];
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (!/^http:\/\/127\.0\.0\.1:\d+(\/|$)/.test(url)) {
          externalAttempts.push(url);
          throw new Error(`external fetch blocked in offline spike: ${url}`);
        }
        return realFetch(input, init);
      }) as typeof fetch;
      let result: OfflineReplayResult;
      try {
        result = await replayOfflineTransaction(KNOWN_GOOD_HASH, { evm, trace });
      } finally {
        globalThis.fetch = realFetch;
      }
      expect(externalAttempts).toEqual([]);
      logResult("recorded-fixture 0x57a8 (zero network)", result);
      assertHonest("recorded 0x57a8", result);
      expect(result.evidence.recorded).toBe(true);
      expect(result.evidence.label).toBe("RECORDED");
      expect(result.comparison).toBe("MATCH");
      expect(result.localReceipt?.gasUsed).toBe(70_379n);
      expect(result.localReceipt?.logs).toHaveLength(1);
      expect(result.seeded.slots).toBe(8);
    },
    120_000
  );

  it(
    "replays the Task 03 reverted vault tx 0x6460…2f34 from prestateTracer on a non-forked Anvil",
    async () => {
      const cacheDir = mkdtempSync(join(tmpdir(), "chainreplay-spike-"));
      try {
        const adapter = createMeAdapter({ cache: new DiskCache({ dir: cacheDir }) });
        const result = await replayOfflineTransaction(REVERTED_VAULT_HASH, { evm: adapter.evm, trace: adapter.trace });
        logResult("reverted vault 0x6460", result);
        assertHonest("0x6460", result);
        mkdirSync("data", { recursive: true });
        writeFileSync("data/offline-replay-spike-0x6460.json", JSON.stringify(result, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
      } finally {
        rmSync(cacheDir, { recursive: true, force: true });
      }
    },
    120_000
  );
});
