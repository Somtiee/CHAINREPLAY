/**
 * Cheap, cached capability detection. Features read this map; they never assume
 * a trace namespace or endpoint exists.
 *
 * Probes (at most four single calls):
 *   1. evm `rpc_modules`
 *   2. CometBFT `/status`
 *   3. one minimal TraceTx query (reachability; a `msg is required` app error
 *      still proves the handler is not proxy-filtered)
 *   4. optionally one step-limited TraceTx of a known-good hash (verification)
 */

import { rpcCacheKey, type DiskCache } from "./cache.js";
import type { EvmRpcClient } from "./evm-client.js";
import type { CometRpcClient, Sourced } from "./hub-client.js";
import type { TraceTxClient } from "./trace-tx.js";
import type { SourceProvenance } from "./types.js";

export interface CapabilityMap {
  readonly evmChainId: number;
  readonly hubChainId: string | null;
  readonly rpcModules: readonly string[];
  readonly debugNamespace: boolean;
  readonly traceNamespace: boolean;
  /** ME silently ignores eth_call state overrides (measured 2026-12-06). */
  readonly stateOverride: false;
  /** The TraceTx handler is reachable on a configured trace endpoint. */
  readonly traceTx: boolean;
  /** A real transaction trace completed successfully during detection. */
  readonly traceTxVerified: boolean;
  readonly traceTxNote: string;
  readonly logsMaxSpan: 10_000;
  readonly logsMaxResults: 10_000;
  readonly checkedAt: string;
  readonly recorded: boolean;
  readonly sources: readonly SourceProvenance[];
}

export interface CapabilityDetectionOptions {
  readonly evm: EvmRpcClient;
  readonly comet: CometRpcClient;
  readonly trace?: TraceTxClient;
  readonly cache?: DiskCache;
  /** Optional known-good hash used for one verification trace. */
  readonly probeTxHash?: string;
  /** Reuse a cached capability map younger than this. Default 10 minutes. */
  readonly maxAgeMs?: number;
  readonly force?: boolean;
}

function provenanceOf(result: Sourced<unknown>): SourceProvenance {
  return result.source;
}

export async function detectCapabilities(options: CapabilityDetectionOptions): Promise<CapabilityMap> {
  const cacheKey = rpcCacheKey(400, "capabilities", []);
  const maxAgeMs = options.maxAgeMs ?? 10 * 60_000;
  if (options.force !== true && options.cache !== undefined) {
    const hit = options.cache.get<CapabilityMap>(cacheKey);
    if (hit !== null) {
      const age = Date.now() - Date.parse(hit.data.checkedAt);
      if (Number.isFinite(age) && age >= 0 && age <= maxAgeMs) return hit.data;
    }
  }

  const sources: SourceProvenance[] = [];
  const evmChainId = await options.evm.getChainId();
  sources.push(options.evm.source());

  const modules = await options.evm.rpcModules();
  const moduleNames = Object.keys(modules).sort();
  const debugNamespace = moduleNames.includes("debug");
  const traceNamespace = moduleNames.includes("trace");

  let hubChainId: string | null = null;
  try {
    const status = await options.comet.status();
    hubChainId = status.data.node_info.network;
    sources.push(provenanceOf(status));
  } catch {
    // The Hub is optional for capability reporting; the EVM leg already succeeded.
  }

  let traceTx = false;
  let traceTxVerified = false;
  let traceTxNote = "TraceTx endpoint is not configured";
  if (options.trace !== undefined) {
    const probe = await options.trace.reachabilityProbe();
    traceTx = probe.reachable;
    traceTxNote = probe.note;
    if (probe.source !== undefined) sources.push(probe.source);

    if (options.probeTxHash !== undefined) {
      const verification = await options.trace.traceTransaction(options.probeTxHash, {
        tracer: "structLogger",
        stepLimit: 1
      });
      traceTxVerified = verification.ok;
      if (!verification.ok) {
        traceTxNote = `${traceTxNote}; verification trace failed: ${verification.error.message}`;
      }
    }
  }

  const map: CapabilityMap = {
    evmChainId,
    hubChainId,
    rpcModules: moduleNames,
    debugNamespace,
    traceNamespace,
    stateOverride: false,
    traceTx,
    traceTxVerified,
    traceTxNote,
    logsMaxSpan: 10_000,
    logsMaxResults: 10_000,
    checkedAt: new Date().toISOString(),
    recorded: sources.some((source) => source.recorded),
    sources
  };

  if (options.cache !== undefined) {
    options.cache.set(cacheKey, map, {
      source: map.recorded ? "recorded" : "live",
      ...(map.recorded ? { label: "RECORDED" as const } : {}),
      component: "evm-rpc",
      endpoint: "capability-detection",
      endpointHost: "multiple",
      endpointFingerprint: "ep_capabilities",
      method: "capabilities",
      params: [],
      recordedAt: map.checkedAt
    });
  }
  return map;
}
