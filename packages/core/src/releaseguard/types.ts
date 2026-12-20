/**
 * ReleaseGuard types.
 *
 * Verdict codes match `ReleaseAttestor.sol`:
 *   VERDICT_PASS = 0, VERDICT_WARN = 1, VERDICT_FAIL = 2.
 * CLI exit codes: PASS -> 0, WARN -> 0, FAIL -> 2 (non-zero on FAIL only).
 *
 * Evidence honesty: every check and replay case carries its evidence tier and
 * mode. Differential replay modifies bytecode, so it is tier **D** (fresh
 * simulation with modified code); static compatibility/ABI checks are
 * `static-analysis` over untrusted artifacts. Nothing here is tier A or B.
 */

import type { Ed25519Signature } from "../capsule/schema.js";

export type Verdict = "PASS" | "WARN" | "FAIL";

export const VERDICT_CODES: Readonly<Record<Verdict, 0 | 1 | 2>> = {
  PASS: 0,
  WARN: 1,
  FAIL: 2
};

export const VERDICT_BY_CODE: Readonly<Record<0 | 1 | 2, Verdict>> = {
  0: "PASS",
  1: "WARN",
  2: "FAIL"
};

export const VERDICT_RANK: Readonly<Record<Verdict, number>> = { PASS: 0, WARN: 1, FAIL: 2 };

export function worseVerdict(left: Verdict, right: Verdict): Verdict {
  return VERDICT_RANK[left] >= VERDICT_RANK[right] ? left : right;
}

export function exitCodeForVerdict(verdict: Verdict): 0 | 2 {
  return verdict === "FAIL" ? 2 : 0;
}

// ----------------------------------------------------------- policy

export type SeveritySetting = "FAIL" | "WARN" | "INFO";

export interface ReleaseGuardPolicy {
  /** Compatibility failure: executable PUSH0/post-London opcode or post-London evmVersion. */
  readonly compatibility: "FAIL" | "WARN";
  /** Removed function/event/error (with no same-name replacement). */
  readonly abiRemoval: SeveritySetting;
  /** Changed function/event/error that is not an output-only or mutability change. */
  readonly abiChange: SeveritySetting;
  /** Return/output type change on a retained function signature. */
  readonly outputChange: SeveritySetting;
  /** Event indexed/anonymous change. */
  readonly eventShapeChange: SeveritySetting;
  /** New ABI entries (functions, events, errors). */
  readonly abiAddition: "WARN" | "INFO";
  /** Selector/topic collision (within an ABI or across a removed/added pair). */
  readonly selectorCollision: "FAIL" | "WARN";
  /** Retained-signature state mutability change (e.g. view -> nonpayable). */
  readonly mutabilityChange: "WARN" | "INFO";
  /** Unexpected status/log/return/revert change on a preserved corpus case. */
  readonly replayUnexpectedChange: "FAIL" | "WARN";
  /** A bug capsule that does not change outcome, or a preserve case that regresses. */
  readonly capsuleRegression: "FAIL" | "WARN";
  /** Warn when candidate gasUsed exceeds baseline by more than this percent. `null` disables. */
  readonly gasIncreaseWarnPercent: number | null;
  /** Fail when candidate gasUsed exceeds baseline by more than this percent. `null` disables. */
  readonly gasIncreaseFailPercent: number | null;
  /** Require the replay runner to be available (false records replay as skipped INFO). */
  readonly requireReplay: boolean;
}

export const DEFAULT_POLICY: ReleaseGuardPolicy = {
  compatibility: "FAIL",
  abiRemoval: "FAIL",
  abiChange: "FAIL",
  outputChange: "FAIL",
  eventShapeChange: "FAIL",
  abiAddition: "WARN",
  selectorCollision: "FAIL",
  mutabilityChange: "WARN",
  replayUnexpectedChange: "FAIL",
  capsuleRegression: "FAIL",
  gasIncreaseWarnPercent: 10,
  gasIncreaseFailPercent: null,
  requireReplay: true
};

export type ReleaseGuardPolicyInput = Partial<ReleaseGuardPolicy>;

