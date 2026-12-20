/**
 * Tier-A inspection: tx + receipt + logs + block, an optional Cosmos wrapper,
 * decoded calldata/events/revert, and evidence metadata.
 *
 * Chain data is untrusted data. Nothing here invents a receipt or hides the ME
 * legacy chain-100 receipt bug: the result is partial, explicitly flagged, and
 * carries a typed error.
 */

import type { Block, Log, Transaction, TransactionReceipt } from "viem";
import type { AbiRegistry } from "../decoder/abi-registry.js";
import { decodeCalldata, decodeLogs, decodeRevert, type DecodedCalldata, type DecodedLog, type DecodedRevert } from "../decoder/decode.js";
import type { DiskCacheStats } from "./cache.js";
import type { EvmRpcClient } from "./evm-client.js";
import { CallRevertedError, LegacyChain100ReceiptError } from "./errors.js";
import type { HashCorrelation, HubRestClient } from "./hub-client.js";
import type { EvidenceTier, SourceProvenance } from "./types.js";
import { normalizeEthHash } from "./validation.js";

export interface InspectionIssue {
  readonly code:
    | "LEGACY_CHAIN_100_RECEIPT"
    | "RECEIPT_FETCH_FAILED"
    | "BLOCK_FETCH_FAILED"
    | "COSMOS_CORRELATION_UNAVAILABLE"
    | "REVERT_PROBE_APPROXIMATE"
    | "ABI_NOT_SUPPLIED";
  readonly severity: "info" | "warning" | "error";
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface LegacyReceiptFlag {
  readonly flag: "ME_LEGACY_CHAIN_100_RECEIPT_BUG";
  readonly rpcCode: number;
  readonly rpcMessage: string;
  readonly retrievable: false;
  readonly explanation: string;
}

export interface CosmosCorrelationView {
  readonly status: "found" | "not_found" | "unavailable";
  readonly message: string;
  readonly cosmosTxHash?: string;
  readonly ethTxHash?: string;
  readonly height?: number;
  readonly txIndex?: number | null;
  readonly gasUsed?: string | null;
  readonly code?: number | null;
  readonly source?: SourceProvenance;
}

export interface DecodedSummary {
  readonly calldata: DecodedCalldata;
  readonly events: readonly DecodedLog[];
  readonly revert: DecodedRevert | null;
  readonly revertSource: "parent-state-eth-call" | null;
  readonly revertApproximate: boolean;
  readonly abiRegisteredForAddress: boolean;
}

export interface InspectionEvidence {
  readonly tier: EvidenceTier;
  readonly txHash: string;
  readonly blockNumber: number | null;
  readonly blockHash: string | null;
  readonly inspectedAt: string;
  /** True when any leg came from a recorded fixture, never the live network. */
  readonly recorded: boolean;
  readonly label: "RECORDED" | null;
  readonly sources: readonly SourceProvenance[];
  readonly cache?: DiskCacheStats;
}

export interface TierAInspection {
  readonly requestedHash: string;
  readonly tier: "A";
  readonly status: "complete" | "partial";
  readonly tx: Transaction;
  readonly receipt: TransactionReceipt | null;
  readonly logs: readonly Log[];
  readonly block: Block | null;
  readonly cosmos: CosmosCorrelationView | null;
  readonly legacyReceiptBug: LegacyReceiptFlag | null;
  readonly issues: readonly InspectionIssue[];
  readonly decoded: DecodedSummary | null;
  readonly evidence: InspectionEvidence;
}

export interface InspectionFailure {
  readonly ok: false;
  readonly error: {
    readonly kind: "invalid_input" | "not_found" | "rpc";
    readonly message: string;
  };
}

export interface InspectionSuccess {
  readonly ok: true;
  readonly inspection: TierAInspection;
}

export type InspectionResult = InspectionSuccess | InspectionFailure;

export interface InspectionDeps {
  readonly evm: EvmRpcClient;
  readonly hub?: HubRestClient;
  readonly registry?: AbiRegistry;
  readonly cache?: DiskCacheStats;
  /** Probe the parent block with eth_call to recover revert data (approximate). Default true. */
  readonly attemptParentRevertProbe?: boolean;
  /**
   * Fall back to built-in standard interface signatures (ERC-20/721/1155,
   * WETH9, Ownable, EIP-6093 errors) when the registry has no match. Results
   * decoded this way carry a `standard` label. Default true.
   */
  readonly standardInterfaces?: boolean;
}

const LEGACY_EXPLANATION =
  "This is one of the ~42 pre-migration ME transactions whose signature encodes Cosmos chain ID 100 while " +
  "the node reports chainId 0x190. eth_getTransactionReceipt fails with \"invalid chain id for signer\", so " +
  "status, gasUsed and logs are not retrievable. The transaction body and block remain valid tier-A data.";

function dedupeSources(sources: readonly SourceProvenance[]): SourceProvenance[] {
  const seen = new Set<string>();
  const out: SourceProvenance[] = [];
  for (const source of sources) {
    const key = `${source.component}:${source.endpoints.map((endpoint) => endpoint.fingerprint).join(",")}:${source.recorded ? "recorded" : "live"}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(source);
  }
  return out;
}

function cosmosView(correlation: HashCorrelation): CosmosCorrelationView {
  if (correlation.found) {
    return {
      status: "found",
      message: "Cosmos wrapper found via the ethereum_tx.ethereumTxHash event",
      cosmosTxHash: correlation.cosmosTxHash,
      ethTxHash: correlation.ethTxHash,
      height: correlation.height,
      txIndex: correlation.txIndex,
      gasUsed: correlation.gasUsed === null ? null : correlation.gasUsed.toString(),
      code: correlation.cosmosCode,
      source: correlation.source
    };
  }
  return {
    status: correlation.reason === "not_found" ? "not_found" : "unavailable",
    message: correlation.message,
    ...(correlation.source === undefined ? {} : { source: correlation.source })
  };
}

export async function inspectTransaction(hashInput: string, deps: InspectionDeps): Promise<InspectionResult> {
  let hash: string;
  try {
    hash = normalizeEthHash(hashInput);
  } catch (error) {
    return {
      ok: false,
      error: { kind: "invalid_input", message: error instanceof Error ? error.message : "Invalid hash" }
    };
  }

  let tx: Transaction | null;
  try {
    tx = await deps.evm.getTransaction(hash);
  } catch (error) {
    return {
      ok: false,
      error: { kind: "rpc", message: error instanceof Error ? error.message : String(error) }
    };
  }
  if (tx === null) {
    return { ok: false, error: { kind: "not_found", message: `Transaction ${hash} was not found on ME testnet` } };
  }

  const issues: InspectionIssue[] = [];
  const sources: SourceProvenance[] = [deps.evm.source()];

  let receipt: TransactionReceipt | null = null;
  let legacyReceiptBug: LegacyReceiptFlag | null = null;
  try {
    receipt = await deps.evm.getTransactionReceipt(hash);
    if (receipt === null) {
      issues.push({ code: "RECEIPT_FETCH_FAILED", severity: "warning", message: "The node returned no receipt for this transaction" });
    }
  } catch (error) {
    if (error instanceof LegacyChain100ReceiptError) {
      legacyReceiptBug = {
        flag: "ME_LEGACY_CHAIN_100_RECEIPT_BUG",
        rpcCode: error.rpcCode,
        rpcMessage: error.rpcMessage,
        retrievable: false,
        explanation: LEGACY_EXPLANATION
      };
      issues.push({
        code: "LEGACY_CHAIN_100_RECEIPT",
        severity: "warning",
        message: error.message,
        details: { flag: "ME_LEGACY_CHAIN_100_RECEIPT_BUG", rpcCode: error.rpcCode, rpcMessage: error.rpcMessage }
      });
    } else {
      issues.push({
        code: "RECEIPT_FETCH_FAILED",
        severity: "error",
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }

  let block: Block | null = null;
  try {
    if (tx.blockNumber !== null) {
      block = await deps.evm.getBlockByNumber(Number(tx.blockNumber));
    } else if (tx.blockHash !== null) {
      block = await deps.evm.getBlockByHash(tx.blockHash);
    }
    if (block === null) {
      issues.push({ code: "BLOCK_FETCH_FAILED", severity: "warning", message: "The block for this transaction was not found" });
    }
  } catch (error) {
    issues.push({
      code: "BLOCK_FETCH_FAILED",
      severity: "warning",
      message: error instanceof Error ? error.message : String(error)
    });
  }

  let cosmos: CosmosCorrelationView | null = null;
  if (deps.hub !== undefined) {
    try {
      const correlation = await deps.hub.correlateEthHash(hash);
      cosmos = cosmosView(correlation);
      if (correlation.source !== undefined) sources.push(correlation.source);
    } catch (error) {
      cosmos = {
        status: "unavailable",
        message: `Cosmos correlation failed: ${error instanceof Error ? error.message : String(error)}`
      };
      issues.push({ code: "COSMOS_CORRELATION_UNAVAILABLE", severity: "info", message: cosmos.message });
    }
  }

  const logs = receipt?.logs ?? [];
  let decoded: DecodedSummary | null = null;
  const standard = deps.standardInterfaces !== false;
  if (deps.registry !== undefined || standard) {
    const createdAddress = receipt?.contractAddress ?? null;
    const abiTarget = tx.to ?? createdAddress;
    const abiRegisteredForAddress =
      deps.registry !== undefined && abiTarget !== null && deps.registry.entries().some((entry) => entry.address === abiTarget.toLowerCase());
    // A contract creation has no function selector: its input is init code.
    const calldata: DecodedCalldata =
      tx.to === null
        ? {
            kind: "creation",
            initCodeBytes: Math.max(0, (tx.input.length - 2) / 2),
            contractAddress: createdAddress === null ? null : createdAddress.toLowerCase()
          }
        : decodeCalldata(tx.input, deps.registry, { address: tx.to, standard });
    const events = decodeLogs(logs, deps.registry, { standard });
    let revert: DecodedRevert | null = null;
    let revertSource: DecodedSummary["revertSource"] = null;
    let revertApproximate = false;

    const isReverted = receipt !== null && receipt.status === "reverted";
    if (isReverted && tx.to !== null && deps.attemptParentRevertProbe !== false && tx.blockNumber !== null) {
      const parent = Number(tx.blockNumber) - 1;
      if (parent >= 0) {
        try {
          await deps.evm.call(
            {
              from: tx.from,
              to: tx.to,
              data: tx.input,
              value: tx.value,
              gas: tx.gas,
              ...(tx.gasPrice === null ? {} : { gasPrice: tx.gasPrice })
            },
            parent
          );
          revert = {
            kind: "none",
            reason: "Parent-state eth_call did not revert; this probe is approximate and ignores intra-block ordering"
          };
        } catch (error) {
          if (error instanceof CallRevertedError && error.revertData !== undefined) {
            revert = decodeRevert(error.revertData, deps.registry, { address: tx.to, standard });
            revertSource = "parent-state-eth-call";
            revertApproximate = true;
          } else {
            revert = {
              kind: "unknown",
              selector: null,
              data: "",
              reason: `Parent-state eth_call failed without revert data: ${error instanceof Error ? error.message : String(error)}`
            };
          }
        }
        issues.push({
          code: "REVERT_PROBE_APPROXIMATE",
          severity: "info",
          message:
            "Revert reason was recovered with eth_call at the parent block (approximate: intra-block ordering is ignored). This is not a replay.",
          details: { parentBlock: parent }
        });
      }
    }

    decoded = {
      calldata,
      events,
      revert,
      revertSource,
      revertApproximate,
      abiRegisteredForAddress
    };
  }
  if (deps.registry === undefined && tx.input !== "0x" && tx.to !== null) {
    issues.push({
      code: "ABI_NOT_SUPPLIED",
      severity: "info",
      message: standard
        ? "No ABI was supplied; only built-in standard interface signatures were tried, and anything they match is labelled as standard"
        : "No ABI registry was supplied; calldata, events and revert data were not decoded"
    });
  }

  const mergedSources = dedupeSources(sources);
  const recorded = mergedSources.some((source) => source.recorded);
  const blockNumber = tx.blockNumber === null ? null : Number(tx.blockNumber);
  const blockHash = tx.blockHash ?? block?.hash ?? null;

  const inspection: TierAInspection = {
    requestedHash: hash,
    tier: "A",
    status:
      receipt === null || legacyReceiptBug !== null || block === null || issues.some((issue) => issue.severity === "error")
        ? "partial"
        : "complete",
    tx,
    receipt,
    logs,
    block,
    cosmos,
    legacyReceiptBug,
    issues,
    decoded,
    evidence: {
      tier: "A",
      txHash: hash,
      blockNumber,
      blockHash,
      inspectedAt: new Date().toISOString(),
      recorded,
      label: recorded ? "RECORDED" : null,
      sources: mergedSources,
      ...(deps.cache === undefined ? {} : { cache: deps.cache })
    }
  };
  return { ok: true, inspection };
}
