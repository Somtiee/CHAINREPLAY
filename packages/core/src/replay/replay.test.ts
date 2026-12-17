import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import type { Transaction, TransactionReceipt } from "viem";
import { describe, expect, it, vi } from "vitest";
import { EvmRpcClient } from "../me-adapter/evm-client.js";
import { RecordedEvmChannel } from "../me-adapter/recorded.js";
import { RECORDED_KNOWN_GOOD, RECORDED_VAULT_REVERT } from "../me-adapter/__fixtures__/recorded.js";
import {
  buildAnvilArgs,
  minimalAnvilEnv,
  resolveAnvilBinary,
  startAnvilFork,
  type AnvilProcess
} from "./anvil.js";
import { compareReceipts, parseLocalReceipt } from "./comparison.js";
import { AnvilStartError, ReplayTimeoutError } from "./errors.js";
import { replayForkTransaction, ReplaySemaphore, type LocalRpcLike } from "./fork-replay.js";
import { assertLoopbackRpcUrl, isLoopbackRpcUrl, LOOPBACK_URL_PATTERN } from "./loopback.js";
import type { LocalReceiptView, ReplayEvmSource } from "./types.js";

const KNOWN_GOOD_HASH = "0x429340bae453b8a2ec8374b446785ba675f183ff676ff45dc78b88b73fdf6e30";
const VAULT_HASH = "0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34";

function chainReceipt(overrides: Partial<TransactionReceipt> = {}): TransactionReceipt {
  return {
    blockHash: "0xaaaa",
    blockNumber: 100n,
    contractAddress: null,
    cumulativeGasUsed: 50_000n,
    effectiveGasPrice: 7n,
    from: "0x1111111111111111111111111111111111111111",
    gasUsed: 40_683n,
    logs: [
      {
        address: "0x171a3bdcd3b309007aac7d619c545c728ae601d5",
        topics: ["0x6ee8b20879ca214c3b91af26951c53c2131b86ff0dc1feabf6684281f4441b08", "0x000000000000000000000000c156278cb00d63de563cf4174f31351f35fbf0d5"],
        data: "0xdeadbeef",
        blockNumber: 100n,
        blockHash: "0xaaaa",
        logIndex: 0,
        transactionHash: "0xbbbb",
        transactionIndex: 0,
        removed: false
      }
    ],
    logsBloom: "0x",
    status: "success",
    to: "0x171a3bdcd3b309007aac7d619c545c728ae601d5",
    transactionHash: "0xbbbb",
    transactionIndex: 0,
    type: "eip1559",
    ...overrides
  } as TransactionReceipt;
}

function localReceipt(overrides: Partial<LocalReceiptView> = {}): LocalReceiptView {
  return {
    txHash: "0xcccc",
    blockNumber: 101,
    blockHash: "0xdddd",
    status: "success",
    statusHex: "0x1",
    gasUsed: 40_683n,
    effectiveGasPrice: 7n,
    type: "0x2",
    contractAddress: null,
    logs: [
      {
        address: "0x171a3bdcD3b309007aAC7d619c545C728AE601d5",
        topics: ["0x6ee8b20879ca214c3b91af26951c53c2131b86ff0dc1feabf6684281f4441b08", "0x000000000000000000000000c156278cb00d63de563cf4174f31351f35fbf0d5"],
        data: "0xDEADBEEF",
        logIndex: 0
      }
    ],
    ...overrides
  };
}

