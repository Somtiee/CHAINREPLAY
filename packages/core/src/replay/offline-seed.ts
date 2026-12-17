/**
 * Offline replay spike: re-execute a historical ME transaction on a
 * NON-FORKED local Anvil seeded only from tier-B `prestateTracer` output.
 *
 * There is no `--fork-url` anywhere. Everything the replay needs (tx body,
 * receipt, block context and the touched pre-state accounts) is captured
 * before Anvil starts; from then on the only RPC calls go to 127.0.0.1.
 *
 * Honesty rules for the spike:
 * - the pre-state is seeded verbatim from the tracer (`anvil_setCode`,
 *   `anvil_setStorageAt`, `anvil_setBalance`, `anvil_setNonce`);
 * - the sender balance is NOT topped up to pay gas; if the forked pre-state
 *   cannot cover `gas * maxFee + value`, that is recorded as a divergence;
 * - block fields that Anvil cannot reproduce (or fails to apply) are recorded,
 *   not hidden;
 * - the outcome is always tier C (`stateSource: "B:prestateTracer"`), never
 *   presented as tier A.
 */

import type { Transaction, TransactionReceipt } from "viem";
import type { PrestateAccount, PrestateTrace } from "../me-adapter/trace-tx.js";
import type { SourceProvenance } from "../me-adapter/types.js";
import {
  endpointFingerprint,
  LegacyChain100ReceiptError,
  normalizeEthHash
} from "../me-adapter/index.js";
import {
  buildNonForkedAnvilArgs,
  readAnvilVersion,
  startAnvilNode,
  DEFAULT_REPLAY_TIMEOUT_MS,
  type AnvilNodeOptions,
  type AnvilProcess,
  type StartAnvilOptions
} from "./anvil.js";
import { compareReceipts, parseLocalReceipt } from "./comparison.js";
import { LocalRpcError, ReplayError, ReplayTimeoutError } from "./errors.js";
import { buildLocalSendObject, type LocalRpcLike, type ReplaySemaphore, defaultReplaySemaphore } from "./fork-replay.js";
import { fromHexBigInt, fromHexNumber, LocalRpcClient, toHexQuantity } from "./rpc.js";
import type {
  BlockEnvironmentReport,
  ChainTxReference,
  DivergenceReason,
  LocalReceiptView,
  ReplayComparison,
  ReplayEvmSource
} from "./types.js";

export const OFFLINE_STATE_SOURCE = "B:prestateTracer" as const;

export const MAX_PRESTATE_ACCOUNTS = 2_000;
export const MAX_PRESTATE_SLOTS = 10_000;
export const MAX_CODE_BYTES = 256 * 1024;
export const STORAGE_BATCH_SIZE = 100;

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const HEX_RE = /^0x[0-9a-f]*$/;
const MAX_U256 = (1n << 256n) - 1n;

/** Validated, normalised pre-state ready to be seeded. Addresses are sorted. */
export interface NormalizedPrestateAccount {
  readonly address: string;
  readonly balance: bigint | null;
  readonly nonce: bigint | null;
  readonly code: string | null;
  /** Sorted by 32-byte slot key. */
  readonly storage: readonly { readonly slot: string; readonly value: string }[];
}

export interface NormalizedPrestate {
  readonly accounts: readonly NormalizedPrestateAccount[];
  readonly accountCount: number;
  readonly slotCount: number;
  readonly codeCount: number;
}

function invalid(message: string): never {
  throw new ReplayError("INVALID_INPUT", message);
}

function toBigInt(value: unknown, field: string): bigint {
  if (typeof value === "bigint") {
    if (value < 0n) invalid(`${field} must not be negative`);
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) invalid(`${field} must be a non-negative safe integer`);
    return BigInt(value);
  }
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    let parsed: bigint;
    if (/^0x[0-9a-f]+$/.test(text)) parsed = BigInt(text);
    else if (/^\d+$/.test(text)) parsed = BigInt(text);
    else invalid(`${field} must be a hex quantity or decimal integer: ${value.slice(0, 40)}`);
    if (parsed < 0n) invalid(`${field} must not be negative`);
    return parsed;
  }
  invalid(`${field} must be a hex string, number or bigint`);
}

function normalizeAddress(value: unknown, field: string): string {
  if (typeof value !== "string") invalid(`${field} must be a string`);
  const address = value.trim().toLowerCase();
  if (!ADDRESS_RE.test(address)) invalid(`${field} is not a valid EVM address: ${value.slice(0, 60)}`);
  return address;
}

function pad32(hex: string, field: string): string {
  if (!HEX_RE.test(hex)) invalid(`${field} must be 0x-prefixed hex`);
  const digits = hex.slice(2);
  if (digits.length > 64) invalid(`${field} exceeds 32 bytes`);
  return `0x${digits.padStart(64, "0")}`;
}

function normalizeCode(value: unknown, address: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") invalid(`code for ${address} must be a hex string`);
  const code = value.trim().toLowerCase();
  if (!HEX_RE.test(code) || code.length % 2 !== 0) invalid(`code for ${address} must be 0x-prefixed even-length hex`);
  if (code === "0x") return "0x";
  const bytes = (code.length - 2) / 2;
  if (bytes > MAX_CODE_BYTES) invalid(`code for ${address} is ${bytes} bytes; limit is ${MAX_CODE_BYTES}`);
  return code;
}

