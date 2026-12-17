/**
 * Replay a ReplayCapsule offline (tier C): seed a NON-FORKED Anvil from the
 * capsule's validated prestate, apply the capsule's block context, execute the
 * capsule's transaction and compare the local receipt with the receipt
 * evidence recorded in the capsule (when present).
 *
 * No network is used. The capsule must already have been imported/verified
 * (`importCapsule`) by the caller before calling this function; the prestate
 * is re-validated here with `validatePrestate` (capsule is untrusted, T8).
 *
 * Honesty rules (same as the Task 06 offline spike):
 * - no `--fork-url`; the only RPC calls go to 127.0.0.1;
 * - the sender balance is not topped up; an insufficient prestate balance is
 *   reported as a reason, not hidden;
 * - the tracer sender nonce quirk is handled by setting the nonce to the
 *   transaction nonce and recording `prestate-nonce-adjusted`;
 * - the outcome is tier C (`stateSource` is the capsule's `state.source`).
 */

import type { CapsuleDocument } from "../capsule/schema.js";
import {
  buildNonForkedAnvilArgs,
  DEFAULT_REPLAY_TIMEOUT_MS,
  findFreeLoopbackPort,
  readAnvilVersion,
  startAnvilNode,
  type AnvilNodeOptions,
  type AnvilProcess,
  type StartAnvilOptions
} from "./anvil.js";
import { parseLocalReceipt } from "./comparison.js";
import { LocalRpcError, ReplayError, ReplayTimeoutError } from "./errors.js";
import { defaultReplaySemaphore, type LocalRpcLike, type ReplaySemaphore } from "./fork-replay.js";
import { seedPrestate, validatePrestate, type OfflineAnvilMetadata } from "./offline-seed.js";
import { LocalRpcClient, fromHexBigInt, fromHexNumber, toHexQuantity } from "./rpc.js";
import type { DivergenceReason, LocalReceiptView, ReplayComparison } from "./types.js";

export interface CapsuleReplayEnvironment {
  readonly requestedBlockNumber: number;
  readonly minedBlockNumber: number | null;
  readonly requestedTimestamp: number;
  readonly localBlockTimestamp: number | null;
  readonly requestedCoinbase: string;
  readonly localBlockMiner: string | null;
  readonly requestedBaseFee: string;
  readonly localBlockBaseFee: string | null;
  readonly requestedGasLimit: string;
  readonly localBlockGasLimit: string | null;
  readonly envFieldsSet: readonly string[];
  readonly envFieldErrors: Readonly<Record<string, string>>;
  readonly senderBalance: string;
  readonly requiredFunds: string;
}

export interface CapsuleReplayResult {
  readonly mode: "offline-capsule";
  readonly tier: "C";
  readonly txHash: string;
  readonly contentHash: string;
  readonly comparison: ReplayComparison;
  readonly reasons: readonly DivergenceReason[];
  readonly localReceipt: LocalReceiptView | null;
  readonly environment: CapsuleReplayEnvironment | null;
  readonly anvil: OfflineAnvilMetadata | null;
  readonly stateSource: "B:prestateTracer" | "C:anvil";
  readonly prestate: { readonly accounts: number; readonly slots: number };
  readonly seeded: {
    readonly accounts: number;
    readonly slots: number;
    readonly balances: number;
    readonly nonces: number;
    readonly codes: number;
  };
  readonly nonceAdjusted: boolean;
  readonly elapsedMs: number;
}

export interface CapsuleReplayOptions {
  readonly anvilBin?: string;
  readonly timeoutMs?: number;
  readonly readyTimeoutMs?: number;
  readonly logs?: (message: string) => void;
  readonly semaphore?: ReplaySemaphore;
  // test seams
  readonly findPort?: () => Promise<number>;
  readonly startAnvil?: (options: AnvilNodeOptions, startOptions: StartAnvilOptions) => Promise<AnvilProcess>;
  readonly createLocalClient?: (url: string, timeoutMs: number) => LocalRpcLike;
  readonly anvilVersion?: string | null;
}