describe("receipt comparison (pure)", () => {
  it("returns MATCH when status, exact gasUsed and logs (address, topics, data) are equal", () => {
    const outcome = compareReceipts(chainReceipt(), localReceipt());
    expect(outcome.comparison).toBe("MATCH");
    expect(outcome.reasons).toEqual([]);
    expect(outcome.checks.statusEqual).toBe(true);
    expect(outcome.checks.gasUsedEqual).toBe(true);
    expect(outcome.checks.logCountEqual).toBe(true);
    expect(outcome.checks.logAddressEqual).toBe(true);
    expect(outcome.checks.logTopicsEqual).toBe(true);
    expect(outcome.checks.logDataEqual).toBe(true);
  });

  it("returns DIVERGENT with a status-mismatch reason", () => {
    const outcome = compareReceipts(chainReceipt({ status: "reverted" }), localReceipt({ status: "success" }));
    expect(outcome.comparison).toBe("DIVERGENT");
    expect(outcome.reasons[0]?.code).toBe("status-mismatch");
    expect(outcome.reasons[0]?.kind).toBe("mismatch");
    expect(outcome.checks.statusEqual).toBe(false);
  });

  it("returns DIVERGENT with a gas-used-mismatch reason and delta", () => {
    const outcome = compareReceipts(chainReceipt(), localReceipt({ gasUsed: 40_684n }));
    expect(outcome.comparison).toBe("DIVERGENT");
    expect(outcome.reasons[0]?.code).toBe("gas-used-mismatch");
    expect(outcome.checks.gasUsedDelta).toBe(1n);
    expect(outcome.reasons[0]?.details?.["delta"]).toBe("1");
  });

  it("returns DIVERGENT on log address, topic or data mismatch and reports the first index", () => {
    const address = compareReceipts(chainReceipt(), localReceipt({ logs: [{ ...localReceipt().logs[0]!, address: "0x9999999999999999999999999999999999999999" }] }));
    expect(address.comparison).toBe("DIVERGENT");
    expect(address.reasons[0]?.code).toBe("logs-mismatch");
    expect(address.checks.firstLogMismatchIndex).toBe(0);
    expect(address.checks.logAddressEqual).toBe(false);

    const topics = compareReceipts(chainReceipt(), localReceipt({ logs: [{ ...localReceipt().logs[0]!, topics: ["0x00"] }] }));
    expect(topics.comparison).toBe("DIVERGENT");
    expect(topics.checks.logTopicsEqual).toBe(false);

    const data = compareReceipts(chainReceipt(), localReceipt({ logs: [{ ...localReceipt().logs[0]!, data: "0x01" }] }));
    expect(data.comparison).toBe("DIVERGENT");
    expect(data.checks.logDataEqual).toBe(false);
  });

  it("returns DIVERGENT when the log count differs", () => {
    const outcome = compareReceipts(chainReceipt(), localReceipt({ logs: [] }));
    expect(outcome.comparison).toBe("DIVERGENT");
    expect(outcome.reasons.some((reason) => reason.code === "logs-mismatch")).toBe(true);
    expect(outcome.checks.logCountEqual).toBe(false);
  });

  it("treats a matching reverted transaction as MATCH (revert is not an error)", () => {
    const revertChain = chainReceipt({ status: "reverted", gasUsed: 21_455n, logs: [] });
    const revertLocal = localReceipt({ status: "reverted", statusHex: "0x0", gasUsed: 21_455n, logs: [] });
    const outcome = compareReceipts(revertChain, revertLocal);
    expect(outcome.comparison).toBe("MATCH");
    expect(outcome.reasons).toEqual([]);
  });

  it("explains the Ethermint failed-tx gas accounting divergence without hiding it", () => {
    const revertChain = chainReceipt({ status: "reverted", gasUsed: 1_000_000n, logs: [] });
    const revertLocal = localReceipt({ status: "reverted", statusHex: "0x0", gasUsed: 21_455n, logs: [] });
    const outcome = compareReceipts(revertChain, revertLocal, 1_000_000n);
    expect(outcome.comparison).toBe("DIVERGENT");
    expect(outcome.reasons.some((reason) => reason.code === "gas-used-mismatch" && reason.kind === "mismatch")).toBe(true);
    expect(outcome.reasons.some((reason) => reason.code === "ethermint-failed-tx-gas-accounting" && reason.kind === "environment")).toBe(true);
  });

  it("parses a local Anvil receipt and rejects invalid shapes", () => {
    const parsed = parseLocalReceipt(
      {
        transactionHash: "0xabc",
        blockNumber: "0x10",
        blockHash: "0xdef",
        status: "0x0",
        gasUsed: "0x53cf",
        effectiveGasPrice: "0x8",
        type: "0x2",
        contractAddress: null,
        logs: []
      },
      "0xabc"
    );
    expect(parsed?.status).toBe("reverted");
    expect(parsed?.gasUsed).toBe(21_455n);
    expect(parsed?.statusHex).toBe("0x0");
    expect(parseLocalReceipt({ status: "weird" })).toBeNull();
    expect(parseLocalReceipt({ transactionHash: "0xother", blockNumber: "0x1", status: "0x1", gasUsed: "0x1" }, "0xabc")).toBeNull();
  });
});

