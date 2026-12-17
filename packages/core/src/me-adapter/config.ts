/**
 * Operator configuration for the ME adapter.
 *
 * Endpoints come from the server environment only. There is deliberately no
 * way for a request or a browser to supply an RPC URL (THREAT_MODEL T17).
 * Plain-HTTP raw-IP endpoints are server-side only.
 */

import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { MeAdapterError } from "./errors.js";
import type { EndpointKind, EndpointProvenance, EndpointSpec, EndpointTransport } from "./types.js";

export const ME_EVM_CHAIN_ID = 400 as const;
export const ME_HUB_CHAIN_ID = "mechain_400-1";
export const MEC_SYMBOL = "MEC";

export const DEFAULT_ENDPOINTS = {
  evmHttps: "https://beta-hub-8545.explorer-testnet.me",
  hubRpcHttps: "https://beta-hub-26657.explorer-testnet.me",
  hubRestHttps: "https://beta-hub-1317.explorer-testnet.me",
  evmRawIp: "http://118.175.0.249:8545",
  hubRpcRawIp: "http://118.175.0.249:26657",
  hubRestRawIp: "http://118.175.0.249:1317",
  traceRawIp: "http://118.175.0.249:26657"
} as const;

export const DEFAULT_TIMEOUT_MS = 20_000;
export const DEFAULT_RATE_PER_SECOND = 4;
export const DEFAULT_BURST = 8;
export const DEFAULT_MAX_RESPONSE_BYTES = 50 * 1024 * 1024;
export const DEFAULT_STRUCT_STEP_LIMIT = 5_000;
export const DEFAULT_MAX_STEP_LIMIT = 50_000;

export interface MeAdapterConfig {
  readonly evmChainId: typeof ME_EVM_CHAIN_ID;
  readonly hubChainId: string;
  readonly endpoints: readonly EndpointSpec[];
  readonly timeoutMs: number;
  readonly ratePerSecond: number;
  readonly burst: number;
  readonly maxResponseBytes: number;
  readonly logsMaxSpan: number;
  readonly logsMaxResults: number;
  readonly maxLogScanBlocks: number;
  readonly defaultStructStepLimit: number;
  readonly maxStepLimit: number;
  readonly dataDir: string;
  readonly offline: boolean;
}

/** Stable, readable endpoint label for evidence. */
export function endpointHost(url: string): string {
  const parsed = new URL(url);
  return parsed.host.toLowerCase();
}

/** Short SHA-256 fingerprint of a normalised endpoint URL. Never includes credentials. */
export function endpointFingerprint(url: string): string {
  const parsed = new URL(url);
  const normalised = `${parsed.protocol}//${parsed.host.toLowerCase()}${parsed.pathname.replace(/\/+$/, "")}`;
  return `ep_${createHash("sha256").update(normalised).digest("hex").slice(0, 16)}`;
}

export function endpointProvenance(spec: EndpointSpec): EndpointProvenance {
  return {
    id: spec.id,
    host: endpointHost(spec.url),
    transport: spec.transport,
    fingerprint: endpointFingerprint(spec.url)
  };
}

function validateUrl(raw: string, transport: Exclude<EndpointTransport, "recorded">, field: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch (error) {
    throw new MeAdapterError("INVALID_INPUT", `${field} is not a valid URL`, { cause: error });
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new MeAdapterError("INVALID_INPUT", `${field} must use http or https`);
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new MeAdapterError("INVALID_INPUT", `${field} must not contain credentials`);
  }
  if (parsed.hash !== "") {
    throw new MeAdapterError("INVALID_INPUT", `${field} must not contain a fragment`);
  }
  if (parsed.pathname !== "/" && parsed.pathname !== "") {
    // Endpoints are origins; paths are appended by the clients.
    throw new MeAdapterError("INVALID_INPUT", `${field} must be an origin without a path`);
  }
  const scheme: EndpointTransport = parsed.protocol === "https:" ? "https" : "http";
  if (scheme !== transport) {
    throw new MeAdapterError("INVALID_INPUT", `${field} scheme ${parsed.protocol} does not match transport ${transport}`);
  }
  return `${parsed.protocol}//${parsed.host}`;
}

function endpoint(
  id: string,
  kind: EndpointKind,
  rawUrl: string,
  transport: Exclude<EndpointTransport, "recorded">,
  field: string
): EndpointSpec {
  const url = validateUrl(rawUrl, transport, field);
  return { id, kind, url, transport, serverSideOnly: transport === "http" };
}

function envNumber(env: NodeJS.ProcessEnv, key: string, fallback: number, options: { min: number; max: number }): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < options.min || value > options.max) {
    throw new MeAdapterError("INVALID_INPUT", `${key} must be a number between ${options.min} and ${options.max}`);
  }
  return value;
}

function envUrl(env: NodeJS.ProcessEnv, key: string, fallback: string): string {
  const raw = env[key];
  return raw === undefined || raw.trim() === "" ? fallback : raw.trim();
}

