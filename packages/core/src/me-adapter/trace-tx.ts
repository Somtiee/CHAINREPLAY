/**
 * Ethermint TraceTx client (tier B evidence).
 *
 * The original MsgEthereumTx bytes are taken from the CometBFT block and sent
 * back through the node's own query handler, together with the same-block
 * predecessors and the block context, at height H - 1. This is the only way to
 * get historical execution traces on ME: the EVM JSON-RPC has no debug_/trace_
 * namespace.
 *
 * The query works only on the raw-IP endpoint (the HTTPS proxy filters the
 * ABCI path with HTTP 403), so TraceTx is treated as opportunistic and every
 * failure is typed.
 */

import { rpcCacheKey, type CacheProvenance, type DiskCache } from "./cache.js";
import { meTestnet } from "./evm-client.js";
import type { EvmRpcClient } from "./evm-client.js";
import { MeAdapterError, TraceUnavailableError } from "./errors.js";
import type { CometRpcClient } from "./hub-client.js";
import {
  TRACE_TX_QUERY_PATH,
  buildTraceConfig,
  buildTraceRequest,
  decodeTraceTxResponseValue,
  extractEthMsgsFromBlockTxs,
  tagLen,
  tagVar,
  type EthMessage,
  type TracerName
} from "./protobuf.js";
import { normalizeEthHash } from "./validation.js";
import type { SourceProvenance } from "./types.js";

export type TraceTracer = "structLogger" | TracerName;

export interface StructLogStep {
  readonly pc?: number;
  readonly op?: string;
  readonly gas?: number;
  readonly gasCost?: number;
  readonly depth?: number;
  readonly stack?: readonly string[];
  readonly memory?: readonly string[];
  readonly storage?: Readonly<Record<string, string>>;
  readonly refund?: number;
  readonly error?: string;
}

export interface StructTrace {
  readonly gas: number;
  readonly failed: boolean;
  readonly returnValue: string;
  readonly structLogs: readonly StructLogStep[];
}

export interface CallFrame {
  readonly type: string;
  readonly from: string;
  readonly to?: string;
  readonly value?: string;
  readonly gas?: string;
  readonly gasUsed?: string;
  readonly input?: string;
  readonly output?: string;
  readonly error?: string;
  readonly revertReason?: string;
  readonly calls?: readonly CallFrame[];
}

export interface PrestateAccount {
  readonly balance?: string;
  readonly nonce?: number;
  readonly code?: string;
  readonly storage?: Readonly<Record<string, string>>;
}

export type PrestateTrace = Readonly<Record<string, PrestateAccount>>;

export type TraceData = StructTrace | CallFrame | PrestateTrace;

export interface TraceTxSuccess {
  readonly ok: true;
  readonly tracer: TraceTracer;
  readonly txHash: string;
  readonly blockNumber: number;
  readonly queryHeight: number;
  readonly data: TraceData;
  /** Total gas from the struct logger (matches the receipt when the trace is sound). */
  readonly traceGas: number | null;
  readonly source: SourceProvenance;
  readonly cached: boolean;
  readonly recorded: boolean;
}

export type TraceFailureKind = "not_found" | "decode" | "unavailable" | "forbidden" | "network" | "rpc";

export interface TraceTxFailure {
  readonly ok: false;
  readonly error: {
    readonly kind: TraceFailureKind;
    readonly message: string;
    readonly httpStatus?: number;
    readonly abciCode?: number;
    readonly abciLog?: string;
  };
}

export type TraceTxResult = TraceTxSuccess | TraceTxFailure;

export interface TraceTxClientOptions {
  readonly evm: EvmRpcClient;
  /** CometBFT client pointed at the trace endpoint (raw-IP in the default config). */
  readonly comet: CometRpcClient;
  readonly cache?: DiskCache;
  readonly chainId?: number;
  readonly hubChainId?: string;
  readonly defaultStepLimit?: number;
  readonly maxStepLimit?: number;
}

