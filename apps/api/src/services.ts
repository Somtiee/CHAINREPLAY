/**
 * Service layer: wraps packages/core for the HTTP API. Everything heavy is
 * reachable through the ApiServices interface so tests can inject fakes.
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import {
  AbiRegistry,
  CapsuleError,
  CometRpcClient,
  DiskCache,
  EvmRpcClient,
  HubRestClient,
  RecordedEvmChannel,
  RecordedJsonHttpChannel,
  ReleaseGuardError,
  TraceTxClient,
  createCapsule,
  createMeAdapter,
  exportCapsule,
  importCapsule,
  inspectTransaction,
  listCapsuleFiles,
  loadAttestationKey,
  previewExport,
  readCapsuleJson,
  replayCapsuleDocument,
  replayForkTransaction,
  runReleaseGuard as runReleaseGuardCore,
  storeCapsuleDocument,
  verifyCapsule,
  type CapsuleDraft,
  type CapsuleDocument,
  type MeAdapterBundle,
  type ReleaseGuardResult,
  type ReplayResult,
  type SourceProvenance
} from "@chainreplay/core";
import * as fixtures from "@chainreplay/core/me-adapter/recorded-fixtures";
import type { ApiConfig } from "./config.js";

export const CAPSULE_REGISTRY_ADDRESS = "0x9085f251f2818af189d99f00891563b43abaa388" as const;
export const RELEASE_ATTESTOR_ADDRESS = "0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa" as const;
/** Task 03 deployment on ME testnet chain 400 (docs/RUN_RECORDS.md). */
export const VAULT_V2_FIXED_ADDRESS = "0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc" as const;
export const ME_CHAIN_ID = 400;
export const ME_RPC_HTTPS = "https://beta-hub-8545.explorer-testnet.me";
export const ME_EXPLORER = "https://www.explorer-testnet.me";

export const CAPSULE_REGISTRY_ABI = parseAbi([
  "function anchor(bytes32 contentHash, uint8 kind, bytes32 uriHash)",
  "function isAnchored(bytes32 contentHash) view returns (bool)",
  "function getAnchor(bytes32 contentHash) view returns (address author, uint8 kind, bytes32 uriHash, uint64 timestamp)"
]);

export const RELEASE_ATTESTOR_ABI = parseAbi([
  "function attest(bytes32 codeHash, bytes32 reportHash, uint8 verdict, bytes32 releaseId)",
  "function isAttested(bytes32 reportHash) view returns (bool)",
  "function getAttestation(bytes32 reportHash) view returns (address attestor, bytes32 codeHash, bytes32 reportHash, uint8 verdict, bytes32 releaseId, uint64 timestamp)"
]);

export const WALLET_CHAIN_CONFIG = {
  chainId: "0x190",
  chainName: "MetaEarth Testnet",
  nativeCurrency: { name: "MEC", symbol: "MEC", decimals: 18 },
  rpcUrls: [ME_RPC_HTTPS],
  blockExplorerUrls: [ME_EXPLORER]
} as const;

export interface TraceResult {
  readonly tier: "B" | "C";
  readonly source: string;
  readonly recorded: boolean;
  readonly fallback: boolean;
  readonly fallbackReason: string | null;
  readonly frame: unknown;
  readonly traceGas: number | null;
  readonly blockNumber: number | null;
  readonly collectedAt: string;
}

export interface CreateCapsuleOutcome {
  readonly document: CapsuleDocument;
  readonly bytes: Buffer;
  readonly contentHash: string;
  readonly signed: boolean;
  readonly redactions: readonly { path: string; reason: string }[];
  readonly stored: string;
}

export interface CapsulePreviewOutcome {
  readonly blocked: boolean;
  readonly redactions: readonly { path: string; reason: string }[];
  readonly findings: readonly { path: string; reason: string; kind: string }[];
}

export interface CapsuleListEntry {
  readonly contentHash: string;
  readonly title: string;
  readonly txHash: string;
  readonly tags: readonly string[];
  readonly bytes: number;
  readonly mtime: string | null;
}

export interface GuardRunSummary {
  readonly id: string;
  readonly verdict: string;
  readonly candidateName: string;
  readonly generatedAt: string | null;
}