/**
 * Validate and normalise a prestateTracer result. Fails fast (ReplayError
 * INVALID_INPUT) on any malformed account, address, balance, nonce, code or
 * storage entry instead of silently seeding partial state.
 */
export function validatePrestate(raw: unknown): NormalizedPrestate {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    invalid("Prestate must be an object keyed by address");
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0) invalid("Prestate contains no accounts");
  if (entries.length > MAX_PRESTATE_ACCOUNTS) invalid(`Prestate has ${entries.length} accounts; limit is ${MAX_PRESTATE_ACCOUNTS}`);

  const accounts: NormalizedPrestateAccount[] = [];
  let slotCount = 0;
  let codeCount = 0;
  const seenAddresses = new Set<string>();
  for (const [rawAddress, rawAccount] of entries) {
    const address = normalizeAddress(rawAddress, "prestate address");
    if (seenAddresses.has(address)) invalid(`Prestate lists ${address} more than once (case-insensitive)`);
    seenAddresses.add(address);
    if (rawAccount === null || typeof rawAccount !== "object" || Array.isArray(rawAccount)) {
      invalid(`Prestate account ${address} is not an object`);
    }
    const account = rawAccount as Record<string, unknown>;
    const balance = account["balance"] === undefined ? null : toBigInt(account["balance"], `balance for ${address}`);
    if (balance !== null && balance > MAX_U256) invalid(`balance for ${address} exceeds uint256`);
    const nonce = account["nonce"] === undefined ? null : toBigInt(account["nonce"], `nonce for ${address}`);
    if (nonce !== null && nonce > MAX_U256) invalid(`nonce for ${address} exceeds uint256`);
    const code = normalizeCode(account["code"], address);
    if (code !== null && code !== "0x") codeCount += 1;

    const storage: { slot: string; value: string }[] = [];
    const storageRaw = account["storage"];
    if (storageRaw !== undefined) {
      if (storageRaw === null || typeof storageRaw !== "object" || Array.isArray(storageRaw)) {
        invalid(`storage for ${address} must be an object keyed by slot`);
      }
      const bySlot = new Map<string, string>();
      for (const [rawSlot, rawValue] of Object.entries(storageRaw as Record<string, unknown>)) {
        if (typeof rawValue !== "string") invalid(`storage value for ${address} slot ${rawSlot.slice(0, 70)} must be a hex string`);
        const slot = pad32(rawSlot.trim().toLowerCase(), `storage slot for ${address}`);
        const value = pad32(rawValue.trim().toLowerCase(), `storage value for ${address} slot ${slot}`);
        bySlot.set(slot, value);
      }
      for (const slot of [...bySlot.keys()].sort()) {
        storage.push({ slot, value: bySlot.get(slot) as string });
      }
      slotCount += storage.length;
      if (slotCount > MAX_PRESTATE_SLOTS) invalid(`Prestate has more than ${MAX_PRESTATE_SLOTS} storage slots`);
    }
    accounts.push({ address, balance, nonce, code, storage });
  }
  accounts.sort((left, right) => (left.address < right.address ? -1 : left.address > right.address ? 1 : 0));
  return { accounts, accountCount: accounts.length, slotCount, codeCount };
}

export interface SeedCall {
  readonly method: string;
  readonly params: readonly unknown[];
}

export interface SeedPlan {
  /** Deterministic list: sorted accounts; balance, nonce, code, then storage sorted by slot. */
  readonly calls: readonly SeedCall[];
  readonly summary: {
    readonly accounts: number;
    readonly balances: number;
    readonly nonces: number;
    readonly codes: number;
    readonly slots: number;
    readonly storageBatches: number;
  };
}

/** Build the deterministic JSON-RPC call plan for seeding a non-forked Anvil. */
export function buildSeedCalls(rawPrestate: unknown): SeedPlan {
  const prestate = validatePrestate(rawPrestate);
  const calls: SeedCall[] = [];
  let balances = 0;
  let nonces = 0;
  let codes = 0;
  let slots = 0;
  for (const account of prestate.accounts) {
    if (account.balance !== null) {
      calls.push({ method: "anvil_setBalance", params: [account.address, toHexQuantity(account.balance)] });
      balances += 1;
    }
    if (account.nonce !== null) {
      calls.push({ method: "anvil_setNonce", params: [account.address, toHexQuantity(account.nonce)] });
      nonces += 1;
    }
    if (account.code !== null && account.code !== "0x") {
      calls.push({ method: "anvil_setCode", params: [account.address, account.code] });
      codes += 1;
    }
    for (const entry of account.storage) {
      calls.push({ method: "anvil_setStorageAt", params: [account.address, entry.slot, entry.value] });
      slots += 1;
    }
  }
  return {
    calls,
    summary: {
      accounts: prestate.accountCount,
      balances,
      nonces,
      codes,
      slots,
      storageBatches: Math.ceil(slots / STORAGE_BATCH_SIZE)
    }
  };
}

export interface SeedAppliedSummary {
  readonly accounts: number;
  readonly balances: number;
  readonly nonces: number;
  readonly codes: number;
  readonly slots: number;
  readonly storageBatches: number;
  readonly addresses: readonly string[];
}

/**
 * Seed a running non-forked Anvil. Account-level calls are sent one by one in
 * deterministic order; storage slots are sent in JSON-RPC batches of
 * STORAGE_BATCH_SIZE (still loopback-only through LocalRpcClient).
 */
