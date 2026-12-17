/** Typed errors for the replay engine. */

export type ReplayErrorCode =
  | "INVALID_INPUT"
  | "LOOPBACK_ONLY"
  | "LOCAL_RPC"
  | "ANVIL_START"
  | "ANVIL_TIMEOUT"
  | "REPLAY_TIMEOUT"
  | "NO_PORT"
  | "NO_ANVIL";

export interface ReplayErrorOptions {
  readonly cause?: unknown;
  readonly details?: Readonly<Record<string, unknown>>;
}

export class ReplayError extends Error {
  readonly code: ReplayErrorCode;
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(code: ReplayErrorCode, message: string, options: ReplayErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ReplayError";
    this.code = code;
    this.details = options.details;
  }
}

export class ReplayTimeoutError extends ReplayError {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super("REPLAY_TIMEOUT", `Replay exceeded the wall-clock timeout of ${timeoutMs} ms`, {
      details: { timeoutMs }
    });
    this.name = "ReplayTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

export class AnvilStartError extends ReplayError {
  readonly stderr: string;

  constructor(message: string, stderr = "", details: Readonly<Record<string, unknown>> = {}) {
    super("ANVIL_START", message, { details: { ...details, stderr: stderr.slice(0, 400) } });
    this.name = "AnvilStartError";
    this.stderr = stderr;
  }
}

export interface LocalRpcErrorShape {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export class LocalRpcError extends ReplayError {
  readonly rpcCode: number | null;
  readonly rpcData: unknown;

  constructor(method: string, message: string, rpcCode: number | null, rpcData?: unknown) {
    super("LOCAL_RPC", `${method} failed: ${message}`, {
      details: { method, rpcCode, ...(rpcData === undefined ? {} : { rpcData }) }
    });
    this.name = "LocalRpcError";
    this.rpcCode = rpcCode;
    this.rpcData = rpcData;
  }
}
