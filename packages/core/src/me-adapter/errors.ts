/**
 * Typed errors for the ME adapter.
 *
 * Every failure that crosses the adapter boundary is a MeAdapterError with a stable
 * `code`. Callers (API, CLI, UI) switch on `code` instead of parsing messages.
 */

export type MeAdapterErrorCode =
  | "INVALID_INPUT"
  | "FORBIDDEN_METHOD"
  | "CHAIN_ID_MISMATCH"
  | "RPC_ERROR"
  | "LEGACY_CHAIN_100_RECEIPT"
  | "TRACE_UNAVAILABLE"
  | "TRACE_FORBIDDEN"
  | "NOT_FOUND"
  | "OFFLINE"
  | "HTTP_ERROR"
  | "RESPONSE_TOO_LARGE"
  | "CIRCUIT_OPEN"
  | "NO_ENDPOINTS"
  | "CACHE_ERROR"
  | "ABI_INVALID"
  | "DECODE_ERROR"
  | "RECORDED_FIXTURE_MISSING";

export interface MeAdapterErrorOptions {
  cause?: unknown;
  details?: Record<string, unknown>;
}

export class MeAdapterError extends Error {
  readonly code: MeAdapterErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: MeAdapterErrorCode, message: string, options: MeAdapterErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "MeAdapterError";
    this.code = code;
    this.details = options.details;
  }
}

export class ChainIdMismatchError extends MeAdapterError {
  readonly expected: number;
  readonly actual: number;

  constructor(expected: number, actual: number) {
    super("CHAIN_ID_MISMATCH", `Expected ME EVM chain ID ${expected}, upstream reported ${actual}`, {
      details: { expected, actual }
    });
    this.name = "ChainIdMismatchError";
    this.expected = expected;
    this.actual = actual;
  }
}

export class JsonRpcFailure extends MeAdapterError {
  readonly rpcCode: number;
  readonly rpcMessage: string;
  readonly rpcData: unknown;

  constructor(method: string, code: number, message: string, data?: unknown) {
    super("RPC_ERROR", `${method} failed: ${message}`, {
      details: { method, rpcCode: code, rpcMessage: message, rpcData: data }
    });
    this.name = "JsonRpcFailure";
    this.rpcCode = code;
    this.rpcMessage = message;
    this.rpcData = data;
  }
}

/**
 * The ME legacy chain-100 receipt bug: 42 pre-migration transactions report
 * chainId 0x190 while their signature encodes chain 100, so the node rejects
 * `eth_getTransactionReceipt` with `invalid chain id for signer`.
 */
export class LegacyChain100ReceiptError extends MeAdapterError {
  readonly txHash: string;
  readonly rpcCode: number;
  readonly rpcMessage: string;
  readonly flag = "ME_LEGACY_CHAIN_100_RECEIPT_BUG" as const;

  constructor(txHash: string, rpcCode: number, rpcMessage: string) {
    super("LEGACY_CHAIN_100_RECEIPT", `Receipt unavailable for legacy chain-100 transaction ${txHash}: ${rpcMessage}`, {
      details: { txHash, rpcCode, rpcMessage, flag: "ME_LEGACY_CHAIN_100_RECEIPT_BUG" }
    });
    this.name = "LegacyChain100ReceiptError";
    this.txHash = txHash;
    this.rpcCode = rpcCode;
    this.rpcMessage = rpcMessage;
  }
}

export type TraceUnavailableReason =
  | "http_403"
  | "http_error"
  | "network"
  | "abci_error"
  | "decode"
  | "msg_not_found"
  | "tx_not_found"
  | "tx_not_mined";

export class TraceUnavailableError extends MeAdapterError {
  readonly reason: TraceUnavailableReason;

  constructor(reason: TraceUnavailableReason, message: string, details: Record<string, unknown> = {}) {
    super(reason === "http_403" ? "TRACE_FORBIDDEN" : "TRACE_UNAVAILABLE", message, {
      details: { reason, ...details }
    });
    this.name = "TraceUnavailableError";
    this.reason = reason;
  }
}

export class CallRevertedError extends MeAdapterError {
  readonly revertData: string | undefined;

  constructor(message: string, revertData?: string) {
    super("RPC_ERROR", message, { details: revertData === undefined ? {} : { revertData } });
    this.name = "CallRevertedError";
    this.revertData = revertData;
  }
}

/** Parsed JSON-RPC error shape, kept for typed evidence. */
export interface RpcErrorShape {
  code: number;
  message: string;
  data?: unknown;
}

/** Extract a JSON-RPC error shape from viem's wrapped error cause chain. */
export function extractRpcError(error: unknown): RpcErrorShape | null {
  const seen = new Set<unknown>();
  let current: unknown = error;
  let fallback: RpcErrorShape | null = null;
  while (current !== null && current !== undefined && !seen.has(current)) {
    seen.add(current);
    if (typeof current === "object") {
      const obj = current as Record<string, unknown>;
      const rpcCode = obj["rpcCode"];
      const genericCode = obj["code"];
      const rpcMessage = obj["rpcMessage"];
      const message = obj["message"] ?? obj["details"] ?? obj["shortMessage"] ?? rpcMessage;
      const data = obj["data"] ?? obj["rpcData"];
      if (typeof rpcCode === "number") {
        // Our own JsonRpcFailure is the authoritative upstream error; viem may
        // have wrapped it in an UnknownRpcError with code -1.
        return {
          code: rpcCode,
          message: typeof rpcMessage === "string" ? rpcMessage : typeof message === "string" ? message : String(error),
          ...(data === undefined ? {} : { data })
        };
      }
      if (fallback === null && typeof genericCode === "number") {
        fallback = {
          code: genericCode,
          message: typeof message === "string" ? message : String(error),
          ...(data === undefined ? {} : { data })
        };
      }
      current = obj["cause"];
      continue;
    }
    break;
  }
  return fallback;
}

export function isLegacyReceiptError(error: unknown): boolean {
  const rpc = extractRpcError(error);
  if (rpc === null) return false;
  return /invalid chain id for signer/i.test(rpc.message);
}

/** Heuristic for the node's "query returned more than 10000 results" log limit. */
export function isLogResultLimitError(error: unknown): boolean {
  const rpc = extractRpcError(error);
  if (rpc !== null && /more than 10000|too many results/i.test(rpc.message)) return true;
  return /more than 10000|too many results/i.test(String(error));
}
