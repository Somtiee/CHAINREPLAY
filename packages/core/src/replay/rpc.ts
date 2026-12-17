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

  /**
   * Send calls as JSON-RPC batches of `batchSize` (default 100). Results are
   * returned in request order; the first error response fails the batch with a
   * typed LocalRpcError naming the method.
   */
  async requestBatch(
    calls: readonly { readonly method: string; readonly params?: readonly unknown[] }[],
    batchSize = 100
  ): Promise<unknown[]> {
    assertLoopbackRpcUrl(this.url);
    if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1_000) {
      throw new ReplayError("INVALID_INPUT", "batchSize must be between 1 and 1000");
    }
    const results: unknown[] = [];
    for (let offset = 0; offset < calls.length; offset += batchSize) {
      const chunk = calls.slice(offset, offset + batchSize);
      const body: Record<string, unknown>[] = chunk.map((call, index) => {
        if (typeof call.method !== "string" || call.method.length === 0 || call.method.length > 64) {
          throw new ReplayError("INVALID_INPUT", "Local RPC method must be a non-empty string");
        }
        return { jsonrpc: "2.0", id: index + 1, method: call.method, params: call.params ?? [] };
      });
      let parsed: unknown;
      try {
        const response = await this.fetchImpl(this.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.timeoutMs)
        });
        if (!response.ok) throw new LocalRpcError("batch", `HTTP ${response.status}`, null);
        parsed = await response.json();
      } catch (error) {
        if (error instanceof LocalRpcError) throw error;
        throw new LocalRpcError("batch", error instanceof Error ? error.message : String(error), null);
      }
      if (!Array.isArray(parsed) || parsed.length !== chunk.length) {
        throw new LocalRpcError("batch", "Unexpected JSON-RPC batch response shape", null);
      }
      const byId = new Map<number, { result?: unknown; error?: { code?: unknown; message?: unknown; data?: unknown } }>();
      for (const entry of parsed as unknown[]) {
        if (entry !== null && typeof entry === "object") {
          const record = entry as { id?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown; data?: unknown } };
          if (typeof record.id === "number") byId.set(record.id, record);
        }
      }
      for (let index = 0; index < chunk.length; index += 1) {
        const call = chunk[index];
        const entry = byId.get(index + 1);
        if (call === undefined || entry === undefined) {
          throw new LocalRpcError("batch", "JSON-RPC batch response is missing an id", null);
        }
        if (entry.error !== undefined) {
          const code = typeof entry.error.code === "number" ? entry.error.code : null;
          const message = typeof entry.error.message === "string" ? entry.error.message : "unknown RPC error";
          throw new LocalRpcError(call.method, message, code, entry.error.data);
        }
        results.push(entry.result);
      }
    }
    return results;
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
