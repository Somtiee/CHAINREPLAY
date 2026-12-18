/**
 * Types for the replay engine (tier C: local reproduction).
 *
 * The result of a replay is always tier C, never presented as tier A. The
 * original transaction and receipt fetched from ME are kept as a tier-A
 * reference so the comparison is explicit and auditable.
 */

import type { Block, Transaction, TransactionReceipt } from "viem";
import type { SourceProvenance } from "../me-adapter/types.js";

/**
 * `fork` is implemented in Task 05. `offline` (Task 06) and `what-if` (task D)
 * are reserved and intentionally not implemented yet.
 */
export type ReplayMode = "fork" | "offline" | "what-if";

export type ReplayComparison = "MATCH" | "DIVERGENT" | "NOT_COMPARABLE";

export type DivergenceReasonCode =
  | "status-mismatch"
  | "gas-used-mismatch"
  | "logs-mismatch"
  | "missing-receipt"
  | "legacy-chain-100-receipt"
  | "missing-transaction"
  | "missing-block"
  | "unsupported-tx-type"
  | "fork-failed"
  | "anvil-timeout"
  | "replay-error"
  | "invalid-input"
  | "timestamp-adjusted"
  | "balance-topped-up"
  | "coinbase-adjusted"
  | "base-fee-adjusted"
  | "ethermint-failed-tx-gas-accounting"
  | "fork-at-parent-block"
  | "block-number-adjusted"
  | "prestate-unavailable"
  | "prestate-invalid"
  | "insufficient-prestate-balance"
  | "prestate-nonce-adjusted";

export type DivergenceReasonKind = "mismatch" | "not-comparable" | "environment";

/**
 * An explicit, machine-readable reason. `mismatch` and `not-comparable` entries
 * drive the comparison outcome; `environment` entries record a divergence
 * source that was adjusted or observed locally (never hidden).
 */
export interface DivergenceReason {
  readonly code: DivergenceReasonCode;
  readonly kind: DivergenceReasonKind;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface ReplayLogView {
  readonly address: string;
  readonly topics: readonly string[];
  readonly data: string;
  readonly logIndex: number | null;
}

export interface LocalReceiptView {
  readonly txHash: string;
  readonly blockNumber: number;
  readonly blockHash: string;
  readonly status: "success" | "reverted";
  readonly statusHex: "0x0" | "0x1";
  readonly gasUsed: bigint;
  readonly effectiveGasPrice: bigint | null;
  readonly type: string | null;
  readonly contractAddress: string | null;
  readonly logs: readonly ReplayLogView[];
}

export interface AnvilMetadata {
  readonly version: string | null;
  /** Anvil is never bound to anything other than loopback. */
  readonly host: "127.0.0.1";
  readonly port: number;
  readonly args: readonly string[];
  readonly forkRpcHost: string;
  readonly forkRpcFingerprint: string;
  readonly forkHeadBlock: number | null;
  readonly readyMs: number;
  readonly stopped: boolean;
}

export interface ChainBlockReference {
  readonly number: number;
  readonly hash: string | null;
  readonly timestamp: bigint | null;
  readonly miner: string | null;
  readonly baseFeePerGas: bigint | null;
}

/** Tier-A reference kept alongside the tier-C result. */
export interface ChainTxReference {
  readonly tx: Transaction;
  readonly receipt: TransactionReceipt | null;
  readonly block: ChainBlockReference | null;
  readonly source: SourceProvenance;
  readonly recorded: boolean;
  readonly label: "RECORDED" | null;
}

/**
 * What was applied to the local fork block environment and sender balance.
 * Every adjustment made is also listed in `ReplayResult.divergenceSources`.
 */
export interface BlockEnvironmentReport {
  readonly requestedTimestamp: string | null;
  readonly timestampSet: boolean;
  readonly timestampSetError: string | null;
  readonly requestedCoinbase: string | null;
  readonly coinbaseSet: boolean;
  readonly requestedBaseFee: string | null;
  readonly baseFeeSet: boolean;
  readonly balanceToppedUp: boolean;
  readonly topUpFrom: string | null;
  readonly topUpTo: string | null;
  readonly localBlockTimestamp: string | null;
  readonly localBlockMiner: string | null;
  readonly localBlockBaseFee: string | null;
}

export interface ReplayEvidence {
  readonly tier: "C";
  readonly mode: ReplayMode;
  readonly txHash: string;
  readonly blockNumber: number | null;
  readonly blockHash: string | null;
  readonly comparedAt: string;
  /** True only when the tier-A chain data came from recorded fixtures. */
  readonly recorded: boolean;
  readonly label: "RECORDED" | null;
  readonly chainSource: SourceProvenance | null;
  readonly forkRpc: { readonly host: string; readonly fingerprint: string } | null;
  readonly anvil: AnvilMetadata | null;
  readonly notes: readonly string[];
}

export interface ReplayResult {
  readonly mode: ReplayMode;
  /** Every replay result is tier C evidence, never tier A. */
  readonly tier: "C";
  readonly txHash: string;
  readonly comparison: ReplayComparison;
  /** Mismatch or not-comparable reasons that determine `comparison`. */
  readonly reasons: readonly DivergenceReason[];
  /** Recorded environment adjustments and known ME/Anvil divergence sources. */
  readonly divergenceSources: readonly DivergenceReason[];
  readonly chainTx: ChainTxReference | null;
  readonly localReceipt: LocalReceiptView | null;
  readonly anvil: AnvilMetadata | null;
  readonly environment: BlockEnvironmentReport | null;
  readonly evidence: ReplayEvidence;
  /**
   * Local callTracer frame captured from the loopback Anvil (`debug_traceTransaction`)
   * when `captureLocalTrace` was requested. Tier C local trace, never tier B.
   */
  readonly localTrace?: ReplayLocalTrace | null;
  readonly elapsedMs: number;
}

export interface ReplayLocalTrace {
  readonly tracer: "callTracer";
  readonly txHash: string;
  /** Raw callTracer frame from the local Anvil (untrusted shape, normalised by the consumer). */
  readonly frame: unknown;
  readonly capturedAt: string;
}

/** Structural subset of `EvmRpcClient` used by fork replay (injectable in tests). */
export interface ReplayEvmSource {
  getTransaction(hash: string): Promise<Transaction | null>;
  getTransactionReceipt(hash: string): Promise<TransactionReceipt | null>;
  getBlockByNumber(blockNumber: number): Promise<Block | null>;
  source(): SourceProvenance;
}