describe("loopback guard", () => {
  it("accepts http://127.0.0.1:<port> and rejects everything else", () => {
    expect(isLoopbackRpcUrl("http://127.0.0.1:8546")).toBe(true);
    expect(isLoopbackRpcUrl("http://127.0.0.1:1")).toBe(true);
    expect(isLoopbackRpcUrl("http://localhost:8546")).toBe(false);
    expect(isLoopbackRpcUrl("http://0.0.0.0:8546")).toBe(false);
    expect(isLoopbackRpcUrl("http://127.0.0.1:8546/path")).toBe(false);
    expect(isLoopbackRpcUrl("https://127.0.0.1:8546")).toBe(false);
    expect(isLoopbackRpcUrl("http://118.175.0.249:8545")).toBe(false);
    expect(isLoopbackRpcUrl("https://beta-hub-8545.explorer-testnet.me")).toBe(false);
    expect(() => assertLoopbackRpcUrl("http://118.175.0.249:8545")).toThrow(/127\.0\.0\.1/);
    expect(assertLoopbackRpcUrl("http://127.0.0.1:3333")).toBe("http://127.0.0.1:3333");
    expect(LOOPBACK_URL_PATTERN.source).toBe("^http:\\/\\/127\\.0\\.0\\.1:\\d+$");
  });
});

describe("Anvil argument builder and environment", () => {
  it("builds the exact argv array modelled on the Phase 01 probe", () => {
    const args = buildAnvilArgs({
      forkUrl: "http://118.175.0.249:8545",
      forkTransactionHash: KNOWN_GOOD_HASH,
      port: 45678
    });
    expect(args).toEqual([
      "--host",
      "127.0.0.1",
      "--port",
      "45678",
      "--chain-id",
      "400",
      "--hardfork",
      "london",
      "--fork-url",
      "http://118.175.0.249:8545",
      "--fork-transaction-hash",
      KNOWN_GOOD_HASH,
      "--no-mining",
      "--silent",
      "--retries",
      "3",
      "--compute-units-per-second",
      "50"
    ]);
    expect(args).not.toContain("0.0.0.0");
  });

  it("adds --cache-path only when provided", () => {
    const args = buildAnvilArgs({
      forkUrl: "https://beta-hub-8545.explorer-testnet.me",
      forkTransactionHash: KNOWN_GOOD_HASH,
      port: 1234,
      cachePath: "data/anvil-cache"
    });
    expect(args.slice(-2)).toEqual(["--cache-path", "data/anvil-cache"]);
  });

  it("passes a minimal environment with no secrets and no ME configuration", () => {
    process.env["CHAINREPLAY_TEST_SECRET"] = "do-not-pass";
    process.env["ME_EVM_RPC_URL"] = "https://beta-hub-8545.explorer-testnet.me";
    try {
      const env = minimalAnvilEnv("/tmp/fake-home");
      expect(env["CHAINREPLAY_TEST_SECRET"]).toBeUndefined();
      expect(env["ME_EVM_RPC_URL"]).toBeUndefined();
      expect(Object.keys(env).some((key) => /SECRET|KEY|TOKEN|PASSWORD|PRIVATE|MNEMONIC|ME_/i.test(key))).toBe(false);
      expect(env["HOME"]).toBe("/tmp/fake-home");
      expect(env["USERPROFILE"]).toBe("/tmp/fake-home");
    } finally {
      delete process.env["CHAINREPLAY_TEST_SECRET"];
      delete process.env["ME_EVM_RPC_URL"];
    }
  });

  it("resolves the Foundry user-install binary when present or falls back to PATH", () => {
    const bin = resolveAnvilBinary({});
    // Either the Foundry user install exists (returned as an absolute path) or it falls back to "anvil(.exe)".
    expect(bin === "anvil" || bin === "anvil.exe" || existsSync(bin)).toBe(true);
    expect(resolveAnvilBinary({ ANVIL_BIN: "C:/custom/anvil.exe" })).toBe("C:/custom/anvil.exe");
  });

  it("kills the child and removes the temp dir when Anvil never becomes ready", async () => {
    const fakeChild = Object.assign(new EventEmitter(), {
      pid: 424242,
      stderr: new EventEmitter(),
      stdout: new EventEmitter(),
      kill: vi.fn(),
      exitCode: null,
      signalCode: null
    }) as unknown as ChildProcess;
    const spawnImpl = vi.fn(() => fakeChild) as unknown as typeof import("node:child_process").spawn;
    const started = Date.now();
    await expect(
      startAnvilFork(
        {
          forkUrl: "http://118.175.0.249:8545",
          forkTransactionHash: KNOWN_GOOD_HASH,
          port: 45679,
          readyTimeoutMs: 400,
          spawnImpl,
          probe: async () => false
        },
        { fetchImpl: (async () => ({ ok: false, json: async () => ({}) })) as unknown as typeof fetch }
      )
    ).rejects.toBeInstanceOf(AnvilStartError);
    expect(fakeChild.kill).toHaveBeenCalled();
    // The wait is bounded by readyTimeoutMs (400 ms) plus a short kill grace.
    expect(Date.now() - started).toBeLessThan(8_000);
  });

  it("stops a ready fake process and cleans its temp directory", async () => {
    const fakeChild = Object.assign(new EventEmitter(), {
      pid: 424243,
      stderr: new EventEmitter(),
      stdout: new EventEmitter(),
      kill: vi.fn(),
      exitCode: null,
      signalCode: null
    }) as unknown as ChildProcess;
    const spawnImpl = vi.fn(() => fakeChild) as unknown as typeof import("node:child_process").spawn;
    const proc = await startAnvilFork(
      {
        forkUrl: "http://118.175.0.249:8545",
        forkTransactionHash: KNOWN_GOOD_HASH,
        port: 45680,
        readyTimeoutMs: 2_000,
        spawnImpl,
        probe: async () => true
      },
      {
        fetchImpl: (async () => ({ ok: true, json: async () => ({ result: "anvil/v1.7.1" }) })) as unknown as typeof fetch
      }
    );
    const tempDir = proc.tempDir;
    expect(existsSync(tempDir)).toBe(true);
    expect(proc.args).toContain("--host");
    expect(proc.args[proc.args.indexOf("--host") + 1]).toBe("127.0.0.1");
    await proc.stop();
    await proc.stop();
    expect(fakeChild.kill).toHaveBeenCalled();
    expect(existsSync(tempDir)).toBe(false);
  });
});

