/**
 * `chainreplay replay <tx-hash> [--offline <capsule>] [--recorded] [--json]`
 *
 * Fork replay (tier C): fork ME testnet at the transaction on a local Anvil
 * bound to 127.0.0.1, re-execute it and compare the receipt with the tier-A
 * on-chain receipt (MATCH / DIVERGENT / NOT_COMPARABLE + reasons).
 *
 * `--offline <capsule>`: Task 06 PROVEN offline replay from a verified
 * ReplayCapsule. The capsule is imported (size/ratio/schema/hash/signature
 * checks) before anything runs; replay uses a non-forked Anvil seeded from
 * the capsule prestate and never touches the network.
 */

import { readFileSync } from "node:fs";
import {
  CapsuleError,
  ReplayError,
  importCapsule,
  replayCapsuleDocument,
  replayForkTransaction,
  type ReplayResult,
  type CapsuleReplayResult
} from "@chainreplay/core";
import { parseArgs, oneValue } from "../args.js";
import { createLiveAdapter, MAX_CAPSULE_FILE_BYTES, readFileCapped, requireTxHash, attestationKeyPath } from "../context.js";
import { CliError } from "../errors.js";
import { printJson, type CliIO } from "../io.js";

export const REPLAY_USAGE = `Usage: chainreplay replay <tx-hash> [options]

Replay a historical ME testnet transaction on a local Anvil (127.0.0.1) and
compare the local receipt with the on-chain receipt (tier C):
MATCH / DIVERGENT / NOT_COMPARABLE with explicit reasons.

Options:
  --offline <file>     Replay a verified ReplayCapsule (*.rcap.json.gz) offline
                       instead: no network; non-forked Anvil seeded from the
                       capsule prestate (proven on the recorded targets)
  --json               Machine-readable JSON output
  --timeout-ms <n>     Wall-clock limit (1000..600000)
  --anvil-bin <path>   Anvil binary override (default: ANVIL_BIN or Foundry)
  --json               Machine-readable JSON output
  -h, --help           Show this help

Fork replay reads tier-A data and forks the ME EVM RPC read-only; nothing is
signed or broadcast. Anvil is always bound to 127.0.0.1.`;

function renderForkResult(result: ReplayResult): string[] {
  const lines: string[] = [];
  lines.push(`Tier ${result.tier} | mode ${result.mode} | ${result.comparison} | tx ${result.txHash}`);
  const receipt = result.chainTx?.receipt ?? null;
  lines.push(
    `  on-chain: ${receipt === null ? "no receipt" : `${receipt.status.toUpperCase()} gasUsed ${receipt.gasUsed.toString()} logs ${receipt.logs.length}`}`
  );
  lines.push(
    `  local:    ${result.localReceipt === null ? "no receipt" : `${result.localReceipt.status.toUpperCase()} gasUsed ${result.localReceipt.gasUsed.toString()} logs ${result.localReceipt.logs.length}`}`
  );
  if (result.anvil !== null) {
    lines.push(`  anvil:    ${result.anvil.version ?? "unknown"} on ${result.anvil.host}:${result.anvil.port}  fork ${result.anvil.forkRpcHost} (${result.anvil.forkRpcFingerprint})`);
  }
  for (const reason of result.reasons) lines.push(`  reason [${reason.kind}] ${reason.code}: ${reason.message}`);
  for (const source of result.divergenceSources) lines.push(`  divergenceSource [${source.kind}] ${source.code}: ${source.message}`);
  lines.push(`  elapsed:  ${result.elapsedMs} ms`);
  return lines;
}

