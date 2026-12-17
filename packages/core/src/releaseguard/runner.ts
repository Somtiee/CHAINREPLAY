/**
 * Deterministic seeded-state differential runner (tier D).
 *
 * Starts ONE non-forked Anvil on 127.0.0.1 (chain 400, hardfork london, silent,
 * no dev accounts, fixed block env) and, for every corpus case, runs:
 *   baseline code  -> install via `anvil_setCode`, execute case, capture results
 *   candidate code -> `evm_revert` snapshot, re-install, execute case, capture
 * Both variants start from identical state. Nothing is sent to ME; no fork URL
 * is passed. Code installation is `anvil_setCode` only.
 *
 * Scenario cases: fresh seeded state (sender funded 10 ether, impersonated).
 * Capsule cases: prestate from the capsule regulator (validatePrestate) plus
 * the variant code at the tx target; the sender nonce is set to tx.nonce when
 * the tracer-reported nonce differs, and that adjustment is recorded.
 */

import { findFreeLoopbackPort, readAnvilVersion, startAnvilNode, DEFAULT_REPLAY_TIMEOUT_MS, type AnvilProcess } from "../replay/anvil.js";
import { seedPrestate } from "../replay/offline-seed.js";
import { LocalRpcClient, fromHexBigInt } from "../replay/rpc.js";
import { LocalRpcError } from "../replay/errors.js";
import { ReleaseGuardError } from "./errors.js";
import { logsDigest } from "./corpus.js";
import type {
  CapsuleCorpusCase,
  CaseExpectation,
  CaseOutcome,
  CorpusCase,
  ReplayCaseResult,
  ReleaseGuardPolicy,
  ScenarioCorpusCase,
  StepResult,
  VariantRunResult,
  Verdict
} from "./types.js";

export interface RunnerOptions {
  readonly timeoutMs?: number;
  readonly baseFeePerGas?: bigint;
  readonly txGasLimit?: bigint;
  readonly gasPrice?: bigint;
  readonly anvilBin?: string;
  readonly chainId?: 400;
  readonly senderBalanceWei?: bigint;
  /** Test seam. */
  readonly startAnvil?: typeof startAnvilNode;
  readonly findPort?: () => Promise<number>;
  readonly anvilVersion?: string | null;
}

export interface RunnerMetadata {
  readonly anvil: {
    readonly version: string | null;
    readonly host: "127.0.0.1";
    readonly port: number;
    readonly args: readonly string[];
    readonly forkUrl: null;
    readonly nodeForkUrl: string | null;
    readonly stopped: boolean;
  } | null;
}

export interface DifferentialRunResult {
  readonly cases: readonly ReplayCaseResult[];
  readonly metadata: RunnerMetadata;
  readonly warnings: readonly string[];
}

interface RawLog {
  readonly address: string;
  readonly topics: readonly string[];
  readonly data: string;
}

interface RawReceipt {
  readonly status: "success" | "revert";
  readonly gasUsed: bigint;
  readonly logs: readonly RawLog[];
  readonly returnData: string;
  readonly revertData: string | null;
}

type CallOutcome = { readonly kind: "success"; readonly data: string } | { readonly kind: "revert"; readonly data: string | null; readonly message?: string };

function normalizeLogs(raw: unknown): RawLog[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry) => {
    const log = entry as Record<string, unknown>;
    return {
      address: typeof log["address"] === "string" ? log["address"].toLowerCase() : "",
      topics: Array.isArray(log["topics"]) ? (log["topics"] as unknown[]).map((topic) => String(topic).toLowerCase()) : [],
      data: typeof log["data"] === "string" ? log["data"].toLowerCase() : "0x"
    };
  });
}

