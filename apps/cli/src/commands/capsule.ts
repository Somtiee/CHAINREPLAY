/**
 * `chainreplay capsule <create|verify|replay> ...`
 *
 * create --tx <hash> [--title ...] [--description ...] [--tag ...] [--abi <file>]
 *        [--out <file>] [--recorded] [--signing-key <pem>] [--json]
 *   Fetch tier-A tx/receipt/block and the tier-B prestateTracer trace (read-only),
 *   run the Task 07 redaction pipeline (blocking on high-confidence secrets),
 *   sign with the Ed25519 attestation key when present, and write a deterministic
 *   gzip canonical capsule (*.rcap.json.gz). Never signs with a wallet key.
 *
 * verify <file> [--signing-key <pem>] [--json]
 *   Import with size/ratio/schema/hash/signature checks; print the trust labels.
 *
 * replay <file> [--json] [--timeout-ms <n>] [--anvil-bin <path>]
 *   Verify first, then replay offline on a non-forked 127.0.0.1 Anvil seeded
 *   from the capsule prestate (Task 06 PROVEN path). No network.
 */

import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  CapsuleError,
  createCapsule,
  exportCapsule,
  importCapsule,
  loadAttestationKey,
  previewExport,
  replayCapsuleDocument,
  storeCapsuleDocument,
  toHexQuantity,
  type CapsuleDraft,
  type CapsuleDocument,
  type EvidenceItem,
  type Inputs,
  type PrestateAccount,
  type TxInput
} from "@chainreplay/core";
import { parseArgs, manyValues, oneValue, requireOne } from "../args.js";
import {
  ADDRESS_RE,
  MAX_CAPSULE_FILE_BYTES,
  attestationKeyPath,
  createLiveAdapter,
  createRecordedClients,
  describeSource,
  loadAbiRegistry,
  readFileCapped,
  requireTxHash
} from "../context.js";
import { CliError } from "../errors.js";
import { printJson, type CliIO } from "../io.js";
import { CLI_VERSION } from "../version.js";

export const CAPSULE_USAGE = `Usage: chainreplay capsule <create|verify|replay> [options]

  capsule create --tx <tx-hash> [options]
      Build a ReplayCapsule v1 from a historical ME testnet transaction:
      tier-A tx/receipt/block plus the tier-B prestateTracer prestate.
      Runs the redaction pipeline first and refuses to export on
      high-confidence secrets. Signs with the Ed25519 attestation key
      (.secrets/capsule-ed25519.pem, CAPSULE_SIGNING_KEY_PATH or --signing-key)
      when present; never a wallet key.
      Options: --title <text> --description <text> --tag <tag> (repeatable)
               --abi <file> --out <file> --recorded --signing-key <pem> --json

  capsule verify <file> [--signing-key <pem>] [--json]
      Import and verify a capsule: size/ratio limits, strict schema,
      recomputed content hash, signatures. Exit 0 valid, 1 invalid.

  capsule replay <file> [--signing-key <pem>] [--json] [--timeout-ms <n>]
      Verify a capsule, then replay it offline on a non-forked local Anvil
      seeded from the capsule prestate (Task 06 PROVEN). No network.
      Exit 0 MATCH/DIVERGENT, 1 NOT_COMPARABLE or invalid capsule.

  -h, --help   Show this help`;

/** Structural view of the transaction fields the capsule builder reads. */
export interface CliTransaction {
  readonly type: string | undefined;
  readonly from: string;
  readonly to: string | null;
  readonly nonce: number;
  readonly gas: bigint;
  readonly value: bigint;
  readonly input: string;
  readonly v: bigint;
  readonly r: string;
  readonly s: string;
  readonly chainId?: number | undefined;
  readonly gasPrice?: bigint | undefined;
  readonly maxFeePerGas?: bigint | undefined;
  readonly maxPriorityFeePerGas?: bigint | undefined;
  readonly accessList?: readonly { readonly address: string; readonly storageKeys: readonly string[] }[] | undefined;
  readonly blockNumber: bigint | null;
  readonly blockHash: string | null;
  readonly transactionIndex: number | null;
  readonly hash: string;
}

function txTypeOf(tx: CliTransaction): "0x0" | "0x1" | "0x2" | null {
  if (tx.type === "legacy") return "0x0";
  if (tx.type === "eip2930") return "0x1";
  if (tx.type === "eip1559") return "0x2";
  return null;
}

function hexOf(value: bigint): string {
  return `0x${value.toString(16)}`;
}