function baseResult(
  document: CapsuleDocument,
  startedAt: number,
  reasons: readonly DivergenceReason[],
  extra: Partial<CapsuleReplayResult> = {}
): CapsuleReplayResult {
  return {
    mode: "offline-capsule",
    tier: "C",
    txHash: document.subject.ethTxHash,
    contentHash: document.integrity.contentHash,
    comparison: "NOT_COMPARABLE",
    reasons,
    localReceipt: null,
    environment: null,
    anvil: null,
    stateSource: document.state.source,
    prestate: { accounts: 0, slots: 0 },
    seeded: { accounts: 0, slots: 0, balances: 0, nonces: 0, codes: 0 },
    nonceAdjusted: false,
    elapsedMs: Date.now() - startedAt,
    ...extra
  };
}

/** Build the `eth_sendTransaction` object for the capsule transaction. */
export function capsuleSendObject(document: CapsuleDocument): Record<string, unknown> {
  const tx = document.inputs.tx;
  const object: Record<string, unknown> = {
    from: tx.from,
    nonce: toHexQuantity(BigInt(tx.nonce)),
    gas: tx.gas,
    value: tx.value,
    input: tx.input
  };
  if (tx.to !== null) object["to"] = tx.to;
  if (tx.type === "0x0") {
    if (tx.gasPrice === undefined) throw new ReplayError("INVALID_INPUT", "Legacy capsule transaction is missing gasPrice");
    object["type"] = "0x0";
    object["gasPrice"] = tx.gasPrice;
  } else if (tx.type === "0x1") {
    if (tx.gasPrice === undefined) throw new ReplayError("INVALID_INPUT", "EIP-2930 capsule transaction is missing gasPrice");
    object["type"] = "0x1";
    object["gasPrice"] = tx.gasPrice;
    object["accessList"] = (tx.accessList ?? []).map((entry) => ({ address: entry.address, storageKeys: [...entry.storageKeys] }));
  } else if (tx.type === "0x2") {
    if (tx.maxFeePerGas === undefined || tx.maxPriorityFeePerGas === undefined) {
      throw new ReplayError("INVALID_INPUT", "EIP-1559 capsule transaction is missing maxFeePerGas or maxPriorityFeePerGas");
    }
    object["type"] = "0x2";
    object["maxFeePerGas"] = tx.maxFeePerGas;
    object["maxPriorityFeePerGas"] = tx.maxPriorityFeePerGas;
    object["accessList"] = (tx.accessList ?? []).map((entry) => ({ address: entry.address, storageKeys: [...entry.storageKeys] }));
  } else {
    throw new ReplayError("INVALID_INPUT", `Unsupported capsule transaction type ${String(tx.type)}`);
  }
  return object;
}

function requiredFunds(document: CapsuleDocument): bigint {
  const tx = document.inputs.tx;
  const gas = BigInt(tx.gas);
  const value = BigInt(tx.value);
  if (tx.type === "0x2" && tx.maxFeePerGas !== undefined) return gas * BigInt(tx.maxFeePerGas) + value;
  if (tx.gasPrice !== undefined) return gas * BigInt(tx.gasPrice) + value;
  return value;
}

interface ExpectedReceipt {
  readonly status: "success" | "reverted";
  readonly gasUsed: bigint;
  readonly logCount: number | null;
}

function expectedReceipt(document: CapsuleDocument): ExpectedReceipt | null {
  for (const item of document.evidence) {
    if (item.tier !== "A" || item.kind !== "receipt") continue;
    const data = item.data;
    if (data === null || typeof data !== "object" || Array.isArray(data)) continue;
    const record = data as Record<string, unknown>;
    const rawStatus = record["status"];
    const status =
      rawStatus === "success" || rawStatus === "0x1" || rawStatus === 1
        ? "success"
        : rawStatus === "reverted" || rawStatus === "revert" || rawStatus === "0x0" || rawStatus === 0
          ? "reverted"
          : null;
    const rawGas = record["gasUsed"];
    let gasUsed: bigint | null = null;
    if (typeof rawGas === "string" && /^\d+$/.test(rawGas)) gasUsed = BigInt(rawGas);
    else if (typeof rawGas === "string" && /^0x[0-9a-f]+$/i.test(rawGas)) gasUsed = BigInt(rawGas);
    else if (typeof rawGas === "number" && Number.isSafeInteger(rawGas) && rawGas >= 0) gasUsed = BigInt(rawGas);
    if (status === null || gasUsed === null) continue;
    const rawLogs = record["logCount"] ?? record["logs"];
    const logCount =
      typeof rawLogs === "number" && Number.isSafeInteger(rawLogs)
        ? rawLogs
        : Array.isArray(rawLogs)
          ? rawLogs.length
          : null;
    return { status, gasUsed, logCount };
  }
  return null;
}