export interface TraceOptions {
  readonly tracer?: TraceTracer;
  readonly stepLimit?: number;
}

export interface ReachabilityProbe {
  readonly reachable: boolean;
  readonly verified: false;
  readonly abciCode: number | null;
  readonly note: string;
  readonly source?: SourceProvenance;
}

interface CachedTrace {
  readonly tracer: TraceTracer;
  readonly txHash: string;
  readonly blockNumber: number;
  readonly queryHeight: number;
  readonly data: TraceData;
  readonly traceGas: number | null;
  readonly source: SourceProvenance;
}

export class TraceTxClient {
  private readonly evm: EvmRpcClient;
  private readonly comet: CometRpcClient;
  private readonly cache: DiskCache | undefined;
  private readonly chainId: number;
  private readonly hubChainId: string | undefined;
  private readonly defaultStepLimit: number;
  private readonly maxStepLimit: number;

  constructor(options: TraceTxClientOptions) {
    this.evm = options.evm;
    this.comet = options.comet;
    this.cache = options.cache;
    this.chainId = options.chainId ?? meTestnet.id;
    this.hubChainId = options.hubChainId;
    this.defaultStepLimit = options.defaultStepLimit ?? 5_000;
    this.maxStepLimit = options.maxStepLimit ?? 50_000;
  }

  describe(): SourceProvenance {
    return this.comet.describe();
  }

  /**
   * One cheap TraceTx query that proves the ABCI path is reachable. A node-side
   * `msg is required` application error still proves the handler exists; an
   * HTTP 403 proves the proxy filtered it.
   */
  async reachabilityProbe(): Promise<ReachabilityProbe> {
    try {
      const data = Buffer.concat([
        tagLen(3, buildTraceConfig({ stepLimit: 1 })),
        tagVar(9, this.chainId)
      ]).toString("hex");
      const result = await this.comet.abciQuery({ path: TRACE_TX_QUERY_PATH, data: `0x${data}` });
      return {
        reachable: true,
        verified: false,
        abciCode: result.data.code,
        note:
          result.data.code === 0
            ? "TraceTx responded successfully to a minimal request"
            : `TraceTx handler reachable (application code ${result.data.code}: ${result.data.log ?? "no log"})`,
        source: result.source
      };
    } catch (error) {
      const httpStatus = error instanceof MeAdapterError ? Number(error.details?.["httpStatus"] ?? NaN) : NaN;
      if (httpStatus === 403) {
        return { reachable: false, verified: false, abciCode: null, note: "TraceTx path filtered with HTTP 403" };
      }
      return {
        reachable: false,
        verified: false,
        abciCode: null,
        note: `TraceTx probe failed: ${error instanceof Error ? error.message : String(error)}`
      };
    }
  }