export interface AnchorState {
  readonly kind: "capsule" | "attestation";
  readonly bytes32: `0x${string}`;
  readonly present: boolean;
  readonly chainId: 400;
  readonly contract: string;
  readonly checkedAtBlock: number;
}

export class ApiErrorLike extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "ApiErrorLike";
    this.statusCode = statusCode;
    this.code = code;
  }
}

/** Error type used by the default services to map to HTTP status codes. */

export interface ApiServices {
  readonly config: ApiConfig;
  /**
   * Tier-A inspection. `abi` is an untrusted ABI array or artifact JSON used
   * for this request only (validated, never stored); `abiAddress` limits it to
   * one contract address.
   */
  inspect(hash: string, options: { readonly recorded?: boolean; readonly abi?: unknown; readonly abiAddress?: string }): Promise<unknown>;
  trace(hash: string): Promise<TraceResult>;
  replay(hash: string): Promise<ReplayResult>;
  createCapsule(input: { readonly hash: string; readonly title: string; readonly description: string; readonly tags: readonly string[]; readonly recorded?: boolean }): Promise<CreateCapsuleOutcome>;
  previewCapsule(input: { readonly hash: string; readonly title: string; readonly description: string; readonly tags: readonly string[]; readonly recorded?: boolean }): Promise<CapsulePreviewOutcome>;
  verifyCapsule(bytes: Buffer): Promise<{ readonly verification: unknown; readonly document: CapsuleDocument }>;
  listCapsules(): Promise<readonly CapsuleListEntry[]>;
  getCapsule(id: string): Promise<{ readonly document: CapsuleDocument; readonly verification: unknown } | null>;
  replayCapsule(id: string): Promise<unknown>;
  runGuard(input: {
    readonly baseline: unknown;
    readonly candidate: unknown;
    readonly candidateConstructorArgs?: readonly unknown[];
    readonly policy?: unknown;
    readonly timeoutMs?: number;
  }): Promise<ReleaseGuardResult>;
  getGuardRun(id: string): Promise<ReleaseGuardResult | null>;
  listGuardRuns(): Promise<readonly GuardRunSummary[]>;
  anchorState(kind: "capsule" | "attestation", bytes32: `0x${string}`): Promise<AnchorState>;
  networkHealth(): Promise<unknown>;
}

/** Storage helpers under data/ (no database). */
export class FileStore {
  constructor(private readonly dataDir: string) {}

  private ensure(dir: string): string {
    const full = join(this.dataDir, dir);
    mkdirSync(full, { recursive: true });
    return full;
  }

  readJson<T>(dir: string, name: string): T | null {
    const path = join(this.dataDir, dir, `${sanitizeName(name)}.json`);
    if (!existsSync(path)) return null;
    try {
      return JSON.parse(readFileSync(path, "utf8")) as T;
    } catch {
      return null;
    }
  }

  writeJson(dir: string, name: string, value: unknown): void {
    const full = this.ensure(dir);
    writeFileSync(join(full, `${sanitizeName(name)}.json`), JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)));
  }

  listJson(dir: string): string[] {
    const full = join(this.dataDir, dir);
    if (!existsSync(full)) return [];
    try {
      return readdirSafe(full)
        .filter((name) => name.endsWith(".json"))
        .map((name) => name.slice(0, -5))
        .sort();
    } catch {
      return [];
    }
  }

  mtime(dir: string): string | null {
    const path = join(this.dataDir, dir);
    if (!existsSync(path)) return null;
    try {
      return statSync(path).mtime.toISOString();
    } catch {
      return null;
    }
  }
}

function readdirSafe(dir: string): string[] {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (globalThis as unknown as { __crReaddir?: (d: string) => string[] }).__crReaddir?.(dir) ?? readdirSync(dir);
  } catch {
    return [];
  }
}

import { readdirSync } from "node:fs";

function sanitizeName(name: string): string {
  return name.replace(/[^0-9a-zA-Z._-]/g, "_").slice(0, 140);
}

function provenanceText(source: SourceProvenance | { endpoints: readonly { transport: string; host: string; fingerprint: string }[]; recorded: boolean; recordedAt?: string }): string {
  const label = source.recorded ? `RECORDED ${source.recordedAt ?? ""}`.trim() : "LIVE";
  const endpoints = source.endpoints.map((e) => `${e.transport}://${e.host} (${e.fingerprint})`).join(", ");
  return `${label}${endpoints === "" ? "" : ` ${endpoints}`}`.slice(0, 480);
}