export function resolvePolicy(input: ReleaseGuardPolicyInput = {}): ReleaseGuardPolicy {
  const policy: ReleaseGuardPolicy = { ...DEFAULT_POLICY, ...input };
  for (const key of ["gasIncreaseWarnPercent", "gasIncreaseFailPercent"] as const) {
    const value = policy[key];
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > 100_000)) {
      throw new Error(`Policy ${key} must be null or a number between 0 and 100000`);
    }
  }
  return policy;
}

// ----------------------------------------------------------- artifacts

export interface CandidateArtifact {
  /** Stable label for reports (contract name or file name). Never used as a path. */
  readonly name: string;
  readonly abi: readonly unknown[];
  /** Runtime (deployed) bytecode, 0x-prefixed lowercase hex. */
  readonly deployedBytecode: string;
  /** Creation bytecode when present, 0x-prefixed lowercase hex. */
  readonly bytecode?: string;
  /** From artifact metadata.settings.evmVersion if present; never invented. */
  readonly evmVersion?: string;
  readonly compilerVersion?: string;
  /** keccak256(deployedBytecode) — the on-chain code hash / ReleaseAttestor codeHash. */
  readonly codeHash: `0x${string}`;
  /** SHA-256 of deployedBytecode bytes (hex) for cross-checking artifacts. */
  readonly deployedBytecodeSha256: string;
  readonly deployedBytecodeBytes: number;
}

export interface ReleaseBaseline {
  readonly kind: "artifact" | "address";
  readonly name: string;
  /** Present for artifact baselines. */
  readonly artifact?: CandidateArtifact;
  /** Present for address baselines (ME chain 400). */
  readonly address?: string;
  readonly chainId?: 400;
}

// ----------------------------------------------------------- checks & diff

export type EvidenceLabel = "static-analysis" | "D" | "C";

export interface BytecodeFinding {
  readonly code: "PUSH0" | "POST_LONDON_OPCODE" | "EVM_VERSION_INCOMPATIBLE" | "TRUNCATED_PUSH";
  readonly stream: "deployedBytecode" | "bytecode";
  readonly opcode: string;
  readonly name: string;
  readonly offset: number;
  readonly eip?: string;
  readonly message: string;
}

export interface EvmVersionCheck {
  readonly value: string | null;
  readonly status: "compatible" | "incompatible" | "unknown";
  readonly message: string;
}

export interface ReleaseGuardCheck {
  readonly id: "me-compatibility" | "abi-diff" | "differential-replay";
  readonly title: string;
  readonly status: Verdict;
  readonly evidenceTier: EvidenceLabel;
  readonly details: Readonly<Record<string, unknown>>;
  readonly findings: readonly string[];
}

export type AbiEntryKind = "function" | "event" | "error" | "constructor";

export type AbiChangeKind =
  | "removed"
  | "added"
  | "input-changed"
  | "output-changed"
  | "mutability-changed"
  | "event-indexed-changed"
  | "event-anonymous-changed"
  | "selector-collision"
  | "constructor-changed";

export interface AbiDiffItem {
  readonly id: string;
  readonly kind: AbiEntryKind | "abi";
  readonly change: AbiChangeKind;
  readonly severity: SeveritySetting;
  readonly baselineSignature?: string;
  readonly candidateSignature?: string;
  readonly selector?: string;
  readonly message: string;
}

// ----------------------------------------------------------- replay corpus & cases

export interface CorpusStep {
  readonly name: string;
  /** Calldata 0x hex sent to the contract. */
  readonly data: string;
  /** Value in wei as decimal string. */
  readonly value: string;
}

export type CaseExpectation =
  | { readonly kind: "preserve" }
  | { readonly kind: "fix"; readonly baselineStatus?: "reverted" }
  | { readonly kind: "expect"; readonly expectedStatus: "success" | "revert"; readonly expectedRevertSelector?: string };

export interface ScenarioCorpusCase {
  readonly id: string;
  readonly source: "scenario";
  readonly tier: "D";
  readonly description: string;
  readonly contractAddress: string;
  readonly sender: string;
  readonly steps: readonly CorpusStep[];
  readonly expectation: CaseExpectation;
}