function renderCapsuleResult(result: CapsuleReplayResult): string[] {
  const lines: string[] = [];
  lines.push(`Tier ${result.tier} | mode offline-capsule | ${result.comparison} | tx ${result.txHash}`);
  lines.push(`  capsule contentHash: ${result.contentHash}`);
  lines.push(`  stateSource: ${result.stateSource} (${result.prestate.accounts} accounts, ${result.prestate.slots} slots)`);
  lines.push(
    `  local: ${result.localReceipt === null ? "no receipt" : `${result.localReceipt.status.toUpperCase()} gasUsed ${result.localReceipt.gasUsed.toString()} logs ${result.localReceipt.logs.length}`}`
  );
  if (result.anvil !== null) lines.push(`  anvil: ${result.anvil.version ?? "unknown"} on ${result.anvil.host}:${result.anvil.port}  forkUrl ${String(result.anvil.nodeForkUrl)}`);
  for (const reason of result.reasons) lines.push(`  reason [${reason.kind}] ${reason.code}: ${reason.message}`);
  lines.push(`  elapsed: ${result.elapsedMs} ms`);
  return lines;
}

export interface ReplayCommandDeps {
  readonly forkReplay?: (hash: string, options: Record<string, unknown>) => Promise<ReplayResult>;
}

function parseTimeout(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1_000 || value > 600_000) {
    throw new CliError(2, "--timeout-ms must be an integer between 1000 and 600000.");
  }
  return value;
}

export async function runReplayCommand(argv: readonly string[], io: CliIO, deps: ReplayCommandDeps = {}): Promise<number> {
  const parsed = parseArgs(argv, { value: ["offline", "timeout-ms", "anvil-bin", "capsule-key"], boolean: ["json"] }, "replay");
  if (parsed.help) {
    io.stdout(REPLAY_USAGE);
    return 0;
  }
  const json = parsed.booleans.has("json");
  const timeoutMs = parseTimeout(oneValue(parsed, "timeout-ms"));
  const anvilBin = oneValue(parsed, "anvil-bin");
  const offlinePath = oneValue(parsed, "offline");

  if (offlinePath !== undefined) {
    // Offline replay from a verified capsule. No network at all.
    if (parsed.positionals.length > 1) throw new CliError(2, "replay --offline takes at most one transaction hash (to cross-check the capsule).");
    const bytes = readFileCapped(io, offlinePath, MAX_CAPSULE_FILE_BYTES, "Capsule file");
    const keyPath = attestationKeyPath(io);
    const trustedKeys = keyPath.exists ? [readFileSync(keyPath.path)] : [];
    let imported;
    try {
      imported = await importCapsule(bytes, {
        ...(trustedKeys.length === 0 ? {} : { trustedAttestationKeys: trustedKeys })
      });
    } catch (error) {
      if (error instanceof CapsuleError) throw new CliError(1, `Capsule rejected: ${error.message}`, error.code);
      throw error;
    }
    const document = imported.document;
    if (parsed.positionals.length === 1) {
      const expected = requireTxHash(parsed.positionals[0] as string);
      if (document.subject.ethTxHash !== expected) {
        throw new CliError(1, `Capsule is for transaction ${document.subject.ethTxHash}, not ${expected}.`, "HASH_MISMATCH");
      }
    }
    const result = await replayCapsuleDocument(document, {
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      ...(anvilBin === undefined ? {} : { anvilBin })
    });
    if (json) {
      printJson(io, { ok: true, tier: "C", mode: "offline-capsule", verification: imported.verification, result });
    } else {
      for (const line of renderCapsuleResult(result)) io.stdout(line);
    }
    return result.comparison === "NOT_COMPARABLE" ? 1 : 0;
  }

  if (parsed.positionals.length !== 1) throw new CliError(2, "replay requires exactly one transaction hash. Run 'chainreplay replay --help'.");
  const hash = requireTxHash(parsed.positionals[0] as string);
  const adapter = createLiveAdapter(io);
  const forkReplay = deps.forkReplay ?? replayForkTransaction;
  let result: ReplayResult;
  try {
    result = await forkReplay(hash, {
      evm: adapter.evm,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      ...(anvilBin === undefined ? {} : { anvilBin })
    });
  } catch (error) {
    if (error instanceof ReplayError) throw new CliError(1, `Replay failed: ${error.message}`, error.code);
    throw error;
  }
  if (json) {
    printJson(io, { ok: true, tier: "C", mode: "fork", result });
  } else {
    for (const line of renderForkResult(result)) io.stdout(line);
  }
  return result.comparison === "NOT_COMPARABLE" ? 1 : 0;
}
