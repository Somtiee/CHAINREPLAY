/**
 * EVM JSON-RPC client for ME testnet.
 *
 * viem owns the chain definition, request formatting and result parsing. The
 * transport is a viem `custom` provider routed through the EndpointPool, so
 * every request is allowlisted, throttled, failover-aware and cached. Chain ID
 * 400 is checked once, lazily, before the first read.
 */

import {
  BlockNotFoundError,
  createPublicClient,
  custom,
  defineChain,
  TransactionNotFoundError,
  TransactionReceiptNotFoundError,
  type Address,
  type Block,
  type Chain,
  type Hash,
  type Hex,
  type Log,
  type PublicClient,
  type Transaction,
  type TransactionReceipt
} from "viem";
import { DiskCache, rpcCacheKey, type CacheProvenance } from "./cache.js";
import { ME_EVM_CHAIN_ID, endpointProvenance } from "./config.js";
import { EndpointPool, poolFailureToError } from "./endpoint-pool.js";
import {
  CallRevertedError,
  ChainIdMismatchError,
  JsonRpcFailure,
  LegacyChain100ReceiptError,
  MeAdapterError,
  extractRpcError,
  isLegacyReceiptError
} from "./errors.js";
import { assertReadOnlyMethod } from "./rpc-allowlist.js";
import {
  LOGS_MAX_BLOCK_SPAN,
  LOGS_MAX_RESULTS,
  assertBlockRange,
  assertSafeBlockNumber,
  normalizeAddress,
  normalizeEthHash,
  planLogChunks
} from "./validation.js";
import type { SourceProvenance } from "./types.js";

/** Custom ME chain: chain ID 400, MEC with 18 EVM decimals. */
export const meTestnet: Chain = defineChain({
  id: ME_EVM_CHAIN_ID,
  name: "MetaEarth Testnet",
  nativeCurrency: { name: "MEC", symbol: "MEC", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://beta-hub-8545.explorer-testnet.me"] }
  },
  blockExplorers: {
    default: { name: "ME Explorer", url: "https://www.explorer-testnet.me" }
  },
  testnet: true
});

export interface JsonRpcRawResponse {
  readonly jsonrpc?: string;
  readonly id?: number | string | null;
  readonly result?: unknown;
  readonly error?: { readonly code?: number; readonly message?: string; readonly data?: unknown };
}

export interface EvmChannel {
  request(method: string, params: readonly unknown[]): Promise<unknown>;
  describe(): SourceProvenance;
}

export interface PoolEvmChannelOptions {
  readonly pool: EndpointPool;
  readonly cache?: DiskCache;
  readonly chainId?: number;
  readonly logger?: (message: string) => void;
}

const NEVER_CACHE_METHODS = new Set([
  "eth_chainId",
  "net_version",
  "web3_clientVersion",
  "rpc_modules",
  "eth_syncing",
  "eth_blockNumber",
  "eth_gasPrice",
  "eth_maxPriorityFeePerGas",
  "eth_feeHistory",
  "eth_estimateGas"
]);

/** Decide whether a read is immutable enough to cache (finality + explicit block). */
export function isCacheableRpcCall(method: string, params: readonly unknown[]): boolean {
  if (NEVER_CACHE_METHODS.has(method)) return false;
  switch (method) {
    case "eth_getTransactionByHash":
    case "eth_getTransactionReceipt":
    case "eth_getBlockByHash":
      return true;
    case "eth_getBlockByNumber":
      return typeof params[0] === "string" && /^0x[0-9a-f]+$/i.test(params[0]);
    case "eth_getCode":
    case "eth_getBalance":
    case "eth_getTransactionCount":
    case "eth_getStorageAt":
    case "eth_call":
      return typeof params[1] === "string" && /^0x[0-9a-f]+$/i.test(params[1]);
    case "eth_getLogs": {
      const filter = params[0];
      if (filter === null || typeof filter !== "object") return false;
      const record = filter as Record<string, unknown>;
      const blockHash = record["blockHash"];
      if (typeof blockHash === "string") return /^0x[0-9a-f]{64}$/i.test(blockHash);
      const from = record["fromBlock"];
      const to = record["toBlock"];
      return (
        typeof from === "string" &&
        typeof to === "string" &&
        /^0x[0-9a-f]+$/i.test(from) &&
        /^0x[0-9a-f]+$/i.test(to)
      );
    }
    default:
      return false;
  }
}