export interface CapsuleCorpusCase {
  readonly id: string;
  readonly source: "capsule";
  readonly tier: "D";
  readonly description: string;
  readonly contractAddress: string;
  readonly capsuleId: string;
  readonly capsuleContentHash: string;
  readonly transaction: {
    readonly from: string;
    readonly to: string;
    readonly nonce: number;
    readonly gas: string;
    readonly gasPrice: string;
    readonly value: string;
    readonly input: string;
  };
  readonly prestate: Readonly<Record<string, unknown>>;
  readonly expectation: CaseExpectation;
  readonly prestateNonceAdjustment: boolean;
}

export type CorpusCase = ScenarioCorpusCase | CapsuleCorpusCase;

export interface StepResult {
  readonly name: string;
  readonly call: { readonly kind: "success"; readonly data: string } | { readonly kind: "revert"; readonly data: string | null; readonly message?: string };
  readonly tx: {
    readonly status: "success" | "revert";
    readonly gasUsed: bigint;
    readonly logs: readonly { readonly address: string; readonly topics: readonly string[]; readonly data: string }[];
  };
}

export interface VariantRunResult {
  readonly status: "success" | "revert";
  readonly gasUsed: bigint;
  readonly logs: readonly { readonly address: string; readonly topics: readonly string[]; readonly data: string }[];
  readonly returnData: string;
  readonly revertData: string | null;
  readonly steps: readonly StepResult[];
}

export type CaseOutcome =
  | "PRESERVED"
  | "FIXED"
  | "REGRESSED"
  | "UNEXPECTED_CHANGE"
  | "BUG_NOT_FIXED"
  | "UNCHANGED";

export interface ReplayCaseResult {
  readonly id: string;
  readonly source: "scenario" | "capsule";
  readonly tier: "D";
  readonly description: string;
  readonly capsuleContentHash?: string;
  readonly expectation: CaseExpectation;
  readonly baseline: VariantRunResult;
  readonly candidate: VariantRunResult;
  readonly checks: {
    readonly statusEqual: boolean;
    readonly logsEqual: boolean;
    readonly returnDataEqual: boolean;
    readonly gasDelta: bigint;
    readonly gasIncreasePercent: number | null;
  };
  readonly outcome: CaseOutcome;
  readonly verdict: Verdict;
  readonly reasons: readonly string[];
}

// ----------------------------------------------------------- report

export interface ReleaseToolsInfo {
  readonly name: "chainreplay-releaseguard";
  readonly version: string;
  readonly node: string;
  readonly anvil: string | null;
}

export interface ReportSubject {
  readonly candidate: {
    readonly name: string;
    readonly codeHash: string;
    readonly deployedBytecodeSha256: string;
    readonly deployedBytecodeBytes: number;
    readonly creationCodeHash: string | null;
    readonly evmVersion: string | null;
    readonly compilerVersion: string | null;
  };
  readonly baseline: {
    readonly kind: "artifact" | "address";
    readonly name: string;
    readonly codeHash: string | null;
    readonly address: string | null;
    readonly chainId: number | null;
  };
}

export interface ReplayModeInfo {
  readonly mode: "seeded-nonforked-anvil" | "not-run";
  readonly anvil: {
    readonly version: string | null;
    readonly host: "127.0.0.1";
    readonly port: number;
    readonly args: readonly string[];
    readonly forkUrl: null;
    readonly nodeForkUrl: string | null;
    readonly stopped: boolean;
  } | null;
  readonly networkUsedForExecution: false;
  readonly codeInstallMethod: "anvil_setCode";
}

export interface ReportReplayCase {
  readonly id: string;
  readonly source: "scenario" | "capsule";
  readonly tier: "D";
  readonly description: string;
  readonly capsuleContentHash?: string;
  readonly expectation: CaseExpectation;
  readonly baseline: {
    readonly status: "success" | "revert";
    readonly gasUsed: string;
    readonly logCount: number;
    readonly logsHash: string;
    readonly returnData: string;
    readonly revertData: string | null;
  };
  readonly candidate: {
    readonly status: "success" | "revert";
    readonly gasUsed: string;
    readonly logCount: number;
    readonly logsHash: string;
    readonly returnData: string;
    readonly revertData: string | null;
  };
  readonly checks: {
    readonly statusEqual: boolean;
    readonly logsEqual: boolean;
    readonly returnDataEqual: boolean;
    readonly gasDelta: string;
    readonly gasIncreasePercent: number | null;
    readonly gasWithinTolerance: boolean;
    readonly gasExceedsFailThreshold: boolean;
  };
  readonly outcome: CaseOutcome;
  readonly verdict: Verdict;
  readonly reasons: readonly string[];
}