function hexDataLower(value: string): string {
  return value.toLowerCase();
}

export function capsuleInputsFromTx(tx: CliTransaction): Inputs {
  const type = txTypeOf(tx);
  if (type === null) throw new CliError(1, `Unsupported transaction type ${String(tx.type)} for a ReplayCapsule.`);
  const base: Record<string, unknown> = {
    from: tx.from.toLowerCase(),
    to: tx.to === null ? null : tx.to.toLowerCase(),
    nonce: tx.nonce,
    gas: toHexQuantity(tx.gas),
    value: toHexQuantity(tx.value),
    input: hexDataLower(tx.input),
    type,
    v: hexOf(tx.v),
    r: hexDataLower(tx.r),
    s: hexDataLower(tx.s)
  };
  if (typeof tx.chainId === "number") base["chainId"] = toHexQuantity(tx.chainId);
  const accessList = (tx.accessList ?? []).map((entry) => ({
    address: entry.address.toLowerCase(),
    storageKeys: entry.storageKeys.map((key) => hexDataLower(key))
  }));
  if (tx.type === "legacy") {
    base["gasPrice"] = toHexQuantity(tx.gasPrice ?? 0n);
  } else if (tx.type === "eip2930") {
    base["gasPrice"] = toHexQuantity(tx.gasPrice ?? 0n);
    base["accessList"] = accessList;
  } else if (tx.type === "eip1559") {
    base["maxFeePerGas"] = toHexQuantity(tx.maxFeePerGas ?? 0n);
    base["maxPriorityFeePerGas"] = toHexQuantity(tx.maxPriorityFeePerGas ?? 0n);
    base["accessList"] = accessList;
  }
  return { tx: base as unknown as TxInput };
}

/** Normalise prestateTracer output into the capsule prestate schema. */
export function capsulePrestateFromTrace(raw: Readonly<Record<string, PrestateAccount>>): CapsuleDraft["state"]["prestate"] {
  const out: Record<string, { balance?: string; nonce?: number; code?: string; storage?: Record<string, string> }> = {};
  for (const [address, account] of Object.entries(raw)) {
    const addr = address.toLowerCase();
    if (!ADDRESS_RE.test(addr)) continue;
    const entry: { balance?: string; nonce?: number; code?: string; storage?: Record<string, string> } = {};
    if (typeof account.balance === "string" && /^0x[0-9a-f]+$/i.test(account.balance)) {
      entry.balance = toHexQuantity(BigInt(account.balance));
    }
    if (typeof account.nonce === "number" && Number.isSafeInteger(account.nonce) && account.nonce >= 0) entry.nonce = account.nonce;
    if (typeof account.code === "string" && /^0x[0-9a-f]*$/i.test(account.code) && account.code.length % 2 === 0) {
      entry.code = account.code.toLowerCase();
    }
    if (account.storage !== undefined) {
      const storage: Record<string, string> = {};
      for (const [slot, value] of Object.entries(account.storage)) {
        if (!/^0x[0-9a-f]{1,64}$/i.test(slot) || !/^0x[0-9a-f]{1,64}$/i.test(value)) continue;
        storage[slot.toLowerCase()] = value.toLowerCase();
      }
      entry.storage = storage;
    }
    out[addr] = entry;
  }
  return out as CapsuleDraft["state"]["prestate"];
}

interface CreateContext {
  readonly evm: ReturnType<typeof createLiveAdapter>["evm"];
  readonly hub: { correlateEthHash(hash: string): Promise<{ found: boolean; cosmosTxHash?: string; height?: number; txIndex?: number | null }> } | null;
  readonly trace: ReturnType<typeof createLiveAdapter>["trace"];
}