export async function seedPrestate(rpc: LocalRpcLike, rawPrestate: unknown): Promise<SeedAppliedSummary> {
  const plan = buildSeedCalls(rawPrestate);
  const nonStorage = plan.calls.filter((call) => call.method !== "anvil_setStorageAt");
  const storage = plan.calls.filter((call) => call.method === "anvil_setStorageAt");
  for (const call of nonStorage) {
    await rpc.request(call.method, call.params);
  }
  if (storage.length > 0) {
    if (typeof rpc.requestBatch === "function") {
      for (let offset = 0; offset < storage.length; offset += STORAGE_BATCH_SIZE) {
        await rpc.requestBatch(storage.slice(offset, offset + STORAGE_BATCH_SIZE), STORAGE_BATCH_SIZE);
      }
    } else {
      for (const call of storage) await rpc.request(call.method, call.params);
    }
  }
  const prestate = validatePrestate(rawPrestate);
  return {
    accounts: plan.summary.accounts,
    balances: plan.summary.balances,
    nonces: plan.summary.nonces,
    codes: plan.summary.codes,
    slots: plan.summary.slots,
    storageBatches: plan.summary.storageBatches,
    addresses: prestate.accounts.map((account) => account.address)
  };
}

// ---------------------------------------------------------------- result types

export interface OfflineEnvironmentReport extends BlockEnvironmentReport {
  readonly requestedBlockNumber: number | null;
  readonly genesisBlockNumber: number | null;
  readonly minedBlockNumber: number | null;
  readonly requestedGasLimit: string | null;
  readonly gasLimitSet: boolean;
  readonly localBlockGasLimit: string | null;
  readonly chainId: number | null;
  readonly envFieldsSet: readonly string[];
  readonly envFieldErrors: Readonly<Record<string, string>>;
  readonly prestateSenderNonce: string | null;
  readonly senderNonceSetTo: string | null;
}

export interface OfflineAnvilMetadata {
  readonly version: string | null;
  readonly host: "127.0.0.1";
  readonly port: number;
  readonly args: readonly string[];
  /** Always null for offline replay: no fork URL is passed. */
  readonly forkUrl: null;
  /** From `anvil_nodeInfo.forkConfig.forkUrl`, verified null after start. */
  readonly nodeForkUrl: string | null;
  readonly readyMs: number;
  readonly stopped: boolean;
}

export interface OfflineReplayResult {
  readonly mode: "offline";
  readonly tier: "C";
  readonly txHash: string;
  readonly comparison: ReplayComparison;
  readonly reasons: readonly DivergenceReason[];
  readonly divergenceSources: readonly DivergenceReason[];
  readonly chainTx: ChainTxReference | null;
  readonly localReceipt: LocalReceiptView | null;
  readonly anvil: OfflineAnvilMetadata | null;
  readonly environment: OfflineEnvironmentReport | null;
  readonly seeded: {
    readonly accounts: number;
    readonly slots: number;
    readonly balances: number;
    readonly nonces: number;
    readonly codes: number;
    readonly storageBatches: number;
    readonly addresses: readonly string[];
    readonly envFields: readonly string[];
  };
  readonly stateSource: typeof OFFLINE_STATE_SOURCE;
  readonly prestate: {
    readonly accounts: number;
    readonly slots: number;
    readonly source: SourceProvenance | null;
    readonly cached: boolean;
  } | null;
  readonly evidence: {
    readonly tier: "C";
    readonly mode: "offline";
    readonly txHash: string;
    readonly blockNumber: number | null;
    readonly blockHash: string | null;
    readonly comparedAt: string;
    readonly recorded: boolean;
    readonly label: "RECORDED" | null;
    readonly stateSource: typeof OFFLINE_STATE_SOURCE;
    readonly chainSource: SourceProvenance | null;
    readonly traceSource: SourceProvenance | null;
    readonly anvil: OfflineAnvilMetadata | null;
    readonly networking: {
      readonly forkUrlPassed: false;
      readonly anvilNodeForkUrl: string | null;
      /** False once tier-A data and prestate are loaded and Anvil starts. */
      readonly externalCallsDuringReplay: number;
    };
    readonly notes: readonly string[];
  };
  readonly elapsedMs: number;
}

export interface ReplayTraceClientLike {
  traceTransaction(
    hash: string,
    options: { tracer: "prestateTracer" }
  ): Promise<
    | { readonly ok: true; readonly data: unknown; readonly source: SourceProvenance; readonly cached: boolean }
    | { readonly ok: false; readonly error: { readonly kind: string; readonly message: string } }
  >;
}

export interface OfflineReplayOptions {
  readonly evm: ReplayEvmSource;
  readonly trace: ReplayTraceClientLike;
  readonly anvilBin?: string;
  readonly timeoutMs?: number;
  readonly readyTimeoutMs?: number;
  readonly logs?: (message: string) => void;
  readonly semaphore?: ReplaySemaphore;
  readonly expectedChainId?: number;
  /** Allow adding exactly the fee shortfall only. Default false (honest finding). */
  readonly allowFeeHeadroomTopUp?: boolean;
  // test seams
  readonly findPort?: () => Promise<number>;
  readonly startAnvil?: (options: AnvilNodeOptions, startOptions: StartAnvilOptions) => Promise<AnvilProcess>;
  readonly createLocalClient?: (url: string, timeoutMs: number) => LocalRpcLike;
  readonly anvilVersion?: string | null;
}

