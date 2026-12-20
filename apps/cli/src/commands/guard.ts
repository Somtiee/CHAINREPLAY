/**
 * `chainreplay guard --baseline <addr|artifact> --candidate <artifact> [options]`
 *
 * Runs ReleaseGuard (Task 08): ME compatibility (PUSH0/post-London opcodes +
 * metadata evmVersion), ABI diff, differential replay on a seeded local Anvil
 * (tier D, `anvil_setCode`) and a deterministic signed report.
 *
 * Exit codes: PASS -> 0, WARN -> 0 (reported as WARN), FAIL -> 2.
 * Nothing is signed with wallet keys and nothing is broadcast; optional
 * `--attest-calldata` prints the ReleaseAttestor.attest calldata for the
 * wallet to sign later.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  ReleaseGuardError,
  buildAttestCalldata,
  exportReport,
  loadAttestationKey,
  runReleaseGuard,
  type ReleaseBaselineInput,
  type ReleaseGuardResult
} from "@chainreplay/core";
import { parseArgs, oneValue, requireOne } from "../args.js";
import {
  ADDRESS_RE,
  MAX_ARTIFACT_FILE_BYTES,
  attestationKeyPath,
  readFileCapped,
  requireTxHash
} from "../context.js";
import { CliError, EXIT_GUARD_FAIL, EXIT_OK } from "../errors.js";
import { printJson, type CliIO } from "../io.js";

export const GUARD_USAGE = `Usage: chainreplay guard --baseline <artifact.json|address> --candidate <artifact.json> [options]

ReleaseGuard: ME compatibility (PUSH0 / post-London opcodes / evmVersion), ABI
diff, differential replay (tier D) on a local seeded Anvil and a deterministic
signed report. Exit code: PASS 0, WARN 0, FAIL 2 (non-zero on FAIL).

Required:
  --baseline <path>        Baseline artifact JSON (Foundry/Hardhat)
  --candidate <path>       Candidate artifact JSON
Options:
  --baseline-address <0x>  Treat the baseline as a deployed contract address
  --baseline-code <0x>     Runtime bytecode for an address baseline
                           (e.g. output of 'cast code <address> --rpc-url <url>')
  --candidate-args <json|file>
                           Constructor arguments as a JSON array, inline or in a
                           .json file. Needed when the candidate artifact has only
                           creation bytecode (e.g. ME SDK artifacts): its runtime
                           code is then derived by running the constructor on a
                           local, non-forked Anvil. Large integers as strings.
  --baseline-args <json|file>
                           The same for a creation-only baseline artifact
  --policy <file.json>     Policy overrides (ReleaseGuardPolicy fields)
  --signing-key <pem>      Ed25519 attestation key (default .secrets/ or env)
  --report-out <file>      Write the signed gzip report (*.rguard.json.gz)
  --attest-release-id <0x> Print ReleaseAttestor.attest calldata for this releaseId
  --attestor <0x>          Override the ReleaseAttestor address
  --timeout-ms <n>         Replay timeout (default 60000)
  --anvil-bin <path>       Anvil binary override
  --no-replay              Skip differential replay (recorded as a check failure
                           unless --allow-no-replay is given)
  --allow-no-replay        With --no-replay, record replay as skipped (PASS)
  --generated-at <iso>     Fixed report timestamp (deterministic reports)
  --json                   Machine-readable JSON output
  -h, --help               Show this help`;

export interface GuardCommandDeps {
  /** Test seam: override the ReleaseGuard runner. */
  readonly runGuard?: typeof runReleaseGuard;
}

/** Constructor arguments: an inline JSON array (Windows cmd: "[\"Demo\",\"DMO\",18,\"1000\"]") or a path to a .json file holding one. */
function readConstructorArgs(io: CliIO, value: string | undefined, flag: string): unknown[] | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  const parsedValue = text.startsWith("[") ? parseInlineJson(text, flag) : readJsonFile(io, text, 64 * 1024, `--${flag} file`);
  if (!Array.isArray(parsedValue)) throw new CliError(2, `--${flag} must be a JSON array with one value per constructor input.`);
  return parsedValue;
}

function parseInlineJson(text: string, flag: string): unknown {
  if (text.length > 64 * 1024) throw new CliError(2, `--${flag} is longer than 64 KB; put it in a file.`);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new CliError(2, `--${flag} is not valid JSON. In Windows cmd escape inner quotes as \\" or pass a .json file path.`);
  }
}