function trustKeys(): readonly string[] {
  const explicit = process.env["CAPSULE_SIGNING_KEY_PATH"]?.trim();
  const candidates = [explicit, resolve(process.cwd(), ".secrets", "capsule-ed25519.pem")].filter((item): item is string => item !== undefined && item !== "");
  for (const path of candidates) {
    if (existsSync(path)) {
      try {
        return [loadAttestationKey({ path }).publicKeyRawBase64];
      } catch {
        // ignore malformed
      }
    }
  }
  return [];
}

function signingKeyPath(): string | null {
  const explicit = process.env["CAPSULE_SIGNING_KEY_PATH"]?.trim();
  const candidates = [explicit, resolve(process.cwd(), ".secrets", "capsule-ed25519.pem")].filter((item): item is string => item !== undefined && item !== "");
  for (const path of candidates) {
    if (existsSync(path)) return path;
  }
  return null;
}

interface RecordedOrLive {
  readonly evm: EvmRpcClient;
  readonly hub: HubRestClient | null;
  readonly trace: TraceTxClient;
  readonly cache: DiskCache;
  readonly recorded: boolean;
}

const RECORDED_VAULT_HASH = "0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34";

function makeRecordedClients(hash: string, dataDir: string): RecordedOrLive {
  const lower = hash.toLowerCase();
  const isVault = lower === RECORDED_VAULT_HASH;
  const calls = isVault ? fixtures.RECORDED_VAULT_REVERT.calls : fixtures.RECORDED_KNOWN_GOOD.calls;
  const recordedAt = isVault ? fixtures.RECORDED_VAULT_REVERT.provenance.recordedAt : fixtures.RECORDED_KNOWN_GOOD.provenance.recordedAt;
  const evm = new EvmRpcClient({
    channel: new RecordedEvmChannel({
      calls: calls as never,
      source: { recordedAt, endpoints: ["recorded fixture"], component: "evm-rpc" }
    })
  });
  const traces = fixtures.RECORDED_TRACES;
  const comet = new CometRpcClient(
    new RecordedJsonHttpChannel({
      routes: [
        { match: "prefix", path: "/block?height=5705856", response: { jsonrpc: "2.0", id: 1, result: fixtures.RECORDED_KNOWN_GOOD_BLOCK } },
        { match: "prefix", path: "/abci_query", response: (traces.responses["prestateTracer"] ?? {}) as unknown }
      ],
      source: { recordedAt: traces.provenance.recordedAt, endpoints: traces.provenance.endpoints, component: "trace-tx" }
    })
  );
  const trace = new TraceTxClient({ evm, comet, chainId: 400, hubChainId: "mechain_400-1" });
  const correlation = fixtures.RECORDED_CORRELATION;
  const hub = new HubRestClient(
    new RecordedJsonHttpChannel({
      routes: [
        { match: "prefix", path: "/cosmos/tx/v1beta1/txs?", response: correlation.search.json as unknown },
        { match: "prefix", path: "/cosmos/tx/v1beta1/txs/", response: correlation.tx.json as unknown }
      ],
      source: { recordedAt: correlation.provenance.recordedAt, endpoints: correlation.provenance.endpoints, component: "hub-rest" }
    })
  );
  const cacheDir = join(dataDir, "cache");
  mkdirSync(cacheDir, { recursive: true });
  const cache = new DiskCache({ dir: cacheDir });
  return { evm, hub, trace, cache, recorded: true };
}

interface RawTx {
  readonly type: string;
  readonly from: string;
  readonly to: string | null;
  readonly nonce: number;
  readonly gas: bigint;
  readonly value: bigint;
  readonly input: string;
  readonly v: bigint;
  readonly r: string;
  readonly s: string;
  readonly chainId?: number;
  readonly gasPrice?: bigint;
  readonly maxFeePerGas?: bigint;
  readonly maxPriorityFeePerGas?: bigint;
  readonly accessList?: readonly { readonly address: string; readonly storageKeys: readonly string[] }[];
  readonly blockNumber: bigint | null;
  readonly blockHash: string | null;
  readonly transactionIndex: number | null;
  readonly hash: string;
}