/** Live EVM channel routed through the endpoint pool, with an optional disk cache. */
export class PoolEvmChannel implements EvmChannel {
  private readonly pool: EndpointPool;
  private readonly cache: DiskCache | undefined;
  private readonly chainId: number;
  private readonly logger: ((message: string) => void) | undefined;
  private rpcId = 0;

  constructor(options: PoolEvmChannelOptions) {
    this.pool = options.pool;
    this.cache = options.cache;
    this.chainId = options.chainId ?? ME_EVM_CHAIN_ID;
    this.logger = options.logger;
  }

  describe(): SourceProvenance {
    return {
      component: "evm-rpc",
      endpoints: this.pool.endpointFor("evm").map((spec) => endpointProvenance(spec)),
      recorded: false
    };
  }

  async request(method: string, params: readonly unknown[]): Promise<unknown> {
    assertReadOnlyMethod(method);
    const cacheKey = isCacheableRpcCall(method, params) ? rpcCacheKey(this.chainId, method, params) : null;
    if (cacheKey !== null && this.cache !== undefined) {
      const hit = this.cache.get(cacheKey);
      if (hit !== null) {
        this.logger?.(`cache hit ${method}`);
        return hit.data;
      }
    }

    const body = JSON.stringify({ jsonrpc: "2.0", id: ++this.rpcId, method, params });
    const result = await this.pool.request("evm", "/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body
    });
    if (!result.ok) throw poolFailureToError(result.error);

    let parsed: JsonRpcRawResponse;
    try {
      parsed = JSON.parse(result.body) as JsonRpcRawResponse;
    } catch (error) {
      throw new MeAdapterError("RPC_ERROR", `${method} returned non-JSON`, {
        cause: error,
        details: { httpStatus: result.status }
      });
    }
    if (parsed.error !== undefined) {
      const code = typeof parsed.error.code === "number" ? parsed.error.code : -32000;
      const message = typeof parsed.error.message === "string" ? parsed.error.message : "unknown RPC error";
      throw new JsonRpcFailure(method, code, message, parsed.error.data);
    }
    if (!("result" in parsed)) {
      throw new MeAdapterError("RPC_ERROR", `${method} response has no result`);
    }

    if (cacheKey !== null && this.cache !== undefined && parsed.result !== null) {
      const provenance: CacheProvenance = {
        source: "live",
        component: "evm-rpc",
        endpoint: `${result.source.transport}://${result.source.host}`,
        endpointHost: result.source.host,
        endpointTransport: result.source.transport,
        endpointFingerprint: result.source.fingerprint,
        method,
        params,
        recordedAt: new Date().toISOString()
      };
      const written = this.cache.set(cacheKey, parsed.result, provenance);
      if (!written.ok) this.logger?.(`cache write skipped: ${written.reason}`);
    }
    return parsed.result;
  }
}

export interface EvmLogFilter {
  readonly address?: string | readonly string[];
  readonly fromBlock: number;
  readonly toBlock: number;
}

export interface EvmCallRequest {
  readonly from?: string | undefined;
  readonly to: string;
  readonly data?: string | undefined;
  readonly value?: bigint | undefined;
  readonly gas?: bigint | undefined;
  readonly gasPrice?: bigint | undefined;
}

export interface EvmRpcClientOptions {
  readonly channel: EvmChannel;
  readonly cache?: DiskCache;
  readonly expectedChainId?: number;
  readonly logsMaxSpan?: number;
  readonly logsMaxResults?: number;
  readonly maxLogScanBlocks?: number;
}

/** Typed, read-only account of ME EVM state. */
export class EvmRpcClient {
  private readonly channel: EvmChannel;
  private readonly client: PublicClient;
  private readonly expectedChainId: number;
  private readonly logsMaxSpan: number;
  private readonly logsMaxResults: number;
  private readonly maxLogScanBlocks: number;
  private chainCheck: Promise<void> | null = null;

