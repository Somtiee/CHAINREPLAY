/** Typed fetch client for the CHAINREPLAY API (same-origin). */

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        ...(init?.body !== undefined && typeof init.body === "string" ? { "content-type": "application/json" } : {}),
        ...(init?.headers ?? {})
      }
    });
  } catch {
    throw new ApiRequestError(0, "NETWORK_ERROR", "Could not reach the CHAINREPLAY API. Is the server running on port 8787?");
  }
  let body: unknown = null;
  const text = await response.text();
  if (text.length > 0) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = null;
    }
  }
  if (!response.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiRequestError(response.status, err?.code ?? "API_ERROR", err?.message ?? `Request failed (HTTP ${response.status}).`);
  }
  return body as T;
}

export const ETH_HASH_RE = /^0x[0-9a-f]{64}$/;
export const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
export const SHA256_RE = /^sha256:[0-9a-f]{64}$/;

export function normalizeHashInput(value: string): string | null {
  const trimmed = value.trim().toLowerCase();
  return ETH_HASH_RE.test(trimmed) ? trimmed : null;
}

// ----------------------------------------------------------- response types

export interface ApiMeta {
  chainId: number;
  hubChainId: string;
  rpcUrls: { evmHttps: string; explorer: string };
  contractAddresses: { capsuleRegistry: string; releaseAttestor: string; vaultV2Fixed: string };
  walletChainConfig: { chainId: string; chainName: string; nativeCurrency: { name: string; symbol: string; decimals: number }; rpcUrls: string[]; blockExplorerUrls: string[] };
  artifacts: string[];
  offlineReplayProven: boolean;
  evidenceTiers: Record<string, string>;
  verdictCodes: Record<string, number>;
  capsuleRegistryAbi: unknown[];
  releaseAttestorAbi: unknown[];
}

export interface SourceProvenance {
  component: string;
  endpoints: { id: string; host: string; transport: string; fingerprint: string }[];
  recorded: boolean;
  label?: string;
  recordedAt?: string;
}

export interface DecodedValue {
  name: string;
  type: string;
  value: unknown;
}

/** `standard` is set only when a built-in standard signature (e.g. "ERC-20") decoded the value, not the contract's own ABI. */
export type DecodedCalldata =
  | { kind: "function"; selector: string; name: string; signature: string; args: DecodedValue[]; standard?: string }
  | { kind: "unknown"; selector: string | null; reason: string }
  | { kind: "empty"; reason: string }
  | { kind: "creation"; initCodeBytes: number; contractAddress: string | null };

export type DecodedLog =
  | { kind: "event"; address: string; topic0: string; logIndex: number | null; eventName: string; signature: string; args: DecodedValue[]; standard?: string }
  | { kind: "unknown"; address: string; topic0: string | null; logIndex: number | null; reason: string };

export type DecodedRevert =
  | { kind: "error-string"; message: string; signature: string }
  | { kind: "panic"; code: number; codeHex: string; description: string; signature: string }
  | { kind: "custom"; selector: string; name: string; signature: string; args: DecodedValue[]; standard?: string }
  | { kind: "unknown"; selector: string | null; data: string; reason: string }
  | { kind: "none"; reason: string };

export interface InspectionTx {
  hash: string;
  from: string;
  to: string | null;
  value: string;
  nonce: number;
  gas: string;
  gasPrice?: string | null;
  type: string | null;
  input: string;
  blockNumber: string | null;
  blockHash: string | null;
  transactionIndex: number | null;
}

export interface InspectionReceipt {
  status: "success" | "reverted";
  gasUsed: string;
  effectiveGasPrice?: string;
  cumulativeGasUsed?: string;
  contractAddress?: string | null;
  type?: string;
  logs: { address: string; topics: string[]; data: string; logIndex?: string }[];
}

