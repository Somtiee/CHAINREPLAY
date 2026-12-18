/**
 * Fork replay (tier C): re-execute a historical ME transaction on a local
 * Anvil fork and compare the local receipt with the on-chain tier-A receipt.
 *
 * Nothing is ever sent to ME: the only state-changing calls go to the local
 * Anvil on 127.0.0.1 via the loopback-guarded client. The on-chain transaction
 * and receipt are read-only tier-A data (injectable, so tests use fixtures).
 *
 * Known gaps from the Phase 01 probe are fixed here:
 * - the original block timestamp (and coinbase/base fee) is set on the local
 *   block environment, recorded in `environment`;
 * - the sender balance is only topped up when actually short, and any top-up
 *   is reported as a `balance-topped-up` divergence source.
 * Any environment value that still differs from the original block is reported
 * as a divergence source too. `MATCH` / `DIVERGENT` reflects status, exact
 * gasUsed and logs only.
 */

import type { Transaction, TransactionReceipt } from "viem";
import {
  endpointFingerprint,
  normalizeEthHash,
  LegacyChain100ReceiptError
} from "../me-adapter/index.js";
import {
  readAnvilVersion,
  startAnvilFork,
  DEFAULT_REPLAY_TIMEOUT_MS,
  type AnvilProcess,
  type AnvilProcessOptions,
  type StartAnvilOptions
} from "./anvil.js";
import { compareReceipts, parseLocalReceipt } from "./comparison.js";
import { LocalRpcError, ReplayError, ReplayTimeoutError } from "./errors.js";
import { fromHexBigInt, fromHexNumber, LocalRpcClient, toHexQuantity } from "./rpc.js";
import type {
  AnvilMetadata,
  BlockEnvironmentReport,
  ChainBlockReference,
  ChainTxReference,
  DivergenceReason,
  LocalReceiptView,
  ReplayEvidence,
  ReplayEvmSource,
  ReplayResult
} from "./types.js";

export const DEFAULT_MAX_CONCURRENT_REPLAYS = 2;

/** Small FIFO counting semaphore; no polling, no unbounded retries. */
export class ReplaySemaphore {
  private active = 0;
  private readonly waiters: (() => void)[] = [];

  constructor(private readonly maxConcurrency: number) {
    if (!Number.isSafeInteger(maxConcurrency) || maxConcurrency < 1) {
      throw new ReplayError("INVALID_INPUT", "maxConcurrency must be a positive integer");
    }
  }

  get inFlight(): number {
    return this.active;
  }

  async acquire(): Promise<() => void> {
    if (this.active < this.maxConcurrency) {
      this.active += 1;
      return () => this.release();
    }
    await new Promise<void>((resolveWait) => {
      this.waiters.push(resolveWait);
    });
    return () => this.release();
  }

  private release(): void {
    const next = this.waiters.shift();
    if (next !== undefined) {
      next();
      return;
    }
    this.active = Math.max(0, this.active - 1);
  }

  /** Current max concurrency (immutable per instance). */
  get limit(): number {
    return this.maxConcurrency;
  }
}

function envMaxConcurrency(): number {
  const raw = process.env["CHAINREPLAY_FORK_MAX_CONCURRENCY"];
  if (raw === undefined || raw.trim() === "") return DEFAULT_MAX_CONCURRENT_REPLAYS;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 8 ? parsed : DEFAULT_MAX_CONCURRENT_REPLAYS;
}

export const defaultReplaySemaphore = new ReplaySemaphore(envMaxConcurrency());

export interface LocalRpcLike {
  request(method: string, params?: readonly unknown[]): Promise<unknown>;
  requestBatch?(calls: readonly { readonly method: string; readonly params?: readonly unknown[] }[], batchSize?: number): Promise<unknown[]>;
  close?(): void;
}