export interface ReleaseGuardReport {
  readonly format: "chainreplay.releaseguard/v1";
  readonly generatedAt: string;
  readonly verdict: Verdict;
  readonly verdictCode: 0 | 1 | 2;
  readonly exitCode: 0 | 2;
  readonly tools: ReleaseToolsInfo;
  readonly subject: ReportSubject;
  readonly policy: ReleaseGuardPolicy;
  readonly checks: readonly ReleaseGuardCheck[];
  readonly diff: readonly AbiDiffItem[];
  readonly replayMode: ReplayModeInfo;
  readonly replayCases: readonly ReportReplayCase[];
  readonly warnings: readonly string[];
  readonly failures: readonly string[];
  readonly evidenceTiers: readonly string[];
  readonly integrity: ReleaseGuardIntegrity;
}

export interface ReleaseGuardIntegrity {
  /** sha256:<64 hex> over JCS(report without integrity). */
  readonly reportHash: string;
  readonly signatures: readonly Ed25519Signature[];
}

export interface ReleaseGuardResult {
  readonly verdict: Verdict;
  readonly verdictCode: 0 | 1 | 2;
  readonly exitCode: 0 | 2;
  readonly checks: readonly ReleaseGuardCheck[];
  readonly diff: readonly AbiDiffItem[];
  readonly replayCases: readonly ReportReplayCase[];
  readonly warnings: readonly string[];
  readonly failures: readonly string[];
  readonly reportHash: string;
  readonly signature: Ed25519Signature | null;
  readonly report: ReleaseGuardReport;
}

export interface ReleaseGuardInput {
  /** Candidate artifact JSON object or JSON text (untrusted). */
  readonly candidate: unknown;
  /**
   * Constructor arguments (JSON values, one per constructor input) used when the
   * candidate artifact has only creation bytecode: the runtime code is then
   * derived by running the constructor on a local non-forked Anvil.
   */
  readonly candidateConstructorArgs?: readonly unknown[];
  /** Baseline artifact JSON/text or an address on ME chain 400. */
  readonly baseline: ReleaseBaselineInput;
  readonly policy?: ReleaseGuardPolicyInput;
  /** Capsule documents or capsule store options used to build capsule cases. */
  readonly capsules?: {
    /** Preloaded capsule documents (validated on use). */
    readonly documents?: readonly unknown[];
    /** Read tagged capsules from the Task 07 capsule store (data/capsules). */
    readonly store?: { readonly dataDir?: string; readonly tag?: string; readonly trustedAttestationKeys?: readonly (Uint8Array | Buffer | string)[] };
  };
  /** Include the built-in vault scenario corpus. Default true. */
  readonly includeVaultScenario?: boolean;
  /** Ed25519 attestation signer (non-wallet). When omitted the report is unsigned. */
  readonly signer?: { readonly privateKey: import("node:crypto").KeyObject | string | Uint8Array };
  readonly signedAt?: string;
  /** Fixed report timestamp for deterministic tests. */
  readonly generatedAt?: string;
  /** Replay execution limits. */
  readonly replay?: {
    readonly timeoutMs?: number;
    readonly gasLimit?: bigint;
    readonly txGasLimit?: bigint;
    readonly baseFeePerGas?: bigint;
    readonly gasPrice?: bigint;
    readonly anvilBin?: string;
    /** Disable replay (records an INFO check); default false. */
    readonly disabled?: boolean;
  };
}

export type ReleaseBaselineInput =
  | { readonly kind: "artifact"; readonly name?: string; readonly artifact: unknown; readonly constructorArgs?: readonly unknown[] }
  | { readonly kind: "address"; readonly address: string; readonly code: string; readonly name?: string };