export interface TierAInspection {
  requestedHash: string;
  tier: "A";
  status: "complete" | "partial";
  tx: InspectionTx;
  receipt: InspectionReceipt | null;
  logs: unknown[];
  block: { number: string; hash: string | null; timestamp: string; miner: string } | null;
  cosmos: { status: string; cosmosTxHash?: string; height?: number; ethTxHash?: string; message?: string } | null;
  legacyReceiptBug: { flag: string; rpcMessage: string; explanation: string } | null;
  issues: { code: string; severity: string; message: string }[];
  decoded: {
    calldata: DecodedCalldata;
    events: DecodedLog[];
    revert: DecodedRevert | null;
    revertSource: string | null;
    revertApproximate: boolean;
    abiRegisteredForAddress: boolean;
  } | null;
  evidence: {
    tier: "A";
    txHash: string;
    blockNumber: number | null;
    blockHash: string | null;
    inspectedAt: string;
    recorded: boolean;
    label: string | null;
    sources: SourceProvenance[];
  };
}

export type InspectResponse = { ok: true; inspection: TierAInspection } | { ok: false; error: { kind: string; message: string } };

export interface CallFrame {
  type: string;
  from: string;
  to?: string;
  value?: string;
  gas?: string;
  gasUsed?: string;
  input?: string;
  output?: string;
  error?: string;
  revertReason?: string;
  calls?: CallFrame[];
}

export interface TraceResponse {
  tier: "B" | "C";
  source: string;
  recorded: boolean;
  fallback: boolean;
  fallbackReason: string | null;
  frame: CallFrame | unknown;
  traceGas: number | null;
  blockNumber: number | null;
  collectedAt: string;
}

export interface ReplayResponse {
  mode: string;
  tier: "C";
  txHash: string;
  comparison: "MATCH" | "DIVERGENT" | "NOT_COMPARABLE";
  reasons: { code: string; kind: string; message: string; details?: Record<string, unknown> }[];
  divergenceSources: { code: string; kind: string; message: string }[];
  chainTx: { tx?: InspectionTx; receipt?: InspectionReceipt | null; block?: { number: number; hash: string | null; timestamp: string | null; miner: string | null; baseFeePerGas: string | null } | null; source: SourceProvenance; recorded: boolean; label: string | null } | null;
  localReceipt: { txHash: string; blockNumber: number; status: string; statusHex: string; gasUsed: string; effectiveGasPrice: string | null; type: string | null; contractAddress: string | null; logs: { address: string; topics: string[]; data: string; logIndex: number | null }[] } | null;
  anvil: { version: string | null; host: string; port: number; args: string[]; forkRpcHost: string; forkRpcFingerprint: string; forkHeadBlock: number | null; readyMs: number; stopped: boolean } | null;
  environment: { requestedTimestamp: string | null; timestampSet: boolean; requestedCoinbase: string | null; requestedBaseFee: string | null; balanceToppedUp: boolean; localBlockTimestamp: string | null; localBlockMiner: string | null; localBlockBaseFee: string | null } | null;
  evidence: { tier: "C"; mode: string; txHash: string; blockNumber: number | null; blockHash: string | null; comparedAt: string; recorded: boolean; label: string | null; chainSource: SourceProvenance | null; forkRpc: { host: string; fingerprint: string } | null; anvil: unknown; notes: string[] };
  elapsedMs: number;
}

export interface CapsuleSummary {
  contentHash: string;
  title: string;
  txHash: string;
  tags: string[];
  bytes: number;
  mtime: string | null;
}

export interface CapsuleDocumentView {
  format: string;
  subject: { network: { hubChainId: string; evmChainId: number }; ethTxHash: string; cosmosTxHash?: string; blockNumber: number; blockHash?: string; txIndex: number };
  state: { source: string; prestate: Record<string, unknown> };
  evidence: { tier: string; kind: string; source: string; data: unknown; recorded?: boolean; label?: string }[];
  notes: { title: string; description: string; tags: string[] };
  redactions: { path: string; reason: string }[];
  integrity: { contentHash: string; signatures: { alg: string; keyId?: string; signer?: string; publicKey?: string; sig?: string; signedAt?: string }[]; anchor?: { chainId: number; registry: string; tx: string } };
}