export interface ForkReplayOptions {
  /** Tier-A read-only source (normally the me-adapter EvmRpcClient). */
  readonly evm: ReplayEvmSource;
  /** Fork upstream URL. Defaults to the first live EVM endpoint of `evm`. */
  readonly forkRpcUrl?: string;
  /** Anvil binary override (default: ANVIL_BIN, Foundry user install, PATH). */
  readonly anvilBin?: string;
  /** Wall-clock limit per replay, default 60,000 ms. */
  readonly timeoutMs?: number;
  /** How long to wait for Anvil readiness, default 25,000 ms. */
  readonly readyTimeoutMs?: number;
  /** Optional cache directory passed to `anvil --cache-path`. */
  readonly cacheDir?: string | null;
  /** Structured progress logs (never secrets). */
  readonly logs?: (message: string) => void;
  /** Concurrency limiter shared across calls; default process-wide limit 2. */
  readonly semaphore?: ReplaySemaphore;
  /** Optional fork block/chain guard; default expects ME chain 400. */
  readonly expectedChainId?: number;
  /**
   * When true, capture a callTracer frame of the locally replayed transaction
   * from the loopback Anvil (`debug_traceTransaction`) and return it as
   * `localTrace` (tier C). Best effort: a failed trace never fails the replay.
   */
  readonly captureLocalTrace?: boolean;
  // ---- test seams (not used in production callers) ----
  readonly findPort?: () => Promise<number>;
  readonly startAnvil?: (options: AnvilProcessOptions, startOptions: StartAnvilOptions) => Promise<AnvilProcess>;
  readonly createLocalClient?: (url: string, timeoutMs: number) => LocalRpcLike;
  readonly fetchImpl?: typeof fetch;
  readonly anvilVersion?: string | null;
}

function nowMs(): number {
  return Date.now();
}

function isoNow(): string {
  return new Date().toISOString();
}

function baseResult(
  txHash: string,
  chainSource: ReturnType<ReplayEvmSource["source"]> | null,
  startedAt: number,
  reasons: DivergenceReason[],
  extra: Partial<ReplayResult> = {}
): ReplayResult {
  const recorded = chainSource?.recorded === true;
  const evidence: ReplayEvidence = {
    tier: "C",
    mode: "fork",
    txHash,
    blockNumber: extra.chainTx?.block?.number ?? (extra.chainTx?.tx.blockNumber !== null && extra.chainTx?.tx.blockNumber !== undefined ? Number(extra.chainTx.tx.blockNumber) : null),
    blockHash: extra.chainTx?.block?.hash ?? extra.chainTx?.tx.blockHash ?? null,
    comparedAt: isoNow(),
    recorded,
    label: recorded ? "RECORDED" : null,
    chainSource,
    forkRpc: extra.anvil === undefined || extra.anvil === null ? null : { host: extra.anvil.forkRpcHost, fingerprint: extra.anvil.forkRpcFingerprint },
    anvil: extra.anvil ?? null,
    notes: ["Tier C: local Anvil reproduction on forked state; never presented as tier A."]
  };
  return {
    mode: "fork",
    tier: "C",
    txHash,
    comparison: "NOT_COMPARABLE",
    reasons,
    divergenceSources: [],
    chainTx: null,
    localReceipt: null,
    anvil: null,
    environment: null,
    elapsedMs: nowMs() - startedAt,
    ...extra,
    evidence
  };
}

