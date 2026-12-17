/**
 * Live adapter bundle. Construction performs no network calls; the first read
 * verifies chain ID 400. All endpoints come from operator configuration.
 */

import { join } from "node:path";
import { DiskCache } from "./cache.js";
import { detectCapabilities, type CapabilityMap } from "./capabilities.js";
import { loadMeAdapterConfig, type MeAdapterConfig } from "./config.js";
import { EndpointPool } from "./endpoint-pool.js";
import { EvmRpcClient, PoolEvmChannel } from "./evm-client.js";
import { PoolJsonHttpChannel } from "./http-channel.js";
import { CometRpcClient, HubRestClient } from "./hub-client.js";
import { inspectTransaction, type InspectionResult } from "./inspect.js";
import { TraceTxClient } from "./trace-tx.js";
import type { AbiRegistry } from "../decoder/abi-registry.js";

export interface MeAdapterOptions {
  readonly config?: MeAdapterConfig;
  readonly cache?: DiskCache;
  /** Injectable fetch for tests. Live default is global fetch, gated by CHAINREPLAY_OFFLINE. */
  readonly fetchImpl?: typeof fetch;
}

export interface InspectOptions {
  readonly registry?: AbiRegistry;
  readonly attemptParentRevertProbe?: boolean;
}

export interface MeAdapterBundle {
  readonly config: MeAdapterConfig;
  readonly pool: EndpointPool;
  readonly cache: DiskCache;
  readonly evm: EvmRpcClient;
  readonly hubRpc: CometRpcClient;
  readonly hubRest: HubRestClient;
  readonly traceRpc: CometRpcClient;
  readonly trace: TraceTxClient;
  inspect(txHash: string, options?: InspectOptions): Promise<InspectionResult>;
  detectCapabilities(options?: { probeTxHash?: string; force?: boolean }): Promise<CapabilityMap>;
  health(): ReturnType<EndpointPool["healthReport"]>;
}

export function createMeAdapter(options: MeAdapterOptions = {}): MeAdapterBundle {
  const config = options.config ?? loadMeAdapterConfig();
  const cache = options.cache ?? new DiskCache({ dir: join(config.dataDir, "cache") });
  const pool = new EndpointPool({
    endpoints: config.endpoints,
    ratePerSecond: config.ratePerSecond,
    burst: config.burst,
    timeoutMs: config.timeoutMs,
    maxResponseBytes: config.maxResponseBytes,
    offline: config.offline,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl })
  });
  const evm = new EvmRpcClient({
    channel: new PoolEvmChannel({ pool, cache, chainId: config.evmChainId }),
    logsMaxSpan: config.logsMaxSpan,
    logsMaxResults: config.logsMaxResults,
    maxLogScanBlocks: config.maxLogScanBlocks
  });
  const hubRpc = new CometRpcClient(
    new PoolJsonHttpChannel({ pool, kind: "hub-rpc", component: "hub-rpc" })
  );
  const hubRest = new HubRestClient(
    new PoolJsonHttpChannel({ pool, kind: "hub-rest", component: "hub-rest" })
  );
  const traceRpc = new CometRpcClient(
    new PoolJsonHttpChannel({ pool, kind: "trace", component: "trace-tx" })
  );
  const trace = new TraceTxClient({
    evm,
    comet: traceRpc,
    cache,
    chainId: config.evmChainId,
    hubChainId: config.hubChainId,
    defaultStepLimit: config.defaultStructStepLimit,
    maxStepLimit: config.maxStepLimit
  });

  return {
    config,
    pool,
    cache,
    evm,
    hubRpc,
    hubRest,
    traceRpc,
    trace,
    inspect: (txHash: string, inspectOptions: InspectOptions = {}) =>
      inspectTransaction(txHash, {
        evm,
        hub: hubRest,
        cache: cache.statsSnapshot(),
        ...(inspectOptions.registry === undefined ? {} : { registry: inspectOptions.registry }),
        ...(inspectOptions.attemptParentRevertProbe === undefined
          ? {}
          : { attemptParentRevertProbe: inspectOptions.attemptParentRevertProbe })
      }),
    detectCapabilities: (capabilityOptions: { probeTxHash?: string; force?: boolean } = {}) =>
      detectCapabilities({
        evm,
        comet: hubRpc,
        trace,
        cache,
        ...(capabilityOptions.probeTxHash === undefined ? {} : { probeTxHash: capabilityOptions.probeTxHash }),
        ...(capabilityOptions.force === undefined ? {} : { force: capabilityOptions.force })
      }),
    health: () => pool.healthReport()
  };
}