  constructor(options: EvmRpcClientOptions) {
    this.channel = options.channel;
    this.expectedChainId = options.expectedChainId ?? ME_EVM_CHAIN_ID;
    this.logsMaxSpan = options.logsMaxSpan ?? LOGS_MAX_BLOCK_SPAN;
    this.logsMaxResults = options.logsMaxResults ?? LOGS_MAX_RESULTS;
    this.maxLogScanBlocks = options.maxLogScanBlocks ?? 1_000_000;
    const channel = this.channel;
    const transport = custom(
      {
        async request(args: { method: string; params?: unknown }): Promise<unknown> {
          const params: readonly unknown[] = Array.isArray(args.params) ? args.params : [];
          return channel.request(args.method, params);
        }
      },
      { retryCount: 0 }
    );
    this.client = createPublicClient({ chain: meTestnet, transport }) as PublicClient;
  }

  source(): SourceProvenance {
    return this.channel.describe();
  }

  /** Verify the upstream chain ID once, lazily, before the first read. */
  ensureChainId(): Promise<void> {
    if (this.chainCheck === null) {
      this.chainCheck = (async () => {
        let actual: unknown;
        try {
          actual = await this.channel.request("eth_chainId", []);
        } catch (error) {
          this.chainCheck = null;
          throw error;
        }
        const id = typeof actual === "string" ? Number(BigInt(actual)) : Number(actual);
        if (!Number.isSafeInteger(id) || id !== this.expectedChainId) {
          throw new ChainIdMismatchError(this.expectedChainId, Number.isSafeInteger(id) ? id : -1);
        }
      })();
    }
    return this.chainCheck;
  }

  async getChainId(): Promise<number> {
    await this.ensureChainId();
    return this.expectedChainId;
  }

  async rpcModules(): Promise<Record<string, string>> {
    await this.ensureChainId();
    const result = await this.channel.request("rpc_modules", []);
    if (result === null || typeof result !== "object") {
      throw new MeAdapterError("RPC_ERROR", "rpc_modules returned an unexpected shape");
    }
    const modules: Record<string, string> = {};
    for (const [key, value] of Object.entries(result as Record<string, unknown>)) {
      if (typeof value === "string") modules[key] = value;
    }
    return modules;
  }

