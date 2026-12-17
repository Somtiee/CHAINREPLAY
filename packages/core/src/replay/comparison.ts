/**
 * Pure receipt comparison: on-chain tier-A receipt vs local tier-C receipt.
 *
 * No I/O, no network, no process spawning. Every check is exact:
 * - status (`success` / `reverted`)
 * - gasUsed (exact wei-for-gas equality; a delta is reported if divergent)
 * - logs: same count, and for each index same address, topics (in order) and data
 *
 * A revert is a normal outcome, not a tool error: a reverted on-chain tx that
 * reverts locally with the same gas and logs is a MATCH.
 */

import type { TransactionReceipt } from "viem";
import type {
  DivergenceReason,
  LocalReceiptView,
  ReplayComparison,
  ReplayLogView
} from "./types.js";

export interface ComparisonChecks {
  readonly statusEqual: boolean;
  readonly gasUsedEqual: boolean;
  readonly logCountEqual: boolean;
  readonly logAddressEqual: boolean;
  readonly logTopicsEqual: boolean;
  readonly logDataEqual: boolean;
  readonly gasUsedDelta: bigint | null;
  readonly firstLogMismatchIndex: number | null;
}

export interface ComparisonOutcome {
  readonly comparison: ReplayComparison;
  readonly reasons: readonly DivergenceReason[];
  readonly checks: ComparisonChecks;
}

/** Normalised log shape compared by the engine. */
export interface ComparableLog {
  readonly address: string;
  readonly topics: readonly string[];
  readonly data: string;
}

export function chainLogsToComparable(logs: readonly { address: string; topics: readonly string[]; data: string }[]): ComparableLog[] {
  return logs.map((log) => ({
    address: log.address.toLowerCase(),
    topics: log.topics.map((topic) => topic.toLowerCase()),
    data: log.data.toLowerCase()
  }));
}

export function localLogsToComparable(logs: readonly ReplayLogView[]): ComparableLog[] {
  return logs.map((log) => ({
    address: log.address.toLowerCase(),
    topics: log.topics.map((topic) => topic.toLowerCase()),
    data: log.data.toLowerCase()
  }));
}

function hexQuantity(value: bigint): string {
  return `0x${value.toString(16)}`;
}

/**
 * Compare a local replay receipt with the on-chain receipt. `txGasLimit` is the
 * original transaction gas limit, used only to explain the known Ethermint
 * failed-transaction accounting divergence when a reverted tx's on-chain
 * gasUsed equals its gas limit while the local gasUsed is lower.
 */
export function compareReceipts(
  chainReceipt: Pick<TransactionReceipt, "status" | "gasUsed" | "logs">,
  localReceipt: Pick<LocalReceiptView, "status" | "gasUsed" | "logs">,
  txGasLimit?: bigint
): ComparisonOutcome {
  const reasons: DivergenceReason[] = [];
  const chainLogs = chainLogsToComparable(chainReceipt.logs);
  const localLogs = localLogsToComparable(localReceipt.logs);

  const statusEqual = chainReceipt.status === localReceipt.status;
  if (!statusEqual) {
    reasons.push({
      code: "status-mismatch",
      kind: "mismatch",
      message: `Local status ${localReceipt.status} differs from on-chain status ${chainReceipt.status}`,
      details: { chainStatus: chainReceipt.status, localStatus: localReceipt.status }
    });
  }

  const gasUsedEqual = chainReceipt.gasUsed === localReceipt.gasUsed;
  const gasUsedDelta = localReceipt.gasUsed - chainReceipt.gasUsed;
  if (!gasUsedEqual) {
    reasons.push({
      code: "gas-used-mismatch",
      kind: "mismatch",
      message: `Local gasUsed ${localReceipt.gasUsed} differs from on-chain gasUsed ${chainReceipt.gasUsed} (delta ${gasUsedDelta})`,
      details: {
        chainGasUsed: chainReceipt.gasUsed.toString(),
        localGasUsed: localReceipt.gasUsed.toString(),
        delta: gasUsedDelta.toString()
      }
    });

    // Known ME/Ethermint divergence source: a failed tx consumes much more gas
    // in Ethermint's receipt/Cosmos events (observed 1,000,000 for a 2,000,000
    // gas-limit tx) while London EVM (Anvil) charges only the executed gas.
    // The mismatch stays; this only explains it.
    if (
      chainReceipt.status === "reverted" &&
      localReceipt.status === "reverted" &&
      chainReceipt.gasUsed > localReceipt.gasUsed
    ) {
      reasons.push({
        code: "ethermint-failed-tx-gas-accounting",
        kind: "environment",
        message:
          "Both receipts are reverted, but the on-chain receipt reports a higher gasUsed than local London execution (observed Ethermint failed-tx gas accounting).",
        details: {
          chainGasUsed: chainReceipt.gasUsed.toString(),
          localGasUsed: localReceipt.gasUsed.toString(),
          ...(txGasLimit === undefined ? {} : { txGasLimit: txGasLimit.toString() })
        }
      });
    }
  }

  const logCountEqual = chainLogs.length === localLogs.length;
  let logAddressEqual = true;
  let logTopicsEqual = true;
  let logDataEqual = true;
  let firstLogMismatchIndex: number | null = null;

  if (!logCountEqual) {
    reasons.push({
      code: "logs-mismatch",
      kind: "mismatch",
      message: `Local emitted ${localLogs.length} logs, on-chain emitted ${chainLogs.length} logs`,
      details: { chainLogCount: chainLogs.length, localLogCount: localLogs.length }
    });
    firstLogMismatchIndex = Math.min(chainLogs.length, localLogs.length);
  }

  const common = Math.min(chainLogs.length, localLogs.length);
  for (let i = 0; i < common; i += 1) {
    const chainLog = chainLogs[i];
    const localLog = localLogs[i];
    if (chainLog === undefined || localLog === undefined) continue;
    const addressEqual = chainLog.address === localLog.address;
    const topicsEqual =
      chainLog.topics.length === localLog.topics.length &&
      chainLog.topics.every((topic, index) => topic === localLog.topics[index]);
    const dataEqual = chainLog.data === localLog.data;
    if (!addressEqual) logAddressEqual = false;
    if (!topicsEqual) logTopicsEqual = false;
    if (!dataEqual) logDataEqual = false;
    if (!addressEqual || !topicsEqual || !dataEqual) {
      if (firstLogMismatchIndex === null) firstLogMismatchIndex = i;
      reasons.push({
        code: "logs-mismatch",
        kind: "mismatch",
        message: `Log ${i} differs (${addressEqual ? "" : "address "}${topicsEqual ? "" : "topics "}${dataEqual ? "" : "data"}).`.replace("( ", "(").replace(" )", ")"),
        details: {
          index: i,
          addressEqual,
          topicsEqual,
          dataEqual,
          chainAddress: chainLog.address,
          localAddress: localLog.address,
          chainTopics: chainLog.topics,
          localTopics: localLog.topics,
          chainData: chainLog.data,
          localData: localLog.data
        }
      });
    }
  }

  const checks: ComparisonChecks = {
    statusEqual,
    gasUsedEqual,
    logCountEqual,
    logAddressEqual,
    logTopicsEqual,
    logDataEqual,
    gasUsedDelta: gasUsedEqual ? null : gasUsedDelta,
    firstLogMismatchIndex
  };

  const hasMismatch = reasons.some((reason) => reason.kind === "mismatch");
  return {
    comparison: hasMismatch ? "DIVERGENT" : "MATCH",
    reasons,
    checks
  };
}