  async traceTransaction(ethHashInput: string, options: TraceOptions = {}): Promise<TraceTxResult> {
    const ethHash = normalizeEthHash(ethHashInput);
    const tracer = options.tracer ?? "structLogger";
    if (tracer !== "structLogger" && tracer !== "callTracer" && tracer !== "prestateTracer") {
      throw new MeAdapterError("INVALID_INPUT", `Unsupported tracer ${String(tracer)}`);
    }
    const stepLimit = this.resolveStepLimit(tracer, options.stepLimit);
    const cacheKey = rpcCacheKey(this.chainId, "TraceTx", [ethHash, tracer, stepLimit ?? null]);
    if (this.cache !== undefined) {
      const hit = this.cache.get<CachedTrace>(cacheKey);
      if (hit !== null) {
        return {
          ok: true,
          ...hit.data,
          cached: true,
          recorded: hit.provenance.source === "recorded"
        };
      }
    }

    let tx;
    try {
      tx = await this.evm.getTransaction(ethHash);
    } catch (error) {
      return {
        ok: false,
        error: { kind: "rpc", message: error instanceof Error ? error.message : String(error) }
      };
    }
    if (tx === null) {
      return { ok: false, error: { kind: "not_found", message: `Transaction ${ethHash} was not found` } };
    }
    if (tx.blockNumber === null) {
      return { ok: false, error: { kind: "not_found", message: `Transaction ${ethHash} is not mined` } };
    }
    const blockNumber = Number(tx.blockNumber);
    if (!Number.isSafeInteger(blockNumber) || blockNumber < 1) {
      return { ok: false, error: { kind: "not_found", message: `Transaction ${ethHash} has an invalid block number` } };
    }

    let block;
    try {
      block = await this.comet.block(blockNumber);
    } catch (error) {
      return this.failureFromError("block", error);
    }
    const blockData = block.data;
    if (this.hubChainId !== undefined && blockData.block.header.chain_id !== undefined) {
      if (blockData.block.header.chain_id !== this.hubChainId) {
        return {
          ok: false,
          error: {
            kind: "rpc",
            message: `Block ${blockNumber} chain_id ${blockData.block.header.chain_id} does not match ${this.hubChainId}`
          }
        };
      }
    }

    let messages: EthMessage[];
    try {
      messages = extractEthMsgsFromBlockTxs(blockData.block.data.txs);
    } catch (error) {
      return {
        ok: false,
        error: { kind: "decode", message: error instanceof Error ? error.message : String(error) }
      };
    }
    const targetIndex = messages.findIndex((message) => message.hash.toLowerCase() === ethHash);
    if (targetIndex < 0) {
      return {
        ok: false,
        error: {
          kind: "not_found",
          message: `MsgEthereumTx ${ethHash} was not found among ${messages.length} EVM messages in block ${blockNumber}`
        }
      };
    }
    const target = messages[targetIndex];
    if (target === undefined) {
      return { ok: false, error: { kind: "not_found", message: `MsgEthereumTx ${ethHash} could not be read` } };
    }

    const traceConfig = buildTraceConfig({
      ...(tracer === "structLogger" ? {} : { tracer }),
      ...(stepLimit === undefined ? {} : { stepLimit })
    });
    const requestBytes = buildTraceRequest({
      target,
      predecessors: messages.slice(0, targetIndex),
      context: {
        height: blockNumber,
        blockHash: blockData.block_id.hash,
        blockTime: blockData.block.header.time,
        proposerAddress: blockData.block.header.proposer_address,
        chainId: this.chainId
      },
      traceConfig
    });

    const queryHeight = Math.max(1, blockNumber - 1);
    let abci;
    try {
      abci = await this.comet.abciQuery({
        path: TRACE_TX_QUERY_PATH,
        data: `0x${requestBytes.toString("hex")}`,
        height: queryHeight
      });
    } catch (error) {
      return this.failureFromError("abci", error);
    }

    if (abci.data.code !== 0) {
      return {
        ok: false,
        error: {
          kind: "unavailable",
          message: `TraceTx returned ABCI code ${abci.data.code}`,
          abciCode: abci.data.code,
          ...(abci.data.log === undefined ? {} : { abciLog: abci.data.log })
        }
      };
    }
    if (abci.data.value === undefined || abci.data.value === "") {
      return { ok: false, error: { kind: "decode", message: "TraceTx response has no value bytes" } };
    }

    let parsedJson: unknown;
    try {
      parsedJson = decodeTraceTxResponseValue(abci.data.value);
    } catch (error) {
      return {
        ok: false,
        error: { kind: "decode", message: error instanceof Error ? error.message : String(error) }
      };
    }

    let data: TraceData;
    try {
      data = normaliseTraceData(tracer, parsedJson);
    } catch (error) {
      return {
        ok: false,
        error: { kind: "decode", message: error instanceof Error ? error.message : String(error) }
      };
    }
    const traceGas = tracer === "structLogger" ? (data as StructTrace).gas : null;
    const success: TraceTxSuccess = {
      ok: true,
      tracer,
      txHash: ethHash,
      blockNumber,
      queryHeight,
      data,
      traceGas,
      source: abci.source,
      cached: false,
      recorded: abci.source.recorded
    };
    if (this.cache !== undefined && !abci.source.recorded) {
      this.saveTrace(cacheKey, success);
    }
    return success;
  }

