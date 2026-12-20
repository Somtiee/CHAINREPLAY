/**
 * ReleaseGuard orchestration.
 *
 * Pipeline:
 *   1. Parse candidate artifact and baseline (untrusted JSON; strict caps).
 *   2. ME compatibility check on the candidate runtime + creation bytecode
 *      and metadata evmVersion.
 *   3. ABI diff against the baseline artifact ABI (skipped with INFO for an
 *      address baseline, which has no ABI).
 *   4. Differential replay corpus (vault scenario + tagged capsules) on a
 *      seeded non-forked Anvil: baseline code vs candidate code installed by
 *      `anvil_setCode` (tier D), same snapshot for both.
 *   5. Verdict policy (highest severity wins): PASS < WARN < FAIL.
 *   6. Deterministic report, reportHash (sha256 over JCS), Ed25519 signature.
 *
 * Nothing is signed with wallet keys and nothing is broadcast on-chain.
 * `buildAttestCalldata(result, releaseId)` is the only on-chain artifact.
 */

import type { KeyObject } from "node:crypto";
import { parseArtifact, parseArtifactSource, validateRuntimeBytecode } from "./artifact.js";
import { artifactFromDerivation, deriveRuntimeFromCreation, derivationWarning, type DerivedRuntime, type DeriveRuntimeOptions, type CreationOnlyArtifact } from "./creation.js";
import { checkMeCompatibility } from "./bytecode.js";
import { diffAbis } from "./abi-diff.js";
import { buildCorpus, loadCapsuleDocuments } from "./corpus.js";
import { runDifferentialCorpus, toReportCase, type DifferentialRunResult } from "./runner.js";
import { signReport, computeReportHash } from "./report.js";
import { ReleaseGuardError } from "./errors.js";
import { readAnvilVersion } from "../replay/anvil.js";
import type { Ed25519Signature } from "../capsule/schema.js";
import {
  resolvePolicy,
  VERDICT_CODES,
  VERDICT_RANK,
  exitCodeForVerdict,
  worseVerdict,
  type AbiDiffItem,
  type CandidateArtifact,
  type ReleaseBaseline,
  type ReleaseGuardCheck,
  type ReleaseGuardInput,
  type ReleaseGuardPolicy,
  type ReleaseGuardResult,
  type ReportReplayCase,
  type ReportSubject,
  type ReplayModeInfo,
  type SeveritySetting,
  type Verdict
} from "./types.js";

export const RELEASEGUARD_VERSION = "1.0.0" as const;

function severityToVerdict(severity: SeveritySetting): Verdict {
  return severity === "FAIL" ? "FAIL" : severity === "WARN" ? "WARN" : "PASS";
}

interface ResolvedArtifact {
  readonly artifact: CandidateArtifact;
  /** Set when the runtime code was derived from creation bytecode. */
  readonly derived: { readonly source: CreationOnlyArtifact; readonly result: DerivedRuntime } | null;
}

/** Parse an artifact; when it has only creation bytecode, derive its runtime code on local Anvil. */
async function resolveArtifact(
  input: unknown,
  nameHint: string | undefined,
  constructorArgs: readonly unknown[] | undefined,
  derive: (artifact: CreationOnlyArtifact, args: unknown) => Promise<DerivedRuntime>
): Promise<ResolvedArtifact> {
  const parsed = parseArtifactSource(input, nameHint);
  if (!("kind" in parsed)) return { artifact: parsed, derived: null };
  if (constructorArgs === undefined && parsed.constructorInputs.length > 0) {
    // Never guess constructor arguments: parseArtifact throws with the constructor signature and the options.
    parseArtifact(input, nameHint);
  }
  const result = await derive(parsed, constructorArgs ?? []);
  return { artifact: artifactFromDerivation(parsed, result), derived: { source: parsed, result } };
}

async function parseBaseline(
  input: ReleaseGuardInput["baseline"],
  derive: (artifact: CreationOnlyArtifact, args: unknown) => Promise<DerivedRuntime>
): Promise<{ baseline: ReleaseBaseline; runtimeCode: string; derived: ResolvedArtifact["derived"] }> {
  if (input.kind === "artifact") {
    const { artifact, derived } = await resolveArtifact(input.artifact, input.name, input.constructorArgs, derive);
    return {
      baseline: { kind: "artifact", name: artifact.name, artifact },
      runtimeCode: artifact.deployedBytecode,
      derived
    };
  }
  if (input.kind === "address") {
    const address = typeof input.address === "string" ? input.address.toLowerCase() : "";
    if (!/^0x[0-9a-f]{40}$/.test(address)) {
      throw new ReleaseGuardError("INVALID_INPUT", "Baseline address must be a 0x-prefixed 20-byte hex address");
    }
    const code = validateRuntimeBytecode(input.code, "baseline code");
    if (code.length <= 2) throw new ReleaseGuardError("INVALID_ARTIFACT", "Baseline address has no runtime bytecode");
    return {
      baseline: {
        kind: "address",
        name: input.name ?? address,
        address,
        chainId: 400
      },
      runtimeCode: code,
      derived: null
    };
  }
  throw new ReleaseGuardError("INVALID_INPUT", "Baseline must be an artifact or an address with code");
}