function toBigIntField(value: unknown): bigint | null {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^0x[0-9a-f]+$/i.test(value)) return BigInt(value);
  return null;
}

interface OfflineBlockContext {
  readonly number: number;
  readonly hash: string | null;
  readonly timestamp: bigint;
  readonly miner: string | null;
  readonly baseFeePerGas: bigint | null;
  readonly gasLimit: bigint | null;
}

function blockContext(raw: unknown): OfflineBlockContext | null {
  if (raw === null || typeof raw !== "object") return null;
  const block = raw as Record<string, unknown>;
  const number = toBigIntField(block["number"]);
  const timestamp = toBigIntField(block["timestamp"]);
  if (number === null || timestamp === null) return null;
  const gasLimit = block["gasLimit"] === null || block["gasLimit"] === undefined ? null : toBigIntField(block["gasLimit"]);
  return {
    number: Number(number),
    hash: typeof block["hash"] === "string" ? block["hash"].toLowerCase() : null,
    timestamp,
    miner: typeof block["miner"] === "string" ? block["miner"].toLowerCase() : null,
    baseFeePerGas: block["baseFeePerGas"] === null || block["baseFeePerGas"] === undefined ? null : toBigIntField(block["baseFeePerGas"]),
    gasLimit
  };
}

function isSupportedType(tx: Transaction): boolean {
  return tx.type === "legacy" || tx.type === "eip2930" || tx.type === "eip1559";
}

function requiredGasFunds(tx: Transaction): bigint {
  if (tx.type === "eip1559") return tx.gas * tx.maxFeePerGas + tx.value;
  const gasPrice = "gasPrice" in tx && tx.gasPrice !== undefined ? tx.gasPrice : ("maxFeePerGas" in tx && tx.maxFeePerGas !== undefined ? tx.maxFeePerGas : 0n);
  return tx.gas * gasPrice + tx.value;
}

function isoNow(): string {
  return new Date().toISOString();
}

function offlineBase(
  txHash: string,
  startedAt: number,
  reasons: DivergenceReason[],
  chainTx: ChainTxReference | null,
  chainSource: SourceProvenance | null,
  traceSource: SourceProvenance | null,
  prestate: OfflineReplayResult["prestate"],
  anvil: OfflineAnvilMetadata | null,
  extra: Partial<OfflineReplayResult> = {}
): OfflineReplayResult {
  const recorded = chainSource?.recorded === true || traceSource?.recorded === true;
  const seeded = extra.seeded ?? { accounts: 0, slots: 0, balances: 0, nonces: 0, codes: 0, storageBatches: 0, addresses: [], envFields: [] };
  const evidence: OfflineReplayResult["evidence"] = {
    tier: "C",
    mode: "offline",
    txHash,
    blockNumber: chainTx?.block?.number ?? (chainTx?.tx.blockNumber != null ? Number(chainTx.tx.blockNumber) : null),
    blockHash: chainTx?.block?.hash ?? chainTx?.tx.blockHash ?? null,
    comparedAt: isoNow(),
    recorded,
    label: recorded ? "RECORDED" : null,
    stateSource: OFFLINE_STATE_SOURCE,
    chainSource,
    traceSource,
    anvil,
    networking: {
      forkUrlPassed: false,
      anvilNodeForkUrl: anvil?.nodeForkUrl ?? null,
      externalCallsDuringReplay: 0
    },
    notes: [
      "Tier C: local reproduction on a NON-FORKED Anvil seeded from tier-B prestateTracer output; never presented as tier A.",
      "No --fork-url is passed. Tier-A data and the tier-B prestate are loaded before Anvil starts; the execution phase talks only to 127.0.0.1."
    ]
  };
  return {
    mode: "offline",
    tier: "C",
    txHash,
    comparison: "NOT_COMPARABLE",
    reasons,
    divergenceSources: [],
    chainTx,
    localReceipt: null,
    anvil,
    environment: null,
    seeded,
    stateSource: OFFLINE_STATE_SOURCE,
    prestate,
    elapsedMs: Date.now() - startedAt,
    ...extra,
    evidence
  };
}