  private saveTrace(cacheKey: ReturnType<typeof rpcCacheKey>, trace: TraceTxSuccess): void {
    const endpoint = trace.source.endpoints[0];
    const provenance: CacheProvenance = {
      source: "live",
      component: "trace-tx",
      endpoint: endpoint === undefined ? "unknown" : `${endpoint.transport}://${endpoint.host}`,
      endpointHost: endpoint?.host ?? "unknown",
      ...(endpoint === undefined ? {} : { endpointTransport: endpoint.transport }),
      endpointFingerprint: endpoint?.fingerprint ?? "unknown",
      method: "TraceTx",
      params: [trace.txHash, trace.tracer],
      recordedAt: new Date().toISOString()
    };
    this.cache?.set(
      cacheKey,
      {
        tracer: trace.tracer,
        txHash: trace.txHash,
        blockNumber: trace.blockNumber,
        queryHeight: trace.queryHeight,
        data: trace.data,
        traceGas: trace.traceGas,
        source: trace.source
      } satisfies CachedTrace,
      provenance
    );
  }

  private resolveStepLimit(tracer: TraceTracer, requested: number | undefined): number | undefined {
    if (tracer === "structLogger") {
      const limit = requested ?? this.defaultStepLimit;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > this.maxStepLimit) {
        throw new MeAdapterError("INVALID_INPUT", `stepLimit must be between 1 and ${this.maxStepLimit}`);
      }
      return limit;
    }
    if (requested === undefined) return undefined;
    if (!Number.isSafeInteger(requested) || requested < 1 || requested > this.maxStepLimit) {
      throw new MeAdapterError("INVALID_INPUT", `stepLimit must be between 1 and ${this.maxStepLimit}`);
    }
    return requested;
  }

  private failureFromError(stage: "block" | "abci", error: unknown): TraceTxFailure {
    if (error instanceof TraceUnavailableError) {
      return { ok: false, error: { kind: "unavailable", message: error.message } };
    }
    const details = error instanceof MeAdapterError ? error.details : undefined;
    const httpStatus = typeof details?.["httpStatus"] === "number" ? (details["httpStatus"] as number) : undefined;
    const kind = details?.["kind"];
    if (httpStatus === 403) {
      return {
        ok: false,
        error: {
          kind: "forbidden",
          message: `TraceTx is filtered by the HTTPS proxy (HTTP 403) at ${stage}`,
          httpStatus: 403
        }
      };
    }
    if (httpStatus !== undefined) {
      return {
        ok: false,
        error: {
          kind: "unavailable",
          message: `TraceTx ${stage} request failed with HTTP ${httpStatus}`,
          httpStatus
        }
      };
    }
    if (kind === "network" || kind === "timeout") {
      return {
        ok: false,
        error: { kind: "network", message: error instanceof Error ? error.message : String(error) }
      };
    }
    return {
      ok: false,
      error: { kind: "rpc", message: error instanceof Error ? error.message : String(error) }
    };
  }
}

function asTraceRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new MeAdapterError("DECODE_ERROR", `${label} trace is not an object`);
  }
  return value as Record<string, unknown>;
}

function normaliseTraceData(tracer: TraceTracer, value: unknown): TraceData {
  if (tracer === "structLogger") return normaliseStructTrace(value);
  if (tracer === "callTracer") return normaliseCallFrame(value);
  return normalisePrestate(value);
}

