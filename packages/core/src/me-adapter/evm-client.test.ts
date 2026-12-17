import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DiskCache } from "./cache.js";
import { ChainIdMismatchError, CallRevertedError, JsonRpcFailure, LegacyChain100ReceiptError } from "./errors.js";
import {
  EvmRpcClient,
  PoolEvmChannel,
  type EvmChannel,
  type JsonRpcRawResponse
} from "./evm-client.js";
import { EndpointPool } from "./endpoint-pool.js";
import { RecordedEvmChannel } from "./recorded.js";
import { RECORDED_KNOWN_GOOD, RECORDED_VAULT_REVERT, type RecordedRpcCall } from "./__fixtures__/recorded.js";
import type { EndpointSpec } from "./types.js";

const KNOWN_GOOD_HASH = "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f";
const LEGACY_HASH = "0x752d5069402665de400c48efac4727e7fbbfd2726e63dd36ba7e3c0b15728840";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function evmFrom(calls: readonly RecordedRpcCall[], recordedAt = "2026-12-17T00:00:00.000Z"): EvmRpcClient {
  return new EvmRpcClient({
    channel: new RecordedEvmChannel({
      calls,
      source: { recordedAt, endpoints: ["recorded fixture"], component: "evm-rpc" }
    })
  });
}

function rpcResult<T>(response: JsonRpcRawResponse): T {
  return response.result as T;
}

describe("EVM client over recorded fixtures", () => {
  it("checks chain ID 400 and reads tx, receipt and block", async () => {
    const evm = evmFrom(RECORDED_KNOWN_GOOD.calls);
    expect(await evm.getChainId()).toBe(400);

    const tx = await evm.getTransaction(KNOWN_GOOD_HASH);
    expect(tx?.hash).toBe(KNOWN_GOOD_HASH);
    expect(tx?.blockNumber).toBe(5_705_856n);
    expect(tx?.transactionIndex).toBe(1);

    const receipt = await evm.getTransactionReceipt(KNOWN_GOOD_HASH);
    expect(receipt?.status).toBe("success");
    expect(receipt?.gasUsed).toBe(70_379n);
    expect(receipt?.logs).toHaveLength(1);

    const block = await evm.getBlockByNumber(5_705_856);
    expect(block?.number).toBe(5_705_856n);
    expect(block?.transactions).toHaveLength(2);
    expect(block?.hash?.toLowerCase()).toBe("0x618f05f72956137830b690d2b044d82ff832fc18207961e51fdfa7384574eb40");
  });

  it("reads the latest block number via eth_blockNumber", async () => {
    const evm = evmFrom([
      { method: "eth_chainId", response: { jsonrpc: "2.0", id: 1, result: "0x190" } },
      { method: "eth_blockNumber", response: { jsonrpc: "2.0", id: 1, result: "0x571080" } }
    ]);
    expect(await evm.getBlockNumber()).toBe(5_705_856);
  });

  it("rejects a malformed eth_blockNumber result", async () => {
    const evm = evmFrom([
      { method: "eth_chainId", response: { jsonrpc: "2.0", id: 1, result: "0x190" } },
      { method: "eth_blockNumber", response: { jsonrpc: "2.0", id: 1, result: "not-hex" } }
    ]);
    await expect(evm.getBlockNumber()).rejects.toThrow();
  });

  it("surfaces the ME legacy chain-100 receipt bug as a typed error", async () => {
    const evm = evmFrom(RECORDED_KNOWN_GOOD.calls);
    await expect(evm.getTransactionReceipt(LEGACY_HASH)).rejects.toBeInstanceOf(LegacyChain100ReceiptError);
    try {
      await evm.getTransactionReceipt(LEGACY_HASH);
    } catch (error) {
      expect(error).toBeInstanceOf(LegacyChain100ReceiptError);
      const legacy = error as LegacyChain100ReceiptError;
      expect(legacy.rpcCode).toBe(-32000);
      expect(legacy.rpcMessage).toContain("invalid chain id for signer");
      expect(legacy.flag).toBe("ME_LEGACY_CHAIN_100_RECEIPT_BUG");
    }
  });

  it("returns null for a genuinely missing transaction", async () => {
    const evm = evmFrom([
      { method: "eth_chainId", response: { jsonrpc: "2.0", id: 1, result: "0x190" } },
      { method: "eth_getTransactionByHash", params: [KNOWN_GOOD_HASH], response: { jsonrpc: "2.0", id: 1, result: null } }
    ]);
    expect(await evm.getTransaction(KNOWN_GOOD_HASH)).toBeNull();
  });

  it("rejects a chain ID mismatch instead of reading the wrong chain", async () => {
    const evm = evmFrom([{ method: "eth_chainId", response: { jsonrpc: "2.0", id: 1, result: "0x1" } }]);
    await expect(evm.getChainId()).rejects.toBeInstanceOf(ChainIdMismatchError);
  });

  it("throws typed revert data from the recorded parent-state eth_call", async () => {
    const channel = new RecordedEvmChannel({
      calls: RECORDED_VAULT_REVERT.calls,
      source: { recordedAt: RECORDED_VAULT_REVERT.provenance.recordedAt, endpoints: RECORDED_VAULT_REVERT.provenance.endpoints, component: "evm-rpc" }
    });
    const evm = new EvmRpcClient({ channel });
    const txResult = rpcResult<{ from: string; to: string; gas: string; gasPrice: string; value: string; input: string; blockNumber: string }>(
      RECORDED_VAULT_REVERT.calls[1]?.response ?? {}
    );
    try {
      await evm.call(
        {
          from: txResult.from,
          to: txResult.to,
          data: txResult.input,
          value: BigInt(txResult.value),
          gas: BigInt(txResult.gas),
          gasPrice: BigInt(txResult.gasPrice)
        },
        Number(BigInt(txResult.blockNumber)) - 1
      );
      throw new Error("eth_call should have reverted");
    } catch (error) {
      expect(error).toBeInstanceOf(CallRevertedError);
      expect((error as CallRevertedError).revertData).toBe("0x1f2a2005");
    }
  });
});

