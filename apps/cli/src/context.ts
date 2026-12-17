/**
 * Shared CLI context: adapter construction (live read-only, or recorded
 * fixtures with zero sockets), capped file reading, ABI loading, capsule
 * attestation key lookup and evidence formatting.
 */

import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import {
  AbiRegistry,
  CometRpcClient,
  DiskCache,
  EvmRpcClient,
  HubRestClient,
  RecordedEvmChannel,
  RecordedJsonHttpChannel,
  TraceTxClient,
  createMeAdapter,
  inspectTransaction,
  loadMeAdapterConfig,
  type MeAdapterBundle,
  type SourceProvenance
} from "@chainreplay/core";
import {
  RECORDED_CORRELATION,
  RECORDED_KNOWN_GOOD,
  RECORDED_KNOWN_GOOD_BLOCK,
  RECORDED_TRACES,
  RECORDED_VAULT_REVERT
} from "@chainreplay/core/me-adapter/recorded-fixtures";
import { CliError } from "./errors.js";
import type { CliIO } from "./io.js";

export const KNOWN_GOOD_HASH = "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f";
export const VAULT_REVERT_HASH = "0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34";
export const LEGACY_HASH = "0x752d5069402665de400c48efac4727e7fbbfd2726e63dd36ba7e3c0b15728840";
export const ETH_HASH_RE = /^0x[0-9a-f]{64}$/i;
export const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export const MAX_ARTIFACT_FILE_BYTES = 1024 * 1024 + 64 * 1024;
export const MAX_CAPSULE_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_ABI_FILE_BYTES = 1024 * 1024;
export const MAX_REPORT_FILE_BYTES = 20 * 1024 * 1024;

/** Validate an Ethereum tx hash argument (case-insensitive, normalised lowercase). */
export function requireTxHash(value: string, label = "transaction hash"): string {
  const trimmed = value.trim();
  if (!ETH_HASH_RE.test(trimmed)) {
    throw new CliError(2, `Invalid ${label}: expected 0x followed by 64 hex characters.`);
  }
  return trimmed.toLowerCase();
}

/** Resolve a CLI path relative to the current working directory. */
export function resolvePath(io: CliIO, path: string): string {
  return resolve(io.cwd, path);
}

/** Read a file with a hard size cap before reading it into memory. */
export function readFileCapped(io: CliIO, path: string, maxBytes: number, label: string): Buffer {
  const full = resolvePath(io, path);
  if (!existsSync(full)) throw new CliError(1, `${label} not found: ${path}`);
  const stats = statSync(full);
  if (!stats.isFile()) throw new CliError(1, `${label} is not a regular file: ${path}`);
  if (stats.size > maxBytes) {
    throw new CliError(1, `${label} is ${stats.size} bytes; the limit is ${maxBytes} bytes.`);
  }
  try {
    return readFileSync(full);
  } catch {
    throw new CliError(1, `${label} could not be read: ${path}`);
  }
}

export interface LoadedAbi {
  readonly registry: AbiRegistry;
  readonly entryCount: number;
}

/** Load an ABI or artifact JSON file into a validated AbiRegistry. */
export function loadAbiRegistry(io: CliIO, path: string, address?: string): LoadedAbi {
  const bytes = readFileCapped(io, path, MAX_ABI_FILE_BYTES, "ABI file");
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString("utf8")) as unknown;
  } catch {
    throw new CliError(1, `ABI file is not valid JSON: ${path}`);
  }
  const registry = new AbiRegistry();
  try {
    const options = address === undefined ? {} : { address };
    if (Array.isArray(parsed)) registry.addAbi(parsed, options);
    else if (parsed !== null && typeof parsed === "object" && "abi" in (parsed as Record<string, unknown>)) {
      registry.addArtifact(parsed, options);
    } else {
      throw new Error("expected an ABI array or an artifact object with an abi field");
    }
  } catch (error) {
    throw new CliError(1, `ABI file is invalid: ${error instanceof Error ? error.message.slice(0, 200) : "schema error"}`);
  }
  return { registry, entryCount: registry.size() };
}

/** True when recorded fixtures exist for this hash (tx, receipt, block). */
export function hasRecordedFixtures(hash: string): boolean {
  const lower = hash.toLowerCase();
  return lower === KNOWN_GOOD_HASH || lower === VAULT_REVERT_HASH || lower === LEGACY_HASH;
}

/** True when a recorded prestateTracer fixture exists (needed for recorded capsule create). */
export function hasRecordedPrestate(hash: string): boolean {
  return hash.toLowerCase() === KNOWN_GOOD_HASH;
}

export interface RecordedClients {
  readonly evm: EvmRpcClient;
  readonly hub: HubRestClient | null;
  readonly trace: TraceTxClient;
  readonly cache: DiskCache;
}