export function normaliseStructTrace(value: unknown): StructTrace {
  const record = asTraceRecord(value, "struct logger");
  const gas = record["gas"];
  const failed = record["failed"];
  const structLogs = record["structLogs"];
  if (typeof gas !== "number" || !Number.isFinite(gas)) throw new MeAdapterError("DECODE_ERROR", "struct trace has no gas");
  if (typeof failed !== "boolean") throw new MeAdapterError("DECODE_ERROR", "struct trace has no failed flag");
  if (!Array.isArray(structLogs)) throw new MeAdapterError("DECODE_ERROR", "struct trace has no structLogs");
  const steps: StructLogStep[] = [];
  for (const raw of structLogs) {
    if (raw === null || typeof raw !== "object") continue;
    const step = raw as Record<string, unknown>;
    steps.push({
      ...(typeof step["pc"] === "number" ? { pc: step["pc"] } : {}),
      ...(typeof step["op"] === "string" ? { op: step["op"] } : {}),
      ...(typeof step["gas"] === "number" ? { gas: step["gas"] } : {}),
      ...(typeof step["gasCost"] === "number" ? { gasCost: step["gasCost"] } : {}),
      ...(typeof step["depth"] === "number" ? { depth: step["depth"] } : {}),
      ...(Array.isArray(step["stack"]) ? { stack: step["stack"].filter((item): item is string => typeof item === "string") } : {}),
      ...(Array.isArray(step["memory"]) ? { memory: step["memory"].filter((item): item is string => typeof item === "string") } : {}),
      ...(isStringRecord(step["storage"]) ? { storage: step["storage"] as Record<string, string> } : {}),
      ...(typeof step["refund"] === "number" ? { refund: step["refund"] } : {}),
      ...(typeof step["error"] === "string" ? { error: step["error"] } : {})
    });
  }
  return {
    gas,
    failed,
    returnValue: typeof record["returnValue"] === "string" ? record["returnValue"] : "",
    structLogs: steps
  };
}

export function normaliseCallFrame(value: unknown): CallFrame {
  const record = asTraceRecord(value, "call");
  const type = record["type"];
  const from = record["from"];
  if (typeof type !== "string" || typeof from !== "string") {
    throw new MeAdapterError("DECODE_ERROR", "call trace is missing type/from");
  }
  const callsRaw = record["calls"];
  const calls = Array.isArray(callsRaw) ? callsRaw.map((call) => normaliseCallFrame(call)) : undefined;
  return {
    type,
    from,
    ...(typeof record["to"] === "string" ? { to: record["to"] } : {}),
    ...(typeof record["value"] === "string" ? { value: record["value"] } : {}),
    ...(typeof record["gas"] === "string" ? { gas: record["gas"] } : {}),
    ...(typeof record["gasUsed"] === "string" ? { gasUsed: record["gasUsed"] } : {}),
    ...(typeof record["input"] === "string" ? { input: record["input"] } : {}),
    ...(typeof record["output"] === "string" ? { output: record["output"] } : {}),
    ...(typeof record["error"] === "string" ? { error: record["error"] } : {}),
    ...(typeof record["revertReason"] === "string" ? { revertReason: record["revertReason"] } : {}),
    ...(calls === undefined ? {} : { calls })
  };
}

export function normalisePrestate(value: unknown): PrestateTrace {
  const record = asTraceRecord(value, "prestate");
  const out: Record<string, PrestateAccount> = {};
  for (const [address, accountRaw] of Object.entries(record)) {
    if (accountRaw === null || typeof accountRaw !== "object" || Array.isArray(accountRaw)) continue;
    const account = accountRaw as Record<string, unknown>;
    out[address] = {
      ...(typeof account["balance"] === "string" ? { balance: account["balance"] } : {}),
      ...(typeof account["nonce"] === "number" ? { nonce: account["nonce"] } : {}),
      ...(typeof account["code"] === "string" ? { code: account["code"] } : {}),
      ...(isStringRecord(account["storage"]) ? { storage: account["storage"] as Record<string, string> } : {})
    };
  }
  return out;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value as Record<string, unknown>).every((item) => typeof item === "string");
}
