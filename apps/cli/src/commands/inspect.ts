/**
 * `chainreplay inspect <hash> [--abi <file>] [--json] [--recorded]`
 *
 * Tier-A inspection: tx, receipt, status, gas, block, decoded calldata,
 * events and revert, Cosmos correlation and the legacy-receipt flag. Read-only.
 */

import type { AbiRegistry, DecodedLog, DecodedRevert, DecodedSummary, InspectionResult } from "@chainreplay/core";
import { parseArgs, oneValue } from "../args.js";
import {
  describeSource,
  inspectRecorded,
  loadAbiRegistry,
  requireTxHash,
  createLiveAdapter,
  ADDRESS_RE
} from "../context.js";
import { CliError } from "../errors.js";
import { printJson, type CliIO } from "../io.js";

export const INSPECT_USAGE = `Usage: chainreplay inspect <tx-hash> [options]

Tier-A inspection of an ME testnet transaction (read-only):
transaction, receipt, status, gas, block, Cosmos correlation and decoded
calldata, events and revert.

Options:
  --abi <file>       ABI or artifact JSON file to decode calldata/events/revert
  --abi-address <0x> Associate the ABI with a contract address
  --recorded         Use recorded fixtures only (no network; labelled RECORDED)
  --no-revert-probe  Skip the approximate parent-state eth_call revert probe
  --json             Machine-readable JSON output
  -h, --help         Show this help`;

function formatValue(value: unknown): string {
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return String(value);
  if (Array.isArray(value)) return `[${value.map(formatValue).join(", ")}]`;
  try {
    return JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
  } catch {
    return String(value);
  }
}

function describeCalldata(decoded: DecodedSummary): string[] {
  const calldata = decoded.calldata;
  if (calldata.kind === "empty") return ["decoded calldata: (empty — plain value transfer)"];
  if (calldata.kind === "unknown") {
    return [`decoded calldata: UNKNOWN selector ${calldata.selector ?? "n/a"} (${calldata.reason})`];
  }
  if (calldata.kind === "creation") {
    return [`decoded calldata: contract creation (${calldata.initCodeBytes} bytes of init code) -> ${calldata.contractAddress ?? "address unavailable"}`];
  }
  const args = calldata.args.map((arg) => `${arg.name || "_"}: ${arg.type} = ${formatValue(arg.value)}`).join(", ");
  return [
    `decoded calldata: ${calldata.signature}  [selector ${calldata.selector}]${standardNote(calldata.standard)}`,
    `  args: ${args === "" ? "(none)" : args}`
  ];
}

/** Results decoded from built-in standard signatures are always marked as such. */
function standardNote(standard: string | undefined): string {
  return standard === undefined ? "" : `  (standard ${standard} signature, not the contract's own ABI)`;
}

function describeEvent(event: DecodedLog): string {
  if (event.kind === "unknown") {
    return `event: UNKNOWN log at ${event.address} topic0 ${event.topic0 ?? "n/a"} (${event.reason})`;
  }
  const args = event.args.map((arg) => `${arg.name || "_"}: ${arg.type} = ${formatValue(arg.value)}`).join(", ");
  return `event: ${event.signature} at ${event.address}${args === "" ? "" : ` [${args}]`}${standardNote(event.standard)}`;
}

function describeRevert(revert: DecodedRevert, decoded: DecodedSummary): string[] {
  const approx = decoded.revertApproximate ? " (approximate parent-state eth_call, not a replay)" : "";
  switch (revert.kind) {
    case "error-string":
      return [`revert: Error(${JSON.stringify(revert.message)})${approx}`];
    case "panic":
      return [`revert: Panic(${revert.code}) ${revert.description}${approx}`];
    case "custom": {
      const args = revert.args.map((arg) => `${arg.name || "_"}: ${arg.type} = ${formatValue(arg.value)}`).join(", ");
      return [`revert: ${revert.signature}  [custom error ${revert.selector}]${args === "" ? "" : ` (${args})`}${standardNote(revert.standard)}${approx}`];
    }
    case "unknown":
      return [`revert: unknown data ${revert.data.slice(0, 138)} (${revert.reason})${approx}`];
    case "none":
      return [`revert: ${revert.reason}`];
  }
}