function compareWithEvidence(expected: ExpectedReceipt | null, local: LocalReceiptView | null, txGasLimit: bigint): { comparison: ReplayComparison; reasons: DivergenceReason[] } {
  if (local === null) {
    return {
      comparison: "NOT_COMPARABLE",
      reasons: [{ code: "missing-receipt", kind: "not-comparable", message: "No local receipt was produced" }]
    };
  }
  if (expected === null) {
    return {
      comparison: "NOT_COMPARABLE",
      reasons: [
        {
          code: "missing-receipt",
          kind: "not-comparable",
          message: "The capsule carries no tier-A receipt evidence to compare against; the local receipt is reported without a comparison"
        }
      ]
    };
  }
  const reasons: DivergenceReason[] = [];
  if (expected.status !== local.status) {
    reasons.push({
      code: "status-mismatch",
      kind: "mismatch",
      message: `Capsule receipt status ${expected.status} differs from local status ${local.status}`,
      details: { capsule: expected.status, local: local.status }
    });
  }
  if (expected.gasUsed !== local.gasUsed) {
    const details: Record<string, unknown> = {
      capsule: expected.gasUsed.toString(),
      local: local.gasUsed.toString(),
      txGasLimit: txGasLimit.toString()
    };
    if (expected.status === "reverted" && expected.gasUsed === txGasLimit && local.status === "reverted") {
      reasons.push({
        code: "gas-used-mismatch",
        kind: "mismatch",
        message: `Capsule reverted gasUsed ${expected.gasUsed} equals the tx gas limit while local London execution used ${local.gasUsed}; known Ethermint failed-tx gas accounting divergence`,
        details: { ...details, divergenceSource: "ethermint-failed-tx-gas-accounting" }
      });
    } else {
      reasons.push({
        code: "gas-used-mismatch",
        kind: "mismatch",
        message: `Capsule gasUsed ${expected.gasUsed} differs from local gasUsed ${local.gasUsed}`,
        details
      });
    }
  }
  if (expected.logCount !== null && expected.logCount !== local.logs.length) {
    reasons.push({
      code: "logs-mismatch",
      kind: "mismatch",
      message: `Capsule recorded ${expected.logCount} log(s); local execution produced ${local.logs.length}`,
      details: { capsule: expected.logCount, local: local.logs.length }
    });
  }
  return { comparison: reasons.length === 0 ? "MATCH" : "DIVERGENT", reasons };
}