interface RawReceipt {
  readonly status: string;
  readonly gasUsed: bigint;
  readonly logs: readonly unknown[];
  readonly effectiveGasPrice?: bigint | null;
  readonly type?: string;
}

interface RawBlock {
  readonly timestamp: bigint;
  readonly baseFeePerGas: bigint | null;
  readonly miner: string;
  readonly gasLimit: bigint;
}

/**
 * ABI registry for tier-A decoding: the compiled VaultV2Fixed artifact is
 * associated with the deployed contract address so calldata, events and
 * reverts are decoded only for transactions that actually target it. Missing
 * or invalid artifacts simply mean no decoding (never a hard failure).
 */
function loadDecoderRegistry(): AbiRegistry | undefined {
  const artifactPath = resolve(process.cwd(), "contracts", "out", "VaultV2Fixed.sol", "VaultV2Fixed.json");
  if (!existsSync(artifactPath)) return undefined;
  try {
    const registry = new AbiRegistry();
    registry.addArtifact(readFileSync(artifactPath, "utf8"), { address: VAULT_V2_FIXED_ADDRESS, name: "VaultV2Fixed" });
    return registry;
  } catch {
    return undefined;
  }
}

export interface ServiceDeps {
  /** Injectable adapter factory for tests. */
  readonly createAdapter?: () => MeAdapterBundle;
}

