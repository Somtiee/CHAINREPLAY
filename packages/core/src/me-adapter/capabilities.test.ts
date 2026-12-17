import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DiskCache } from "./cache.js";
import { detectCapabilities } from "./capabilities.js";
import { EvmRpcClient } from "./evm-client.js";
import { CometRpcClient } from "./hub-client.js";
import { RecordedEvmChannel, RecordedJsonHttpChannel, type RecordedRoute } from "./recorded.js";
import { TraceTxClient } from "./trace-tx.js";
import {
  RECORDED_KNOWN_GOOD,
  RECORDED_KNOWN_GOOD_BLOCK,
  RECORDED_STATUS,
  RECORDED_TRACE_REACHABILITY,
  RECORDED_TRACES
} from "./__fixtures__/recorded.js";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const SOURCE = {
  recordedAt: RECORDED_TRACE_REACHABILITY.provenance.recordedAt,
  endpoints: RECORDED_TRACE_REACHABILITY.provenance.endpoints,
  component: "trace-tx" as const
};

function recordedEvm(): EvmRpcClient {
  return new EvmRpcClient({
    channel: new RecordedEvmChannel({
      calls: RECORDED_KNOWN_GOOD.calls,
      source: { recordedAt: RECORDED_KNOWN_GOOD.provenance.recordedAt, endpoints: ["recorded"], component: "evm-rpc" }
    })
  });
}

function statusComet(): CometRpcClient {
  return new CometRpcClient(
    new RecordedJsonHttpChannel({
      routes: [{ match: "exact", path: "/status", response: RECORDED_STATUS }],
      source: { recordedAt: "2026-12-06T16:48:59.174Z", endpoints: ["recorded"], component: "hub-rpc" }
    })
  );
}

function traceComet(routes: readonly RecordedRoute[]): RecordedJsonHttpChannel {
  return new RecordedJsonHttpChannel({ routes, source: SOURCE });
}

describe("capability detection", () => {
  it("reports the measured ME surface from recorded responses", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chainreplay-capabilities-"));
    tempDirs.push(dir);
    const cache = new DiskCache({ dir });
    const evm = recordedEvm();
    const channel = traceComet([{ match: "prefix", path: "/abci_query", response: RECORDED_TRACE_REACHABILITY.response }]);
    const trace = new TraceTxClient({ evm, comet: new CometRpcClient(channel), chainId: 400 });

    const map = await detectCapabilities({ evm, comet: statusComet(), trace, cache });
    expect(map.evmChainId).toBe(400);
    expect(map.hubChainId).toBe("mechain_400-1");
    expect(map.rpcModules).toEqual(["eth", "net", "rpc", "web3"]);
    expect(map.debugNamespace).toBe(false);
    expect(map.traceNamespace).toBe(false);
    expect(map.stateOverride).toBe(false);
    expect(map.traceTx).toBe(true);
    expect(map.traceTxVerified).toBe(false);
    expect(map.traceTxNote).toContain("application code 18");
    expect(map.logsMaxSpan).toBe(10_000);
    expect(map.logsMaxResults).toBe(10_000);
    expect(map.recorded).toBe(true);
    expect(map.sources.length).toBeGreaterThan(0);
    expect(channel.requests).toHaveLength(1);

    const cached = await detectCapabilities({ evm, comet: statusComet(), trace, cache });
    expect(cached.checkedAt).toBe(map.checkedAt);
    expect(channel.requests).toHaveLength(1);
  });

  it("verifies TraceTx with one step-limited trace when a known-good hash is supplied", async () => {
    const evm = recordedEvm();
    const channel = traceComet([
      { match: "prefix", path: "/block?height=5705856", response: { jsonrpc: "2.0", id: 1, result: RECORDED_KNOWN_GOOD_BLOCK } },
      { match: "prefix", path: "/abci_query", response: RECORDED_TRACES.responses["structLogger"] }
    ]);
    const trace = new TraceTxClient({ evm, comet: new CometRpcClient(channel), chainId: 400, defaultStepLimit: 1 });
    const map = await detectCapabilities({
      evm,
      comet: statusComet(),
      trace,
      probeTxHash: "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f"
    });
    expect(map.traceTx).toBe(true);
    expect(map.traceTxVerified).toBe(true);
  });

  it("reports TraceTx as unavailable behind a 403 proxy", async () => {
    const evm = recordedEvm();
    const channel = traceComet([{ match: "prefix", path: "/abci_query", response: {}, httpStatus: 403 }]);
    const trace = new TraceTxClient({ evm, comet: new CometRpcClient(channel), chainId: 400 });
    const map = await detectCapabilities({ evm, comet: statusComet(), trace });
    expect(map.traceTx).toBe(false);
    expect(map.traceTxVerified).toBe(false);
    expect(map.traceTxNote).toContain("403");
  });
});
