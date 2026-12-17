import { describe, expect, it, vi } from "vitest";
import type { Transaction, TransactionReceipt } from "viem";
import type { AnvilProcess } from "./anvil.js";
import { buildNonForkedAnvilArgs } from "./anvil.js";
import {
  buildSeedCalls,
  MAX_PRESTATE_SLOTS,
  OFFLINE_STATE_SOURCE,
  replayOfflineTransaction,
  seedPrestate,
  validatePrestate,
  type ReplayTraceClientLike
} from "./offline-seed.js";
import type { LocalRpcLike } from "./fork-replay.js";
import { LocalRpcError } from "./errors.js";
import type { ReplayEvmSource } from "./types.js";

const GOOD_HASH = "0x429340bae453b8a2ec8374b446785ba675f183ff676ff45dc78b88b73fdf6e30";
const SENDER = "0x18985631b3716f242b0296aca106c5bb679fdd89";
const CONTRACT = "0xc87ca3ea25359a3d537326427495876a7a63aab1";

// Shape of the Task 04 recorded prestateTracer fixture for 0x57a8...9b2f
// (3 accounts, 8 storage slots in the older capture; the live 0x4293... capture
// has 3 accounts and 2 slots). Small values keep unit tests readable.
const SAMPLE_PRESTATE = {
  "0x0000000000000000000000000000000000000001": { balance: "0x0", nonce: 0, code: "0x" },
  [SENDER]: { balance: "0x162b642da359d83", nonce: 15745, code: "0x" },
  [CONTRACT]: {
    balance: "0x0",
    nonce: 1,
    code: "0x6001600255",
    storage: {
      "0x0000000000000000000000000000000000000000000000000000000000000005":
        "0x00000000000000000000000000000000000002580000012c03e800640000003c",
      "0x0000000000000000000000000000000000000000000000000000000000000006":
        "0x0000000000000000000000000000000000000000000000000000000000000003"
    }
  }
};

describe("non-forked Anvil arguments", () => {
  it("has no --fork-url and places genesis at block number and timestamp", () => {
    const args = buildNonForkedAnvilArgs({
      port: 45000,
      blockNumber: 5705869,
      timestamp: 1796575187,
      baseFeePerGas: 7n,
      gasLimit: 4294967295n
    });
    expect(args).toEqual([
      "--host",
      "127.0.0.1",
      "--port",
      "45000",
      "--chain-id",
      "400",
      "--hardfork",
      "london",
      "--no-mining",
      "--silent",
      "--accounts",
      "0",
      "--number",
      "5705869",
      "--timestamp",
      "1796575187",
      "--block-base-fee-per-gas",
      "7",
      "--gas-limit",
      "4294967295"
    ]);
    expect(args).not.toContain("--fork-url");
    expect(args).not.toContain("--retries");
    expect(args).not.toContain("--compute-units-per-second");
  });

  it("rejects invalid numbers", () => {
    expect(() => buildNonForkedAnvilArgs({ port: 1, blockNumber: -1 })).toThrow();
    expect(() => buildNonForkedAnvilArgs({ port: 1, timestamp: 1.5 })).toThrow();
  });
});