function dedupe(endpoints: readonly EndpointSpec[]): EndpointSpec[] {
  const seen = new Set<string>();
  const out: EndpointSpec[] = [];
  for (const spec of endpoints) {
    // The same URL can legitimately serve more than one role (the raw-IP
    // :26657 host is both hub-rpc and the TraceTx endpoint), so key by kind.
    const key = `${spec.kind}:${spec.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(spec);
  }
  return out;
}

/**
 * Build the adapter configuration from environment variables. The defaults match
 * `.env.example` and the measured ME testnet topology. Chain ID is hard-pinned
 * to 400: testnet only, and a mismatch is a configuration error, not a warning.
 */
export function loadMeAdapterConfig(env: NodeJS.ProcessEnv = process.env): MeAdapterConfig {
  const chainIdRaw = env["ME_EVM_CHAIN_ID"];
  if (chainIdRaw !== undefined && chainIdRaw.trim() !== "") {
    const parsed = Number(chainIdRaw);
    if (parsed !== ME_EVM_CHAIN_ID) {
      throw new MeAdapterError("CHAIN_ID_MISMATCH", `ME_EVM_CHAIN_ID must be ${ME_EVM_CHAIN_ID} (got ${chainIdRaw})`, {
        details: { expected: ME_EVM_CHAIN_ID, actual: chainIdRaw }
      });
    }
  }

  const evmHttps = envUrl(env, "ME_EVM_RPC_URL", DEFAULT_ENDPOINTS.evmHttps);
  const evmRaw = envUrl(env, "ME_SDK_EVM_RPC_URL", DEFAULT_ENDPOINTS.evmRawIp);
  const hubRpcHttps = envUrl(env, "ME_HUB_RPC_URL", DEFAULT_ENDPOINTS.hubRpcHttps);
  const hubRpcRaw = envUrl(env, "ME_SDK_HUB_RPC_URL", DEFAULT_ENDPOINTS.hubRpcRawIp);
  const hubRestHttps = envUrl(env, "ME_HUB_REST_URL", DEFAULT_ENDPOINTS.hubRestHttps);
  const hubRestRaw = envUrl(env, "ME_SDK_HUB_REST_URL", DEFAULT_ENDPOINTS.hubRestRawIp);
  const traceUrl = envUrl(env, "ME_TRACE_RPC_URL", DEFAULT_ENDPOINTS.traceRawIp);

  const endpoints: EndpointSpec[] = [
    endpoint("evm-https", "evm", evmHttps, "https", "ME_EVM_RPC_URL"),
    endpoint("evm-rawip", "evm", evmRaw, "http", "ME_SDK_EVM_RPC_URL"),
    endpoint("hub-rpc-https", "hub-rpc", hubRpcHttps, "https", "ME_HUB_RPC_URL"),
    endpoint("hub-rpc-rawip", "hub-rpc", hubRpcRaw, "http", "ME_SDK_HUB_RPC_URL"),
    endpoint("hub-rest-https", "hub-rest", hubRestHttps, "https", "ME_HUB_REST_URL"),
    endpoint("hub-rest-rawip", "hub-rest", hubRestRaw, "http", "ME_SDK_HUB_REST_URL"),
    endpoint("trace-rawip", "trace", traceUrl, traceUrl.trim().toLowerCase().startsWith("https:") ? "https" : "http", "ME_TRACE_RPC_URL")
  ];

  return {
    evmChainId: ME_EVM_CHAIN_ID,
    hubChainId: env["ME_HUB_CHAIN_ID"]?.trim() || ME_HUB_CHAIN_ID,
    endpoints: dedupe(endpoints),
    timeoutMs: envNumber(env, "ME_RPC_TIMEOUT_MS", DEFAULT_TIMEOUT_MS, { min: 1_000, max: 120_000 }),
    ratePerSecond: envNumber(env, "ME_RPC_RATE_PER_SECOND", DEFAULT_RATE_PER_SECOND, { min: 0.1, max: 50 }),
    burst: envNumber(env, "ME_RPC_BURST", DEFAULT_BURST, { min: 1, max: 100 }),
    maxResponseBytes: envNumber(env, "ME_MAX_RESPONSE_BYTES", DEFAULT_MAX_RESPONSE_BYTES, {
      min: 1024,
      max: 200 * 1024 * 1024
    }),
    logsMaxSpan: 10_000,
    logsMaxResults: 10_000,
    maxLogScanBlocks: envNumber(env, "ME_MAX_LOG_SCAN_BLOCKS", 1_000_000, { min: 1, max: 10_000_000 }),
    defaultStructStepLimit: envNumber(env, "ME_TRACE_STEP_LIMIT", DEFAULT_STRUCT_STEP_LIMIT, {
      min: 1,
      max: DEFAULT_MAX_STEP_LIMIT
    }),
    maxStepLimit: DEFAULT_MAX_STEP_LIMIT,
    dataDir: resolve(env["CHAINREPLAY_DATA_DIR"]?.trim() || "data"),
    offline: env["CHAINREPLAY_OFFLINE"] === "1"
  };
}