function readJsonFile(io: CliIO, path: string, maxBytes: number, label: string): unknown {
  const bytes = readFileCapped(io, path, maxBytes, label);
  try {
    return JSON.parse(bytes.toString("utf8")) as unknown;
  } catch {
    throw new CliError(1, `${label} is not valid JSON: ${path}`);
  }
}

function renderGuardText(result: ReleaseGuardResult): string[] {
  const lines: string[] = [];
  lines.push(`ReleaseGuard verdict: ${result.verdict} (code ${result.verdictCode}, exit ${result.exitCode})`);
  lines.push(`  reportHash: ${result.reportHash}`);
  if (result.signature !== null) lines.push(`  signature: ${result.signature.alg} ${result.signature.keyId}`);
  else lines.push("  signature: (unsigned — no attestation key)");
  lines.push("  checks:");
  for (const check of result.checks) {
    lines.push(`    - ${check.id}: ${check.status} [${check.evidenceTier}]`);
    for (const finding of check.findings.slice(0, 20)) lines.push(`        ${finding}`);
  }
  if (result.diff.length > 0) {
    lines.push("  abi diff:");
    for (const item of result.diff) lines.push(`    - ${item.change} [${item.severity}] ${item.message}`);
  }
  lines.push("  replay cases (tier D):");
  for (const item of result.replayCases) {
    lines.push(
      `    - ${item.id}: ${item.outcome} (${item.verdict}) baseline=${item.baseline.status}/${item.baseline.gasUsed} candidate=${item.candidate.status}/${item.candidate.gasUsed}${item.reasons.length === 0 ? "" : ` — ${item.reasons.join("; ")}`}`
    );
  }
  if (result.failures.length > 0) {
    lines.push("  failures:");
    for (const failure of result.failures) lines.push(`    - ${failure}`);
  }
  if (result.warnings.length > 0) {
    lines.push("  warnings:");
    for (const warning of result.warnings) lines.push(`    - ${warning}`);
  }
  return lines;
}