/** Default live service implementation backed by @chainreplay/core. */
export function createDefaultServices(config: ApiConfig, deps: ServiceDeps = {}): ApiServices {
  const store = new FileStore(config.dataDir);
  let adapter: MeAdapterBundle | null = null;
  let decoderRegistry: AbiRegistry | null | undefined;

  const getAdapter = async (): Promise<MeAdapterBundle> => {
    if (adapter === null) adapter = deps.createAdapter !== undefined ? deps.createAdapter() : createMeAdapter({});
    return adapter;
  };

  const clientsFor = async (hash: string, recorded: boolean): Promise<RecordedOrLive> => {
    if (recorded || config.offline) return makeRecordedClients(hash, config.dataDir);
    const bundle = await getAdapter();
    const cacheDir = join(config.dataDir, "cache");
    mkdirSync(cacheDir, { recursive: true });
    return { evm: bundle.evm, hub: bundle.hubRest, trace: bundle.trace, cache: bundle.cache, recorded: false };
  };

  const buildDraft = async (hash: string, title: string, description: string, tags: readonly string[], recorded: boolean): Promise<CapsuleDraft> => {
    const clients = await clientsFor(hash, recorded);
    const tx = (await clients.evm.getTransaction(hash)) as unknown as RawTx | null;
    if (tx === null) throw new ApiErrorLike(404, "NOT_FOUND", `Transaction ${hash} was not found.`);
    let receipt: RawReceipt | null;
    try {
      receipt = (await clients.evm.getTransactionReceipt(hash)) as unknown as RawReceipt | null;
    } catch (error) {
      throw new ApiErrorLike(422, "RECEIPT_UNAVAILABLE", `Receipt unavailable: ${error instanceof Error ? error.message.slice(0, 160) : "RPC error"}`);
    }
    if (receipt === null) throw new ApiErrorLike(404, "NOT_FOUND", "The node returned no receipt for this transaction.");
    if (tx.blockNumber === null || tx.blockHash === null) throw new ApiErrorLike(422, "NOT_MINED", "Transaction is not mined.");
    const blockNumber = Number(tx.blockNumber);
    const block = (await clients.evm.getBlockByNumber(blockNumber)) as unknown as RawBlock | null;
    if (block === null || block.baseFeePerGas === null) throw new ApiErrorLike(422, "NO_BLOCK", "Block or base fee unavailable.");
    const trace = await clients.trace.traceTransaction(hash, { tracer: "prestateTracer" });
    if (!trace.ok) {
      throw new ApiErrorLike(502, "TRACE_UNAVAILABLE", `prestateTracer is unavailable (${trace.error.kind}); a capsule needs the prestate map for offline replay.`);
    }
    const prestateRaw = trace.data as unknown as Record<string, { balance?: string; nonce?: number; code?: string; storage?: Record<string, string> }>;
    const prestate: Record<string, { balance?: string; nonce?: number; code?: string; storage?: Record<string, string> }> = {};
    for (const [address, account] of Object.entries(prestateRaw)) {
      const addr = address.toLowerCase();
      if (!/^0x[0-9a-f]{40}$/.test(addr)) continue;
      const entry: { balance?: string; nonce?: number; code?: string; storage?: Record<string, string> } = {};
      if (typeof account.balance === "string" && /^0x[0-9a-f]+$/i.test(account.balance)) entry.balance = `0x${BigInt(account.balance).toString(16)}`;
      if (typeof account.nonce === "number" && Number.isSafeInteger(account.nonce) && account.nonce >= 0) entry.nonce = account.nonce;
      if (typeof account.code === "string" && /^0x[0-9a-f]*$/i.test(account.code) && account.code.length % 2 === 0) entry.code = account.code.toLowerCase();
      if (account.storage !== undefined) {
        const storage: Record<string, string> = {};
        for (const [slot, value] of Object.entries(account.storage)) {
          if (/^0x[0-9a-f]{1,64}$/i.test(slot) && /^0x[0-9a-f]{1,64}$/i.test(value)) storage[slot.toLowerCase()] = value.toLowerCase();
        }
        entry.storage = storage;
      }
      prestate[addr] = entry;
    }
    const type = tx.type === "legacy" ? "0x0" : tx.type === "eip2930" ? "0x1" : tx.type === "eip1559" ? "0x2" : null;
    if (type === null) throw new ApiErrorLike(422, "UNSUPPORTED_TX", `Unsupported transaction type ${String(tx.type)}.`);
    const inputTx: Record<string, unknown> = {
      from: tx.from.toLowerCase(),
      to: tx.to === null ? null : tx.to.toLowerCase(),
      nonce: tx.nonce,
      gas: `0x${tx.gas.toString(16)}`,
      value: `0x${tx.value.toString(16)}`,
      input: tx.input.toLowerCase(),
      type,
      v: `0x${tx.v.toString(16)}`,
      r: tx.r.toLowerCase(),
      s: tx.s.toLowerCase()
    };
    if (typeof tx.chainId === "number") inputTx["chainId"] = `0x${tx.chainId.toString(16)}`;
    const accessList = (tx.accessList ?? []).map((entry) => ({ address: entry.address.toLowerCase(), storageKeys: entry.storageKeys.map((k) => k.toLowerCase()) }));
    if (tx.type === "legacy") inputTx["gasPrice"] = `0x${(tx.gasPrice ?? 0n).toString(16)}`;
    else if (tx.type === "eip2930") {
      inputTx["gasPrice"] = `0x${(tx.gasPrice ?? 0n).toString(16)}`;
      inputTx["accessList"] = accessList;
    } else if (tx.type === "eip1559") {
      inputTx["maxFeePerGas"] = `0x${(tx.maxFeePerGas ?? 0n).toString(16)}`;
      inputTx["maxPriorityFeePerGas"] = `0x${(tx.maxPriorityFeePerGas ?? 0n).toString(16)}`;
      inputTx["accessList"] = accessList;
    }
    let cosmosTxHash: string | undefined;
    if (clients.hub !== null) {
      try {
        const correlation = await clients.hub.correlateEthHash(hash);
        if (correlation.found && typeof correlation.cosmosTxHash === "string" && /^[0-9A-F]{64}$/.test(correlation.cosmosTxHash)) cosmosTxHash = correlation.cosmosTxHash;
      } catch {
        cosmosTxHash = undefined;
      }
    }
    const recordedFlag = recorded || trace.recorded || clients.recorded;
    const at = new Date().toISOString();
    const evidence: CapsuleDraft["evidence"] = [
      {
        tier: "A",
        kind: "receipt",
        source: provenanceText(clients.evm.source()),
        data: {
          status: receipt.status,
          gasUsed: receipt.gasUsed.toString(),
          logCount: receipt.logs.length,
          blockNumber,
          blockHash: tx.blockHash.toLowerCase(),
          txHash: hash,
          effectiveGasPrice: receipt.effectiveGasPrice === null || receipt.effectiveGasPrice === undefined ? null : receipt.effectiveGasPrice.toString(),
          type: receipt.type ?? "unknown"
        },
        blockRef: tx.blockHash.toLowerCase(),
        collectedAt: at,
        recorded: recordedFlag,
        label: recordedFlag ? "RECORDED" : "LIVE"
      },
      {
        tier: "B",
        kind: "prestateTracer",
        source: provenanceText(trace.source),
        data: {
          accounts: Object.keys(prestate).length,
          slots: Object.values(prestate).reduce((sum, account) => sum + Object.keys(account.storage ?? {}).length, 0)
        },
        blockRef: tx.blockHash.toLowerCase(),
        collectedAt: at,
        recorded: trace.recorded,
        label: trace.recorded ? "RECORDED" : "LIVE"
      }
    ];
    return {
      subject: {
        network: { hubChainId: "mechain_400-1", evmChainId: 400 },
        ethTxHash: hash,
        ...(cosmosTxHash === undefined ? {} : { cosmosTxHash }),
        blockNumber,
        blockHash: tx.blockHash.toLowerCase(),
        txIndex: tx.transactionIndex ?? 0
      },
      environment: {
        hardfork: "london",
        blockContext: {
          timestamp: Number(block.timestamp),
          baseFee: `0x${block.baseFeePerGas.toString(16)}`,
          coinbase: block.miner.toLowerCase(),
          gasLimit: `0x${block.gasLimit.toString(16)}`
        },
        tools: { anvil: "anvil/v1.7.1", chainreplay: "0.0.0" }
      },
      inputs: { tx: inputTx as unknown as CapsuleDraft["inputs"]["tx"] },
      state: { prestate: prestate as CapsuleDraft["state"]["prestate"], source: "B:prestateTracer" },
      evidence,
      artifacts: { abis: {}, sources: null },
      notes: { title, description, tags: tags.length === 0 ? ["api"] : [...tags] }
    };
  };

  return {
    config,
    inspect: async (hash, options) => {
      const clients = await clientsFor(hash, options.recorded === true);
      if (decoderRegistry === undefined) decoderRegistry = loadDecoderRegistry() ?? null;
      let registry: AbiRegistry | null = decoderRegistry;
      if (options.abi !== undefined) {
        // Per-request registry: the caller's ABI first (it wins over a built-in one for the same address), then the
        // built-in entries. Validated here and discarded after the request; nothing is stored.
        const perRequest = new AbiRegistry();
        perRequest.addArtifact(options.abi, { ...(options.abiAddress === undefined ? {} : { address: options.abiAddress }), name: "supplied" });
        for (const entry of decoderRegistry?.entries() ?? []) {
          perRequest.addAbi(entry.abi, { ...(entry.address === undefined ? {} : { address: entry.address }), ...(entry.name === undefined ? {} : { name: entry.name }) });
        }
        registry = perRequest;
      }
      return inspectTransaction(hash, {
        evm: clients.evm,
        ...(clients.hub === null ? {} : { hub: clients.hub }),
        ...(registry === null ? {} : { registry }),
        cache: clients.cache.statsSnapshot()
      });
    },
    trace: async (hash) => {
      const cached = store.readJson<TraceResult>("traces", hash);
      if (cached !== null) return cached;
      const bundle = await getAdapter();
      const result = await bundle.trace.traceTransaction(hash, { tracer: "callTracer" });
      if (result.ok) {
        const record: TraceResult = {
          tier: "B",
          source: provenanceText(result.source),
          recorded: result.recorded,
          fallback: false,
          fallbackReason: null,
          frame: result.data,
          traceGas: result.traceGas,
          blockNumber: result.blockNumber,
          collectedAt: new Date().toISOString()
        };
        store.writeJson("traces", hash, record);
        return record;
      }
      const reason = `TraceTx unavailable (${result.error.kind}): ${result.error.message}`.slice(0, 300);
      try {
        const replay = await replayForkTransaction(hash, { evm: bundle.evm, captureLocalTrace: true });
        if (replay.localTrace !== null && replay.localTrace !== undefined) {
          const record: TraceResult = {
            tier: "C",
            source: `LOCAL Anvil fork ${replay.anvil?.version ?? "anvil"} ${replay.anvil?.host ?? "127.0.0.1"}:${replay.anvil?.port ?? "?"} (fork ${replay.anvil?.forkRpcHost ?? "?"}, ${replay.anvil?.forkRpcFingerprint ?? "?"})`,
            recorded: false,
            fallback: true,
            fallbackReason: reason,
            frame: replay.localTrace.frame,
            traceGas: null,
            blockNumber: replay.evidence.blockNumber,
            collectedAt: new Date().toISOString()
          };
          store.writeJson("traces", hash, record);
          return record;
        }
        throw new ApiErrorLike(502, "TRACE_UNAVAILABLE", `${reason}; the local trace fallback produced no frame.`);
      } catch (error) {
        if (error instanceof ApiErrorLike) throw error;
        throw new ApiErrorLike(502, "TRACE_UNAVAILABLE", `${reason}; the local fork fallback failed.`);
      }
    },
    replay: async (hash) => {
      const bundle = await getAdapter();
      const result = await replayForkTransaction(hash, { evm: bundle.evm });
      store.writeJson("replays", hash, result);
      return result;
    },
    createCapsule: async (input) => {
      const draft = await buildDraft(input.hash, input.title, input.description, input.tags, input.recorded === true);
      const keyPath = signingKeyPath();
      const signer = keyPath === null ? undefined : { privateKey: loadAttestationKey({ path: keyPath }).privateKey };
      const created = createCapsule(draft, signer === undefined ? {} : { signer });
      const keys = trustKeys();
      const bytes = await exportCapsule(created.document, keys.length === 0 ? {} : { trustedAttestationKeys: keys });
      const stored = storeCapsuleDocument(created.document, bytes, { dataDir: config.dataDir });
      return {
        document: created.document,
        bytes,
        contentHash: created.document.integrity.contentHash,
        signed: created.document.integrity.signatures.length > 0,
        redactions: created.redactions,
        stored: stored.filePath
      };
    },
    previewCapsule: async (input) => {
      const draft = await buildDraft(input.hash, input.title, input.description, input.tags, input.recorded === true);
      const preview = previewExport(draft);
      return { blocked: preview.blocked, redactions: preview.redactions, findings: preview.findings };
    },
    verifyCapsule: async (bytes) => {
      const keys = trustKeys();
      const imported = await importCapsule(bytes, keys.length === 0 ? {} : { trustedAttestationKeys: keys });
      return { verification: imported.verification, document: imported.document };
    },
    listCapsules: async () => {
      const files = listCapsuleFiles({ dataDir: config.dataDir });
      const out: CapsuleListEntry[] = [];
      for (const file of files) {
        try {
          const { document } = readCapsuleJson(file.contentHash, { dataDir: config.dataDir });
          out.push({
            contentHash: file.contentHash,
            title: document.notes.title,
            txHash: document.subject.ethTxHash,
            tags: document.notes.tags,
            bytes: file.bytes,
            mtime: store.mtime(join("capsules"))
          });
        } catch {
          // skip unreadable entries
        }
      }
      return out;
    },
    getCapsule: async (id) => {
      if (!/^[a-f0-9]{64}$/.test(id) && !/^sha256:[a-f0-9]{64}$/.test(id)) return null;
      try {
        const { document } = readCapsuleJson(id, { dataDir: config.dataDir });
        const keys = trustKeys();
        const verification = await verifyCapsule(document, keys.length === 0 ? {} : { trustedAttestationKeys: keys });
        return { document, verification };
      } catch {
        return null;
      }
    },
    replayCapsule: async (id) => {
      if (!/^sha256:[a-f0-9]{64}$/.test(id) && !/^[a-f0-9]{64}$/.test(id)) {
        throw new ApiErrorLike(400, "INVALID_INPUT", "Capsule id must be a sha256 content hash.");
      }
      const key = id.startsWith("sha256:") ? id.slice(7) : id;
      const path = join(config.dataDir, "capsules", `${key}.rcap.json.gz`);
      if (!existsSync(path)) throw new ApiErrorLike(404, "NOT_FOUND", "Capsule not found in the store.");
      const bytes = readFileSync(path);
      const keys = trustKeys();
      const imported = await importCapsule(bytes, keys.length === 0 ? {} : { trustedAttestationKeys: keys });
      const result = await replayCapsuleDocument(imported.document);
      return { verification: imported.verification, result };
    },
    runGuard: async (input) => {
      const keyPath = signingKeyPath();
      const result = await runReleaseGuardCore({
        candidate: input.candidate,
        ...(input.candidateConstructorArgs === undefined ? {} : { candidateConstructorArgs: input.candidateConstructorArgs }),
        baseline: input.baseline as never,
        ...(input.policy === undefined ? {} : { policy: input.policy as never }),
        ...(keyPath === null ? {} : { signer: { privateKey: loadAttestationKey({ path: keyPath }).privateKey } }),
        ...(input.timeoutMs === undefined ? {} : { replay: { timeoutMs: input.timeoutMs } })
      });
      store.writeJson("releaseguard", result.reportHash.slice(7), result);
      return result;
    },
    getGuardRun: async (id) => {
      if (!/^[a-f0-9]{64}$/.test(id)) return null;
      return store.readJson<ReleaseGuardResult>("releaseguard", id);
    },
    listGuardRuns: async () => {
      const names = store.listJson("releaseguard");
      const out: GuardRunSummary[] = [];
      for (const name of names) {
        const record = store.readJson<ReleaseGuardResult>("releaseguard", name);
        if (record === null) continue;
        out.push({ id: name, verdict: record.verdict, candidateName: record.report.subject.candidate.name, generatedAt: record.report.generatedAt ?? null });
      }
      return out;
    },
    anchorState: async (kind, bytes32) => {
      const bundle = await getAdapter();
      const latest = await bundle.evm.getBlockNumber();
      const target = kind === "capsule" ? CAPSULE_REGISTRY_ADDRESS : RELEASE_ATTESTOR_ADDRESS;
      const abi = kind === "capsule" ? CAPSULE_REGISTRY_ABI : RELEASE_ATTESTOR_ABI;
      const data = encodeFunctionData({
        abi,
        functionName: kind === "capsule" ? "isAnchored" : "isAttested",
        args: [bytes32]
      });
      const result = await bundle.evm.call({ to: target, data }, latest);
      const decoded = decodeFunctionResult({
        abi,
        functionName: kind === "capsule" ? "isAnchored" : "isAttested",
        data: result as `0x${string}`
      } as never);
      return { kind, bytes32, present: Boolean(decoded), chainId: 400, contract: target, checkedAtBlock: latest };
    },
    networkHealth: async () => {
      const bundle = await getAdapter();
      const checks: Record<string, unknown> = {};
      try {
        checks["chainId"] = await bundle.evm.getChainId();
      } catch {
        checks["chainId"] = null;
      }
      try {
        checks["rpcModules"] = Object.keys(await bundle.evm.rpcModules());
      } catch {
        checks["rpcModules"] = [];
      }
      try {
        const status = await bundle.hubRpc.status();
        checks["hub"] = {
          network: status.data.node_info.network,
          version: status.data.node_info.version ?? null,
          latestBlockHeight: status.data.sync_info.latest_block_height,
          latestBlockTime: status.data.sync_info.latest_block_time,
          catchingUp: status.data.sync_info.catching_up,
          recorded: status.source.recorded
        };
      } catch {
        checks["hub"] = null;
      }
      try {
        const probe = await bundle.trace.reachabilityProbe();
        checks["traceTx"] = { reachable: probe.reachable, note: probe.note, abciCode: probe.abciCode };
      } catch {
        checks["traceTx"] = { reachable: false, note: "TraceTx probe failed", abciCode: null };
      }
      const endpoints = bundle.health().map((entry) => ({
        id: entry.id,
        kind: entry.kind,
        transport: entry.transport,
        requests: entry.requests,
        successes: entry.successes,
        failures: entry.failures,
        lastStatusCode: entry.lastStatusCode
      }));
      return { chainId: ME_CHAIN_ID, hubChainId: "mechain_400-1", checks, endpoints, checkedAt: new Date().toISOString() };
    }
  };
}

export { CapsuleError, ReleaseGuardError };
export { replayForkTransaction };
export type { MeAdapterBundle, ReleaseGuardResult, ReplayResult, CapsuleDocument, CapsuleDraft };