async function execute(
  document: CapsuleDocument,
  options: CapsuleReplayOptions,
  startedAt: number,
  state: { anvil: AnvilProcess | null; meta: OfflineAnvilMetadata | null }
): Promise<CapsuleReplayResult> {
  const tx = document.inputs.tx;
  if (tx.to === null) {
    return baseResult(document, startedAt, [
      { code: "unsupported-tx-type", kind: "not-comparable", message: "Contract-creation capsules cannot be replayed from a prestate map (no target address)" }
    ]);
  }
  let normalized;
  try {
    normalized = validatePrestate(document.state.prestate);
  } catch (error) {
    return baseResult(document, startedAt, [
      { code: "prestate-invalid", kind: "not-comparable", message: `Capsule prestate rejected: ${error instanceof Error ? error.message : String(error)}` }
    ]);
  }
  const prestateInfo = { accounts: normalized.accountCount, slots: normalized.slotCount };
  const blockCtx = document.environment.blockContext;
  const genesisNumber = Math.max(0, document.subject.blockNumber - 1);
  const genesisTimestamp = Math.max(0, blockCtx.timestamp - 1);
  const findPort = options.findPort ?? findFreeLoopbackPort;
  const startImpl = options.startAnvil ?? startAnvilNode;
  let port: number;
  try {
    port = await findPort();
  } catch (error) {
    return baseResult(document, startedAt, [
      { code: "fork-failed", kind: "not-comparable", message: `Could not allocate a loopback port: ${error instanceof Error ? error.message : String(error)}` }
    ], { prestate: prestateInfo });
  }
  const versionBefore = options.anvilVersion !== undefined ? options.anvilVersion : readAnvilVersion(options.anvilBin).version;
  let proc: AnvilProcess;
  try {
    proc = await startImpl({
      port,
      chainId: 400,
      hardfork: "london",
      blockNumber: genesisNumber,
      timestamp: genesisTimestamp,
      baseFeePerGas: BigInt(blockCtx.baseFee),
      gasLimit: BigInt(blockCtx.gasLimit),
      devAccounts: 0,
      ...(options.anvilBin === undefined ? {} : { anvilBin: options.anvilBin }),
      ...(options.readyTimeoutMs === undefined ? {} : { readyTimeoutMs: options.readyTimeoutMs }),
      ...(options.logs === undefined ? {} : { logs: options.logs })
    }, {});
  } catch (error) {
    return baseResult(document, startedAt, [
      { code: "fork-failed", kind: "not-comparable", message: `Non-forked Anvil failed to start: ${error instanceof Error ? error.message : String(error)}` }
    ], { prestate: prestateInfo });
  }
  state.anvil = proc;
  const timeoutMs = Math.max(1_000, options.timeoutMs ?? DEFAULT_REPLAY_TIMEOUT_MS);
  const rpc = options.createLocalClient !== undefined
    ? options.createLocalClient(proc.url, timeoutMs)
    : new LocalRpcClient({ url: proc.url, timeoutMs: Math.min(15_000, timeoutMs) });
  const makeMeta = (stopped: boolean, nodeForkUrl: string | null): OfflineAnvilMetadata => ({
    version: proc.version ?? versionBefore,
    host: "127.0.0.1",
    port: proc.port,
    args: proc.args,
    forkUrl: null,
    nodeForkUrl,
    readyMs: proc.readyMs,
    stopped
  });
  let stopped = false;
  try {
    const localChainId = fromHexNumber(await rpc.request("eth_chainId"), "eth_chainId");
    if (localChainId !== 400) {
      return baseResult(document, startedAt, [
        { code: "fork-failed", kind: "not-comparable", message: `Local chain ID ${localChainId} does not match ME chain ID 400` }
      ], { prestate: prestateInfo, anvil: makeMeta(false, null) });
    }
    let nodeForkUrl: string | null = null;
    let nodeForkChecked = false;
    try {
      const info = await rpc.request("anvil_nodeInfo", []);
      if (info !== null && typeof info === "object") {
        const forkConfig = (info as Record<string, unknown>)["forkConfig"];
        if (forkConfig !== null && typeof forkConfig === "object") {
          const url = (forkConfig as Record<string, unknown>)["forkUrl"];
          nodeForkUrl = typeof url === "string" ? url : null;
          nodeForkChecked = true;
        }
      }
    } catch {
      nodeForkChecked = false;
    }
    const metaNow = makeMeta(false, nodeForkUrl);
    state.meta = metaNow;
    if (!nodeForkChecked || nodeForkUrl !== null) {
      return baseResult(document, startedAt, [
        { code: "fork-failed", kind: "not-comparable", message: "Could not verify that Anvil is non-forked" }
      ], { prestate: prestateInfo, anvil: metaNow });
    }
    for (const arg of proc.args) {
      if (arg === "--fork-url" || arg === "--fork-transaction-hash" || arg === "--fork-block-number") {
        return baseResult(document, startedAt, [
          { code: "fork-failed", kind: "not-comparable", message: `Unexpected fork flag in Anvil argv: ${arg}` }
        ], { prestate: prestateInfo, anvil: metaNow });
      }
    }

    // Seed the capsule prestate (loopback only).
    const seeded = await seedPrestate(rpc, document.state.prestate);

    // Sender nonce reconciliation (Ethermint tracer reports one lower than the tx nonce).
    const prestateSenderNonce = fromHexBigInt(await rpc.request("eth_getTransactionCount", [tx.from, "latest"]), "eth_getTransactionCount");
    let nonceAdjusted = false;
    if (prestateSenderNonce !== BigInt(tx.nonce)) {
      await rpc.request("anvil_setNonce", [tx.from, toHexQuantity(BigInt(tx.nonce))]);
      nonceAdjusted = true;
    }

    // Block environment from the capsule.
    const envFieldsSet: string[] = [];
    const envFieldErrors: Record<string, string> = {};
    try {
      await rpc.request("anvil_setCoinbase", [blockCtx.coinbase]);
      envFieldsSet.push("coinbase");
    } catch (error) {
      envFieldErrors["coinbase"] = error instanceof Error ? error.message : String(error);
    }
    try {
      await rpc.request("anvil_setNextBlockBaseFeePerGas", [toHexQuantity(BigInt(blockCtx.baseFee))]);
      envFieldsSet.push("baseFeePerGas");
    } catch (error) {
      envFieldErrors["baseFeePerGas"] = error instanceof Error ? error.message : String(error);
    }
    try {
      await rpc.request("anvil_setBlockGasLimit", [toHexQuantity(BigInt(blockCtx.gasLimit))]);
      envFieldsSet.push("gasLimit");
    } catch (error) {
      envFieldErrors["gasLimit"] = error instanceof Error ? error.message : String(error);
    }
    let timestampSet = false;
    try {
      await rpc.request("evm_setNextBlockTimestamp", [toHexQuantity(BigInt(blockCtx.timestamp))]);
      timestampSet = true;
      envFieldsSet.push("timestamp");
    } catch (error) {
      envFieldErrors["timestamp"] = error instanceof Error ? error.message : String(error);
    }
    envFieldsSet.push("blockNumber(genesis --number)");

    await rpc.request("anvil_impersonateAccount", [tx.from]);
    envFieldsSet.push("impersonate");

    const senderBalance = fromHexBigInt(await rpc.request("eth_getBalance", [tx.from, "latest"]), "eth_getBalance");
    const required = requiredFunds(document);
    const environmentReasons: DivergenceReason[] = [];
    if (nonceAdjusted) {
      environmentReasons.push({
        code: "prestate-nonce-adjusted",
        kind: "environment",
        message: `Capsule prestate nonce ${prestateSenderNonce} differs from transaction nonce ${tx.nonce}; seeded nonce set to ${tx.nonce} so the transaction could execute (recorded divergence source).`,
        details: { sender: tx.from, prestateNonce: prestateSenderNonce.toString(), txNonce: tx.nonce.toString() }
      });
    }

    const txGasLimit = BigInt(tx.gas);
    const expected = expectedReceipt(document);
    if (senderBalance < required) {
      return baseResult(document, startedAt, [
        {
          code: "insufficient-prestate-balance",
          kind: "not-comparable",
          message: `Capsule prestate sender balance ${senderBalance} wei cannot cover gas+value ${required} wei; no top-up is performed`,
          details: { sender: tx.from, balance: senderBalance.toString(), requiredFunds: required.toString() }
        },
        ...environmentReasons
      ], { prestate: prestateInfo, anvil: metaNow, seeded: { accounts: seeded.accounts, slots: seeded.slots, balances: seeded.balances, nonces: seeded.nonces, codes: seeded.codes }, nonceAdjusted });
    }

    let sendObject: Record<string, unknown>;
    try {
      sendObject = capsuleSendObject(document);
    } catch (error) {
      return baseResult(document, startedAt, [
        { code: "invalid-input", kind: "not-comparable", message: error instanceof Error ? error.message : String(error) }
      ], { prestate: prestateInfo, anvil: metaNow, nonceAdjusted });
    }
    let localHashRaw: unknown;
    try {
      localHashRaw = await rpc.request("eth_sendTransaction", [sendObject]);
    } catch (error) {
      const message = error instanceof LocalRpcError || error instanceof ReplayError || error instanceof Error ? error.message : String(error);
      return baseResult(document, startedAt, [
        { code: "replay-error", kind: "not-comparable", message: `Local send failed: ${message.slice(0, 240)}` },
        ...environmentReasons
      ], { prestate: prestateInfo, anvil: metaNow, seeded: { accounts: seeded.accounts, slots: seeded.slots, balances: seeded.balances, nonces: seeded.nonces, codes: seeded.codes }, nonceAdjusted });
    }
    if (typeof localHashRaw !== "string" || !/^0x[0-9a-f]{64}$/i.test(localHashRaw)) {
      throw new ReplayError("LOCAL_RPC", "eth_sendTransaction returned an unexpected hash");
    }
    const localHash = localHashRaw.toLowerCase();
    await rpc.request("evm_mine", []);
    const localReceipt = parseLocalReceipt(await rpc.request("eth_getTransactionReceipt", [localHash]), localHash);
    if (localReceipt === null) {
      return baseResult(document, startedAt, [
        { code: "missing-receipt", kind: "not-comparable", message: "Local Anvil returned no valid receipt" }
      ], { prestate: prestateInfo, anvil: metaNow, nonceAdjusted });
    }

    let latestBlockRaw: unknown = null;
    try {
      latestBlockRaw = await rpc.request("eth_getBlockByNumber", ["latest", false]);
    } catch {
      latestBlockRaw = null;
    }
    const applied = (() => {
      if (latestBlockRaw === null || typeof latestBlockRaw !== "object") return null;
      const block = latestBlockRaw as Record<string, unknown>;
      const toBig = (value: unknown): bigint | null => (typeof value === "string" && /^0x[0-9a-f]+$/i.test(value) ? BigInt(value) : null);
      const number = toBig(block["number"]);
      const timestamp = toBig(block["timestamp"]);
      if (number === null || timestamp === null) return null;
      return {
        number: Number(number),
        timestamp,
        miner: typeof block["miner"] === "string" ? block["miner"].toLowerCase() : null,
        baseFee: toBig(block["baseFeePerGas"]),
        gasLimit: toBig(block["gasLimit"])
      };
    })();

    if (timestampSet && applied !== null && applied.timestamp !== BigInt(blockCtx.timestamp)) {
      environmentReasons.push({
        code: "timestamp-adjusted",
        kind: "environment",
        message: `Local block timestamp ${applied.timestamp} differs from capsule block timestamp ${blockCtx.timestamp}`
      });
    }
    if (applied?.miner != null && applied.miner !== blockCtx.coinbase) {
      environmentReasons.push({
        code: "coinbase-adjusted",
        kind: "environment",
        message: `Local block coinbase ${applied.miner} differs from capsule coinbase ${blockCtx.coinbase}`
      });
    }
    if (applied?.baseFee != null && applied.baseFee !== BigInt(blockCtx.baseFee)) {
      environmentReasons.push({
        code: "base-fee-adjusted",
        kind: "environment",
        message: `Local block base fee ${applied.baseFee} differs from capsule base fee ${BigInt(blockCtx.baseFee)}`
      });
    }
    if (applied !== null && applied.number !== document.subject.blockNumber) {
      environmentReasons.push({
        code: "block-number-adjusted",
        kind: "environment",
        message: `Local mined block number ${applied.number} differs from capsule block number ${document.subject.blockNumber}`
      });
    }

    const outcome = compareWithEvidence(expected, localReceipt, txGasLimit);
    await proc.stop();
    stopped = true;
    const metaFinal = makeMeta(true, nodeForkUrl);
    const environment: CapsuleReplayEnvironment = {
      requestedBlockNumber: document.subject.blockNumber,
      minedBlockNumber: applied?.number ?? null,
      requestedTimestamp: blockCtx.timestamp,
      localBlockTimestamp: applied === null ? null : Number(applied.timestamp),
      requestedCoinbase: blockCtx.coinbase,
      localBlockMiner: applied?.miner ?? null,
      requestedBaseFee: blockCtx.baseFee,
      localBlockBaseFee: applied?.baseFee === null || applied?.baseFee === undefined ? null : applied.baseFee.toString(),
      requestedGasLimit: blockCtx.gasLimit,
      localBlockGasLimit: applied?.gasLimit === null || applied?.gasLimit === undefined ? null : applied.gasLimit.toString(),
      envFieldsSet: [...envFieldsSet],
      envFieldErrors,
      senderBalance: senderBalance.toString(),
      requiredFunds: required.toString()
    };
    return baseResult(document, startedAt, [...outcome.reasons, ...environmentReasons], {
      comparison: outcome.comparison,
      localReceipt,
      environment,
      anvil: metaFinal,
      prestate: prestateInfo,
      seeded: { accounts: seeded.accounts, slots: seeded.slots, balances: seeded.balances, nonces: seeded.nonces, codes: seeded.codes },
      nonceAdjusted
    });
  } finally {
    if (!stopped) {
      try {
        await proc.stop();
      } catch {
        // stop is idempotent
      }
    }
    rpc.close?.();
  }
}