describe("eth_getLogs chunking", () => {
  it("splits a 25,000-block range into three compliant calls", async () => {
    const ranges: Array<{ from: number; to: number }> = [];
    const channel: EvmChannel = {
      describe: () => ({ component: "evm-rpc", endpoints: [], recorded: false }),
      async request(method, params) {
        if (method === "eth_chainId") return "0x190";
        if (method === "eth_getLogs") {
          const filter = params[0] as { fromBlock: string; toBlock: string };
          ranges.push({ from: Number(BigInt(filter.fromBlock)), to: Number(BigInt(filter.toBlock)) });
          return [];
        }
        throw new Error(`unexpected ${method}`);
      }
    };
    const evm = new EvmRpcClient({ channel });
    const logs = await evm.getLogs({ fromBlock: 100, toBlock: 25_099 });
    expect(logs).toEqual([]);
    expect(ranges).toEqual([
      { from: 100, to: 10_099 },
      { from: 10_100, to: 20_099 },
      { from: 20_100, to: 25_099 }
    ]);
  });

  it("bisects a chunk the node rejects for too many results", async () => {
    let logCalls = 0;
    const channel: EvmChannel = {
      describe: () => ({ component: "evm-rpc", endpoints: [], recorded: false }),
      async request(method, params) {
        if (method === "eth_chainId") return "0x190";
        if (method === "eth_getLogs") {
          logCalls += 1;
          const filter = params[0] as { fromBlock: string; toBlock: string };
          const span = Number(BigInt(filter.toBlock)) - Number(BigInt(filter.fromBlock));
          if (span > 2_000) {
            throw new JsonRpcFailure("eth_getLogs", -32000, "query returned more than 10000 results");
          }
          return [];
        }
        throw new Error(`unexpected ${method}`);
      }
    };
    const evm = new EvmRpcClient({ channel });
    const logs = await evm.getLogs({ fromBlock: 1, toBlock: 5_000 });
    expect(logs).toEqual([]);
    expect(logCalls).toBeGreaterThan(3);
  });

  it("rejects a range beyond the scan cap before making a call", async () => {
    const evm = new EvmRpcClient({
      channel: {
        describe: () => ({ component: "evm-rpc", endpoints: [], recorded: false }),
        async request() {
          throw new Error("must not be called");
        }
      },
      maxLogScanBlocks: 20_000
    });
    await expect(evm.getLogs({ fromBlock: 1, toBlock: 50_000 })).rejects.toThrow(/maximum allowed/);
  });
});

describe("EVM channel cache and allowlist", () => {
  it("caches a finalised read and serves the second call from disk", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chainreplay-evm-cache-"));
    tempDirs.push(dir);
    const cache = new DiskCache({ dir });
    let fetches = 0;
    const txResult = rpcResult<unknown>(RECORDED_KNOWN_GOOD.calls[2]?.response ?? {});
    const endpoint: EndpointSpec = {
      id: "evm-rawip",
      kind: "evm",
      url: "http://127.0.0.1:8545",
      transport: "http",
      serverSideOnly: true
    };
    const pool = new EndpointPool({
      endpoints: [endpoint],
      fetchImpl: (async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        fetches += 1;
        const body = JSON.parse(String(init?.body ?? "{}")) as { method: string };
        const result = body.method === "eth_chainId" ? "0x190" : txResult;
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
          status: 200,
          headers: { "content-type": "application/json" }
        });
      }) as typeof fetch
    });
    const evm = new EvmRpcClient({ channel: new PoolEvmChannel({ pool, cache }) });
    const first = await evm.getTransaction(KNOWN_GOOD_HASH);
    const second = await evm.getTransaction(KNOWN_GOOD_HASH);
    expect(first?.hash).toBe(KNOWN_GOOD_HASH);
    expect(second?.hash).toBe(KNOWN_GOOD_HASH);
    expect(fetches).toBe(2); // eth_chainId + one eth_getTransactionByHash
    expect(cache.statsSnapshot().hits).toBe(1);
  });

  it("refuses a write/broadcast method at the channel boundary", async () => {
    const channel = new RecordedEvmChannel({
      calls: [],
      source: { recordedAt: "2026-12-17T00:00:00.000Z", endpoints: ["fixture"], component: "evm-rpc" }
    });
    await expect(channel.request("eth_sendRawTransaction", ["0x00"])).rejects.toThrow(/read-only allowlist/);
  });
});