export interface CapsuleVerification {
  hashValid: boolean;
  declaredHash: string;
  computedHash: string;
  valid: boolean;
  signatures: { alg: string; keyId: string | null; signer: string | null; valid: boolean; trusted: boolean }[];
  signedByChainReplay: boolean;
  signedBy: string[];
  anchored: boolean;
  anchor: { chainId: number; registry: string; tx: string } | null;
  statusLabels: string[];
  errors: string[];
}

export interface CapsulePreviewResponse {
  blocked: boolean;
  redactions: { path: string; reason: string }[];
  findings: { path: string; reason: string; kind: string }[];
}

export interface CapsuleCreateResponse {
  contentHash: string;
  signed: boolean;
  redactions: { path: string; reason: string }[];
  bytes: number;
  document: CapsuleDocumentView;
  downloadPath: string;
}

export interface CapsuleReplayResponse {
  verification: CapsuleVerification;
  result: {
    mode: string;
    tier: "C";
    txHash: string;
    contentHash: string;
    comparison: "MATCH" | "DIVERGENT" | "NOT_COMPARABLE";
    reasons: { code: string; kind: string; message: string }[];
    localReceipt: { status: string; gasUsed: string; logs: { address: string; topics: string[]; data: string }[]; txHash: string } | null;
    environment: { requestedBlockNumber: number; minedBlockNumber: number | null; localBlockTimestamp: number | null } | null;
    anvil: { version: string | null; host: string; port: number; forkUrl: null; nodeForkUrl: string | null; stopped: boolean } | null;
    stateSource: string;
    prestate: { accounts: number; slots: number };
    nonceAdjusted: boolean;
    elapsedMs: number;
  };
}

export interface GuardCase {
  id: string;
  source: "scenario" | "capsule";
  tier: "D";
  description: string;
  expectation: { kind: string };
  baseline: { status: string; gasUsed: string; logCount: number; returnData: string; revertData: string | null };
  candidate: { status: string; gasUsed: string; logCount: number; returnData: string; revertData: string | null };
  checks: { statusEqual: boolean; logsEqual: boolean; returnDataEqual: boolean; gasDelta: string; gasIncreasePercent: number | null };
  outcome: string;
  verdict: "PASS" | "WARN" | "FAIL";
  reasons: string[];
}

export interface GuardCheck {
  id: string;
  title: string;
  status: "PASS" | "WARN" | "FAIL";
  evidenceTier: string;
  details: Record<string, unknown>;
  findings: string[];
}

export interface GuardDiffItem {
  id: string;
  kind: string;
  change: string;
  severity: string;
  baselineSignature?: string;
  candidateSignature?: string;
  selector?: string;
  message: string;
}

export interface GuardReportSummary {
  format: string;
  generatedAt: string;
  verdict: "PASS" | "WARN" | "FAIL";
  verdictCode: number;
  exitCode: number;
  subject: {
    candidate: { name: string; codeHash: string; deployedBytecodeSha256: string; deployedBytecodeBytes: number; evmVersion: string | null; compilerVersion: string | null };
    baseline: { kind: string; name: string; codeHash: string | null; address: string | null; chainId: number | null };
  };
  integrity: { reportHash: string; signatures: { alg: string; keyId: string; publicKey: string; sig: string; signedAt?: string }[] };
}

export interface GuardRunResponse {
  id: string;
  verdict: "PASS" | "WARN" | "FAIL";
  verdictCode: number;
  exitCode: number;
  reportHash: string;
  signature: { alg: string; keyId: string; publicKey: string; sig: string } | null;
  checks: GuardCheck[];
  diff: GuardDiffItem[];
  replayCases: GuardCase[];
  warnings: string[];
  failures: string[];
  report: GuardReportSummary;
}

export interface AnchorPrepared {
  kind: "capsule" | "attestation";
  chainId: number;
  contract: string;
  function: string;
  calldata: string;
  value: string;
  object: Record<string, unknown>;
  chainConfig: { chainId: string; chainName: string; nativeCurrency: { name: string; symbol: string; decimals: number }; rpcUrls: string[]; blockExplorerUrls: string[] };
  note: string;
}

export interface AnchorStateResponse {
  kind: "capsule" | "attestation";
  bytes32: string;
  present: boolean;
  chainId: number;
  contract: string;
  checkedAtBlock: number;
}