function renderVerification(document: CapsuleDocument, verification: Awaited<ReturnType<typeof importCapsule>>["verification"], sizes: { compressedBytes: number; expandedBytes: number }): string[] {
  const lines: string[] = [];
  lines.push(`Capsule ${document.subject.ethTxHash}`);
  lines.push(`  format: ${document.format}`);
  lines.push(`  contentHash: ${verification.declaredHash}  (recomputed ${verification.computedHash})`);
  lines.push(`  hash valid: ${verification.hashValid ? "yes" : "NO"}`);
  lines.push(`  labels: ${verification.statusLabels.length === 0 ? "(none)" : verification.statusLabels.join(", ")}`);
  lines.push(`  signed by CHAINREPLAY: ${verification.signedByChainReplay ? "yes" : "no"}`);
  for (const signature of verification.signatures) {
    lines.push(`  signature ${signature.alg}: keyId=${signature.keyId ?? "-"} signer=${signature.signer ?? "-"} valid=${signature.valid} trusted=${signature.trusted}`);
  }
  lines.push(`  anchored (declared): ${verification.anchored ? `yes tx ${verification.anchor?.tx ?? "?"}` : "no"}`);
  lines.push(`  state: source ${document.state.source}  accounts ${Object.keys(document.state.prestate).length}`);
  lines.push(`  evidence: ${document.evidence.map((item) => `tier ${item.tier} ${item.kind}`).join(", ") || "(none)"}`);
  lines.push(`  sizes: compressed ${sizes.compressedBytes} bytes, expanded ${sizes.expandedBytes} bytes`);
  lines.push(`  verdict: ${verification.valid ? "VALID" : "INVALID"}${verification.errors.length === 0 ? "" : ` (${verification.errors.join(", ")})`}`);
  return lines;
}

function trustedKeysFrom(io: CliIO, signingKey: string | undefined): readonly string[] {
  const location = attestationKeyPath(io, signingKey);
  if (!location.exists) return [];
  try {
    const loaded = loadAttestationKey({ path: location.path });
    return [loaded.publicKeyRawBase64];
  } catch {
    throw new CliError(1, "The attestation key file is not a valid Ed25519 PEM key.");
  }
}