// ---------------------------------------------------------------- mocked replay

interface FakeChain {
  tx: Transaction;
  receipt: TransactionReceipt;
  block: { number: bigint; hash: string; timestamp: bigint; miner: string; baseFeePerGas: bigint };
}

function knownGoodChain(): FakeChain {
  const tx = {
    blockHash: "0x362fa281b048c117531ae17d52d1ffc9974cc2d3562d5abeada7c834d3e4992d",
    blockNumber: 0x57108en,
    from: "0x18985631b3716f242b0296aca106c5bb679fdd89",
    gas: 40_683n,
    gasPrice: 7n,
    maxFeePerGas: 14n,
    maxPriorityFeePerGas: 0n,
    hash: KNOWN_GOOD_HASH,
    input: "0x678290f5",
    nonce: 12182,
    to: "0x171a3bdcd3b309007aac7d619c545c728ae601d5",
    transactionIndex: 1,
    value: 0n,
    type: "eip1559",
    accessList: [],
    chainId: 400,
    v: 0n,
    r: "0x01",
    s: "0x02",
    yParity: 0
  } as unknown as Transaction;
  const receipt = {
    blockHash: tx.blockHash,
    blockNumber: tx.blockNumber,
    contractAddress: null,
    cumulativeGasUsed: 86_234n,
    effectiveGasPrice: 7n,
    from: tx.from,
    gasUsed: 40_683n,
    logs: [
      {
        address: "0x171a3bdcd3b309007aac7d619c545c728ae601d5",
        topics: [
          "0x6ee8b20879ca214c3b91af26951c53c2131b86ff0dc1feabf6684281f4441b08",
          "0x000000000000000000000000c156278cb00d63de563cf4174f31351f35fbf0d5"
        ],
        data: "0x0000000000000000000000000000000000000000000000000000000005f494f8000000000000000000000000000000000000000000000000000000006b158fc3",
        blockNumber: tx.blockNumber,
        blockHash: tx.blockHash,
        logIndex: 1,
        transactionHash: KNOWN_GOOD_HASH,
        transactionIndex: 1,
        removed: false
      }
    ],
    logsBloom: "0x",
    status: "success",
    to: tx.to,
    transactionHash: KNOWN_GOOD_HASH,
    transactionIndex: 1,
    type: "eip1559"
  } as unknown as TransactionReceipt;
  const block = {
    number: 0x57108en,
    hash: String(tx.blockHash),
    timestamp: 0x6b158fd8n,
    miner: "0x986f60748a95eda01cf6f02bca7b268d1453b6c1",
    baseFeePerGas: 7n
  };
  return { tx, receipt, block };
}