describe("prestate validation and hex conversion", () => {
  it("normalises accounts in deterministic address order and sorts slots", () => {
    const normalized = validatePrestate({
      [CONTRACT]: {
        storage: {
          "0x6": "0x3",
          "0x0000000000000000000000000000000000000000000000000000000000000005": "0x0000000000000000000000000000000000000000000000000000000000000007"
        },
        code: "0x6001",
        nonce: 1,
        balance: "0x0"
      },
      [SENDER]: { balance: "0xDE0B6B3A7640000", nonce: 7 }
    });
    expect(normalized.accountCount).toBe(2);
    expect(normalized.slotCount).toBe(2);
    expect(normalized.accounts.map((account) => account.address)).toEqual([SENDER, CONTRACT]);
    expect(normalized.accounts[0]?.balance).toBe(1_000_000_000_000_000_000n);
    expect(normalized.accounts[1]?.storage.map((entry) => entry.slot)).toEqual([
      "0x0000000000000000000000000000000000000000000000000000000000000005",
      "0x0000000000000000000000000000000000000000000000000000000000000006"
    ]);
    expect(normalized.accounts[1]?.storage[1]?.value).toBe(
      "0x0000000000000000000000000000000000000000000000000000000000000003"
    );
  });

  it("handles decimal, 0x and bigint quantities safely", () => {
    const normalized = validatePrestate({
      [SENDER]: { balance: "340282366920938463463374607431768211455", nonce: "12" },
      "0x0000000000000000000000000000000000000002": { balance: 16n, nonce: 0 },
      "0x0000000000000000000000000000000000000003": { balance: 5, nonce: "0x0" }
    });
    expect(normalized.accounts.map((account) => account.address)).toEqual([
      "0x0000000000000000000000000000000000000002",
      "0x0000000000000000000000000000000000000003",
      SENDER
    ]);
    expect(normalized.accounts[0]?.balance).toBe(16n);
    expect(normalized.accounts[1]?.balance).toBe(5n);
    expect(normalized.accounts[2]?.nonce).toBe(12n);
  });

  it("fails fast on malformed entries", () => {
    expect(() => validatePrestate(null)).toThrow();
    expect(() => validatePrestate({})).toThrow();
    expect(() => validatePrestate({ notAnAddress: { balance: "0x0" } })).toThrow();
    expect(() => validatePrestate({ [SENDER]: null })).toThrow();
    expect(() => validatePrestate({ [SENDER]: { balance: "not-hex" } })).toThrow();
    expect(() => validatePrestate({ [SENDER]: { balance: "-1" } })).toThrow();
    expect(() => validatePrestate({ [SENDER]: { nonce: -1 } })).toThrow();
    expect(() => validatePrestate({ [SENDER]: { code: "0x123" } })).toThrow();
    expect(() => validatePrestate({ [SENDER]: { storage: { "0x1": "0xzz" } } })).toThrow();
    expect(() => validatePrestate({ [SENDER]: { storage: { "0x1": "0x" + "1".repeat(66) } } })).toThrow();
    expect(() => validatePrestate({ [SENDER]: { storage: { ["0x" + "1".repeat(66)]: "0x1" } } })).toThrow();
  });

  it("enforces the slot limit", () => {
    const storage: Record<string, string> = {};
    for (let i = 0; i <= MAX_PRESTATE_SLOTS; i += 1) {
      storage[`0x${i.toString(16).padStart(64, "0")}`] = "0x1";
    }
    expect(() => validatePrestate({ [CONTRACT]: { storage } })).toThrow(/storage slots/);
  });
});