async function runCreate(argv: readonly string[], io: CliIO): Promise<number> {
  const parsed = parseArgs(
    argv,
    { value: ["tx", "title", "description", "tag", "abi", "out", "signing-key", "data-dir"], boolean: ["json", "recorded", "preview-only"] },
    "capsule create"
  );
  if (parsed.help) {
    io.stdout(CAPSULE_USAGE);
    return 0;
  }
  const json = parsed.booleans.has("json");
  const recorded = parsed.booleans.has("recorded");
  const previewOnly = parsed.booleans.has("preview-only");
  const hash = requireTxHash(requireOne(parsed, "tx", "capsule create"));
  const title = oneValue(parsed, "title") ?? `ReplayCapsule ${hash.slice(0, 10)}…${hash.slice(-4)}`;
  const description = oneValue(parsed, "description") ?? "ReplayCapsule created by the chainreplay CLI";
  const tags = manyValues(parsed, "tag");
  const abiPath = oneValue(parsed, "abi");
  const loadedAbi = abiPath === undefined ? undefined : loadAbiRegistry(io, abiPath);

  // 1. Tier-A read-only data (live adapter or recorded fixtures).
  let ctx: CreateContext;
  if (recorded) {
    const clients = createRecordedClients(hash, io);
    ctx = { evm: clients.evm, hub: clients.hub, trace: clients.trace };
  } else {
    const adapter = createLiveAdapter(io);
    ctx = { evm: adapter.evm, hub: adapter.hubRest, trace: adapter.trace };
  }

  let tx: CliTransaction | null;
  try {
    tx = (await ctx.evm.getTransaction(hash)) as unknown as CliTransaction | null;
  } catch (error) {
    throw new CliError(1, `Could not read transaction ${hash}: ${error instanceof Error ? error.message.slice(0, 200) : "RPC error"}`);
  }
  if (tx === null) throw new CliError(1, `Transaction ${hash} was not found on ME testnet.`);
  let receipt;
  try {
    receipt = await ctx.evm.getTransactionReceipt(hash);
  } catch (error) {
    throw new CliError(1, `Could not read receipt: ${error instanceof Error ? error.message.slice(0, 200) : "RPC error"}`);
  }
  if (receipt === null) throw new CliError(1, "The node returned no receipt; cannot build a capsule without tier-A receipt evidence.");
  if (tx.blockNumber === null || tx.blockHash === null) throw new CliError(1, "Transaction is not mined (no block); cannot build a capsule.");
  const blockNumber = Number(tx.blockNumber);
  let block;
  try {
    block = await ctx.evm.getBlockByNumber(blockNumber);
  } catch (error) {
    throw new CliError(1, `Could not read block ${blockNumber}: ${error instanceof Error ? error.message.slice(0, 200) : "RPC error"}`);
  }
  if (block === null || block.baseFeePerGas === null) throw new CliError(1, `Block ${blockNumber} was not found or has no base fee.`);

  // 2. Tier-B prestateTracer (read-only).
  const traceResult = await ctx.trace.traceTransaction(hash, { tracer: "prestateTracer" });
  if (!traceResult.ok) {
    throw new CliError(
      1,
      `prestateTracer is unavailable (${traceResult.error.kind}): ${traceResult.error.message.slice(0, 200)}. A capsule needs the prestate map for offline replay.`
    );
  }
  const prestateRaw = traceResult.data as Readonly<Record<string, PrestateAccount>>;
  if (prestateRaw === null || typeof prestateRaw !== "object" || Array.isArray(prestateRaw)) {
    throw new CliError(1, "prestateTracer returned an unexpected shape; refusing to build a capsule.");
  }
  const prestate = capsulePrestateFromTrace(prestateRaw);
  if (Object.keys(prestate).length === 0) throw new CliError(1, "prestateTracer returned no accounts; refusing to build a capsule.");

  // 3. Cosmos correlation (optional, best effort).
  let cosmosTxHash: string | undefined;
  if (ctx.hub !== null) {
    try {
      const correlation = await ctx.hub.correlateEthHash(hash);
      if (correlation.found && typeof correlation.cosmosTxHash === "string" && /^[0-9A-F]{64}$/.test(correlation.cosmosTxHash)) {
        cosmosTxHash = correlation.cosmosTxHash;
      }
    } catch {
      cosmosTxHash = undefined;
    }
  }

  const inputs = capsuleInputsFromTx(tx);
  const recordedFlag = recorded || traceResult.recorded;
  const evidence: EvidenceItem[] = [
    {
      tier: "A",
      kind: "receipt",
      source: describeSource(ctx.evm.source()),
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
      collectedAt: new Date().toISOString(),
      recorded: recordedFlag,
      label: recordedFlag ? "RECORDED" : "LIVE"
    },
    {
      tier: "A",
      kind: "transaction",
      source: describeSource(ctx.evm.source()),
      data: {
        from: tx.from.toLowerCase(),
        to: tx.to === null ? null : tx.to.toLowerCase(),
        nonce: tx.nonce,
        gas: tx.gas.toString(),
        value: tx.value.toString(),
        type: tx.type ?? "unknown",
        blockNumber,
        transactionIndex: tx.transactionIndex ?? null
      },
      blockRef: tx.blockHash.toLowerCase(),
      collectedAt: new Date().toISOString(),
      recorded: recordedFlag,
      label: recordedFlag ? "RECORDED" : "LIVE"
    },
    {
      tier: "B",
      kind: "prestateTracer",
      source: describeSource(traceResult.source),
      data: {
        accounts: Object.keys(prestate).length,
        slots: Object.values(prestate).reduce((sum, account) => sum + Object.keys((account as { storage?: Record<string, string> }).storage ?? {}).length, 0)
      },
      blockRef: tx.blockHash.toLowerCase(),
      collectedAt: new Date().toISOString(),
      recorded: traceResult.recorded,
      label: traceResult.recorded ? "RECORDED" : "LIVE"
    }
  ];

  const draft: CapsuleDraft = {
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
        baseFee: toHexQuantity(block.baseFeePerGas),
        coinbase: block.miner.toLowerCase(),
        gasLimit: toHexQuantity(block.gasLimit)
      },
      tools: { anvil: "anvil/v1.7.1", chainreplay: CLI_VERSION }
    },
    inputs,
    state: { prestate, source: "B:prestateTracer" },
    evidence,
    artifacts: { abis: loadedAbi === undefined ? {} : { [tx.to?.toLowerCase() ?? "0x" + "00".repeat(20)]: [] }, sources: null },
    notes: { title, description, tags: tags.length === 0 ? ["cli"] : [...tags] }
  };

  // 4. Redaction preview before hashing/export (T7).
  const preview = previewExport(draft);
  if (json && previewOnly) {
    printJson(io, { ok: true, previewOnly: true, blocked: preview.blocked, redactions: preview.redactions, findings: preview.findings, body: preview.body });
    return preview.blocked ? 1 : 0;
  }
  if (preview.blocked) {
    const reasons = preview.findings.map((finding) => `${finding.path} (${finding.reason})`).join("; ");
    if (json) printJson(io, { ok: false, blocked: true, redactions: preview.redactions, findings: preview.findings });
    io.stderr(`error: capsule export blocked: ${preview.findings.length} high-confidence secret(s) detected: ${reasons}`);
    return 1;
  }
  if (previewOnly) {
    io.stdout(`Preview: no secrets detected. Redactions: ${preview.redactions.length === 0 ? "(none)" : preview.redactions.map((r) => `${r.path}:${r.reason}`).join(", ")}`);
    return 0;
  }

  // 5. Sign with the Ed25519 attestation key when present (never a wallet key).
  const keyLocation = attestationKeyPath(io, oneValue(parsed, "signing-key"));
  let signer: { privateKey: import("node:crypto").KeyObject } | undefined;
  let signed = false;
  if (keyLocation.exists) {
    let loaded;
    try {
      loaded = loadAttestationKey({ path: keyLocation.path });
    } catch (error) {
      throw new CliError(1, error instanceof Error ? error.message : "Could not load the attestation key.");
    }
    signer = { privateKey: loaded.privateKey };
    signed = true;
  }

  let created;
  try {
    created = createCapsule(draft, { ...(signer === undefined ? {} : { signer }) });
  } catch (error) {
    if (error instanceof CapsuleError) {
      if (error.code === "REDACTION_BLOCK") {
        io.stderr(`error: capsule export blocked: ${error.message}`);
        return 1;
      }
      throw new CliError(1, `Capsule creation failed: ${error.message}`, error.code);
    }
    throw error;
  }
  const document = created.document;
  let bytes: Buffer;
  try {
    bytes = await exportCapsule(document);
  } catch (error) {
    if (error instanceof CapsuleError) throw new CliError(1, `Capsule export failed: ${error.message}`, error.code);
    throw error;
  }

  // 6. Write output: --out file, or content-addressed data/capsules store.
  const outPath = oneValue(parsed, "out");
  let writtenPath: string;
  if (outPath !== undefined) {
    const full = resolve(io.cwd, outPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, bytes);
    writtenPath = full;
  } else {
    const dataDir = resolve(io.cwd, oneValue(parsed, "data-dir") ?? "data");
    const stored = storeCapsuleDocument(document, bytes, { dataDir });
    writtenPath = stored.filePath;
  }

  if (json) {
    printJson(io, {
      ok: true,
      contentHash: document.integrity.contentHash,
      signed,
      signatures: document.integrity.signatures.map((entry) => ({ alg: entry.alg, keyId: entry.alg === "ed25519" ? entry.keyId : undefined, signer: entry.alg === "eip191" ? entry.signer : undefined })),
      redactions: created.redactions,
      file: writtenPath,
      bytes: bytes.length,
      txHash: hash
    });
  } else {
    io.stdout(`Capsule created for ${hash}`);
    io.stdout(`  contentHash: ${document.integrity.contentHash}`);
    io.stdout(`  signed: ${signed ? `yes (Ed25519 ${document.integrity.signatures[0]?.alg === "ed25519" ? document.integrity.signatures[0].keyId : ""})` : "no (no attestation key found)"}`);
    io.stdout(`  redactions: ${created.redactions.length === 0 ? "(none)" : created.redactions.map((r) => `${r.path} (${r.reason})`).join(", ")}`);
    io.stdout(`  file: ${writtenPath} (${bytes.length} bytes)`);
  }
  return 0;
}