function subjectOf(candidate: CandidateArtifact, baseline: ReleaseBaseline, candidateCreationCodeHash: string | null): ReportSubject {
  const baseArtifact = baseline.artifact;
  return {
    candidate: {
      name: candidate.name,
      codeHash: candidate.codeHash,
      deployedBytecodeSha256: candidate.deployedBytecodeSha256,
      deployedBytecodeBytes: candidate.deployedBytecodeBytes,
      creationCodeHash: candidateCreationCodeHash,
      evmVersion: candidate.evmVersion ?? null,
      compilerVersion: candidate.compilerVersion ?? null
    },
    baseline: {
      kind: baseline.kind,
      name: baseline.name,
      codeHash: baseArtifact?.codeHash ?? null,
      address: baseline.address ?? null,
      chainId: baseline.chainId ?? null
    }
  };
}

/** Compose the final verdict from checks and diff items (highest severity wins). */
export function composeVerdict(checks: readonly ReleaseGuardCheck[], diff: readonly AbiDiffItem[], replayCases: readonly ReportReplayCase[]): Verdict {
  let verdict: Verdict = "PASS";
  for (const check of checks) verdict = worseVerdict(verdict, check.status);
  for (const item of diff) verdict = worseVerdict(verdict, severityToVerdict(item.severity));
  for (const caseResult of replayCases) verdict = worseVerdict(verdict, caseResult.verdict);
  return verdict;
}

export interface RunOptions {
  readonly now?: () => Date;
  /** Test seam / Anvil options for deriving runtime code from creation-only artifacts. */
  readonly deriveRuntime?: (artifact: CreationOnlyArtifact, args: unknown) => Promise<DerivedRuntime>;
  readonly deriveOptions?: DeriveRuntimeOptions;
}

/**
 * Run ReleaseGuard. Returns the verdict, checks, diff, cases, report hash and
 * signature together with the canonical report (hash and signature included).
 */