  /** Latest block number (eth_blockNumber). Read-only; used to pin archive reads such as eth_getCode. */
  async getBlockNumber(): Promise<number> {
    await this.ensureChainId();
    const result = await this.channel.request("eth_blockNumber", []);
    if (typeof result !== "string" || !/^0x[0-9a-f]+$/i.test(result)) {
      throw new MeAdapterError("RPC_ERROR", "eth_blockNumber returned an unexpected value");
    }
    const value = Number(BigInt(result));
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new MeAdapterError("RPC_ERROR", "eth_blockNumber is out of range");
    }
    return value;
  }

  async getTransaction(hashInput: string): Promise<Transaction | null> {
    await this.ensureChainId();
    const hash = normalizeEthHash(hashInput) as Hash;
    try {
      return await this.client.getTransaction({ hash });
    } catch (error) {
      if (error instanceof TransactionNotFoundError) return null;
      throw mapViemError("eth_getTransactionByHash", error);
    }
  }

  /**
   * Receipt fetch with the ME legacy chain-100 bug surfaced as a typed error.
   * Returns null only when the node reports no receipt for a non-legacy reason.
   */
  async getTransactionReceipt(hashInput: string): Promise<TransactionReceipt | null> {
    await this.ensureChainId();
    const hash = normalizeEthHash(hashInput) as Hash;
    try {
      return await this.client.getTransactionReceipt({ hash });
    } catch (error) {
      if (error instanceof TransactionReceiptNotFoundError) return null;
      if (isLegacyReceiptError(error)) {
        const rpc = extractRpcError(error);
        throw new LegacyChain100ReceiptError(hashInput, rpc?.code ?? -32000, rpc?.message ?? "invalid chain id for signer");
      }
      throw mapViemError("eth_getTransactionReceipt", error);
    }
  }

  async getBlockByNumber(blockNumber: number): Promise<Block | null> {
    await this.ensureChainId();
    const number = assertSafeBlockNumber(blockNumber);
    try {
      return await this.client.getBlock({ blockNumber: BigInt(number), includeTransactions: false });
    } catch (error) {
      if (error instanceof BlockNotFoundError) return null;
      throw mapViemError("eth_getBlockByNumber", error);
    }
  }

  async getBlockByHash(blockHashInput: string): Promise<Block | null> {
    await this.ensureChainId();
    const blockHash = normalizeEthHash(blockHashInput) as Hash;
    try {
      return await this.client.getBlock({ blockHash, includeTransactions: false });
    } catch (error) {
      if (error instanceof BlockNotFoundError) return null;
      throw mapViemError("eth_getBlockByHash", error);
    }
  }

  /**
   * Chunked `eth_getLogs`: every request stays within 10,000 blocks and 10,000
   * results. A chunk rejected for too many results is bisected recursively.
   */
  async getLogs(filter: EvmLogFilter): Promise<Log[]> {
    // Validate bounds and inputs before any network access.
    assertBlockRange(filter, { maxSpan: this.maxLogScanBlocks, maxRange: this.maxLogScanBlocks });
    const address = normalizeLogAddress(filter.address);
    await this.ensureChainId();
    const logs: Log[] = [];
    for (const chunk of planLogChunks(filter.fromBlock, filter.toBlock, this.logsMaxSpan)) {
      await this.fetchLogsChunk(chunk.fromBlock, chunk.toBlock, address, logs);
    }
    return logs;
  }

  private async fetchLogsChunk(fromBlock: number, toBlock: number, address: Address | Address[] | undefined, out: Log[]): Promise<void> {
    try {
      const logs = await this.client.getLogs({
        ...(address === undefined ? {} : { address }),
        fromBlock: BigInt(fromBlock),
        toBlock: BigInt(toBlock)
      });
      if (logs.length > this.logsMaxResults) {
        if (fromBlock === toBlock) {
          throw new MeAdapterError(
            "RPC_ERROR",
            `eth_getLogs returned ${logs.length} logs for block ${fromBlock}; the upstream limit is ${this.logsMaxResults}`
          );
        }
        const middle = fromBlock + Math.floor((toBlock - fromBlock) / 2);
        await this.fetchLogsChunk(fromBlock, middle, address, out);
        await this.fetchLogsChunk(middle + 1, toBlock, address, out);
        return;
      }
      out.push(...logs);
    } catch (error) {
      if (isLogLimitError(error) && fromBlock < toBlock) {
        const middle = fromBlock + Math.floor((toBlock - fromBlock) / 2);
        await this.fetchLogsChunk(fromBlock, middle, address, out);
        await this.fetchLogsChunk(middle + 1, toBlock, address, out);
        return;
      }
      if (isLogLimitError(error)) {
        throw new MeAdapterError("RPC_ERROR", `Block ${fromBlock} alone exceeds the 10,000-log result limit`, { cause: error });
      }
      throw mapViemError("eth_getLogs", error);
    }
  }

  /** Historical `eth_call`. State overrides are deliberately unsupported. */
  async call(request: EvmCallRequest, blockNumber: number): Promise<Hex> {
    await this.ensureChainId();
    const block = assertSafeBlockNumber(blockNumber);
    try {
      const result = await this.client.call({
        ...(request.from === undefined ? {} : { account: normalizeAddress(request.from) as Address }),
        to: normalizeAddress(request.to) as Address,
        ...(request.data === undefined ? {} : { data: request.data as Hex }),
        ...(request.value === undefined ? {} : { value: request.value }),
        ...(request.gas === undefined ? {} : { gas: request.gas }),
        ...(request.gasPrice === undefined ? {} : { gasPrice: request.gasPrice }),
        blockNumber: BigInt(block)
      });
      const callResult = result.data;
      if (typeof callResult !== "string") {
        throw new MeAdapterError("RPC_ERROR", `eth_call at block ${block} returned no data`);
      }
      return callResult;
    } catch (error) {
      const revertData = extractRevertData(error);
      if (revertData !== undefined) {
        throw new CallRevertedError(`eth_call reverted at block ${block}`, revertData);
      }
      throw mapViemError("eth_call", error);
    }
  }

  async getCode(addressInput: string, blockNumber: number): Promise<Hex> {
    await this.ensureChainId();
    const address = normalizeAddress(addressInput) as Address;
    const block = assertSafeBlockNumber(blockNumber);
    try {
      const code = await this.client.getCode({ address, blockNumber: BigInt(block) });
      if (typeof code !== "string") throw new MeAdapterError("RPC_ERROR", "eth_getCode returned no code");
      return code;
    } catch (error) {
      throw mapViemError("eth_getCode", error);
    }
  }

  async getStorageAt(addressInput: string, slot: Hex, blockNumber: number): Promise<Hex> {
    await this.ensureChainId();
    const address = normalizeAddress(addressInput) as Address;
    const block = assertSafeBlockNumber(blockNumber);
    if (!/^0x[0-9a-fA-F]{1,64}$/.test(slot)) {
      throw new MeAdapterError("INVALID_INPUT", "Storage slot must be a 0x-prefixed hex value (max 32 bytes)");
    }
    try {
      const value = await this.client.getStorageAt({ address, slot, blockNumber: BigInt(block) });
      if (typeof value !== "string") throw new MeAdapterError("RPC_ERROR", "eth_getStorageAt returned no value");
      return value;
    } catch (error) {
      throw mapViemError("eth_getStorageAt", error);
    }
  }

  async getBalance(addressInput: string, blockNumber: number): Promise<bigint> {
    await this.ensureChainId();
    const address = normalizeAddress(addressInput) as Address;
    const block = assertSafeBlockNumber(blockNumber);
    try {
      return await this.client.getBalance({ address, blockNumber: BigInt(block) });
    } catch (error) {
      throw mapViemError("eth_getBalance", error);
    }
  }

  async getTransactionCount(addressInput: string, blockNumber: number): Promise<number> {
    await this.ensureChainId();
    const address = normalizeAddress(addressInput) as Address;
    const block = assertSafeBlockNumber(blockNumber);
    try {
      return await this.client.getTransactionCount({ address, blockNumber: BigInt(block) });
    } catch (error) {
      throw mapViemError("eth_getTransactionCount", error);
    }
  }
}