export interface NetworkHealthResponse {
  chainId: number;
  hubChainId: string;
  checks: {
    chainId?: number | null;
    rpcModules?: string[];
    hub?: { network: string; version: string | null; latestBlockHeight: string; latestBlockTime: string; catchingUp: boolean; recorded: boolean } | null;
    traceTx?: { reachable: boolean; note: string; abciCode: number | null };
  };
  endpoints: { id: string; kind: string; transport: string; requests: number; successes: number; failures: number; lastStatusCode: number | null }[];
  checkedAt: string;
}

// ----------------------------------------------------------- endpoint calls

export const api = {
  meta: () => request<ApiMeta>("/v1/meta"),
  inspect: (hash: string, recorded: boolean) => request<InspectResponse>(`/v1/tx/${hash}?recorded=${recorded ? "1" : "0"}`),
  /** Inspect with a caller-supplied ABI or artifact JSON text, used for this request only (never stored). */
  inspectWithAbi: (hash: string, recorded: boolean, abiText: string, abiAddress: string | null) =>
    request<InspectResponse>(`/v1/tx/${hash}/inspect`, {
      method: "POST",
      body: JSON.stringify({ recorded, abi: abiText, ...(abiAddress === null ? {} : { abiAddress }) })
    }),
  trace: (hash: string) => request<TraceResponse>(`/v1/tx/${hash}/trace`),
  replay: (hash: string) => request<ReplayResponse>("/v1/replays", { method: "POST", body: JSON.stringify({ hash }) }),
  capsules: () => request<{ capsules: CapsuleSummary[] }>("/v1/capsules"),
  capsule: (id: string) => request<{ document: CapsuleDocumentView; verification: CapsuleVerification }>(`/v1/capsules/${id}`),
  capsulePreview: (input: { txHash: string; title?: string; description?: string; tags?: string[]; recorded?: boolean }) =>
    request<CapsulePreviewResponse>("/v1/capsules/preview", { method: "POST", body: JSON.stringify(input) }),
  capsuleCreate: (input: { txHash: string; title?: string; description?: string; tags?: string[]; recorded?: boolean }) =>
    request<CapsuleCreateResponse>("/v1/capsules", { method: "POST", body: JSON.stringify(input) }),
  capsuleVerify: (capsuleBase64: string) =>
    request<{ ok: true; verification: CapsuleVerification; document: CapsuleDocumentView }>("/v1/capsules/verify", {
      method: "POST",
      body: JSON.stringify({ capsuleBase64 })
    }),
  capsuleReplay: (id: string) => request<CapsuleReplayResponse>(`/v1/capsules/${id}/replay`, { method: "POST", body: "{}" }),
  guardArtifacts: () => request<{ artifacts: Record<string, { name: string; evmVersion: string | null; abiEntries: number; deployedBytes: number }> }>("/v1/releaseguard/artifacts"),
  guardRun: (input: { baseline: { name: string }; candidate: { name: string } }) =>
    request<GuardRunResponse>("/v1/releaseguard/runs", { method: "POST", body: JSON.stringify(input) }),
  guardRuns: () => request<{ runs: { id: string; verdict: string; candidateName: string; generatedAt: string | null }[] }>("/v1/releaseguard/runs"),
  anchorPrepareCapsule: (contentHash: string) =>
    request<AnchorPrepared>("/v1/anchors/prepare", { method: "POST", body: JSON.stringify({ kind: "capsule", contentHash }) }),
  anchorPrepareAttestation: (report: GuardReportSummary, reportHash: string, releaseId: string) =>
    request<AnchorPrepared>("/v1/anchors/prepare", { method: "POST", body: JSON.stringify({ kind: "attestation", report, reportHash, releaseId }) }),
  anchorState: (kind: "capsule" | "attestation", bytes32: string) =>
    request<AnchorStateResponse>(`/v1/anchors/state?kind=${kind}&bytes32=${bytes32}`),
  networkHealth: () => request<NetworkHealthResponse>("/v1/network/health")
};