export async function runReleaseGuard(input: ReleaseGuardInput, runOptions: RunOptions = {}): Promise<ReleaseGuardResult> {
  const policy: ReleaseGuardPolicy = resolvePolicy(input.policy ?? {});
  const deriveOptions: DeriveRuntimeOptions = {
    ...(input.replay?.anvilBin === undefined ? {} : { anvilBin: input.replay.anvilBin }),
    ...(input.replay?.timeoutMs === undefined ? {} : { timeoutMs: input.replay.timeoutMs }),
    ...(runOptions.deriveOptions ?? {})
  };
  const derive = runOptions.deriveRuntime ?? ((artifact: CreationOnlyArtifact, args: unknown) => deriveRuntimeFromCreation(artifact, args, deriveOptions));
  const resolvedCandidate = await resolveArtifact(input.candidate, undefined, input.candidateConstructorArgs, derive);
  const candidate = resolvedCandidate.artifact;
  const { baseline, runtimeCode: baselineCode, derived: baselineDerived } = await parseBaseline(input.baseline, derive);
  const generatedAt = input.generatedAt ?? (runOptions.now ?? (() => new Date()))().toISOString();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(generatedAt)) {
    throw new ReleaseGuardError("INVALID_INPUT", "generatedAt must be an ISO-8601 UTC timestamp");
  }

  // ---------------------------------------------------------------- 1. ME compatibility
  const compat = checkMeCompatibility(candidate, policy);
  const baseBytecodeFindings = baseline.artifact === undefined
    ? []
    : checkMeCompatibility(baseline.artifact, { compatibility: "FAIL" }).findings;
  const meCheck: ReleaseGuardCheck = {
    id: "me-compatibility",
    title: "ME EVM compatibility (PUSH0 / post-London opcodes / evmVersion)",
    status: compat.status,
    evidenceTier: "static-analysis",
    details: {
      evmVersion: compat.evmVersion,
      candidate: compat.findingsByStream,
      candidateDecodedInstructions: compat.decodedInstructions,
      candidateBytes: compat.bytes,
      baselineFindings: baseBytecodeFindings.map((finding) => ({
        code: finding.code,
        stream: finding.stream,
        name: finding.name,
        offset: finding.offset
      })),
      compatibilityPolicy: policy.compatibility
    },
    findings: compat.findings.map((finding) => finding.message)
  };

  // ---------------------------------------------------------------- 2. ABI diff
  let diff: AbiDiffItem[] = [];
  let abiCheck: ReleaseGuardCheck;
  if (baseline.artifact !== undefined) {
    diff = diffAbis(baseline.artifact.abi, candidate.abi, policy);
    const diffVerdict = diff.reduce<Verdict>((acc, item) => worseVerdict(acc, severityToVerdict(item.severity)), "PASS");
    abiCheck = {
      id: "abi-diff",
      title: "ABI diff against baseline",
      status: diffVerdict,
      evidenceTier: "static-analysis",
      details: {
        baselineEntries: baseline.artifact.abi.length,
        candidateEntries: candidate.abi.length,
        changed: diff.filter((item) => item.change !== "added").length,
        added: diff.filter((item) => item.change === "added").length
      },
      findings: diff.filter((item) => item.severity !== "INFO" || item.change !== "added").map((item) => item.message)
    };
  } else {
    abiCheck = {
      id: "abi-diff",
      title: "ABI diff against baseline",
      status: "PASS",
      evidenceTier: "static-analysis",
      details: { skipped: true, reason: "Address baseline has no ABI; supply a baseline artifact for ABI diffing" },
      findings: []
    };
  }

  // ---------------------------------------------------------------- 3. Differential replay
  const warnings: string[] = [];
  const failures: string[] = [];
  if (resolvedCandidate.derived !== null) warnings.push(derivationWarning("Candidate", resolvedCandidate.derived.source, resolvedCandidate.derived.result));
  if (baselineDerived !== null) warnings.push(derivationWarning("Baseline", baselineDerived.source, baselineDerived.result));
  let replayCases: ReportReplayCase[] = [];
  let replayMode: ReplayModeInfo = { mode: "not-run", anvil: null, networkUsedForExecution: false, codeInstallMethod: "anvil_setCode" };
  let replayCheck: ReleaseGuardCheck = {
    id: "differential-replay",
    title: "Differential replay (baseline code vs candidate code)",
    status: "PASS",
    evidenceTier: "D",
    details: {},
    findings: []
  };
  const replayDisabled = input.replay?.disabled === true;
  const scenarioAddress: string | undefined = undefined;

  const loadedCapsules = loadCapsuleDocuments({
    ...(input.capsules?.documents === undefined ? {} : { documents: input.capsules.documents }),
    ...(input.capsules?.store === undefined
      ? {}
      : {
          store: {
            ...(input.capsules.store.dataDir === undefined ? {} : { dataDir: input.capsules.store.dataDir }),
            ...(input.capsules.store.tag === undefined ? {} : { tags: [input.capsules.store.tag] }),
            // Store capsules without an explicit tag are only included when the scenario is enabled
            // or the caller passed a tag.
            ...(input.capsules.store.tag === undefined && input.includeVaultScenario === false ? { all: true } : {})
          }
        })
  });
  for (const skipped of loadedCapsules.skipped) warnings.push(`Capsule skipped: ${skipped}`);

  if (replayDisabled) {
    const status: Verdict = policy.requireReplay ? "FAIL" : "PASS";
    replayCheck = {
      id: "differential-replay",
      title: "Differential replay (baseline code vs candidate code)",
      status,
      evidenceTier: "D",
      details: { skipped: true, reason: "replay disabled by caller" },
      findings: policy.requireReplay ? ["differential replay was disabled but policy.requireReplay is true"] : []
    };
  } else {
    const scenarioOptions = scenarioAddress === undefined ? {} : { contractAddress: scenarioAddress };
    const corpus = buildCorpus({
      ...(input.includeVaultScenario === undefined ? {} : { includeVaultScenario: input.includeVaultScenario }),
      capsuleDocuments: loadedCapsules.documents,
      scenario: scenarioOptions
    });
    let run: DifferentialRunResult | null = null;
    try {
      run = await runDifferentialCorpus(corpus, baselineCode, candidate.deployedBytecode, policy, {
        ...(input.replay?.timeoutMs === undefined ? {} : { timeoutMs: input.replay.timeoutMs }),
        ...(input.replay?.baseFeePerGas === undefined ? {} : { baseFeePerGas: input.replay.baseFeePerGas }),
        ...(input.replay?.txGasLimit === undefined ? {} : { txGasLimit: input.replay.txGasLimit }),
        ...(input.replay?.gasPrice === undefined ? {} : { gasPrice: input.replay.gasPrice }),
        ...(input.replay?.anvilBin === undefined ? {} : { anvilBin: input.replay.anvilBin })
      });
    } catch (error) {
      if (policy.requireReplay) {
        if (error instanceof ReleaseGuardError) throw error;
        throw new ReleaseGuardError("REPLAY_FAILED", "Differential replay could not run");
      }
      const message = error instanceof Error ? error.message.slice(0, 200) : "replay unavailable";
      warnings.push(`Differential replay skipped (policy.requireReplay=false): ${message}`);
      replayCheck = {
        id: "differential-replay",
        title: "Differential replay (baseline code vs candidate code)",
        status: "WARN",
        evidenceTier: "D",
        details: { skipped: true, reason: "replay unavailable", requireReplay: false },
        findings: [message]
      };
    }
    if (run !== null) {
      replayCases = run.cases.map((item) => toReportCase(item, policy));
      for (const warning of run.warnings) warnings.push(warning);
      const replayVerdict = replayCases.reduce<Verdict>((acc, item) => worseVerdict(acc, item.verdict), "PASS");
      replayCheck = {
        id: "differential-replay",
        title: "Differential replay (baseline code vs candidate code)",
        status: replayVerdict,
        evidenceTier: "D",
        details: {
          mode: "seeded-nonforked-anvil",
          cases: replayCases.length,
          contractAddress: scenarioAddress ?? (corpus[0]?.contractAddress ?? null),
          gasIncreaseWarnPercent: policy.gasIncreaseWarnPercent,
          gasIncreaseFailPercent: policy.gasIncreaseFailPercent,
          anvil: run.metadata.anvil,
          capsuleCases: replayCases.filter((item) => item.source === "capsule").length,
          scenarioCases: replayCases.filter((item) => item.source === "scenario").length
        },
        findings: replayCases
          .filter((item) => item.verdict !== "PASS")
          .map((item) => `${item.id}: ${item.outcome} (${item.verdict}) — ${item.reasons.join("; ")}`)
      };
      replayMode = {
        mode: "seeded-nonforked-anvil",
        anvil: run.metadata.anvil,
        networkUsedForExecution: false,
        codeInstallMethod: "anvil_setCode"
      };
    }
  }

  const checks: readonly ReleaseGuardCheck[] = [meCheck, abiCheck, replayCheck];

  // Warnings and failures derived from the checks and diff (for quick consumption).
  if (meCheck.status !== "PASS") {
    const text = `ME compatibility: ${compat.messages.join("; ") || "bytecode incompatible with ME"}`;
    if (meCheck.status === "FAIL") failures.push(text);
    else warnings.push(text);
  }
  for (const item of diff) {
    const text = `ABI ${item.change}: ${item.message}`;
    if (item.severity === "FAIL") failures.push(text);
    else if (item.severity === "WARN") warnings.push(text);
  }
  for (const item of replayCases) {
    if (item.verdict === "FAIL") failures.push(`Replay ${item.id}: ${item.outcome} — ${item.reasons.join("; ")}`);
    else if (item.verdict === "WARN") warnings.push(`Replay ${item.id}: ${item.outcome} — ${item.reasons.join("; ")}`);
  }
  if (abiCheck.status === "FAIL") failures.push("ABI diff check failed");

  const verdict = composeVerdict(checks, diff, replayCases);
  const verdictCode = VERDICT_CODES[verdict];
  const exitCode = exitCodeForVerdict(verdict);

  const tools = {
    name: "chainreplay-releaseguard" as const,
    version: RELEASEGUARD_VERSION,
    node: process.version,
    anvil: replayMode.anvil?.version ?? null
  };

  const unsigned = {
    format: "chainreplay.releaseguard/v1" as const,
    generatedAt,
    verdict,
    verdictCode,
    exitCode,
    tools,
    subject: subjectOf(candidate, baseline, resolvedCandidate.derived === null ? null : resolvedCandidate.derived.result.creationCodeHash),
    policy,
    checks,
    diff,
    replayMode,
    replayCases,
    warnings: [...new Set(warnings)],
    failures: [...new Set(failures)],
    evidenceTiers: ["static-analysis", "D"]
  };
  const reportHash = computeReportHash(unsigned);
  const signer = input.signer === undefined ? undefined : { privateKey: input.signer.privateKey as KeyObject | string | Uint8Array };
  const report = signReport(
    { ...unsigned, integrity: { reportHash, signatures: [] } },
    {
      ...(signer === undefined ? {} : { signer }),
      ...(input.signedAt === undefined ? {} : { signedAt: input.signedAt })
    }
  );
  // The signature is over the recomputed hash; assert consistency.
  if (report.integrity.reportHash !== reportHash) throw new ReleaseGuardError("REPORT_INVALID", "Report hash changed while signing");
  const signature: Ed25519Signature | null = report.integrity.signatures[0] ?? null;

  return {
    verdict,
    verdictCode,
    exitCode,
    checks,
    diff,
    replayCases: report.replayCases,
    warnings: report.warnings,
    failures: report.failures,
    reportHash: report.integrity.reportHash,
    signature,
    report
  };
}

export { readAnvilVersion, VERDICT_RANK };