function evmSource(chain: FakeChain, recorded = false): ReplayEvmSource & { sourceProvenance: ReturnType<EvmRpcClient["source"]> } {
  const prov = recorded
    ? new EvmRpcClient({
        channel: new RecordedEvmChannel({
          calls: [{ method: "eth_chainId", response: { jsonrpc: "2.0", id: 1, result: "0x190" } }],
          source: { recordedAt: "2026-12-16T00:00:00.000Z", endpoints: ["recorded"], component: "evm-rpc" }
        })
      }).source()
    : {
        component: "evm-rpc" as const,
        endpoints: [{ id: "evm-https", host: "beta-hub-8545.explorer-testnet.me", transport: "https" as const, fingerprint: "ep_test" }],
        recorded: false
      };
  return {
    sourceProvenance: prov,
    async getTransaction() {
      return chain.tx;
    },
    async getTransactionReceipt() {
      return chain.receipt;
    },
    async getBlockByNumber() {
      return chain.block as unknown as import("viem").Block;
    },
    source() {
      return prov;
    }
  };
}

function fakeAnvil(probe: { stopped: boolean; calls: Record<string, unknown>[] }): (options: { port: number }, startOptions: unknown) => Promise<AnvilProcess> {
  return async (options) => {
    return {
      port: options.port,
      url: `http://127.0.0.1:${options.port}`,
      pid: 55555,
      args: buildAnvilArgs({ forkUrl: "http://118.175.0.249:8545", forkTransactionHash: KNOWN_GOOD_HASH, port: options.port }),
      tempDir: "/tmp/not-used",
      cacheDir: null,
      startedAt: Date.now(),
      readyMs: 5,
      version: "anvil/v1.7.1",
      stderr: () => "",
      exited: () => probe.stopped,
      stop: async () => {
        probe.stopped = true;
      }
    };
  };
}

function fakeLocalClient(chain: FakeChain, opts: { neverResolve?: boolean; localGasUsed?: bigint; localStatus?: "0x0" | "0x1"; balance?: bigint } = {}): LocalRpcLike {
  return {
    async request(method: string): Promise<unknown> {
      if (opts.neverResolve) return new Promise(() => {});
      switch (method) {
        case "eth_chainId":
          return "0x190";
        case "eth_blockNumber":
          return "0x57108d";
        case "anvil_setCoinbase":
        case "anvil_setNextBlockBaseFeePerGas":
        case "evm_setNextBlockTimestamp":
        case "anvil_impersonateAccount":
        case "anvil_setBalance":
        case "evm_mine":
          return null;
        case "eth_getBalance":
          return `0x${(opts.balance ?? 10n ** 18n).toString(16)}`;
        case "eth_sendTransaction":
          return "0x5e11d00000000000000000000000000000000000000000000000000000000000";
        case "eth_getTransactionReceipt":
          return {
            transactionHash: "0x5e11d00000000000000000000000000000000000000000000000000000000000",
            blockNumber: "0x57108e",
            blockHash: "0xfa4e",
            status: opts.localStatus ?? "0x1",
            gasUsed: `0x${(opts.localGasUsed ?? chain.receipt.gasUsed).toString(16)}`,
            effectiveGasPrice: "0x7",
            type: "0x2",
            contractAddress: null,
            logs: chain.receipt.logs.map((log) => ({
              address: log.address,
              topics: log.topics,
              data: log.data,
              logIndex: "0x0"
            }))
          };
        case "eth_getBlockByNumber":
          return {
            number: "0x57108e",
            hash: "0xfa4e",
            timestamp: "0x6b158fd8",
            miner: "0x986f60748a95eda01cf6f02bca7b268d1453b6c1",
            baseFeePerGas: "0x7"
          };
        default:
          throw new Error(`unexpected local RPC ${method}`);
      }
    }
  };
}