export function renderInspectionText(result: InspectionResult): string[] {
  if (!result.ok) return [];
  const inspection = result.inspection;
  const tx = inspection.tx;
  const lines: string[] = [];
  const recorded = inspection.evidence.recorded ? "RECORDED" : "LIVE";
  lines.push(`Tier A | ${recorded} | ${inspection.evidence.label ?? "live"} | tx ${tx.hash}`);
  lines.push(`  from:    ${tx.from}`);
  lines.push(`  to:      ${tx.to ?? "(contract creation)"}`);
  lines.push(`  value:   ${tx.value.toString()} wei`);
  lines.push(`  nonce:   ${tx.nonce.toString()}  gas limit: ${tx.gas.toString()}  type: ${tx.type ?? "unknown"}`);
  lines.push(`  input:   ${tx.input.length <= 74 ? tx.input : `${tx.input.slice(0, 74)}... (${(tx.input.length - 2) / 2} bytes)`}`);
  if (tx.blockNumber !== null) {
    lines.push(`  block:   ${tx.blockNumber.toString()}  txIndex: ${tx.transactionIndex ?? "?"}  hash: ${tx.blockHash ?? "?"}`);
  } else {
    lines.push("  block:   (pending)");
  }
  if (inspection.block !== null) {
    const block = inspection.block;
    lines.push(`  block time: ${block.timestamp.toString()}  miner: ${block.miner}`);
  }
  if (inspection.receipt !== null) {
    const receipt = inspection.receipt;
    lines.push(`  status:  ${receipt.status.toUpperCase()}  gasUsed: ${receipt.gasUsed.toString()}  logs: ${receipt.logs.length}  type: ${receipt.type}`);
  } else if (inspection.legacyReceiptBug !== null) {
    lines.push("  status:  UNKNOWN — ME legacy chain-100 receipt bug (receipt not retrievable)");
  } else {
    lines.push("  status:  UNKNOWN — no receipt");
  }
  if (inspection.legacyReceiptBug !== null) {
    lines.push(`  legacy receipt flag: ${inspection.legacyReceiptBug.flag} (${inspection.legacyReceiptBug.rpcMessage})`);
    lines.push(`  ${inspection.legacyReceiptBug.explanation}`);
  }
  if (inspection.cosmos !== null) {
    lines.push(
      `  cosmos:  ${inspection.cosmos.status}${inspection.cosmos.cosmosTxHash === undefined ? "" : `  hash ${inspection.cosmos.cosmosTxHash}`}${inspection.cosmos.height === undefined ? "" : `  height ${inspection.cosmos.height}`}`
    );
  }
  lines.push("  evidence sources:");
  for (const source of inspection.evidence.sources) {
    lines.push(`    - ${source.component}: ${describeSource(source)}`);
  }
  if (inspection.decoded !== null) {
    lines.push(...describeCalldata(inspection.decoded).map((line) => `  ${line}`));
    if (inspection.decoded.events.length === 0) {
      lines.push("  events: (none)");
    } else {
      for (const event of inspection.decoded.events) lines.push(`  ${describeEvent(event)}`);
    }
    if (inspection.decoded.revert !== null) {
      for (const line of describeRevert(inspection.decoded.revert, inspection.decoded)) lines.push(`  ${line}`);
    } else if (inspection.receipt?.status === "reverted") {
      lines.push("  revert: (not recovered)");
    }
  } else {
    lines.push("  decoding: not performed (no ABI supplied; pass --abi <file>)");
  }
  if (inspection.issues.length > 0) {
    lines.push("  issues:");
    for (const issue of inspection.issues) lines.push(`    - [${issue.severity}] ${issue.code}: ${issue.message}`);
  }
  lines.push(`  tier: ${inspection.evidence.tier}  status: ${inspection.status}  inspectedAt: ${inspection.evidence.inspectedAt}`);
  return lines;
}

export interface InspectCommandDeps {
  /** Test seam: override the inspection result source. */
  readonly inspect?: (hash: string, options: { readonly registry?: AbiRegistry; readonly recorded: boolean; readonly revertProbe: boolean }) => Promise<InspectionResult>;
}

export async function runInspectCommand(argv: readonly string[], io: CliIO, deps: InspectCommandDeps = {}): Promise<number> {
  const parsed = parseArgs(argv, { value: ["abi", "abi-address"], boolean: ["json", "recorded", "no-revert-probe"] }, "inspect");
  if (parsed.help) {
    io.stdout(INSPECT_USAGE);
    return 0;
  }
  const json = parsed.booleans.has("json");
  const recorded = parsed.booleans.has("recorded");
  const revertProbe = !parsed.booleans.has("no-revert-probe");
  if (parsed.positionals.length !== 1) throw new CliError(2, "inspect requires exactly one transaction hash. Run 'chainreplay inspect --help'.");
  const hash = requireTxHash(parsed.positionals[0] as string);
  const abiPath = oneValue(parsed, "abi");
  const abiAddress = oneValue(parsed, "abi-address");
  if (abiAddress !== undefined && !ADDRESS_RE.test(abiAddress)) {
    throw new CliError(2, "Invalid --abi-address: expected a 0x-prefixed 20-byte address.");
  }
  const loadedAbi = abiPath === undefined ? undefined : loadAbiRegistry(io, abiPath, abiAddress);

  let result: InspectionResult;
  if (deps.inspect !== undefined) {
    result = await deps.inspect(hash, { ...(loadedAbi === undefined ? {} : { registry: loadedAbi.registry }), recorded, revertProbe });
  } else if (recorded) {
    result = await inspectRecorded(io, hash, loadedAbi?.registry);
  } else {
    const adapter = createLiveAdapter(io);
    result = await adapter.inspect(hash, {
      ...(loadedAbi === undefined ? {} : { registry: loadedAbi.registry }),
      attemptParentRevertProbe: revertProbe
    });
  }

  if (!result.ok) {
    if (json) {
      printJson(io, { ok: false, tier: "A", hash, error: result.error });
    } else {
      io.stderr(`error: ${result.error.message}`);
    }
    return result.error.kind === "invalid_input" ? 2 : 1;
  }
  if (json) {
    printJson(io, { ok: true, recorded, inspection: result.inspection });
  } else {
    for (const line of renderInspectionText(result)) io.stdout(line);
  }
  return 0;
}