function normalizeLogAddress(input: EvmLogFilter["address"]): Address | Address[] | undefined {
  if (input === undefined) return undefined;
  if (typeof input === "string") return normalizeAddress(input) as Address;
  const list = [...input];
  if (list.length === 0 || list.length > 100) {
    throw new MeAdapterError("INVALID_INPUT", "eth_getLogs address filter must contain 1-100 addresses");
  }
  return list.map((item) => normalizeAddress(item) as Address);
}

export function mapViemError(method: string, error: unknown): MeAdapterError {
  if (error instanceof MeAdapterError) return error;
  const rpc = extractRpcError(error);
  if (rpc !== null) return new JsonRpcFailure(method, rpc.code, rpc.message, rpc.data);
  return new MeAdapterError("RPC_ERROR", `${method} failed: ${error instanceof Error ? error.message : String(error)}`, {
    cause: error
  });
}

export function extractRevertData(error: unknown): Hex | undefined {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current !== null && current !== undefined && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const record = current as Record<string, unknown>;
    const data = record["data"] ?? record["rpcData"];
    if (typeof data === "string" && /^0x[0-9a-fA-F]*$/.test(data) && data.length > 2) {
      return data.toLowerCase() as Hex;
    }
    current = record["cause"];
  }
  return undefined;
}

function isLogLimitError(error: unknown): boolean {
  const rpc = extractRpcError(error);
  const text = rpc?.message ?? (error instanceof Error ? error.message : String(error));
  return /more than 10000|too many results|maximum \[from, to\]/i.test(text);
}