async function runVerify(argv: readonly string[], io: CliIO): Promise<number> {
  const parsed = parseArgs(argv, { value: ["signing-key", "trusted-key"], boolean: ["json"] }, "capsule verify");
  if (parsed.help) {
    io.stdout(CAPSULE_USAGE);
    return 0;
  }
  const json = parsed.booleans.has("json");
  if (parsed.positionals.length !== 1) throw new CliError(2, "capsule verify requires exactly one capsule file. Run 'chainreplay capsule --help'.");
  const file = parsed.positionals[0] as string;
  const bytes = readFileCapped(io, file, MAX_CAPSULE_FILE_BYTES, "Capsule file");
  const trustedKeys: string[] = [];
  const keyOpt = oneValue(parsed, "trusted-key");
  if (keyOpt !== undefined) {
    const keyPath = resolve(io.cwd, keyOpt);
    if (!existsSync(keyPath)) throw new CliError(1, `Trusted key file not found: ${keyOpt}`);
    try {
      const loaded = loadAttestationKey({ path: keyPath });
      trustedKeys.push(loaded.publicKeyRawBase64);
    } catch (error) {
      throw new CliError(1, error instanceof Error ? error.message : "Could not load the trusted key.");
    }
  }
  try {
    trustedKeys.push(...trustedKeysFrom(io, oneValue(parsed, "signing-key")));
  } catch {
    // A malformed local key should not mask capsule verification; ignore it.
  }
  try {
    const imported = await importCapsule(bytes, trustedKeys.length === 0 ? {} : { trustedAttestationKeys: trustedKeys });
    if (json) {
      printJson(io, { ok: true, document: imported.document, verification: imported.verification, compressedBytes: imported.compressedBytes, expandedBytes: imported.expandedBytes });
    } else {
      for (const line of renderVerification(imported.document, imported.verification, imported)) io.stdout(line);
    }
    return 0;
  } catch (error) {
    if (error instanceof CapsuleError) {
      if (json) printJson(io, { ok: false, error: { code: error.code, message: error.message } });
      else io.stderr(`error: capsule verification failed (${error.code}): ${error.message}`);
      return 1;
    }
    throw error;
  }
}