async function executeOffline(
  hash: string,
  options: OfflineReplayOptions,
  startedAt: number,
  state: { anvil: AnvilProcess | null; meta: OfflineAnvilMetadata | null }
): Promise<OfflineReplayResult> {
  const expectedChainId = options.expectedChainId ?? 400;

  // 1. Tier-A reference data (read-only, before Anvil exists).
  let tx: Transaction | null;
  try {
    tx = await options.evm.getTransaction(hash);
  } catch (error) {
    return offlineBase(hash, startedAt, [
      { code: "missing-transaction", kind: "not-comparable", message: `Could not load transaction ${hash}: ${error instanceof Error ? error.message : String(error)}` }
    ], null, null, null, null, null);
  }
  const chainSource = options.evm.source();
  if (tx === null) {
    return offlineBase(hash, startedAt, [
      { code: "missing-transaction", kind: "not-comparable", message: `Transaction ${hash} was not found on chain` }
    ], null, chainSource, null, null, null);
  }
  let receipt: TransactionReceipt | null = null;
  try {
    receipt = await options.evm.getTransactionReceipt(hash);
  } catch (error) {
    const txRef: ChainTxReference = { tx, receipt: null, block: null, source: chainSource, recorded: chainSource.recorded, label: chainSource.recorded ? "RECORDED" : null };
    if (error instanceof LegacyChain100ReceiptError) {
      return offlineBase(hash, startedAt, [
        { code: "legacy-chain-100-receipt", kind: "not-comparable", message: `ME legacy chain-100 receipt bug: ${error.rpcMessage}. No on-chain receipt exists to compare against.` }
      ], txRef, chainSource, null, null, null);
    }
    return offlineBase(hash, startedAt, [
      { code: "missing-receipt", kind: "not-comparable", message: `Could not load receipt for ${hash}: ${error instanceof Error ? error.message : String(error)}` }
    ], txRef, chainSource, null, null, null);
  }
  if (receipt === null) {
    const txRef: ChainTxReference = { tx, receipt: null, block: null, source: chainSource, recorded: chainSource.recorded, label: chainSource.recorded ? "RECORDED" : null };
    return offlineBase(hash, startedAt, [
      { code: "missing-receipt", kind: "not-comparable", message: "The node returned no receipt for this transaction" }
    ], txRef, chainSource, null, null, null);
  }
  if (tx.blockNumber === null || tx.blockHash === null) {
    const txRef: ChainTxReference = { tx, receipt, block: null, source: chainSource, recorded: chainSource.recorded, label: chainSource.recorded ? "RECORDED" : null };
    return offlineBase(hash, startedAt, [
      { code: "missing-block", kind: "not-comparable", message: "Transaction is not mined (no block number)" }
    ], txRef, chainSource, null, null, null);
  }

  let blockRaw: unknown = null;
  try {
    blockRaw = await options.evm.getBlockByNumber(Number(tx.blockNumber));
  } catch {
    blockRaw = null;
  }
  const blockCtx = blockContext(blockRaw);
  const chainTx: ChainTxReference = {
    tx,
    receipt,
    block: blockCtx === null
      ? null
      : { number: blockCtx.number, hash: blockCtx.hash, timestamp: blockCtx.timestamp, miner: blockCtx.miner, baseFeePerGas: blockCtx.baseFeePerGas },
    source: chainSource,
    recorded: chainSource.recorded,
    label: chainSource.recorded ? "RECORDED" : null
  };
  if (blockCtx === null) {
    return offlineBase(hash, startedAt, [
      { code: "missing-block", kind: "not-comparable", message: `Block ${tx.blockNumber} was not found on chain` }
    ], chainTx, chainSource, null, null, null);
  }
  if (!isSupportedType(tx)) {
    return offlineBase(hash, startedAt, [
      { code: "unsupported-tx-type", kind: "not-comparable", message: `Transaction type ${String(tx.type)} is not supported by offline replay` }
    ], chainTx, chainSource, null, null, null);
  }

  // 2. Tier-B prestateTracer (still before Anvil starts).
  let traceResult: Awaited<ReturnType<ReplayTraceClientLike["traceTransaction"]>>;
  try {
    traceResult = await options.trace.traceTransaction(hash, { tracer: "prestateTracer" });
  } catch (error) {
    return offlineBase(hash, startedAt, [
      { code: "prestate-unavailable", kind: "not-comparable", message: `prestateTracer failed: ${error instanceof Error ? error.message : String(error)}` }
    ], chainTx, chainSource, null, null, null);
  }
  if (!traceResult.ok) {
    return offlineBase(hash, startedAt, [
      {
        code: "prestate-unavailable",
        kind: "not-comparable",
        message: `prestateTracer unavailable (${traceResult.error.kind}): ${traceResult.error.message}`
      }
    ], chainTx, chainSource, null, null, null);
  }
  const traceSource = traceResult.source;
  let normalized;
  try {
    normalized = validatePrestate(traceResult.data);
  } catch (error) {
    return offlineBase(hash, startedAt, [
      { code: "prestate-invalid", kind: "not-comparable", message: `prestateTracer output rejected: ${error instanceof Error ? error.message : String(error)}` }
    ], chainTx, chainSource, traceSource, null, null);
  }
  const prestateInfo: OfflineReplayResult["prestate"] = {
    accounts: normalized.accountCount,
    slots: normalized.slotCount,
    source: traceSource,
    cached: traceResult.cached
  };

  // 3. Start NON-FORKED Anvil placed at the original block number/timestamp.
  const findPort = options.findPort ?? (await import("./anvil.js")).findFreeLoopbackPort;
  const startImpl = options.startAnvil ?? startAnvilNode;
  let port: number;
  try {
    port = await findPort();
  } catch (error) {
    return offlineBase(hash, startedAt, [
      { code: "fork-failed", kind: "not-comparable", message: `Could not allocate a loopback port: ${error instanceof Error ? error.message : String(error)}` }
    ], chainTx, chainSource, traceSource, prestateInfo, null);
  }
  const genesisNumber = Math.max(0, blockCtx.number - 1);
  const genesisTimestamp = Math.max(0, Number(blockCtx.timestamp) - 1);
  const versionBefore = options.anvilVersion !== undefined ? options.anvilVersion : readAnvilVersion(options.anvilBin).version;
  let proc: AnvilProcess;
  try {
    proc = await startImpl(
      {
        port,
        chainId: expectedChainId,
        blockNumber: genesisNumber,
        timestamp: genesisTimestamp,
        ...(blockCtx.baseFeePerGas === null ? {} : { baseFeePerGas: blockCtx.baseFeePerGas }),
        ...(blockCtx.gasLimit === null ? {} : { gasLimit: blockCtx.gasLimit }),
        devAccounts: 0,
        ...(options.anvilBin === undefined ? {} : { anvilBin: options.anvilBin }),
        ...(options.readyTimeoutMs === undefined ? {} : { readyTimeoutMs: options.readyTimeoutMs }),
        ...(options.logs === undefined ? {} : { logs: options.logs })
      },
      {}
    );
  } catch (error) {
    return offlineBase(hash, startedAt, [
      {
        code: "fork-failed",
        kind: "not-comparable",
        message: `Non-forked Anvil failed to start: ${error instanceof Error ? error.message : String(error)}`,
        details: error instanceof ReplayError && error.details !== undefined ? error.details : {}
      }
    ], chainTx, chainSource, traceSource, prestateInfo, null);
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
    // Verify this really is a non-forked node and check its chain ID.
    const localChainId = fromHexNumber(await rpc.request("eth_chainId"), "eth_chainId");
    if (localChainId !== expectedChainId) {
      return offlineBase(hash, startedAt, [
        { code: "fork-failed", kind: "not-comparable", message: `Local chain ID ${localChainId} does not match expected ME chain ID ${expectedChainId}` }
      ], chainTx, chainSource, traceSource, prestateInfo, makeMeta(false, null));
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
    const extraReasons: DivergenceReason[] = [];
    if (!nodeForkChecked || nodeForkUrl !== null) {
      extraReasons.push({
        code: "fork-failed",
        kind: "not-comparable",
        message: nodeForkUrl === null
          ? "Could not verify that Anvil is non-forked (anvil_nodeInfo did not report forkConfig.forkUrl)"
          : `Anvil reported an unexpected fork URL ${nodeForkUrl}`
      });
      return offlineBase(hash, startedAt, extraReasons, chainTx, chainSource, traceSource, prestateInfo, metaNow);
    }
    for (const arg of proc.args) {
      if (arg === "--fork-url" || arg === "--fork-transaction-hash" || arg === "--fork-block-number") {
        return offlineBase(hash, startedAt, [
          { code: "fork-failed", kind: "not-comparable", message: `Unexpected fork flag in offline Anvil argv: ${arg}` }
        ], chainTx, chainSource, traceSource, prestateInfo, metaNow);
      }
    }

    // 4. Seed the touched pre-state (loopback only).
    const seeded = await seedPrestate(rpc, traceResult.data);

    // 4b. Nonce reconciliation. A transaction can only execute when the
    //     account nonce equals tx.nonce. Ethermint's prestateTracer has been
    //     observed reporting the sender nonce one lower than the transaction
    //     nonce (0x57a8: 15745 vs 15746; 0x4293: 12181 vs 12182; 0x6460: 5 vs 6).
    //     Seeding it verbatim leaves the tx pending. The sender nonce is set to
    //     tx.nonce, and any difference is recorded as an explicit divergence
    //     source (never hidden).
    const prestateSenderNonce = fromHexBigInt(
      await rpc.request("eth_getTransactionCount", [tx.from, "latest"]),
      "eth_getTransactionCount"
    );
    let senderNonceSetTo: string | null = null;
    if (prestateSenderNonce !== BigInt(tx.nonce)) {
      await rpc.request("anvil_setNonce", [tx.from, toHexQuantity(tx.nonce)]);
      senderNonceSetTo = tx.nonce.toString();
    }

    // 5. Block environment: coinbase, base fee, gas limit, timestamp.
    const envFieldsSet: string[] = [];
    const envFieldErrors: Record<string, string> = {};
    if (blockCtx.miner !== null) {
      try {
        await rpc.request("anvil_setCoinbase", [blockCtx.miner]);
        envFieldsSet.push("coinbase");
      } catch (error) {
        envFieldErrors["coinbase"] = error instanceof Error ? error.message : String(error);
      }
    }
    if (blockCtx.baseFeePerGas !== null) {
      try {
        await rpc.request("anvil_setNextBlockBaseFeePerGas", [toHexQuantity(blockCtx.baseFeePerGas)]);
        envFieldsSet.push("baseFeePerGas");
      } catch (error) {
        envFieldErrors["baseFeePerGas"] = error instanceof Error ? error.message : String(error);
      }
    }
    if (blockCtx.gasLimit !== null) {
      try {
        await rpc.request("anvil_setBlockGasLimit", [toHexQuantity(blockCtx.gasLimit)]);
        envFieldsSet.push("gasLimit");
      } catch (error) {
        envFieldErrors["gasLimit"] = error instanceof Error ? error.message : String(error);
      }
    }
    let timestampSet = false;
    let timestampSetError: string | null = null;
    try {
      await rpc.request("evm_setNextBlockTimestamp", [toHexQuantity(blockCtx.timestamp)]);
      timestampSet = true;
      envFieldsSet.push("timestamp");
    } catch (error) {
      timestampSetError = error instanceof Error ? error.message : String(error);
      envFieldErrors["timestamp"] = timestampSetError;
    }
    envFieldsSet.push("blockNumber(genesis --number)");

    // 6. Impersonate the sender; use the seeded pre-state balance verbatim.
    await rpc.request("anvil_impersonateAccount", [tx.from]);
    envFieldsSet.push("impersonate");
    const localBalance = fromHexBigInt(await rpc.request("eth_getBalance", [tx.from, "latest"]), "eth_getBalance");
    const requiredFunds = requiredGasFunds(tx);
    let balanceToppedUp = false;
    let topUpFrom: string | null = null;
    let topUpTo: string | null = null;
    const environmentReasons: DivergenceReason[] = [];
    if (senderNonceSetTo !== null) {
      environmentReasons.push({
        code: "prestate-nonce-adjusted",
        kind: "environment",
        message: `prestateTracer reported sender nonce ${prestateSenderNonce} but the transaction nonce is ${tx.nonce}; seeded nonce was changed to ${tx.nonce} so the transaction could execute (recorded divergence source).`,
        details: { sender: tx.from, prestateNonce: prestateSenderNonce.toString(), txNonce: tx.nonce.toString() }
      });
    }

    if (localBalance < requiredFunds) {
      if (options.allowFeeHeadroomTopUp === true) {
        const newBalance = requiredFunds;
        await rpc.request("anvil_setBalance", [tx.from, toHexQuantity(newBalance)]);
        balanceToppedUp = true;
        topUpFrom = localBalance.toString();
        topUpTo = newBalance.toString();
        environmentReasons.push({
          code: "balance-topped-up",
          kind: "environment",
          message: `Seeded sender balance ${localBalance} wei cannot cover gas+value ${requiredFunds} wei; added exactly ${(newBalance - localBalance).toString()} wei so the tx could execute (changes pre-state; divergence source).`,
          details: { sender: tx.from, from: topUpFrom, to: topUpTo, requiredFunds: requiredFunds.toString(), delta: (newBalance - localBalance).toString() }
        });
      }
    }

    // 7. Send the original transaction, mine, fetch the receipt.
    let localHashRaw: unknown;
    try {
      const sendObject = buildLocalSendObject(tx);
      localHashRaw = await rpc.request("eth_sendTransaction", [sendObject]);
    } catch (error) {
      if (localBalance < requiredFunds && error instanceof LocalRpcError) {
        return offlineBase(hash, startedAt, [
          {
            code: "insufficient-prestate-balance",
            kind: "not-comparable",
            message: `Seeded pre-state balance ${localBalance} wei cannot cover gas+value ${requiredFunds} wei and no top-up is allowed: ${error.message}`,
            details: { sender: tx.from, balance: localBalance.toString(), requiredFunds: requiredFunds.toString() }
          }
        ], chainTx, chainSource, traceSource, prestateInfo, metaNow);
      }
      throw error;
    }
    if (typeof localHashRaw !== "string" || !/^0x[0-9a-f]{64}$/i.test(localHashRaw)) {
      throw new ReplayError("LOCAL_RPC", "eth_sendTransaction returned an unexpected hash");
    }
    const localHash = localHashRaw.toLowerCase();
    await rpc.request("evm_mine", []);
    const localRaw = await rpc.request("eth_getTransactionReceipt", [localHash]);
    const localReceipt: LocalReceiptView | null = parseLocalReceipt(localRaw, localHash);
    if (localReceipt === null) throw new ReplayError("LOCAL_RPC", `Local Anvil did not return a valid receipt for ${localHash} (raw: ${JSON.stringify(localRaw).slice(0, 200)})`);

    // 8. Read back the mined block environment.
    let latestBlockRaw: unknown = null;
    try {
      latestBlockRaw = await rpc.request("eth_getBlockByNumber", ["latest", false]);
    } catch {
      latestBlockRaw = null;
    }
    const applied = blockContext(latestBlockRaw);

    if (timestampSet && applied !== null && applied.timestamp !== blockCtx.timestamp) {
      environmentReasons.push({
        code: "timestamp-adjusted",
        kind: "environment",
        message: `Local block timestamp ${applied.timestamp} differs from the original block timestamp ${blockCtx.timestamp}`,
        details: { originalTimestamp: blockCtx.timestamp.toString(), localTimestamp: applied.timestamp.toString() }
      });
    }
    if (blockCtx.miner !== null && applied?.miner != null && applied.miner !== blockCtx.miner) {
      environmentReasons.push({
        code: "coinbase-adjusted",
        kind: "environment",
        message: `Local block coinbase ${applied.miner} differs from the original block miner ${blockCtx.miner}`
      });
    }
    if (blockCtx.baseFeePerGas !== null && applied?.baseFeePerGas != null && applied.baseFeePerGas !== blockCtx.baseFeePerGas) {
      environmentReasons.push({
        code: "base-fee-adjusted",
        kind: "environment",
        message: `Local block base fee ${applied.baseFeePerGas} differs from the original block base fee ${blockCtx.baseFeePerGas}`
      });
    }
    if (applied !== null && applied.number !== blockCtx.number) {
      environmentReasons.push({
        code: "block-number-adjusted",
        kind: "environment",
        message: `Local mined block number ${applied.number} differs from the original block number ${blockCtx.number}`
      });
    }

    const environment: OfflineEnvironmentReport = {
      requestedTimestamp: blockCtx.timestamp.toString(),
      timestampSet,
      timestampSetError,
      requestedCoinbase: blockCtx.miner,
      coinbaseSet: envFieldsSet.includes("coinbase"),
      requestedBaseFee: blockCtx.baseFeePerGas === null ? null : blockCtx.baseFeePerGas.toString(),
      baseFeeSet: envFieldsSet.includes("baseFeePerGas"),
      balanceToppedUp,
      topUpFrom,
      topUpTo,
      localBlockTimestamp: applied?.timestamp === null || applied?.timestamp === undefined ? null : applied.timestamp.toString(),
      localBlockMiner: applied?.miner ?? null,
      localBlockBaseFee: applied?.baseFeePerGas === null || applied?.baseFeePerGas === undefined ? null : applied.baseFeePerGas.toString(),
      requestedBlockNumber: blockCtx.number,
      genesisBlockNumber: genesisNumber,
      minedBlockNumber: applied?.number ?? null,
      requestedGasLimit: blockCtx.gasLimit === null ? null : blockCtx.gasLimit.toString(),
      gasLimitSet: envFieldsSet.includes("gasLimit"),
      localBlockGasLimit: applied?.gasLimit === null || applied?.gasLimit === undefined ? null : applied.gasLimit.toString(),
      chainId: localChainId,
      envFieldsSet: [...envFieldsSet],
      envFieldErrors,
      prestateSenderNonce: prestateSenderNonce.toString(),
      senderNonceSetTo
    };

    // 9. Compare with the tier-A on-chain receipt using Task 05's comparison.
    const outcome = compareReceipts(receipt, localReceipt, tx.gas);
    const reasons = [...outcome.reasons, ...environmentReasons];
    const divergenceSources = [...outcome.reasons.filter((reason) => reason.kind === "environment"), ...environmentReasons];

    await proc.stop();
    stopped = true;
    const metaFinal = makeMeta(true, nodeForkUrl);
    return offlineBase(hash, startedAt, reasons, chainTx, chainSource, traceSource, prestateInfo, metaFinal, {
      comparison: outcome.comparison,
      divergenceSources,
      localReceipt,
      environment,
      seeded: {
        accounts: seeded.accounts,
        slots: seeded.slots,
        balances: seeded.balances,
        nonces: seeded.nonces,
        codes: seeded.codes,
        storageBatches: seeded.storageBatches,
        addresses: seeded.addresses,
        envFields: [...envFieldsSet]
      }
    });
  } finally {
    if (!stopped) {
      try {
        await proc.stop();
      } catch {
        // stop() is idempotent
      }
    }
    rpc.close?.();
  }
}

function timeoutFailure(
  hash: string,
  startedAt: number,
  timeoutMs: number,
  anvil: OfflineAnvilMetadata | null
): OfflineReplayResult {
  return offlineBase(hash, startedAt, [
    { code: "anvil-timeout", kind: "not-comparable", message: new ReplayTimeoutError(timeoutMs).message }
  ], null, null, null, null, anvil);
}

/**
 * Replay a historical ME transaction fully offline: tier-B prestateTracer
 * output seeds a non-forked loopback Anvil, the original transaction is sent
 * and mined locally, and the local receipt is compared with the on-chain
 * receipt. Always returns a tier-C result with `stateSource: "B:prestateTracer"`.
 */
export async function replayOfflineTransaction(hashInput: string, options: OfflineReplayOptions): Promise<OfflineReplayResult> {
  const startedAt = Date.now();
  let hash: string;
  try {
    hash = normalizeEthHash(hashInput);
  } catch (error) {
    return offlineBase(typeof hashInput === "string" ? hashInput.slice(0, 120) : "", startedAt, [
      { code: "invalid-input", kind: "not-comparable", message: error instanceof Error ? error.message : "Invalid transaction hash" }
    ], null, null, null, null, null);
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_REPLAY_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 600_000) {
    return offlineBase(hash, startedAt, [
      { code: "invalid-input", kind: "not-comparable", message: "timeoutMs must be between 1,000 and 600,000 ms" }
    ], null, null, null, null, null);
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
      return await Promise.race([executeOffline(hash, options, startedAt, state), timeoutPromise]);
    } catch (error) {
      if (state.anvil !== null) {
        try {
          await state.anvil.stop();
        } catch {
          // ignore
        }
      }
      const code: DivergenceReason["code"] =
        error instanceof ReplayTimeoutError || (error instanceof ReplayError && error.code === "ANVIL_TIMEOUT")
          ? "anvil-timeout"
          : error instanceof ReplayError && (error.code === "ANVIL_START" || error.code === "NO_PORT" || error.code === "NO_ANVIL")
            ? "fork-failed"
            : error instanceof ReplayError && error.code === "INVALID_INPUT"
              ? "prestate-invalid"
              : error instanceof LocalRpcError
                ? "replay-error"
                : "replay-error";
      const meta: OfflineAnvilMetadata | null = state.meta !== null
        ? { ...state.meta, stopped: true }
        : state.anvil === null ? null : {
            version: state.anvil.version ?? options.anvilVersion ?? readAnvilVersion(options.anvilBin).version,
            host: "127.0.0.1",
            port: state.anvil.port,
            args: state.anvil.args,
            forkUrl: null,
            nodeForkUrl: null,
            readyMs: state.anvil.readyMs,
            stopped: true
          };
      options.logs?.(`offline replay failed: ${error instanceof Error ? error.message : String(error)}`);
      if (error instanceof ReplayTimeoutError) return timeoutFailure(hash, startedAt, timeoutMs, meta);
      return offlineBase(hash, startedAt, [
        { code, kind: "not-comparable", message: error instanceof Error ? error.message : String(error) }
      ], null, null, null, null, meta);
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
export { endpointFingerprint };
export type { PrestateAccount, PrestateTrace };