describe("seed call construction", () => {
  it("emits a deterministic plan of anvil_set* calls", () => {
    const plan = buildSeedCalls(SAMPLE_PRESTATE);
    expect(plan.summary).toEqual({ accounts: 3, balances: 3, nonces: 3, codes: 1, slots: 2, storageBatches: 1 });
    // Sorted addresses: 0x000...1, sender, contract
    const methods = plan.calls.map((call) => call.method);
    expect(methods.slice(0, 3)).toEqual(["anvil_setBalance", "anvil_setNonce", "anvil_setBalance"]);
    expect(methods).toEqual([
      "anvil_setBalance",
      "anvil_setNonce",
      "anvil_setBalance",
      "anvil_setNonce",
      "anvil_setBalance",
      "anvil_setNonce",
      "anvil_setCode",
      "anvil_setStorageAt",
      "anvil_setStorageAt"
    ]);
    const codeCall = plan.calls.find((call) => call.method === "anvil_setCode");
    expect(codeCall?.params).toEqual([CONTRACT, "0x6001600255"]);
    const storageCalls = plan.calls.filter((call) => call.method === "anvil_setStorageAt");
    expect(storageCalls[0]?.params[1]).toMatch(/^0x[0-9a-f]{64}$/);
    expect(storageCalls[0]?.params[2]).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("batches storage slots while keeping account calls sequential", async () => {
    const storage: Record<string, string> = {};
    for (let i = 0; i < 250; i += 1) storage[`0x${i.toString(16).padStart(64, "0")}`] = "0x1";
    const prestate = { [CONTRACT]: { code: "0x6001", balance: "0x0", nonce: 1, storage } };
    const calls: { method: string; params: readonly unknown[] }[] = [];
    const batches: unknown[][] = [];
    const rpc: LocalRpcLike = {
      async request(method, params = []) {
        calls.push({ method, params });
        return null;
      },
      async requestBatch(items) {
        batches.push([...items]);
        return items.map(() => null);
      }
    };
    const summary = await seedPrestate(rpc, prestate);
    expect(summary.slots).toBe(250);
    expect(summary.storageBatches).toBe(3);
    expect(calls.map((call) => call.method)).toEqual(["anvil_setBalance", "anvil_setNonce", "anvil_setCode"]);
    expect(batches.map((batch) => (batch as unknown[]).length)).toEqual([100, 100, 50]);
  });

  it("validates before any RPC is made", async () => {
    const request = vi.fn();
    const rpc: LocalRpcLike = { request };
    await expect(seedPrestate(rpc, { bad: { balance: "x" } })).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------- mocked offline replay

function sampleTx(): Transaction {
  return {
    blockHash: "0x362fa281b048c117531ae17d52d1ffc9974cc2d3562d5abeada7c834d3e4992d",
    blockNumber: 0x57108en,
    from: "0x18985631b3716f242b0296aca106c5bb679fdd89",
    gas: 40_683n,
    gasPrice: 7n,
    maxFeePerGas: 14n,
    maxPriorityFeePerGas: 0n,
    hash: GOOD_HASH,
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
}

function sampleReceipt(): TransactionReceipt {
  return {
    blockHash: "0x362fa281b048c117531ae17d52d1ffc9974cc2d3562d5abeada7c834d3e4992d",
    blockNumber: 0x57108en,
    contractAddress: null,
    cumulativeGasUsed: 86_234n,
    effectiveGasPrice: 7n,
    from: "0x18985631b3716f242b0296aca106c5bb679fdd89",
    gasUsed: 40_683n,
    logs: [
      {
        address: "0x171a3bdcd3b309007aac7d619c545c728ae601d5",
        topics: ["0x6ee8b20879ca214c3b91af26951c53c2131b86ff0dc1feabf6684281f4441b08"],
        data: "0xdeadbeef",
        blockNumber: 0x57108en,
        blockHash: "0x362fa281b048c117531ae17d52d1ffc9974cc2d3562d5abeada7c834d3e4992d",
        logIndex: 0,
        transactionHash: GOOD_HASH,
        transactionIndex: 1,
        removed: false
      }
    ],
    logsBloom: "0x",
    status: "success",
    to: "0x171a3bdcd3b309007aac7d619c545c728ae601d5",
    transactionHash: GOOD_HASH,
    transactionIndex: 1,
    type: "eip1559"
  } as unknown as TransactionReceipt;
}

function sampleEvm(): ReplayEvmSource {
  const tx = sampleTx();
  const receipt = sampleReceipt();
  return {
    async getTransaction() {
      return tx;
    },
    async getTransactionReceipt() {
      return receipt;
    },
    async getBlockByNumber() {
      return {
        number: 0x57108en,
        hash: tx.blockHash,
        timestamp: 0x6b158fd8n,
        miner: "0x986f60748a95eda01cf6f02bca7b268d1453b6c1",
        baseFeePerGas: 7n,
        gasLimit: 0xffffffffn
      } as unknown as import("viem").Block;
    },
    source() {
      return {
        component: "evm-rpc",
        endpoints: [{ id: "evm-rawip", host: "118.175.0.249:8545", transport: "http", fingerprint: "ep_test" }],
        recorded: false
      };
    }
  };
}

const LOW_BALANCE_PRESTATE = {
  ...SAMPLE_PRESTATE,
  [SENDER]: { balance: "0x1", nonce: 12181, code: "0x" }
};

function sampleTrace(prestate: unknown = SAMPLE_PRESTATE): ReplayTraceClientLike {
  return {
    async traceTransaction() {
      return {
        ok: true,
        data: prestate,
        cached: false,
        source: {
          component: "trace-tx",
          endpoints: [{ id: "trace-rawip", host: "118.175.0.249:26657", transport: "http", fingerprint: "ep_trace" }],
          recorded: false
        }
      };
    }
  };
}

function fakeNonForked(rpcState: { calls: { method: string; params: readonly unknown[] }[] }, opts: { localGasUsed?: bigint; nodeForkUrl?: string | null; minedTimestamp?: string; seededBalance?: bigint } = {}) {
  const client = (): LocalRpcLike => {
    const defaults: Record<string, unknown> = {
      eth_chainId: "0x190",
      anvil_nodeInfo: { forkConfig: { forkUrl: opts.nodeForkUrl ?? null } },
      eth_getBalance: `0x${(opts.seededBalance ?? 10n ** 18n).toString(16)}`,
      eth_sendTransaction: "0x" + "ab".repeat(32),
      evm_mine: "0x0",
      eth_getTransactionReceipt: {
        transactionHash: "0x" + "ab".repeat(32),
        blockNumber: "0x57108e",
        blockHash: "0xfa4e",
        status: "0x1",
        gasUsed: `0x${(opts.localGasUsed ?? 40_683n).toString(16)}`,
        effectiveGasPrice: "0x7",
        type: "0x2",
        contractAddress: null,
        logs: [{ address: "0x171a3bdcd3b309007aac7d619c545c728ae601d5", topics: ["0x6ee8b20879ca214c3b91af26951c53c2131b86ff0dc1feabf6684281f4441b08"], data: "0xdeadbeef", logIndex: "0x0" }]
      },
      eth_getBlockByNumber: {
        number: "0x57108e",
        hash: "0xfa4e",
        timestamp: opts.minedTimestamp ?? "0x6b158fd8",
        miner: "0x986f60748a95eda01cf6f02bca7b268d1453b6c1",
        baseFeePerGas: "0x7",
        gasLimit: "0xffffffff"
      }
    };
    let currentBalance = opts.seededBalance ?? 10n ** 18n;
    let currentNonce = 12181n;
    return {
      async request(method, params = []) {
        rpcState.calls.push({ method, params });
        if (method === "anvil_setBalance" && params[0] === SENDER) currentBalance = BigInt(String(params[1]));
        if (method === "anvil_setNonce" && params[0] === SENDER) currentNonce = BigInt(String(params[1]));
        if (method === "eth_getBalance") return `0x${currentBalance.toString(16)}`;
        if (method === "eth_getTransactionCount") return `0x${(params[0] === SENDER ? currentNonce : 0n).toString(16)}`;
        if (method === "eth_sendTransaction" && currentBalance < 40_683n * 14n) {
          throw new LocalRpcError("eth_sendTransaction", "insufficient funds for gas * price + value", -32000);
        }
        if (method in defaults) return defaults[method];
        if (method.startsWith("anvil_") || method.startsWith("evm_")) return null;
        throw new Error(`unexpected RPC ${method}`);
      },
      async requestBatch(items) {
        for (const item of items) rpcState.calls.push({ method: item.method, params: item.params ?? [] });
        return items.map(() => null);
      }
    };
  };
  const startAnvil = async (options: { port: number }, _start: unknown): Promise<AnvilProcess> => ({
    port: options.port,
    url: `http://127.0.0.1:${options.port}`,
    pid: 12345,
    args: buildNonForkedAnvilArgs({
      port: options.port,
      blockNumber: 0x57108d,
      timestamp: 0x6b158fd7,
      baseFeePerGas: 7n,
      gasLimit: 0xffffffffn
    }),
    tempDir: "/tmp/none",
    cacheDir: null,
    startedAt: Date.now(),
    readyMs: 3,
    version: "anvil/v1.7.1",
    stderr: () => "",
    exited: () => false,
    stop: async () => {}
  });
  return { client, startAnvil };
}

describe("replayOfflineTransaction with mocked non-forked Anvil", () => {
  it("matches the known-good tx offline and marks tier C / stateSource B:prestateTracer", async () => {
    const rpcState = { calls: [] as { method: string; params: readonly unknown[] }[] };
    const fake = fakeNonForked(rpcState);
    const result = await replayOfflineTransaction(GOOD_HASH, {
      evm: sampleEvm(),
      trace: sampleTrace(),
      findPort: async () => 46001,
      startAnvil: fake.startAnvil as never,
      createLocalClient: () => fake.client(),
      anvilVersion: "anvil/v1.7.1"
    });
    expect(result.comparison).toBe("MATCH");
    expect(result.tier).toBe("C");
    expect(result.mode).toBe("offline");
    expect(result.stateSource).toBe(OFFLINE_STATE_SOURCE);
    expect(result.evidence.stateSource).toBe("B:prestateTracer");
    expect(result.evidence.networking.forkUrlPassed).toBe(false);
    expect(result.evidence.networking.anvilNodeForkUrl).toBeNull();
    expect(result.anvil?.args).not.toContain("--fork-url");
    expect(result.seeded.accounts).toBe(3);
    expect(result.seeded.slots).toBe(2);
    expect(result.environment?.timestampSet).toBe(true);
    expect(result.environment?.envFieldsSet).toEqual(expect.arrayContaining(["coinbase", "baseFeePerGas", "gasLimit", "timestamp"]));
    expect(result.seeded.envFields).toEqual(expect.arrayContaining(["coinbase", "baseFeePerGas", "gasLimit", "timestamp", "blockNumber(genesis --number)", "impersonate"]));
    expect(result.anvil?.stopped).toBe(true);
    // The exact original tx fields were sent: nonce 12182 (0x2f96), EIP-1559 fees.
    const send = rpcState.calls.find((call) => call.method === "eth_sendTransaction");
    const sent = send?.params[0] as Record<string, unknown>;
    expect(sent["nonce"]).toBe("0x2f96");
    expect(sent["maxFeePerGas"]).toBe("0xe");
    expect(sent["maxPriorityFeePerGas"]).toBe("0x0");
    expect(sent["type"]).toBe("0x2");
    expect(sent["gas"]).toBe("0x9eeb");
  });

  it("returns NOT_COMPARABLE with fork-failed when Anvil reports a fork URL", async () => {
    const rpcState = { calls: [] as { method: string; params: readonly unknown[] }[] };
    const fake = fakeNonForked(rpcState, { nodeForkUrl: "http://118.175.0.249:8545" });
    const result = await replayOfflineTransaction(GOOD_HASH, {
      evm: sampleEvm(),
      trace: sampleTrace(),
      findPort: async () => 46002,
      startAnvil: fake.startAnvil as never,
      createLocalClient: () => fake.client()
    });
    expect(result.comparison).toBe("NOT_COMPARABLE");
    expect(result.reasons[0]?.code).toBe("fork-failed");
    expect(result.evidence.networking.anvilNodeForkUrl).toBe("http://118.175.0.249:8545");
  });

  it("does not top up an insufficient seeded balance and records the real finding", async () => {
    const rpcState = { calls: [] as { method: string; params: readonly unknown[] }[] };
    const fake = fakeNonForked(rpcState, { seededBalance: 1n });
    const result = await replayOfflineTransaction(GOOD_HASH, {
      evm: sampleEvm(),
      trace: sampleTrace(LOW_BALANCE_PRESTATE),
      findPort: async () => 46003,
      startAnvil: fake.startAnvil as never,
      createLocalClient: () => fake.client()
    });
    expect(result.comparison).toBe("NOT_COMPARABLE");
    expect(result.reasons.some((reason) => reason.code === "insufficient-prestate-balance")).toBe(true);
    expect(rpcState.calls.some((call) => call.method === "anvil_setBalance" && call.params[0] === sampleTx().from && call.params[1] !== "0x1")).toBe(false);
  });

  it("records a fee headroom top-up explicitly when opted in", async () => {
    const rpcState = { calls: [] as { method: string; params: readonly unknown[] }[] };
    const fake = fakeNonForked(rpcState, { seededBalance: 1n });
    const result = await replayOfflineTransaction(GOOD_HASH, {
      evm: sampleEvm(),
      trace: sampleTrace(LOW_BALANCE_PRESTATE),
      findPort: async () => 46004,
      startAnvil: fake.startAnvil as never,
      createLocalClient: () => fake.client(),
      allowFeeHeadroomTopUp: true
    });
    expect(result.comparison).toBe("MATCH");
    expect(result.environment?.balanceToppedUp).toBe(true);
    expect(result.divergenceSources.some((reason) => reason.code === "balance-topped-up")).toBe(true);
  });

  it("returns NOT_COMPARABLE when prestateTracer is unavailable", async () => {
    const trace: ReplayTraceClientLike = {
      async traceTransaction() {
        return { ok: false, error: { kind: "unavailable", message: "ABCI code 18" } };
      }
    };
    const result = await replayOfflineTransaction(GOOD_HASH, { evm: sampleEvm(), trace });
    expect(result.comparison).toBe("NOT_COMPARABLE");
    expect(result.reasons[0]?.code).toBe("prestate-unavailable");
    expect(result.evidence.tier).toBe("C");
  });

  it("returns NOT_COMPARABLE when prestateTracer output is malformed", async () => {
    const result = await replayOfflineTransaction(GOOD_HASH, { evm: sampleEvm(), trace: sampleTrace({ bad: { balance: "not-hex" } }) });
    expect(result.comparison).toBe("NOT_COMPARABLE");
    expect(result.reasons[0]?.code).toBe("prestate-invalid");
    expect(result.seeded.accounts).toBe(0);
  });

  it("reports DIVERGENT with timestamp-adjusted when the mined timestamp differs", async () => {
    const rpcState = { calls: [] as { method: string; params: readonly unknown[] }[] };
    const fake = fakeNonForked(rpcState, { minedTimestamp: "0x6b158fd9" });
    const result = await replayOfflineTransaction(GOOD_HASH, {
      evm: sampleEvm(),
      trace: sampleTrace(),
      findPort: async () => 46005,
      startAnvil: fake.startAnvil as never,
      createLocalClient: () => fake.client()
    });
    expect(result.comparison).toBe("MATCH");
    expect(result.reasons.some((reason) => reason.code === "timestamp-adjusted")).toBe(true);
    expect(result.divergenceSources.some((reason) => reason.code === "timestamp-adjusted")).toBe(true);
  });
});