/**
 * Construct clients backed only by recorded fixtures (no sockets). Any call
 * without a recorded response throws RECORDED_FIXTURE_MISSING.
 */
export function createRecordedClients(hash: string, io: CliIO): RecordedClients {
  const lower = hash.toLowerCase();
  if (!hasRecordedFixtures(lower)) {
    throw new CliError(1, "No recorded fixture is available for this transaction hash; run without --recorded to use the live read-only network.");
  }
  const calls = lower === VAULT_REVERT_HASH ? RECORDED_VAULT_REVERT.calls : RECORDED_KNOWN_GOOD.calls;
  const recordedAt = lower === VAULT_REVERT_HASH ? RECORDED_VAULT_REVERT.provenance.recordedAt : RECORDED_KNOWN_GOOD.provenance.recordedAt;
  const evm = new EvmRpcClient({
    channel: new RecordedEvmChannel({
      calls,
      source: { recordedAt, endpoints: ["recorded fixture"], component: "evm-rpc" }
    })
  });
  const comet = new CometRpcClient(
    new RecordedJsonHttpChannel({
      routes: [
        { match: "prefix", path: "/block?height=5705856", response: { jsonrpc: "2.0", id: 1, result: RECORDED_KNOWN_GOOD_BLOCK } },
        { match: "prefix", path: "/abci_query", response: RECORDED_TRACES.responses["prestateTracer"] ?? {} }
      ],
      source: { recordedAt: RECORDED_TRACES.provenance.recordedAt, endpoints: RECORDED_TRACES.provenance.endpoints, component: "trace-tx" }
    })
  );
  const trace = new TraceTxClient({ evm, comet, chainId: 400, hubChainId: "mechain_400-1" });
  const hub =
    lower === VAULT_REVERT_HASH
      ? new HubRestClient(
          new RecordedJsonHttpChannel({
            routes: [
              { match: "prefix", path: "/cosmos/tx/v1beta1/txs?", response: RECORDED_CORRELATION.search.json },
              { match: "prefix", path: "/cosmos/tx/v1beta1/txs/", response: RECORDED_CORRELATION.tx.json }
            ],
            source: {
              recordedAt: RECORDED_CORRELATION.provenance.recordedAt,
              endpoints: RECORDED_CORRELATION.provenance.endpoints,
              component: "hub-rest"
            }
          })
        )
      : null;
  const cacheDir = resolve(io.cwd, "data", "cache");
  mkdirSync(cacheDir, { recursive: true });
  const cache = new DiskCache({ dir: cacheDir });
  return { evm, hub, trace, cache };
}

/** Inspect over recorded fixtures (no sockets). */
export async function inspectRecorded(io: CliIO, hash: string, registry?: AbiRegistry) {
  const clients = createRecordedClients(hash, io);
  return inspectTransaction(hash, {
    evm: clients.evm,
    ...(clients.hub === null ? {} : { hub: clients.hub }),
    ...(registry === undefined ? {} : { registry }),
    cache: clients.cache.statsSnapshot()
  });
}

/** Build the live read-only adapter from operator environment configuration. */
export function createLiveAdapter(io: CliIO): MeAdapterBundle {
  const config = loadMeAdapterConfig(io.env);
  return createMeAdapter({ config, cache: new DiskCache({ dir: resolve(io.cwd, config.dataDir, "cache") }) });
}

/** Describe a SourceProvenance compactly for evidence text. */
export function describeSource(source: SourceProvenance | undefined | null): string {
  if (source === undefined || source === null) return "unknown";
  const endpoints = source.endpoints.map((endpoint) => `${endpoint.transport}://${endpoint.host} (${endpoint.fingerprint})`).join(", ");
  const label = source.recorded ? `RECORDED ${source.recordedAt ?? ""}`.trim() : "LIVE";
  return `${label}${endpoints === "" ? "" : ` ${endpoints}`}`.slice(0, 480);
}

export interface KeyLocation {
  readonly path: string;
  readonly exists: boolean;
  readonly source: "explicit" | "env" | "default";
}

/** Resolve the server attestation key path: explicit option, env, then default .secrets path. */
export function attestationKeyPath(io: CliIO, explicit?: string): KeyLocation {
  if (explicit !== undefined && explicit.trim() !== "") {
    const path = resolvePath(io, explicit.trim());
    return { path, exists: existsSync(path), source: "explicit" };
  }
  const envPath = io.env["CAPSULE_SIGNING_KEY_PATH"]?.trim();
  if (envPath !== undefined && envPath !== "") {
    const path = resolve(io.cwd, envPath);
    return { path, exists: existsSync(path), source: "env" };
  }
  const path = resolve(io.cwd, ".secrets", "capsule-ed25519.pem");
  return { path, exists: existsSync(path), source: "default" };
}