/** Convert a local Anvil receipt JSON object into the validated view. */
export function parseLocalReceipt(raw: unknown, expectedHash?: string): LocalReceiptView | null {
  if (raw === null || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const statusRaw = record["status"];
  const status = statusRaw === "0x1" ? "success" : statusRaw === "0x0" ? "reverted" : null;
  if (status === null) return null;
  const gasUsedRaw = record["gasUsed"];
  const blockNumberRaw = record["blockNumber"];
  const txHash = record["transactionHash"];
  if (typeof gasUsedRaw !== "string" || typeof blockNumberRaw !== "string" || typeof txHash !== "string") return null;
  if (!/^0x[0-9a-f]+$/i.test(gasUsedRaw) || !/^0x[0-9a-f]+$/i.test(blockNumberRaw)) return null;
  if (expectedHash !== undefined && txHash.toLowerCase() !== expectedHash.toLowerCase()) return null;

  const logsRaw = Array.isArray(record["logs"]) ? record["logs"] : [];
  const logs: ReplayLogView[] = [];
  for (const entry of logsRaw) {
    if (entry === null || typeof entry !== "object") continue;
    const log = entry as Record<string, unknown>;
    const address = log["address"];
    const topics = log["topics"];
    const data = log["data"];
    if (typeof address !== "string" || !Array.isArray(topics) || typeof data !== "string") continue;
    const cleanTopics: string[] = [];
    let valid = true;
    for (const topic of topics) {
      if (typeof topic !== "string") {
        valid = false;
        break;
      }
      cleanTopics.push(topic.toLowerCase());
    }
    if (!valid) continue;
    const logIndexRaw = log["logIndex"];
    const logIndex = typeof logIndexRaw === "string" && /^0x[0-9a-f]+$/i.test(logIndexRaw) ? Number(BigInt(logIndexRaw)) : null;
    logs.push({
      address: address.toLowerCase(),
      topics: cleanTopics,
      data: data.toLowerCase(),
      logIndex
    });
  }

  const effectiveGasPriceRaw = record["effectiveGasPrice"];
  const effectiveGasPrice =
    typeof effectiveGasPriceRaw === "string" && /^0x[0-9a-f]+$/i.test(effectiveGasPriceRaw)
      ? BigInt(effectiveGasPriceRaw)
      : null;
  const typeRaw = record["type"];
  const contractAddressRaw = record["contractAddress"];
  const blockHashRaw = record["blockHash"];

  return {
    txHash: txHash.toLowerCase(),
    blockNumber: Number(BigInt(blockNumberRaw)),
    blockHash: typeof blockHashRaw === "string" ? blockHashRaw.toLowerCase() : "",
    status,
    statusHex: status === "success" ? "0x1" : "0x0",
    gasUsed: BigInt(gasUsedRaw),
    effectiveGasPrice,
    type: typeof typeRaw === "string" ? typeRaw.toLowerCase() : null,
    contractAddress: typeof contractAddressRaw === "string" ? contractAddressRaw.toLowerCase() : null,
    logs
  };
}

/** Human-readable quantity helper shared with diagnostics. */
export function gasUsedSummary(chain: bigint, local: bigint): string {
  return `chain ${chain} (${hexQuantity(chain)}) vs local ${local} (${hexQuantity(local)})`;
}