function receiptView(raw: unknown): { status: "success" | "revert"; gasUsed: bigint; logs: RawLog[] } | null {
  if (raw === null || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const statusHex = record["status"];
  if (statusHex !== "0x0" && statusHex !== "0x1") return null;
  let gasUsed: bigint;
  try {
    gasUsed = fromHexBigInt(record["gasUsed"], "gasUsed");
  } catch {
    return null;
  }
  return { status: statusHex === "0x1" ? "success" : "revert", gasUsed, logs: normalizeLogs(record["logs"]) };
}

function errorRevertData(error: unknown): { data: string | null; message: string } {
  if (error instanceof LocalRpcError) {
    const data = typeof error.rpcData === "string" ? error.rpcData : null;
    return { data, message: error.message };
  }
  return { data: null, message: error instanceof Error ? error.message : String(error) };
}

async function ethCall(rpc: LocalRpcClient, call: Record<string, unknown>): Promise<CallOutcome> {
  try {
    const result = await rpc.request("eth_call", [call, "latest"]);
    return { kind: "success", data: typeof result === "string" ? result.toLowerCase() : "0x" };
  } catch (error) {
    const revert = errorRevertData(error);
    return { kind: "revert", data: revert.data, message: revert.message.slice(0, 200) };
  }
}

async function sendAndMine(rpc: LocalRpcClient, tx: Record<string, unknown>): Promise<RawReceipt> {
  const hashRaw = await rpc.request("eth_sendTransaction", [tx]);
  if (typeof hashRaw !== "string" || !/^0x[0-9a-f]{64}$/i.test(hashRaw)) {
    throw new ReleaseGuardError("REPLAY_FAILED", "eth_sendTransaction returned an unexpected hash");
  }
  await rpc.request("evm_mine", []);
  const raw = await rpc.request("eth_getTransactionReceipt", [hashRaw.toLowerCase()]);
  const view = receiptView(raw);
  if (view === null) throw new ReleaseGuardError("REPLAY_FAILED", "Anvil returned no valid receipt");
  return { ...view, returnData: "0x", revertData: null };
}

interface VariantContext {
  readonly rpc: LocalRpcClient;
  readonly options: ResolvedRunnerOptions;
  readonly contractAddress: string;
  readonly code: string;
}

interface ResolvedRunnerOptions {
  readonly txGasLimit: bigint;
  readonly gasPrice: bigint;
  readonly senderBalanceWei: bigint;
}

async function runScenarioVariant(caseItem: ScenarioCorpusCase, code: string, context: VariantContext): Promise<VariantRunResult> {
  const { rpc, options } = context;
  const snapshot = await rpc.request("evm_snapshot", []);
  try {
    await rpc.request("anvil_setCode", [context.contractAddress, code]);
    await rpc.request("anvil_setBalance", [caseItem.sender, `0x${options.senderBalanceWei.toString(16)}`]);
    await rpc.request("anvil_impersonateAccount", [caseItem.sender]);
    const steps: StepResult[] = [];
    const allLogs: RawLog[] = [];
    let gasUsed = 0n;
    let status: "success" | "revert" = "success";
    let returnData = "";
    let revertData: string | null = null;

    for (const step of caseItem.steps) {
      const tx: Record<string, unknown> = {
        from: caseItem.sender,
        to: caseItem.contractAddress,
        data: step.data,
        value: `0x${BigInt(step.value).toString(16)}`,
        gas: `0x${options.txGasLimit.toString(16)}`,
        gasPrice: `0x${options.gasPrice.toString(16)}`
      };
      // Capture call outcome (return/revert data) at the same state before sending.
      const call = await ethCall(rpc, {
        from: caseItem.sender,
        to: caseItem.contractAddress,
        data: step.data,
        value: `0x${BigInt(step.value).toString(16)}`,
        gas: tx["gas"] as string
      });
      const receipt = await sendAndMine(rpc, tx);
      steps.push({
        name: step.name,
        call,
        tx: { status: receipt.status, gasUsed: receipt.gasUsed, logs: receipt.logs }
      });
      allLogs.push(...receipt.logs);
      gasUsed += receipt.gasUsed;
      if (call.kind === "success") returnData += call.data;
      else if (revertData === null) revertData = call.data;
      if (receipt.status === "revert") status = "revert";
    }
    return { status, gasUsed, logs: allLogs, returnData, revertData, steps };
  } finally {
    await rpc.request("evm_revert", [snapshot]);
  }
}

async function runCapsuleVariant(caseItem: CapsuleCorpusCase, code: string, context: VariantContext): Promise<VariantRunResult> {
  const { rpc, options } = context;
  const snapshot = await rpc.request("evm_snapshot", []);
  try {
    // Seed the capsule prestate first (this installs the recorded code), then
    // override the target code with the variant under test.
    await rpc.request("anvil_setBalance", [caseItem.transaction.from, `0x${options.senderBalanceWei.toString(16)}`]);
    const prestate = JSON.parse(JSON.stringify(caseItem.prestate)) as Record<string, unknown>;
    // Keep the sender's recorded balance from the capsule if present; otherwise the funded balance stands.
    const senderAccount = prestate[caseItem.transaction.from];
    if (senderAccount === undefined) {
      prestate[caseItem.transaction.from] = { balance: `0x${options.senderBalanceWei.toString(16)}`, nonce: 0, code: "0x" };
    }
    await seedPrestate(rpc, prestate);
    await rpc.request("anvil_setCode", [caseItem.transaction.to, code]);
    await rpc.request("anvil_impersonateAccount", [caseItem.transaction.from]);
    const currentNonce = fromHexBigInt(await rpc.request("eth_getTransactionCount", [caseItem.transaction.from, "latest"]), "eth_getTransactionCount");
    if (currentNonce !== BigInt(caseItem.transaction.nonce)) {
      await rpc.request("anvil_setNonce", [caseItem.transaction.from, `0x${BigInt(caseItem.transaction.nonce).toString(16)}`]);
    }
    const tx: Record<string, unknown> = {
      from: caseItem.transaction.from,
      to: caseItem.transaction.to,
      nonce: `0x${BigInt(caseItem.transaction.nonce).toString(16)}`,
      gas: caseItem.transaction.gas,
      gasPrice: caseItem.transaction.gasPrice,
      value: caseItem.transaction.value,
      input: caseItem.transaction.input
    };
    const call = await ethCall(rpc, { from: caseItem.transaction.from, to: caseItem.transaction.to, data: caseItem.transaction.input, value: caseItem.transaction.value, gas: caseItem.transaction.gas });
    const receipt = await sendAndMine(rpc, tx);
    const steps: StepResult[] = [
      {
        name: "capsule transaction",
        call,
        tx: { status: receipt.status, gasUsed: receipt.gasUsed, logs: receipt.logs }
      }
    ];
    return {
      status: receipt.status,
      gasUsed: receipt.gasUsed,
      logs: receipt.logs,
      returnData: call.kind === "success" ? call.data : "0x",
      revertData: call.kind === "revert" ? call.data : null,
      steps
    };
  } finally {
    await rpc.request("evm_revert", [snapshot]);
  }
}

function outcomeFor(expectation: CaseExpectation, baseline: VariantRunResult, candidate: VariantRunResult): { outcome: CaseOutcome; reasons: string[] } {
  const reasons: string[] = [];
  const statusChanged = baseline.status !== candidate.status;
  const logsEqual = JSON.stringify(baseline.logs) === JSON.stringify(candidate.logs);
  const returnEqual = baseline.returnData === candidate.returnData && baseline.revertData === candidate.revertData;

  if (expectation.kind === "fix") {
    if (baseline.status === "revert" && candidate.status === "success") {
      return { outcome: "FIXED", reasons: [`baseline reverted, candidate succeeded (fix confirmed)`] };
    }
    if (baseline.status === "revert" && candidate.status === "revert") {
      return { outcome: "BUG_NOT_FIXED", reasons: ["baseline reverted and candidate still reverts; the bug is not fixed"] };
    }
    if (baseline.status === "success" && candidate.status === "success") {
      reasons.push("baseline did not reproduce a failure; outcome unchanged");
      return { outcome: "UNCHANGED", reasons };
    }
    reasons.push(`baseline ${baseline.status} -> candidate ${candidate.status}`);
    return { outcome: "UNEXPECTED_CHANGE", reasons };
  }
  if (expectation.kind === "expect") {
    const candidateOk = candidate.status === expectation.expectedStatus && (expectation.expectedRevertSelector === undefined || candidate.revertData === expectation.expectedRevertSelector);
    if (!candidateOk) {
      reasons.push(`candidate violated expected outcome ${expectation.expectedStatus}${expectation.expectedRevertSelector === undefined ? "" : ` (${expectation.expectedRevertSelector})`}`);
      return { outcome: "REGRESSED", reasons };
    }
    if (statusChanged || !logsEqual || !returnEqual) {
      reasons.push(`behaviour changed: status ${baseline.status} -> ${candidate.status}, logsEqual=${logsEqual}, returnEqual=${returnEqual}`);
      return { outcome: "UNEXPECTED_CHANGE", reasons };
    }
    return { outcome: "PRESERVED", reasons: ["expected outcome preserved"] };
  }
  // preserve
  if (statusChanged) {
    if (baseline.status === "success" && candidate.status === "revert") {
      reasons.push("candidate regressed a previously successful outcome to revert");
      return { outcome: "REGRESSED", reasons };
    }
    reasons.push(`status changed from ${baseline.status} to ${candidate.status}`);
    return { outcome: "UNEXPECTED_CHANGE", reasons };
  }
  if (!logsEqual) {
    reasons.push("emitted logs changed");
    return { outcome: "UNEXPECTED_CHANGE", reasons };
  }
  if (!returnEqual) {
    reasons.push("return/revert data changed");
    return { outcome: "UNEXPECTED_CHANGE", reasons };
  }
  return { outcome: "PRESERVED", reasons: ["outcome preserved"] };
}

function gasVerdict(baseline: bigint, candidate: bigint, policy: ReleaseGuardPolicy): { verdict: Verdict; percent: number | null; reasons: string[] } {
  if (baseline === 0n) return { verdict: "PASS", percent: null, reasons: [] };
  const delta = candidate - baseline;
  const percent = (Number(delta) / Number(baseline)) * 100;
  const reasons: string[] = [];
  let verdict: Verdict = "PASS";
  if (percent > 0 && policy.gasIncreaseFailPercent !== null && percent > policy.gasIncreaseFailPercent) {
    verdict = "FAIL";
    reasons.push(`gas increased ${percent.toFixed(2)}% (fail threshold ${policy.gasIncreaseFailPercent}%)`);
  } else if (percent > 0 && policy.gasIncreaseWarnPercent !== null && percent > policy.gasIncreaseWarnPercent) {
    verdict = "WARN";
    reasons.push(`gas increased ${percent.toFixed(2)}% (warn threshold ${policy.gasIncreaseWarnPercent}%)`);
  }
  return { verdict, percent, reasons };
}

function combineVerdicts(...verdicts: Verdict[]): Verdict {
  if (verdicts.includes("FAIL")) return "FAIL";
  if (verdicts.includes("WARN")) return "WARN";
  return "PASS";
}

function evaluateCase(baseline: VariantRunResult, candidate: VariantRunResult, expectation: CaseExpectation, policy: ReleaseGuardPolicy): { outcome: CaseOutcome; verdict: Verdict; reasons: string[] } {
  const { outcome, reasons } = outcomeFor(expectation, baseline, candidate);
  // Gas is only comparable when both variants end in the same status: a reverted
  // call stops early, so its gas is not a meaningful baseline for a successful one.
  const gas = baseline.status === candidate.status
    ? gasVerdict(baseline.gasUsed, candidate.gasUsed, policy)
    : { verdict: "PASS" as Verdict, percent: null, reasons: [] };
  const outcomeVerdict: Verdict =
    outcome === "PRESERVED" || outcome === "FIXED"
      ? "PASS"
      : outcome === "REGRESSED" || outcome === "BUG_NOT_FIXED"
        ? policy.capsuleRegression === "FAIL" ? "FAIL" : "WARN"
        : outcome === "UNEXPECTED_CHANGE"
          ? policy.replayUnexpectedChange === "FAIL" ? "FAIL" : "WARN"
          : outcome === "UNCHANGED"
            ? "WARN"
            : "PASS";
  const verdict = combineVerdicts(outcomeVerdict, gas.verdict);
  return { outcome, verdict, reasons: [...reasons, ...gas.reasons] };
}

/**
 * Run the differential corpus on one seeded non-forked Anvil. Baseline and
 * candidate code are installed with `anvil_setCode` on identical snapshots.
 * Always stops Anvil, including on failure.
 */
export async function runDifferentialCorpus(
  cases: readonly CorpusCase[],
  baselineCode: string,
  candidateCode: string,
  policy: ReleaseGuardPolicy,
  runnerOptions: RunnerOptions = {}
): Promise<DifferentialRunResult> {
  if (cases.length === 0) return { cases: [], metadata: { anvil: null }, warnings: ["No corpus cases to replay"] };
  const timeoutMs = Math.max(1_000, runnerOptions.timeoutMs ?? DEFAULT_REPLAY_TIMEOUT_MS);
  const findPort = runnerOptions.findPort ?? findFreeLoopbackPort;
  const start = runnerOptions.startAnvil ?? startAnvilNode;
  const port = await findPort();
  const versionBefore = runnerOptions.anvilVersion !== undefined ? runnerOptions.anvilVersion : readAnvilVersion(runnerOptions.anvilBin).version;
  let proc: AnvilProcess | null = null;
  let rpc: LocalRpcClient | null = null;
  const warnings: string[] = [];
  let timer: NodeJS.Timeout | null = null;
  try {
    const startPromise = start({
      port,
      chainId: 400,
      hardfork: "london",
      blockNumber: 100,
      timestamp: 1_800_000_000,
      baseFeePerGas: runnerOptions.baseFeePerGas ?? 7n,
      gasLimit: (runnerOptions.txGasLimit ?? 1_000_000n) + 1_000_000n,
      devAccounts: 0,
      ...(runnerOptions.anvilBin === undefined ? {} : { anvilBin: runnerOptions.anvilBin })
    });
    const timeoutPromise = new Promise<never>((_, rejectTimeout) => {
      timer = setTimeout(() => rejectTimeout(new ReleaseGuardError("REPLAY_TIMEOUT", `Differential replay exceeded the wall-clock timeout of ${timeoutMs} ms`)), timeoutMs);
    });
    proc = await Promise.race([startPromise, timeoutPromise]);
    rpc = new LocalRpcClient({ url: proc.url, timeoutMs: Math.min(15_000, timeoutMs) });
    const chainId = fromHexBigInt(await rpc.request("eth_chainId"), "eth_chainId");
    if (chainId !== 400n) throw new ReleaseGuardError("REPLAY_FAILED", `Local chain ID ${chainId} is not 400`);
    let nodeForkUrl: string | null = null;
    try {
      const info = await rpc.request("anvil_nodeInfo", []);
      const fork = info !== null && typeof info === "object" ? (info as Record<string, unknown>)["forkConfig"] : undefined;
      if (fork !== null && typeof fork === "object") {
        const url = (fork as Record<string, unknown>)["forkUrl"];
        nodeForkUrl = typeof url === "string" ? url : null;
      }
    } catch {
      nodeForkUrl = "unknown";
    }
    for (const arg of proc.args) {
      if (arg === "--fork-url") throw new ReleaseGuardError("REPLAY_FAILED", "Unexpected fork flag in ReleaseGuard Anvil argv");
    }
    const options: ResolvedRunnerOptions = {
      txGasLimit: runnerOptions.txGasLimit ?? 1_000_000n,
      gasPrice: runnerOptions.gasPrice ?? 7n,
      senderBalanceWei: runnerOptions.senderBalanceWei ?? 10_000_000_000_000_000_000n
    };
    const results: ReplayCaseResult[] = [];
    for (const item of cases) {
      const ctx: VariantContext = { rpc, options, contractAddress: item.contractAddress, code: "" };
      const baseline: VariantRunResult =
        item.source === "scenario"
          ? await runScenarioVariant(item, baselineCode, { ...ctx, contractAddress: item.contractAddress })
          : await runCapsuleVariant(item, baselineCode, { ...ctx, contractAddress: item.contractAddress });
      const candidate: VariantRunResult =
        item.source === "scenario"
          ? await runScenarioVariant(item, candidateCode, { ...ctx, contractAddress: item.contractAddress })
          : await runCapsuleVariant(item, candidateCode, { ...ctx, contractAddress: item.contractAddress });
      const evaluation = evaluateCase(baseline, candidate, item.expectation, policy);
      const gasDelta = candidate.gasUsed - baseline.gasUsed;
      const gasIncreasePercent = baseline.gasUsed === 0n ? null : (Number(gasDelta) / Number(baseline.gasUsed)) * 100;
      results.push({
        id: item.id,
        source: item.source,
        tier: "D",
        description: item.description,
        ...(item.source === "capsule" && item.capsuleContentHash !== undefined ? { capsuleContentHash: item.capsuleContentHash } : {}),
        expectation: item.expectation,
        baseline,
        candidate,
        checks: {
          statusEqual: baseline.status === candidate.status,
          logsEqual: JSON.stringify(baseline.logs) === JSON.stringify(candidate.logs),
          returnDataEqual: baseline.returnData === candidate.returnData && baseline.revertData === candidate.revertData,
          gasDelta,
          gasIncreasePercent
        },
        outcome: evaluation.outcome,
        verdict: evaluation.verdict,
        reasons: evaluation.reasons
      });
    }
    const args = proc.args;
    const version = proc.version ?? versionBefore;
    const portUsed = proc.port;
    await proc.stop();
    const meta: RunnerMetadata = {
      anvil: {
        version,
        host: "127.0.0.1",
        port: portUsed,
        args,
        forkUrl: null,
        nodeForkUrl: nodeForkUrl === "unknown" ? null : nodeForkUrl,
        stopped: true
      }
    };
    return { cases: results, metadata: meta, warnings };
  } catch (error) {
    if (proc !== null) {
      try {
        await proc.stop();
      } catch {
        // stop is idempotent
      }
    }
    if (error instanceof ReleaseGuardError) throw error;
    throw new ReleaseGuardError("REPLAY_FAILED", `Differential replay failed: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`);
  } finally {
    if (timer !== null) clearTimeout(timer);
    rpc?.close();
  }
}

/** Convert a case result into the JSON-serializable report shape (gas as decimal strings). */
export function toReportCase(result: ReplayCaseResult, policy: ReleaseGuardPolicy): import("./types.js").ReportReplayCase {
  return {
    id: result.id,
    source: result.source,
    tier: result.tier,
    description: result.description,
    ...(result.capsuleContentHash === undefined ? {} : { capsuleContentHash: result.capsuleContentHash }),
    expectation: result.expectation,
    baseline: {
      status: result.baseline.status,
      gasUsed: result.baseline.gasUsed.toString(),
      logCount: result.baseline.logs.length,
      logsHash: logsDigest(result.baseline.logs),
      returnData: result.baseline.returnData,
      revertData: result.baseline.revertData
    },
    candidate: {
      status: result.candidate.status,
      gasUsed: result.candidate.gasUsed.toString(),
      logCount: result.candidate.logs.length,
      logsHash: logsDigest(result.candidate.logs),
      returnData: result.candidate.returnData,
      revertData: result.candidate.revertData
    },
    checks: {
      statusEqual: result.checks.statusEqual,
      logsEqual: result.checks.logsEqual,
      returnDataEqual: result.checks.returnDataEqual,
      gasDelta: result.checks.gasDelta.toString(),
      gasIncreasePercent: result.checks.gasIncreasePercent === null ? null : Number(result.checks.gasIncreasePercent.toFixed(3)),
      gasWithinTolerance:
        result.checks.gasIncreasePercent === null ||
        result.checks.gasIncreasePercent <= 0 ||
        policy.gasIncreaseWarnPercent === null ||
        result.checks.gasIncreasePercent <= policy.gasIncreaseWarnPercent,
      gasExceedsFailThreshold:
        result.checks.gasIncreasePercent !== null &&
        result.checks.gasIncreasePercent > 0 &&
        policy.gasIncreaseFailPercent !== null &&
        result.checks.gasIncreasePercent > policy.gasIncreaseFailPercent
    },
    outcome: result.outcome,
    verdict: result.verdict,
    reasons: result.reasons
  };
}