async function runReplayCapsule(argv: readonly string[], io: CliIO): Promise<number> {
  const parsed = parseArgs(argv, { value: ["signing-key", "trusted-key", "timeout-ms", "anvil-bin"], boolean: ["json"] }, "capsule replay");
  if (parsed.help) {
    io.stdout(CAPSULE_USAGE);
    return 0;
  }
  const json = parsed.booleans.has("json");
  if (parsed.positionals.length !== 1) throw new CliError(2, "capsule replay requires exactly one capsule file. Run 'chainreplay capsule --help'.");
  const file = parsed.positionals[0] as string;
  const bytes = readFileCapped(io, file, MAX_CAPSULE_FILE_BYTES, "Capsule file");
  const trustedKeys = trustedKeysFrom(io, oneValue(parsed, "signing-key"));
  let imported;
  try {
    imported = await importCapsule(bytes, trustedKeys.length === 0 ? {} : { trustedAttestationKeys: trustedKeys });
  } catch (error) {
    if (error instanceof CapsuleError) {
      if (json) printJson(io, { ok: false, error: { code: error.code, message: error.message } });
      else io.stderr(`error: capsule verification failed before replay (${error.code}): ${error.message}`);
      return 1;
    }
    throw error;
  }
  const timeoutRaw = oneValue(parsed, "timeout-ms");
  let timeoutMs: number | undefined;
  if (timeoutRaw !== undefined) {
    const value = Number(timeoutRaw);
    if (!Number.isSafeInteger(value) || value < 1_000 || value > 600_000) throw new CliError(2, "--timeout-ms must be an integer between 1000 and 600000.");
    timeoutMs = value;
  }
  const anvilBin = oneValue(parsed, "anvil-bin");
  const result = await replayCapsuleDocument(imported.document, {
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(anvilBin === undefined ? {} : { anvilBin })
  });
  if (json) {
    printJson(io, { ok: true, verification: imported.verification, result });
  } else {
    io.stdout(`Capsule verified (${imported.verification.statusLabels.join(", ") || "unsigned"})`);
    io.stdout(`Tier ${result.tier} | offline-capsule | ${result.comparison} | tx ${result.txHash}`);
    io.stdout(`  stateSource: ${result.stateSource} (${result.prestate.accounts} accounts, ${result.prestate.slots} slots)`);
    io.stdout(
      `  local: ${result.localReceipt === null ? "no receipt" : `${result.localReceipt.status.toUpperCase()} gasUsed ${result.localReceipt.gasUsed.toString()} logs ${result.localReceipt.logs.length}`}`
    );
    if (result.anvil !== null) io.stdout(`  anvil: ${result.anvil.version ?? "unknown"} on ${result.anvil.host}:${result.anvil.port} (forkUrl ${String(result.anvil.nodeForkUrl)})`);
    for (const reason of result.reasons) io.stdout(`  reason [${reason.kind}] ${reason.code}: ${reason.message}`);
    if (result.nonceAdjusted) io.stdout("  note: prestate sender nonce adjusted to the transaction nonce (recorded divergence source)");
  }
  return result.comparison === "NOT_COMPARABLE" ? 1 : 0;
}

export async function runCapsuleCommand(argv: readonly string[], io: CliIO): Promise<number> {
  const sub = argv[0];
  if (sub === undefined || sub === "--help" || sub === "-h") {
    io.stdout(CAPSULE_USAGE);
    return sub === undefined ? 2 : 0;
  }
  const rest = argv.slice(1);
  if (rest.includes("--help") || rest.includes("-h")) {
    io.stdout(CAPSULE_USAGE);
    return 0;
  }
  if (sub === "create") return runCreate(rest, io);
  if (sub === "verify") return runVerify(rest, io);
  if (sub === "replay") return runReplayCapsule(rest, io);
  throw new CliError(2, `Unknown capsule subcommand '${sub}'. Use create, verify or replay.`);
}