function resolveForkRpc(
  options: ForkReplayOptions
): { url: string; host: string; fingerprint: string } | null {
  if (options.forkRpcUrl !== undefined && options.forkRpcUrl.trim() !== "") {
    const raw = options.forkRpcUrl.trim();
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return null;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const url = `${parsed.protocol}//${parsed.host}`;
    return { url, host: parsed.host.toLowerCase(), fingerprint: endpointFingerprint(url) };
  }
  const source = options.evm.source();
  // Prefer the plain-HTTP raw-IP endpoint: the HTTPS proxy returned 403 under
  // load during the audit and Phase 01's Anvil fork was proven against raw-IP.
  const live = source.endpoints.filter((endpoint) => endpoint.transport !== "recorded");
  const ordered = [...live.filter((endpoint) => endpoint.transport === "http"), ...live.filter((endpoint) => endpoint.transport !== "http")];
  for (const endpoint of ordered) {
    const url = `${endpoint.transport}://${endpoint.host}`;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      return { url: `${parsed.protocol}//${parsed.host}`, host: parsed.host.toLowerCase(), fingerprint: endpoint.fingerprint };
    } catch {
      continue;
    }
  }
  return null;
}

function isSupportedType(tx: Transaction): boolean {
  return tx.type === "legacy" || tx.type === "eip2930" || tx.type === "eip1559";
}

/** Build the `eth_sendTransaction` object preserving the original tx fields. */
export function buildLocalSendObject(tx: Transaction): Record<string, unknown> {
  const object: Record<string, unknown> = {
    from: tx.from,
    nonce: toHexQuantity(tx.nonce),
    gas: toHexQuantity(tx.gas),
    value: toHexQuantity(tx.value),
    input: tx.input
  };
  if (tx.to !== null) object["to"] = tx.to;
  if (tx.type === "legacy") {
    object["type"] = "0x0";
    object["gasPrice"] = toHexQuantity(tx.gasPrice);
  } else if (tx.type === "eip2930") {
    object["type"] = "0x1";
    object["gasPrice"] = toHexQuantity(tx.gasPrice);
    object["accessList"] = serializeAccessList(tx.accessList);
  } else if (tx.type === "eip1559") {
    object["type"] = "0x2";
    object["maxFeePerGas"] = toHexQuantity(tx.maxFeePerGas);
    object["maxPriorityFeePerGas"] = toHexQuantity(tx.maxPriorityFeePerGas);
    object["accessList"] = serializeAccessList(tx.accessList);
  } else {
    throw new ReplayError("INVALID_INPUT", `Unsupported transaction type: ${String(tx.type)}`);
  }
  return object;
}

function serializeAccessList(accessList: readonly { address: string; storageKeys: readonly string[] }[] | undefined): unknown[] {
  if (accessList === undefined) return [];
  return accessList.map((entry) => ({ address: entry.address, storageKeys: [...entry.storageKeys] }));
}

function requiredGasFunds(tx: Transaction): bigint {
  if (tx.type === "eip1559") {
    const maxFee = tx.maxFeePerGas;
    return tx.gas * maxFee + tx.value;
  }
  const gasPrice = "gasPrice" in tx && tx.gasPrice !== undefined ? tx.gasPrice : ("maxFeePerGas" in tx && tx.maxFeePerGas !== undefined ? tx.maxFeePerGas : 0n);
  return tx.gas * gasPrice + tx.value;
}

function toBigIntField(value: unknown): bigint | null {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^0x[0-9a-f]+$/i.test(value)) return BigInt(value);
  return null;
}

function blockReference(raw: unknown): ChainBlockReference | null {
  if (raw === null || typeof raw !== "object") return null;
  const block = raw as Record<string, unknown>;
  const number = toBigIntField(block["number"]);
  const timestamp = toBigIntField(block["timestamp"]);
  if (number === null || timestamp === null) return null;
  const miner = block["miner"];
  const baseFee = block["baseFeePerGas"];
  return {
    number: Number(number),
    hash: typeof block["hash"] === "string" ? block["hash"].toLowerCase() : null,
    timestamp,
    miner: typeof miner === "string" ? miner.toLowerCase() : null,
    baseFeePerGas: baseFee === null || baseFee === undefined ? null : toBigIntField(baseFee)
  };
}

function localBlockEnv(raw: unknown): { timestamp: bigint | null; miner: string | null; baseFee: bigint | null } {
  const ref = blockReference(raw);
  if (ref === null) return { timestamp: null, miner: null, baseFee: null };
  return { timestamp: ref.timestamp, miner: ref.miner, baseFee: ref.baseFeePerGas };
}

