/**
 * Loopback-only JSON-RPC client for the local Anvil process.
 *
 * `request()` validates the URL against the loopback pattern on every call, so
 * a state-changing method (`eth_sendTransaction`, `anvil_*`, `evm_*`) can never
 * be sent anywhere except 127.0.0.1. This client is separate from the
 * read-only ME adapter: the ME adapter refuses write methods by design.
 */

import { assertLoopbackRpcUrl } from "./loopback.js";
import { LocalRpcError, ReplayError } from "./errors.js";

export interface LocalRpcClientOptions {
  readonly url: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export class LocalRpcClient {
  private readonly url: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private nextId = 0;

  constructor(options: LocalRpcClientOptions) {
    this.url = assertLoopbackRpcUrl(options.url);
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  close(): void {
    // fetch has no persistent socket to close; kept for LocalRpcLike parity
  }

  async request(method: string, params: readonly unknown[] = []): Promise<unknown> {
    assertLoopbackRpcUrl(this.url);
    if (typeof method !== "string" || method.length === 0 || method.length > 64) {
      throw new ReplayError("INVALID_INPUT", "Local RPC method must be a non-empty string");
    }
    const body = JSON.stringify({ jsonrpc: "2.0", id: ++this.nextId, method, params });
    let parsed: { result?: unknown; error?: { code?: unknown; message?: unknown; data?: unknown } };
    try {
      const response = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(this.timeoutMs)
      });
      if (!response.ok) {
        throw new LocalRpcError(method, `HTTP ${response.status}`, null);
      }
      parsed = (await response.json()) as typeof parsed;
    } catch (error) {
      if (error instanceof LocalRpcError) throw error;
      throw new LocalRpcError(
        method,
        error instanceof Error ? error.message : String(error),
        null
      );
    }
    if (parsed.error !== undefined) {
      const code = typeof parsed.error.code === "number" ? parsed.error.code : null;
      const message = typeof parsed.error.message === "string" ? parsed.error.message : "unknown RPC error";
      throw new LocalRpcError(method, message, code, parsed.error.data);
    }
    return parsed.result;
  }
}

export function toHexQuantity(value: bigint | number): string {
  const big = typeof value === "bigint" ? value : BigInt(value);
  return `0x${big.toString(16)}`;
}

export function fromHexNumber(value: unknown, field: string): number {
  if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value)) {
    throw new ReplayError("LOCAL_RPC", `Anvil returned a non-hex ${field}`);
  }
  const parsed = Number(BigInt(value));
  if (!Number.isSafeInteger(parsed)) throw new ReplayError("LOCAL_RPC", `Anvil returned an unsafe ${field}`);
  return parsed;
}

export function fromHexBigInt(value: unknown, field: string): bigint {
  if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value)) {
    throw new ReplayError("LOCAL_RPC", `Anvil returned a non-hex ${field}`);
  }
  return BigInt(value);
}