export async function runGuardCommand(argv: readonly string[], io: CliIO, deps: GuardCommandDeps = {}): Promise<number> {
  const parsed = parseArgs(
    argv,
    {
      value: [
        "baseline",
        "baseline-address",
        "baseline-code",
        "baseline-args",
        "candidate",
        "candidate-args",
        "policy",
        "signing-key",
        "report-out",
        "attest-release-id",
        "attestor",
        "timeout-ms",
        "anvil-bin",
        "generated-at",
        "data-dir"
      ],
      boolean: ["json", "no-replay", "allow-no-replay"]
    },
    "guard"
  );
  if (parsed.help) {
    io.stdout(GUARD_USAGE);
    return EXIT_OK;
  }
  const json = parsed.booleans.has("json");
  const baselineAddress = oneValue(parsed, "baseline-address");
  const baselineArg = oneValue(parsed, "baseline");
  if (baselineAddress === undefined && (baselineArg === undefined || baselineArg.trim() === "")) {
    throw new CliError(2, "Missing required option --baseline. Run 'chainreplay guard --help'.");
  }
  const candidatePath = requireOne(parsed, "candidate", "guard");
  const candidate = readJsonFile(io, candidatePath, MAX_ARTIFACT_FILE_BYTES, "Candidate artifact");
  let baseline: ReleaseBaselineInput;
  if (baselineAddress !== undefined) {
    if (!ADDRESS_RE.test(baselineAddress)) throw new CliError(2, "Invalid --baseline-address: expected a 0x-prefixed 20-byte address.");
    const code = oneValue(parsed, "baseline-code");
    if (code === undefined) {
      throw new CliError(2, "An address baseline needs --baseline-code <runtime-bytecode> (for example from 'cast code <address>').");
    }
    baseline = { kind: "address", address: baselineAddress.toLowerCase(), code };
  } else {
    const baselineArgs = readConstructorArgs(io, oneValue(parsed, "baseline-args"), "baseline-args");
    baseline = {
      kind: "artifact",
      artifact: readJsonFile(io, baselineArg as string, MAX_ARTIFACT_FILE_BYTES, "Baseline artifact"),
      ...(baselineArgs === undefined ? {} : { constructorArgs: baselineArgs })
    };
  }
  const candidateArgs = readConstructorArgs(io, oneValue(parsed, "candidate-args"), "candidate-args");

  const policyPath = oneValue(parsed, "policy");
  let policy: Record<string, unknown> | undefined;
  if (policyPath !== undefined) {
    const parsedPolicy = readJsonFile(io, policyPath, 64 * 1024, "Policy file");
    if (parsedPolicy === null || typeof parsedPolicy !== "object" || Array.isArray(parsedPolicy)) {
      throw new CliError(1, "Policy file must be a JSON object of ReleaseGuardPolicy fields.");
    }
    policy = parsedPolicy as Record<string, unknown>;
  }

  const timeoutRaw = oneValue(parsed, "timeout-ms");
  let timeoutMs: number | undefined;
  if (timeoutRaw !== undefined) {
    const value = Number(timeoutRaw);
    if (!Number.isSafeInteger(value) || value < 1_000 || value > 600_000) throw new CliError(2, "--timeout-ms must be an integer between 1000 and 600000.");
    timeoutMs = value;
  }
  const generatedAt = oneValue(parsed, "generated-at");
  if (generatedAt !== undefined && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(generatedAt)) {
    throw new CliError(2, "--generated-at must be an ISO-8601 UTC timestamp like 2026-12-17T10:00:00.000Z.");
  }
  const replayDisabled = parsed.booleans.has("no-replay");
  const allowNoReplay = parsed.booleans.has("allow-no-replay");

  // Attestation key: optional; a signed report when the key exists.
  const keyLocation = attestationKeyPath(io, oneValue(parsed, "signing-key"));
  let signer: { privateKey: import("node:crypto").KeyObject } | undefined;
  if (keyLocation.exists) {
    try {
      const loaded = loadAttestationKey({ path: keyLocation.path });
      signer = { privateKey: loaded.privateKey };
    } catch (error) {
      throw new CliError(1, error instanceof Error ? error.message : "Could not load the attestation key.");
    }
  }
  const dataDir = oneValue(parsed, "data-dir");
  const anvilBin = oneValue(parsed, "anvil-bin");
  void dataDir;

  const effectivePolicy: Record<string, unknown> = {
    ...(policy ?? {}),
    ...(allowNoReplay ? { requireReplay: false } : {})
  };
  const run = deps.runGuard ?? runReleaseGuard;
  let result: ReleaseGuardResult;
  try {
    result = await run({
      candidate,
      ...(candidateArgs === undefined ? {} : { candidateConstructorArgs: candidateArgs }),
      baseline,
      ...(Object.keys(effectivePolicy).length === 0 ? {} : { policy: effectivePolicy as never }),
      ...(signer === undefined ? {} : { signer }),
      ...(generatedAt === undefined ? {} : { generatedAt }),
      replay: {
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
        ...(anvilBin === undefined ? {} : { anvilBin }),
        ...(replayDisabled ? { disabled: true } : {})
      }
    });
  } catch (error) {
    if (error instanceof ReleaseGuardError) {
      if (json) printJson(io, { ok: false, error: { code: error.code, message: error.message } });
      else io.stderr(`error: ReleaseGuard failed (${error.code}): ${error.message}`);
      return 1;
    }
    throw error;
  }

  // Optional report export.
  const reportOut = oneValue(parsed, "report-out");
  if (reportOut !== undefined) {
    try {
      const bytes = exportReport(result.report, { verifyBeforeExport: false });
      const full = resolve(io.cwd, reportOut);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, bytes);
    } catch (error) {
      throw new CliError(1, `Could not write report: ${error instanceof Error ? error.message.slice(0, 200) : "write error"}`);
    }
  }

  // Optional attestation calldata.
  const releaseIdRaw = oneValue(parsed, "attest-release-id");
  let calldata: ReturnType<typeof buildAttestCalldata> | undefined;
  if (releaseIdRaw !== undefined) {
    const attestor = oneValue(parsed, "attestor");
    try {
      calldata = buildAttestCalldata(result.report, requireTxHash(releaseIdRaw, "release id") as `0x${string}`, attestor === undefined ? {} : { attestor: attestor as `0x${string}` });
    } catch (error) {
      throw new CliError(2, error instanceof Error ? error.message : "Invalid --attest-release-id.");
    }
  }

  if (json) {
    printJson(io, {
      ok: true,
      verdict: result.verdict,
      verdictCode: result.verdictCode,
      exitCode: result.exitCode,
      reportHash: result.reportHash,
      signature: result.signature,
      checks: result.checks,
      diff: result.diff,
      replayCases: result.replayCases,
      warnings: result.warnings,
      failures: result.failures,
      ...(calldata === undefined ? {} : { attestCalldata: calldata })
    });
  } else {
    for (const line of renderGuardText(result)) io.stdout(line);
    if (calldata !== undefined) {
      io.stdout("  attestation calldata (not sent; sign in the owner's wallet):");
      io.stdout(`    to:   ${calldata.to}`);
      io.stdout(`    data: ${calldata.data}`);
    }
  }
  return result.verdict === "FAIL" ? EXIT_GUARD_FAIL : EXIT_OK;
}
