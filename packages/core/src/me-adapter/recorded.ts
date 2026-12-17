/**
 * Recorded channels for offline tests.
 *
 * A recorded channel replays captured JSON-RPC / HTTP responses with explicit
 * provenance (`recorded: true`, label `RECORDED`, recordedAt, source endpoint).
 * It never opens a socket. Missing fixtures raise a typed error instead of
 * silently hitting the network.
 */

import { createHash } from "node:crypto";
import { JsonRpcFailure, MeAdapterError } from "./errors.js";
import type { EvmChannel, JsonRpcRawResponse } from "./evm-client.js";
import type { ChannelResponse, JsonHttpChannel } from "./http-channel.js";
import { assertReadOnlyMethod } from "./rpc-allowlist.js";
import type { SourceComponent, SourceProvenance } from "./types.js";

export interface RecordedSourceInfo {
  readonly recordedAt: string;
  readonly endpoints: readonly string[];
  readonly component: SourceComponent;
}

function recordedFingerprint(label: string): string {
  return `ep_${createHash("sha256").update(`recorded:${label}`).digest("hex").slice(0, 16)}`;
}

export function recordedSource(info: RecordedSourceInfo): SourceProvenance {
  return {
    component: info.component,
    endpoints: info.endpoints.map((endpoint, index) => ({
      id: `recorded-fixture-${index}`,
      host: endpoint,
      transport: "recorded",
      fingerprint: recordedFingerprint(endpoint)
    })),
    recorded: true,
    label: "RECORDED",
    recordedAt: info.recordedAt
  };
}

function canonicalise(value: unknown): string {
  if (value === null) return "null";
  const type = typeof value;
  if (type === "boolean" || type === "number" || type === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalise(item)).join(",")}]`;
  if (type === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalise(record[key])}`).join(",")}}`;
  }
  return String(value);
}

export interface RecordedRpcCall {
  readonly method: string;
  readonly params?: readonly unknown[];
  /** Exact parameters match by default; `method` ignores params (used for eth_call). */
  readonly match?: "exact" | "method";
  readonly response: JsonRpcRawResponse;
}

export interface RecordedEvmChannelOptions {
  readonly calls: readonly RecordedRpcCall[];
  readonly source: RecordedSourceInfo;
}

export class RecordedEvmChannel implements EvmChannel {
  private readonly calls: readonly RecordedRpcCall[];
  private readonly source: SourceProvenance;

  constructor(options: RecordedEvmChannelOptions) {
    this.calls = options.calls;
    this.source = recordedSource(options.source);
  }

  describe(): SourceProvenance {
    return this.source;
  }

  async request(method: string, params: readonly unknown[]): Promise<unknown> {
    assertReadOnlyMethod(method);
    const wanted = canonicalise(params);
    const call = this.calls.find((entry) => {
      if (entry.method !== method) return false;
      if (entry.match === "method") return true;
      if (entry.params === undefined) return params.length === 0;
      return canonicalise(entry.params) === wanted;
    });
    if (call === undefined) {
      throw new MeAdapterError("RECORDED_FIXTURE_MISSING", `No recorded response for ${method} ${wanted.slice(0, 200)}`);
    }
    if (call.response.error !== undefined) {
      throw new JsonRpcFailure(
        method,
        typeof call.response.error.code === "number" ? call.response.error.code : -32000,
        typeof call.response.error.message === "string" ? call.response.error.message : "recorded RPC error",
        call.response.error.data
      );
    }
    if (!("result" in call.response)) {
      throw new MeAdapterError("RECORDED_FIXTURE_MISSING", `Recorded ${method} response has no result`);
    }
    return call.response.result;
  }
}

export interface RecordedRoute {
  readonly match: "exact" | "prefix";
  readonly path: string;
  readonly response: unknown;
  /** Default 200. Set >= 300 to simulate a proxy rejection. */
  readonly httpStatus?: number;
}

export interface RecordedJsonHttpChannelOptions {
  readonly routes: readonly RecordedRoute[];
  readonly source: RecordedSourceInfo;
}

export class RecordedJsonHttpChannel implements JsonHttpChannel {
  private readonly routes: readonly RecordedRoute[];
  private readonly source: SourceProvenance;
  readonly requests: string[] = [];

  constructor(options: RecordedJsonHttpChannelOptions) {
    this.routes = options.routes;
    this.source = recordedSource(options.source);
  }

  describe(): SourceProvenance {
    return this.source;
  }

  async request(
    path: string,
    _init: { method?: string; headers?: Record<string, string>; body?: string } = {}
  ): Promise<ChannelResponse> {
    this.requests.push(path);
    const route = this.routes.find((entry) =>
      entry.match === "exact" ? entry.path === path : path.startsWith(entry.path)
    );
    if (route === undefined) {
      throw new MeAdapterError("RECORDED_FIXTURE_MISSING", `No recorded response for HTTP path ${path.slice(0, 200)}`);
    }
    const status = route.httpStatus ?? 200;
    if (status < 200 || status >= 300) {
      throw new MeAdapterError("HTTP_ERROR", `Recorded HTTP ${status} for ${path.slice(0, 120)}`, {
        details: { kind: "http", httpStatus: status, retryable: status === 403 || status === 429 || status >= 500 }
      });
    }
    return {
      status,
      ok: true,
      text: JSON.stringify(route.response),
      json: route.response,
      source: this.source
    };
  }
}
