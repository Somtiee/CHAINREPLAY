/**
 * JSON-over-HTTP channel for CometBFT RPC, Cosmos REST and the TraceTx ABCI query.
 *
 * The live implementation goes through the EndpointPool (throttle, backoff,
 * failover, circuit breaker). A recorded implementation used by tests returns
 * captured responses and marks every source `RECORDED`; tests never touch the
 * network.
 */

import { endpointProvenance } from "./config.js";
import { EndpointPool, poolFailureToError } from "./endpoint-pool.js";
import { MeAdapterError } from "./errors.js";
import type { EndpointKind, SourceComponent, SourceProvenance } from "./types.js";

export interface ChannelResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly text: string;
  readonly json: unknown;
  readonly source: SourceProvenance;
}

export interface JsonHttpChannel {
  request(path: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<ChannelResponse>;
  describe(): SourceProvenance;
}

export interface PoolJsonHttpChannelOptions {
  readonly pool: EndpointPool;
  readonly kind: EndpointKind;
  readonly component: SourceComponent;
}

export class PoolJsonHttpChannel implements JsonHttpChannel {
  private readonly pool: EndpointPool;
  private readonly kind: EndpointKind;
  private readonly component: SourceComponent;

  constructor(options: PoolJsonHttpChannelOptions) {
    this.pool = options.pool;
    this.kind = options.kind;
    this.component = options.component;
  }

  describe(): SourceProvenance {
    return {
      component: this.component,
      endpoints: this.pool.endpointFor(this.kind).map((spec) => endpointProvenance(spec)),
      recorded: false
    };
  }

  async request(
    path: string,
    init: { method?: string; headers?: Record<string, string>; body?: string } = {}
  ): Promise<ChannelResponse> {
    if (!path.startsWith("/")) throw new MeAdapterError("INVALID_INPUT", "Channel path must start with /");
    const result = await this.pool.request(this.kind, path, init);
    if (!result.ok) throw poolFailureToError(result.error);
    let json: unknown;
    try {
      json = JSON.parse(result.body) as unknown;
    } catch {
      json = undefined;
    }
    return {
      status: result.status,
      ok: result.status >= 200 && result.status < 300,
      text: result.body,
      json,
      source: {
        component: this.component,
        endpoints: [result.source],
        recorded: false
      }
    };
  }
}

/** Narrow untrusted JSON to a record. */
export function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function asArray(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

export function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