/**
 * Replay a verified capsule offline on a non-forked loopback Anvil. Returns a
 * tier-C result; never claims tier A. Does not verify the capsule signature —
 * callers must import/verify the capsule first.
 */
export async function replayCapsuleDocument(document: CapsuleDocument, options: CapsuleReplayOptions = {}): Promise<CapsuleReplayResult> {
  const startedAt = Date.now();
  const timeoutMs = Math.max(1_000, options.timeoutMs ?? DEFAULT_REPLAY_TIMEOUT_MS);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs > 600_000) {
    return baseResult(document, startedAt, [
      { code: "invalid-input", kind: "not-comparable", message: "timeoutMs must be between 1,000 and 600,000 ms" }
    ]);
  }
  const semaphore = options.semaphore ?? defaultReplaySemaphore;
  const release = await semaphore.acquire();
  const state: { anvil: AnvilProcess | null; meta: OfflineAnvilMetadata | null } = { anvil: null, meta: null };
  let timer: NodeJS.Timeout | null = null;
  try {
    const timeoutPromise = new Promise<never>((_, rejectTimeout) => {
      timer = setTimeout(() => {
        if (state.anvil !== null) {
          try {
            void state.anvil.stop();
          } catch {
            // best effort; finally retries
          }
        }
        rejectTimeout(new ReplayTimeoutError(timeoutMs));
      }, timeoutMs);
    });
    try {
      const result = await Promise.race([execute(document, options, startedAt, state), timeoutPromise]);
      // `execute` always stops Anvil in its finally; reflect that in the returned metadata.
      return result.anvil === null ? result : { ...result, anvil: { ...result.anvil, stopped: true } };
    } catch (error) {
      if (state.anvil !== null) {
        try {
          await state.anvil.stop();
        } catch {
          // ignore
        }
      }
      const meta: OfflineAnvilMetadata | null = state.meta !== null
        ? { ...state.meta, stopped: true }
        : state.anvil === null
          ? null
          : {
              version: state.anvil.version ?? options.anvilVersion ?? readAnvilVersion(options.anvilBin).version,
              host: "127.0.0.1",
              port: state.anvil.port,
              args: state.anvil.args,
              forkUrl: null,
              nodeForkUrl: null,
              readyMs: state.anvil.readyMs,
              stopped: true
            };
      const code: DivergenceReason["code"] = error instanceof ReplayTimeoutError ? "anvil-timeout" : error instanceof ReplayError && error.code === "ANVIL_START" ? "fork-failed" : "replay-error";
      return baseResult(document, startedAt, [
        { code, kind: "not-comparable", message: error instanceof Error ? error.message.slice(0, 240) : "Capsule replay failed" }
      ], { anvil: meta });
    }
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

export { buildNonForkedAnvilArgs };