function bridgeReplayError(hash: string, startedAt: number, chainSource: ReturnType<ReplayEvmSource["source"]> | null, error: unknown, anvil: AnvilMetadata | null): ReplayResult {
  // Errors are classified as NOT_COMPARABLE; a timeout or fork failure never
  // becomes a MATCH.
  let code: DivergenceReason["code"] = "replay-error";
  let message = error instanceof Error ? error.message : String(error);
  if (error instanceof ReplayTimeoutError) {
    code = "anvil-timeout";
  } else if (error instanceof ReplayError && error.code === "ANVIL_TIMEOUT") {
    code = "anvil-timeout";
  } else if (error instanceof ReplayError && (error.code === "ANVIL_START" || error.code === "NO_PORT" || error.code === "NO_ANVIL")) {
    code = "fork-failed";
  } else if (error instanceof LocalRpcError) {
    message = `${error.message}`;
  }
  const reason: DivergenceReason = { code, kind: "not-comparable", message };
  return baseResult(hash, chainSource, startedAt, [reason], anvil === null ? {} : { anvil });
}

async function executeReplay(
  hash: string,
  options: ForkReplayOptions,
  startedAt: number,
  state: { anvil: AnvilProcess | null }
): Promise<ReplayResult> {
  const expectedChainId = options.expectedChainId ?? 400;

  // 1. Tier-A on-chain reference (read-only).
  let tx: Transaction | null;
  try {
    tx = await options.evm.getTransaction(hash);
  } catch (error) {
    return baseResult(hash, null, startedAt, [
      { code: "missing-transaction", kind: "not-comparable", message: `Could not load transaction ${hash}: ${error instanceof Error ? error.message : String(error)}` }
    ]);
  }
  const chainSource = options.evm.source();
  if (tx === null) {
    return baseResult(hash, chainSource, startedAt, [
      { code: "missing-transaction", kind: "not-comparable", message: `Transaction ${hash} was not found on chain` }
    ]);
  }

  let receipt: TransactionReceipt | null = null;
  try {
    receipt = await options.evm.getTransactionReceipt(hash);
  } catch (error) {
    if (error instanceof LegacyChain100ReceiptError) {
      const chainTx: ChainTxReference = { tx, receipt: null, block: null, source: chainSource, recorded: chainSource.recorded, label: chainSource.recorded ? "RECORDED" : null };
      return baseResult(hash, chainSource, startedAt, [
        {
          code: "legacy-chain-100-receipt",
          kind: "not-comparable",
          message: `ME legacy chain-100 receipt bug: ${error.rpcMessage}. No on-chain receipt exists to compare against.`
        }
      ], { chainTx });
    }
    return baseResult(hash, chainSource, startedAt, [
      { code: "missing-receipt", kind: "not-comparable", message: `Could not load receipt for ${hash}: ${error instanceof Error ? error.message : String(error)}` }
    ], { chainTx: { tx, receipt: null, block: null, source: chainSource, recorded: chainSource.recorded, label: chainSource.recorded ? "RECORDED" : null } });
  }
  if (receipt === null) {
    const chainTx: ChainTxReference = { tx, receipt: null, block: null, source: chainSource, recorded: chainSource.recorded, label: chainSource.recorded ? "RECORDED" : null };
    return baseResult(hash, chainSource, startedAt, [
      { code: "missing-receipt", kind: "not-comparable", message: "The node returned no receipt for this transaction" }
    ], { chainTx });
  }

  if (tx.blockNumber === null || tx.blockHash === null) {
    const chainTx: ChainTxReference = { tx, receipt, block: null, source: chainSource, recorded: chainSource.recorded, label: chainSource.recorded ? "RECORDED" : null };
    return baseResult(hash, chainSource, startedAt, [
      { code: "missing-block", kind: "not-comparable", message: "Transaction is not mined (no block number)" }
    ], { chainTx });
  }

  let blockRaw: unknown = null;
  try {
    blockRaw = await options.evm.getBlockByNumber(Number(tx.blockNumber));
  } catch {
    blockRaw = null;
  }
  const block = blockReference(blockRaw);
  const chainTx: ChainTxReference = {
    tx,
    receipt,
    block,
    source: chainSource,
    recorded: chainSource.recorded,
    label: chainSource.recorded ? "RECORDED" : null
  };
  if (block === null) {
    return baseResult(hash, chainSource, startedAt, [
      { code: "missing-block", kind: "not-comparable", message: `Block ${tx.blockNumber} was not found on chain` }
    ], { chainTx });
  }

  if (!isSupportedType(tx)) {
    return baseResult(hash, chainSource, startedAt, [
      { code: "unsupported-tx-type", kind: "not-comparable", message: `Transaction type ${String(tx.type)} is not supported by fork replay` }
    ], { chainTx });
  }

  const forkRpc = resolveForkRpc(options);
  if (forkRpc === null) {
    return baseResult(hash, chainSource, startedAt, [
      { code: "fork-failed", kind: "not-comparable", message: "No live EVM fork RPC URL is available (recorded fixtures cannot be forked)" }
    ], { chainTx });
  }

  // 2. Start local Anvil fork on a random loopback port.
  const findPort = options.findPort ?? (await import("./anvil.js")).findFreeLoopbackPort;
  const startImpl = options.startAnvil ?? startAnvilFork;
  let port: number;
  try {
    port = await findPort();
  } catch (error) {
    return baseResult(hash, chainSource, startedAt, [
      { code: "fork-failed", kind: "not-comparable", message: `Could not allocate a loopback port: ${error instanceof Error ? error.message : String(error)}` }
    ], { chainTx });
  }

  const versionBefore = options.anvilVersion !== undefined ? options.anvilVersion : readAnvilVersion(options.anvilBin).version;
  let proc: AnvilProcess;
  try {
    proc = await startImpl(
      {
        forkUrl: forkRpc.url,
        forkTransactionHash: hash,
        port,
        chainId: expectedChainId,
        ...(options.anvilBin === undefined ? {} : { anvilBin: options.anvilBin }),
        ...(options.readyTimeoutMs === undefined ? {} : { readyTimeoutMs: options.readyTimeoutMs }),
        ...(options.logs === undefined ? {} : { logs: options.logs })
      },
      {
        cacheDir: options.cacheDir ?? null,
        ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl })
      }
    );
  } catch (error) {
    return baseResult(hash, chainSource, startedAt, [
      {
        code: "fork-failed",
        kind: "not-comparable",
        message: `Anvil fork failed: ${error instanceof Error ? error.message : String(error)}`,
        details: error instanceof ReplayError && error.details !== undefined ? error.details : {}
      }
    ], { chainTx });
  }
  state.anvil = proc;

  const localTimeoutMs = Math.max(1_000, (options.timeoutMs ?? DEFAULT_REPLAY_TIMEOUT_MS));
  const rpc = options.createLocalClient !== undefined ? options.createLocalClient(proc.url, localTimeoutMs) : new LocalRpcClient({ url: proc.url, timeoutMs: Math.min(15_000, localTimeoutMs) });
  let stopped = false;
  let forkHeadBlock: number | null = null;
  let environment: BlockEnvironmentReport | null = null;
  const environmentReasons: DivergenceReason[] = [];

  try {
    // 3. Fork sanity: chain ID and head.
    const localChainId = fromHexNumber(await rpc.request("eth_chainId"), "eth_chainId");
    if (localChainId !== expectedChainId) {
      return baseResult(hash, chainSource, startedAt, [
        {
          code: "fork-failed",
          kind: "not-comparable",
          message: `Fork chain ID ${localChainId} does not match expected ME chain ID ${expectedChainId}`,
          details: { expectedChainId, localChainId }
        }
      ], { chainTx });
    }
    forkHeadBlock = fromHexNumber(await rpc.request("eth_blockNumber"), "eth_blockNumber");

    // 4. Block environment: original timestamp, coinbase and base fee.
    const requestedTimestamp = block.timestamp;
    const requestedCoinbase = block.miner;
    const requestedBaseFee = block.baseFeePerGas;

    let coinbaseSet = false;
    if (requestedCoinbase !== null) {
      try {
        await rpc.request("anvil_setCoinbase", [requestedCoinbase]);
        coinbaseSet = true;
      } catch {
        coinbaseSet = false;
      }
    }

    let baseFeeSet = false;
    if (requestedBaseFee !== null) {
      try {
        await rpc.request("anvil_setNextBlockBaseFeePerGas", [toHexQuantity(requestedBaseFee)]);
        baseFeeSet = true;
      } catch {
        baseFeeSet = false;
      }
    }

    let timestampSet = false;
    let timestampSetError: string | null = null;
    if (requestedTimestamp !== null) {
      try {
        await rpc.request("evm_setNextBlockTimestamp", [toHexQuantity(requestedTimestamp)]);
        timestampSet = true;
      } catch (error) {
        timestampSetError = error instanceof Error ? error.message : String(error);
      }
    }

    // 5. Impersonate the sender; top up ONLY if the local balance cannot cover
    //    gas + value. Any top-up is recorded, never silent.
    await rpc.request("anvil_impersonateAccount", [tx.from]);
    const requiredFunds = requiredGasFunds(tx);
    const localBalance = fromHexBigInt(await rpc.request("eth_getBalance", [tx.from, "latest"]), "eth_getBalance");
    let balanceToppedUp = false;
    let topUpFrom: string | null = null;
    let topUpTo: string | null = null;
    if (localBalance < requiredFunds) {
      // Add exactly the shortfall on top of the existing balance so pre-state
      // differs as little as possible; the difference is still recorded.
      const newBalance = localBalance + (requiredFunds - localBalance);
      await rpc.request("anvil_setBalance", [tx.from, toHexQuantity(newBalance)]);
      balanceToppedUp = true;
      topUpFrom = localBalance.toString();
      topUpTo = newBalance.toString();
      environmentReasons.push({
        code: "balance-topped-up",
        kind: "environment",
        message: `Sender balance was topped up locally from ${localBalance} to ${newBalance} wei so the tx could pay gas; this changes pre-state and is a divergence source.`,
        details: { sender: tx.from, from: topUpFrom, to: topUpTo, requiredFunds: requiredFunds.toString() }
      });
    }

    // 6. Send the same transaction locally, mine, fetch the local receipt.
    const sendObject = buildLocalSendObject(tx);
    const localHashRaw = await rpc.request("eth_sendTransaction", [sendObject]);
    if (typeof localHashRaw !== "string" || !/^0x[0-9a-f]{64}$/i.test(localHashRaw)) {
      throw new ReplayError("LOCAL_RPC", "eth_sendTransaction returned an unexpected hash");
    }
    const localHash = localHashRaw.toLowerCase();
    await rpc.request("evm_mine", []);
    const localRaw = await rpc.request("eth_getTransactionReceipt", [localHash]);
    const localReceipt: LocalReceiptView | null = parseLocalReceipt(localRaw, localHash);
    if (localReceipt === null) {
      throw new ReplayError("LOCAL_RPC", "Local transcript did not return a valid receipt for the replayed transaction");
    }

    // 6b. Optional tier-C local trace: callTracer on the loopback Anvil.
    let localTrace: import("./types.js").ReplayLocalTrace | null = null;
    if (options.captureLocalTrace === true) {
      try {
        const frame = await rpc.request("debug_traceTransaction", [localHash, { tracer: "callTracer" }]);
        if (frame !== null && typeof frame === "object") {
          localTrace = { tracer: "callTracer", txHash: localHash, frame, capturedAt: isoNow() };
        }
      } catch {
        localTrace = null;
      }
    }

    // 7. Read back the mined block's environment to see what actually applied.
    let latestBlockRaw: unknown = null;
    try {
      latestBlockRaw = await rpc.request("eth_getBlockByNumber", ["latest", false]);
    } catch {
      latestBlockRaw = null;
    }
    const applied = localBlockEnv(latestBlockRaw);

    if (requestedTimestamp !== null && applied.timestamp !== null && applied.timestamp !== requestedTimestamp) {
      environmentReasons.push({
        code: "timestamp-adjusted",
        kind: "environment",
        message: `Local block timestamp ${applied.timestamp} differs from the original block timestamp ${requestedTimestamp} (${timestampSet ? "set request did not apply" : `set failed${timestampSetError === null ? "" : `: ${timestampSetError}`}`})`,
        details: { originalTimestamp: requestedTimestamp.toString(), localTimestamp: applied.timestamp.toString(), timestampSet, timestampSetError }
      });
    }
    if (requestedCoinbase !== null && applied.miner !== null && applied.miner !== requestedCoinbase) {
      environmentReasons.push({
        code: "coinbase-adjusted",
        kind: "environment",
        message: `Local block coinbase ${applied.miner} differs from the original block miner ${requestedCoinbase}`,
        details: { originalCoinbase: requestedCoinbase, localCoinbase: applied.miner, coinbaseSet }
      });
    }
    if (requestedBaseFee !== null && applied.baseFee !== null && applied.baseFee !== requestedBaseFee) {
      environmentReasons.push({
        code: "base-fee-adjusted",
        kind: "environment",
        message: `Local block base fee ${applied.baseFee} differs from the original block base fee ${requestedBaseFee}`,
        details: { originalBaseFee: requestedBaseFee.toString(), localBaseFee: applied.baseFee.toString(), baseFeeSet }
      });
    }

    environment = {
      requestedTimestamp: requestedTimestamp === null ? null : requestedTimestamp.toString(),
      timestampSet,
      timestampSetError,
      requestedCoinbase,
      coinbaseSet,
      requestedBaseFee: requestedBaseFee === null ? null : requestedBaseFee.toString(),
      baseFeeSet,
      balanceToppedUp,
      topUpFrom,
      topUpTo,
      localBlockTimestamp: applied.timestamp === null ? null : applied.timestamp.toString(),
      localBlockMiner: applied.miner,
      localBlockBaseFee: applied.baseFee === null ? null : applied.baseFee.toString()
    };

    // 8. Compare against the on-chain tier-A receipt.
    const outcome = compareReceipts(receipt, localReceipt, tx.gas);
    const reasons = [...outcome.reasons, ...environmentReasons];
    const divergenceSources = [...outcome.reasons.filter((reason) => reason.kind === "environment"), ...environmentReasons];
    // Keep the blocking reasons first: not-comparable reasons are not produced here.
    const comparison = outcome.comparison;

    await proc.stop();
    stopped = true;
    const anvilMeta = anvilMetadata(proc, versionBefore, forkRpc, forkHeadBlock, stopped);
    return baseResult(hash, chainSource, startedAt, reasons, {
      comparison,
      divergenceSources,
      chainTx,
      localReceipt,
      anvil: anvilMeta,
      environment,
      ...(options.captureLocalTrace === true ? { localTrace } : {})
    });
  } finally {
    if (!stopped) {
      try {
        await proc.stop();
      } catch {
        // stop() is idempotent; ignore cleanup errors here
      }
      stopped = true;
    }
    rpc.close?.();
  }
}