describe("replayForkTransaction with mocked Anvil and tier-A data", () => {
  it("returns MATCH with tier C evidence, original timestamp and no top-up", async () => {
    const chain = knownGoodChain();
    const probe = { stopped: false, calls: [] as Record<string, unknown>[] };
    const result = await replayForkTransaction(KNOWN_GOOD_HASH, {
      evm: evmSource(chain),
      findPort: async () => 45001,
      startAnvil: fakeAnvil(probe),
      createLocalClient: () => fakeLocalClient(chain),
      anvilVersion: "anvil/v1.7.1"
    });
    expect(result.comparison).toBe("MATCH");
    expect(result.tier).toBe("C");
    expect(result.reasons).toEqual([]);
    expect(result.divergenceSources).toEqual([]);
    expect(result.evidence.tier).toBe("C");
    expect(result.evidence.forkRpc?.fingerprint.startsWith("ep_")).toBe(true);
    expect(result.evidence.recorded).toBe(false);
    expect(result.anvil?.host).toBe("127.0.0.1");
    expect(result.anvil?.version).toBe("anvil/v1.7.1");
    expect(result.anvil?.args).toEqual(expect.arrayContaining(["--hardfork", "london", "--fork-transaction-hash", KNOWN_GOOD_HASH, "--host", "127.0.0.1"]));
    expect(result.anvil?.stopped).toBe(true);
    expect(result.environment?.timestampSet).toBe(true);
    expect(result.environment?.requestedTimestamp).toBe("1796575192");
    expect(result.environment?.balanceToppedUp).toBe(false);
    expect(result.localReceipt?.gasUsed).toBe(40_683n);
    expect(result.chainTx?.tx.hash).toBe(KNOWN_GOOD_HASH);
  });

  it("records balance-topped-up explicitly when the sender is short", async () => {
    const chain = knownGoodChain();
    const probe = { stopped: false, calls: [] as Record<string, unknown>[] };
    const result = await replayForkTransaction(KNOWN_GOOD_HASH, {
      evm: evmSource(chain),
      findPort: async () => 45002,
      startAnvil: fakeAnvil(probe),
      createLocalClient: () => fakeLocalClient(chain, { balance: 1n }),
      anvilVersion: "anvil/v1.7.1"
    });
    expect(result.comparison).toBe("MATCH");
    expect(result.environment?.balanceToppedUp).toBe(true);
    expect(result.divergenceSources.some((reason) => reason.code === "balance-topped-up")).toBe(true);
    expect(result.reasons.some((reason) => reason.code === "balance-topped-up")).toBe(true);
  });

  it("returns DIVERGENT when local gasUsed differs", async () => {
    const chain = knownGoodChain();
    const probe = { stopped: false, calls: [] as Record<string, unknown>[] };
    const result = await replayForkTransaction(KNOWN_GOOD_HASH, {
      evm: evmSource(chain),
      findPort: async () => 45003,
      startAnvil: fakeAnvil(probe),
      createLocalClient: () => fakeLocalClient(chain, { localGasUsed: 40_000n })
    });
    expect(result.comparison).toBe("DIVERGENT");
    expect(result.reasons.some((reason) => reason.code === "gas-used-mismatch")).toBe(true);
  });

  it("replays a reverted transaction honestly as DIVERGENT under Ethermint gas accounting", async () => {
    const chain = knownGoodChain();
    chain.tx = { ...chain.tx, type: "eip1559", gas: 1_000_000n, maxFeePerGas: 15n, maxPriorityFeePerGas: 1n, hash: VAULT_HASH, from: "0xd4d3e342902766344075d06c94391e61a9bb7e60" } as unknown as Transaction;
    chain.receipt = { ...chain.receipt, status: "reverted", gasUsed: 1_000_000n, logs: [] } as unknown as TransactionReceipt;
    const probe = { stopped: false, calls: [] as Record<string, unknown>[] };
    const result = await replayForkTransaction(VAULT_HASH, {
      evm: evmSource(chain),
      findPort: async () => 45004,
      startAnvil: fakeAnvil(probe),
      createLocalClient: () => fakeLocalClient(chain, { localStatus: "0x0", localGasUsed: 21_455n })
    });
    expect(result.comparison).toBe("DIVERGENT");
    expect(result.localReceipt?.status).toBe("reverted");
    expect(result.reasons.some((reason) => reason.code === "gas-used-mismatch")).toBe(true);
    expect(result.divergenceSources.some((reason) => reason.code === "ethermint-failed-tx-gas-accounting")).toBe(true);
  });

  it("returns NOT_COMPARABLE for a legacy chain-100 receipt over recorded fixtures", async () => {
    const legacyHash = "0x752d5069402665de400c48efac4727e7fbbfd2726e63dd36ba7e3c0b15728840";
    // Recorded legacy tx lookup and failing receipt from the Task 04 fixture.
    const channel = new RecordedEvmChannel({
      calls: [
        { method: "eth_chainId", response: { jsonrpc: "2.0", id: 1, result: "0x190" } },
        {
          method: "eth_getTransactionByHash",
          params: [legacyHash],
          response: {
            jsonrpc: "2.0",
            id: 1,
            result: {
              blockHash: "0x00ebb5283edc85db382534fb801e3ae8d53458eb8a287958e9a5dbadd61a9bf9",
              blockNumber: "0xe5977",
              from: "0x3c15c3d132993dece4987708f7db21ee935fbd0f",
              gas: "0x186a0",
              gasPrice: "0x7",
              hash: legacyHash,
              input: "0x7d64bcb4",
              nonce: "0x2",
              to: "0xc6436e1bff6a0398cb0b3a9fe64a7e54424dd153",
              transactionIndex: "0x0",
              value: "0x0",
              type: "0x0",
              chainId: "0x190",
              v: "0xeb",
              r: "0x15a08ee8f3f3ec06416b2c92059e5d82a602e7a10943829c03501b4473d85a3e",
              s: "0x58d094287bd69e7f34d4247f46cebea17eb902e52b5ee9c54350d7de2daae44"
            }
          }
        },
        { method: "eth_getTransactionReceipt", params: [legacyHash], response: { jsonrpc: "2.0", id: 1, error: { code: -32000, message: "invalid chain id for signer" } } }
      ],
      source: { recordedAt: RECORDED_KNOWN_GOOD.provenance.recordedAt, endpoints: RECORDED_KNOWN_GOOD.provenance.endpoints, component: "evm-rpc" }
    });
    const legacyEvm = new EvmRpcClient({ channel });
    const result = await replayForkTransaction(legacyHash, { evm: legacyEvm });
    expect(result.comparison).toBe("NOT_COMPARABLE");
    expect(result.reasons[0]?.code).toBe("legacy-chain-100-receipt");
    expect(result.evidence.tier).toBe("C");
    expect(result.evidence.recorded).toBe(true);
    expect(result.evidence.label).toBe("RECORDED");
  });

  it("returns NOT_COMPARABLE when the transaction is missing", async () => {
    const evm: ReplayEvmSource = {
      async getTransaction() {
        return null;
      },
      async getTransactionReceipt() {
        return null;
      },
      async getBlockByNumber() {
        return null;
      },
      source: () => ({ component: "evm-rpc", endpoints: [], recorded: false })
    };
    const result = await replayForkTransaction(KNOWN_GOOD_HASH, { evm });
    expect(result.comparison).toBe("NOT_COMPARABLE");
    expect(result.reasons[0]?.code).toBe("missing-transaction");
  });

  it("returns NOT_COMPARABLE with fork-failed when Anvil cannot start", async () => {
    const chain = knownGoodChain();
    const result = await replayForkTransaction(KNOWN_GOOD_HASH, {
      evm: evmSource(chain),
      findPort: async () => 45005,
      startAnvil: async () => {
        throw new AnvilStartError("Anvil exited before becoming ready", "boom");
      }
    });
    expect(result.comparison).toBe("NOT_COMPARABLE");
    expect(result.reasons[0]?.code).toBe("fork-failed");
    expect(result.evidence.tier).toBe("C");
  });

  it("returns NOT_COMPARABLE with fork-failed when only recorded fixtures exist (no live fork URL)", async () => {
    const chain = knownGoodChain();
    const result = await replayForkTransaction(KNOWN_GOOD_HASH, { evm: evmSource(chain, true) });
    expect(result.comparison).toBe("NOT_COMPARABLE");
    expect(result.reasons[0]?.code).toBe("fork-failed");
    expect(result.evidence.recorded).toBe(true);
  });

  it("enforces the wall-clock timeout, stops Anvil and returns NOT_COMPARABLE (never MATCH)", async () => {
    const chain = knownGoodChain();
    let stopCalls = 0;
    const result = await replayForkTransaction(KNOWN_GOOD_HASH, {
      evm: evmSource(chain),
      findPort: async () => 45006,
      timeoutMs: 1_000,
      startAnvil: async (options) => ({
        port: options.port,
        url: `http://127.0.0.1:${options.port}`,
        pid: 55556,
        args: buildAnvilArgs({ forkUrl: "http://118.175.0.249:8545", forkTransactionHash: KNOWN_GOOD_HASH, port: options.port }),
        tempDir: "/tmp/not-used",
        cacheDir: null,
        startedAt: Date.now(),
        readyMs: 1,
        version: "anvil/v1.7.1",
        stderr: () => "",
        exited: () => stopCalls > 0,
        stop: async () => {
          stopCalls += 1;
        }
      }),
      createLocalClient: () => fakeLocalClient(chain, { neverResolve: true }),
      anvilVersion: "anvil/v1.7.1"
    });
    expect(result.comparison).toBe("NOT_COMPARABLE");
    expect(result.reasons[0]?.code).toBe("anvil-timeout");
    expect(stopCalls).toBeGreaterThanOrEqual(1);
    expect(result.localReceipt).toBeNull();
  });

  it("rejects an invalid hash as NOT_COMPARABLE without touching anything", async () => {
    const result = await replayForkTransaction("not-a-hash", { evm: knownGoodEvmNoop() });
    expect(result.comparison).toBe("NOT_COMPARABLE");
    expect(result.reasons[0]?.code).toBe("invalid-input");
    expect(result.evidence.tier).toBe("C");
  });

  it("caps concurrent replays with the semaphore", async () => {
    const semaphore = new ReplaySemaphore(1);
    const release1 = await semaphore.acquire();
    expect(semaphore.inFlight).toBe(1);
    let secondAcquired = false;
    const second = semaphore.acquire().then((release) => {
      secondAcquired = true;
      return release;
    });
    await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(secondAcquired).toBe(false);
    release1();
    const release2 = await second;
    expect(secondAcquired).toBe(true);
    release2();
    expect(semaphore.inFlight).toBe(0);
  });

  it("accepts recorded fixture data shape for the reverted vault tx (offline)", async () => {
    // Sanity check that the recorded reverted fixture is the tier-A reference for this test file.
    expect(RECORDED_VAULT_REVERT.calls.some((call) => call.method === "eth_getTransactionReceipt")).toBe(true);
    const result = await replayForkTransaction(VAULT_HASH, {
      evm: {
        async getTransaction() {
          return null;
        },
        async getTransactionReceipt() {
          return null;
        },
        async getBlockByNumber() {
          return null;
        },
        source: () => ({ component: "evm-rpc", endpoints: [], recorded: true, label: "RECORDED", recordedAt: RECORDED_VAULT_REVERT.provenance.recordedAt })
      }
    });
    expect(result.comparison).toBe("NOT_COMPARABLE");
    expect(result.evidence.label).toBe("RECORDED");
  });
});

function knownGoodEvmNoop(): ReplayEvmSource {
  return {
    async getTransaction() {
      return null;
    },
    async getTransactionReceipt() {
      return null;
    },
    async getBlockByNumber() {
      return null;
    },
    source: () => ({ component: "evm-rpc", endpoints: [], recorded: false })
  };
}

describe("ReplayTimeoutError", () => {
  it("is a typed ReplayError with the timeout", () => {
    const error = new ReplayTimeoutError(60_000);
    expect(error.code).toBe("REPLAY_TIMEOUT");
    expect(error.timeoutMs).toBe(60_000);
  });
});