function anvilMetadata(
  proc: AnvilProcess,
  versionBefore: string | null,
  forkRpc: { host: string; fingerprint: string },
  forkHeadBlock: number | null,
  stopped: boolean
): AnvilMetadata {
  return {
    version: proc.version ?? versionBefore,
    host: "127.0.0.1",
    port: proc.port,
    args: proc.args,
    forkRpcHost: forkRpc.host,
    forkRpcFingerprint: forkRpc.fingerprint,
    forkHeadBlock,
    readyMs: proc.readyMs,
    stopped
  };
}

/**
 * Replay a historical ME transaction on a local Anvil fork and compare the
 * result with the on-chain receipt. Always returns a tier-C `ReplayResult`.
 * Never broadcasts to ME and never signs; the local client is loopback-only.
 */
export async function replayForkTransaction(hashInput: string, options: ForkReplayOptions): Promise<ReplayResult> {
  const startedAt = nowMs();
  const log = options.logs ?? ((): void => {});

  let hash: string;
  try {
    hash = normalizeEthHash(hashInput);
  } catch (error) {
    return baseResult(
      typeof hashInput === "string" ? hashInput.slice(0, 120) : "",
      null,
      startedAt,
      [{ code: "invalid-input", kind: "not-comparable", message: error instanceof Error ? error.message : "Invalid transaction hash" }]
    );
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_REPLAY_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 600_000) {
    return baseResult(hash, null, startedAt, [
      { code: "invalid-input", kind: "not-comparable", message: "timeoutMs must be between 1,000 and 600,000 ms" }
    ]);
  }

  const semaphore = options.semaphore ?? defaultReplaySemaphore;
  const release = await semaphore.acquire();
  const state: { anvil: AnvilProcess | null } = { anvil: null };
  let timer: NodeJS.Timeout | null = null;
  try {
    const timeoutPromise = new Promise<never>((_, rejectTimeout) => {
      timer = setTimeout(() => {
        // Kill Anvil immediately on timeout so no child outlives the deadline.
        if (state.anvil !== null) {
          try {
            // stop() is async but begins with a synchronous kill; fire and forget.
            void state.anvil.stop();
          } catch {
            // ignore; the finally block retries cleanup
          }
        }
        rejectTimeout(new ReplayTimeoutError(timeoutMs));
      }, timeoutMs);
    });

    let result: ReplayResult;
    try {
      result = await Promise.race([executeReplay(hash, options, startedAt, state), timeoutPromise]);
    } catch (error) {
      if (state.anvil !== null) {
        try {
          await state.anvil.stop();
        } catch {
          // keep the timeout/error result truthful even if cleanup failed
        }
      }
      let version: string | null = options.anvilVersion ?? null;
      const proc = state.anvil;
      let anvilMeta: AnvilMetadata | null = null;
      if (proc !== null) {
        let forkHost = "unknown";
        let forkFp = "unknown";
        try {
          const parsed = new URL(proc.args[proc.args.indexOf("--fork-url") + 1] ?? "");
          forkHost = parsed.host.toLowerCase();
          forkFp = endpointFingerprint(`${parsed.protocol}//${parsed.host}`);
        } catch {
          // leave unknown
        }
        if (version === null) version = proc.version ?? readAnvilVersion(options.anvilBin).version;
        anvilMeta = {
          version,
          host: "127.0.0.1",
          port: proc.port,
          args: proc.args,
          forkRpcHost: forkHost,
          forkRpcFingerprint: forkFp,
          forkHeadBlock: null,
          readyMs: proc.readyMs,
          stopped: proc.exited()
        };
      } else if (error instanceof ReplayError && error.code === "LOOPBACK_ONLY") {
        // fall through; loopback refusal is still a replay error
      }
      log(`replay failed: ${error instanceof Error ? error.message : String(error)}`);
      return bridgeReplayError(hash, startedAt, null, error, anvilMeta);
    }
    return result;
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (state.anvil !== null) {
      try {
        await state.anvil.stop();
      } catch {
        // ignore
      }
    }
    release();
  }
}
