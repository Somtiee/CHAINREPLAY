/**
 * Untrusted artifact parsing and validation (THREAT_MODEL T2).
 *
 * Accepts a Foundry or Hardhat artifact JSON object or JSON text:
 *   - strict size cap: 1 MB per artifact document
 *   - ABI: strict zod schema, 2,000 entries max, 1,024 parameters per entry
 *   - deployedBytecode: 0x-prefixed hex, 48 KB max (creation bytecode same cap)
 *   - prototype-pollution keys rejected; unknown top-level fields ignored
 *     (Foundry/Hardhat artifacts carry many extra compiler fields)
 *   - metadata is read only when present: `metadata.settings.evmVersion`,
 *     or `rawMetadata`/`metadata` as a JSON string. Never invented.
 *
 * `codeHash` = keccak256 of the runtime (deployed) bytecode bytes, as 0x-prefixed
 * 32-byte hex — the same convention as docs/RUN_RECORDS.md and ReleaseAttestor.sol.
 */

import { createHash } from "node:crypto";
import { keccak256, type Abi } from "viem";
import { validateAbi, MAX_BYTECODE_BYTES, MAX_ABI_DOCUMENT_BYTES } from "../decoder/abi-registry.js";
import { ReleaseGuardError } from "./errors.js";
import type { CandidateArtifact } from "./types.js";
import { creationOnlyArtifact, constructorSignature, type CreationOnlyArtifact } from "./creation.js";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_BYTECODE_CHARS = 2 + MAX_BYTECODE_BYTES * 2;
const HEX_RE = /^0x[0-9a-fA-F]*$/;
const MAX_DEPTH = 64;
const MAX_NODES = 100_000;

export interface ParsedArtifact extends CandidateArtifact {
  readonly abi: readonly unknown[];
}

function fail(message: string, details?: Readonly<Record<string, unknown>>): never {
  throw new ReleaseGuardError("INVALID_ARTIFACT", message, details);
}

function assertSafeStructure(value: unknown): void {
  let nodes = 0;
  const stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) break;
    const { value: item, depth } = current;
    nodes += 1;
    if (nodes > MAX_NODES) fail("Artifact JSON has too many nodes");
    if (depth > MAX_DEPTH) fail("Artifact JSON is nested too deeply");
    if (Array.isArray(item)) {
      for (const child of item) stack.push({ value: child, depth: depth + 1 });
    } else if (item !== null && typeof item === "object") {
      for (const key of Object.keys(item as Record<string, unknown>)) {
        if (FORBIDDEN_KEYS.has(key)) fail("Artifact JSON contains a forbidden prototype key");
        stack.push({ value: (item as Record<string, unknown>)[key], depth: depth + 1 });
      }
    }
  }
}

function parseDocument(input: unknown): Record<string, unknown> {
  let value: unknown = input;
  if (typeof input === "string") {
    if (Buffer.byteLength(input, "utf8") > MAX_ABI_DOCUMENT_BYTES) {
      fail(`Artifact document exceeds ${MAX_ABI_DOCUMENT_BYTES} bytes`);
    }
    try {
      value = JSON.parse(input) as unknown;
    } catch {
      fail("Artifact is not valid JSON");
    }
  } else if (input !== null && typeof input === "object") {
    let size: number;
    try {
      size = Buffer.byteLength(JSON.stringify(input), "utf8");
    } catch {
      fail("Artifact is not JSON-serialisable");
    }
    if (size > MAX_ABI_DOCUMENT_BYTES) fail(`Artifact document exceeds ${MAX_ABI_DOCUMENT_BYTES} bytes`);
  }
  assertSafeStructure(value);
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    fail("Artifact must be a JSON object");
  }
  return value as Record<string, unknown>;
}

function parseHexBytecode(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  let hex: unknown = value;
  if (typeof value === "object" && !Array.isArray(value)) {
    hex = (value as Record<string, unknown>)["object"];
  }
  if (typeof hex !== "string") fail(`${field} must be a 0x-prefixed hex string or {object}`);
  if (hex.length > MAX_BYTECODE_CHARS) fail(`${field} exceeds the ${MAX_BYTECODE_BYTES} byte bytecode cap`);
  if (!HEX_RE.test(hex) || hex.length % 2 !== 0) fail(`${field} must be 0x-prefixed even-length hex`);
  const normalized = hex.toLowerCase();
  return normalized;
}

function parseMetadataEvmVersion(record: Record<string, unknown>): { evmVersion?: string; compilerVersion?: string } {
  const out: { evmVersion?: string; compilerVersion?: string } = {};
  const readMeta = (meta: unknown): void => {
    let parsed: unknown = meta;
    if (typeof meta === "string") {
      if (meta.length > MAX_ABI_DOCUMENT_BYTES) return;
      try {
        parsed = JSON.parse(meta) as unknown;
      } catch {
        return;
      }
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return;
    const metaRecord = parsed as Record<string, unknown>;
    const settings = metaRecord["settings"];
    if (settings !== null && typeof settings === "object" && !Array.isArray(settings)) {
      const evm = (settings as Record<string, unknown>)["evmVersion"];
      if (typeof evm === "string" && /^[A-Za-z0-9]{1,32}$/.test(evm)) out.evmVersion = evm;
    }
    const compiler = metaRecord["compiler"];
    if (compiler !== null && typeof compiler === "object" && !Array.isArray(compiler)) {
      const version = (compiler as Record<string, unknown>)["version"];
      if (typeof version === "string" && /^[0-9A-Za-z.+\-]{1,64}$/.test(version)) out.compilerVersion = version;
    }
  };
  readMeta(record["metadata"]);
  if (out.evmVersion === undefined && out.compilerVersion === undefined) readMeta(record["rawMetadata"]);
  // Some formats (e.g. the ME SDK examples) put these at the top level. Read only when present.
  const topEvm = record["evmVersion"];
  if (out.evmVersion === undefined && typeof topEvm === "string" && /^[A-Za-z0-9]{1,32}$/.test(topEvm)) out.evmVersion = topEvm;
  const topCompiler = record["compilerVersion"];
  if (out.compilerVersion === undefined && typeof topCompiler === "string" && /^[0-9A-Za-z.+\-]{1,64}$/.test(topCompiler)) {
    out.compilerVersion = topCompiler;
  }
  return out;
}

/**
 * Parse and validate an untrusted artifact object or JSON text. Requires
 * runtime bytecode; for artifacts that may carry only creation bytecode use
 * {@link parseArtifactSource}.
 */
export function parseArtifact(input: unknown, nameHint?: string): ParsedArtifact {
  const parsed = parseArtifactSource(input, nameHint);
  if ("kind" in parsed) {
    fail(
      `Artifact has creation bytecode but no deployedBytecode. ReleaseGuard can derive the runtime code by running the constructor ` +
        `${constructorSignature(parsed.constructorInputs)} on local Anvil: pass the constructor arguments (CLI --candidate-args / --baseline-args), ` +
        `or supply deployedBytecode, or compare against a deployed address.`
    );
  }
  return parsed;
}

/** Parse an artifact that has runtime bytecode, or only creation bytecode. */
export function parseArtifactSource(input: unknown, nameHint?: string): ParsedArtifact | CreationOnlyArtifact {
  const record = parseDocument(input);
  if (!Object.prototype.hasOwnProperty.call(record, "abi")) fail("Artifact is missing the abi field");
  let abi: Abi;
  try {
    abi = validateAbi(record["abi"]);
  } catch (error) {
    throw new ReleaseGuardError("INVALID_ARTIFACT", `Artifact ABI is invalid: ${error instanceof Error ? error.message.slice(0, 200) : "schema error"}`);
  }
  const deployedRaw = parseHexBytecode(record["deployedBytecode"], "deployedBytecode");
  const creation = parseHexBytecode(record["bytecode"], "bytecode");
  const meta = parseMetadataEvmVersion(record);
  const nameFromRecord = typeof record["contractName"] === "string"
    ? record["contractName"]
    : typeof record["name"] === "string"
      ? record["name"]
      : undefined;
  const targetFromMetadata = (() => {
    const meta = record["metadata"];
    let parsed: unknown = meta;
    if (typeof meta === "string") {
      try {
        parsed = JSON.parse(meta) as unknown;
      } catch {
        return undefined;
      }
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const settings = (parsed as Record<string, unknown>)["settings"];
    if (settings === null || typeof settings !== "object" || Array.isArray(settings)) return undefined;
    const target = (settings as Record<string, unknown>)["compilationTarget"];
    if (target === null || typeof target !== "object" || Array.isArray(target)) return undefined;
    const values = Object.values(target as Record<string, unknown>);
    return values.length === 1 && typeof values[0] === "string" ? values[0] : undefined;
  })();
  const safeName = nameHint ?? nameFromRecord ?? targetFromMetadata ?? "artifact";
  const name = /^[A-Za-z0-9_.\- ]{1,128}$/.test(safeName) ? safeName : "artifact";
  if (deployedRaw === undefined || deployedRaw.length <= 2) {
    if (creation === undefined || creation.length <= 2) fail("Artifact is missing deployedBytecode (and has no creation bytecode)");
    return creationOnlyArtifact({
      name,
      abi: abi as unknown as readonly unknown[],
      bytecode: creation,
      ...(meta.evmVersion === undefined ? {} : { evmVersion: meta.evmVersion }),
      ...(meta.compilerVersion === undefined ? {} : { compilerVersion: meta.compilerVersion })
    });
  }
  const deployed = deployedRaw;
  const deployedBytes = Buffer.from(deployed.slice(2), "hex");
  const codeHash = keccak256(deployed as `0x${string}`);
  return {
    name,
    abi: abi as unknown as readonly unknown[],
    deployedBytecode: deployed,
    ...(creation === undefined ? {} : { bytecode: creation }),
    ...(meta.evmVersion === undefined ? {} : { evmVersion: meta.evmVersion }),
    ...(meta.compilerVersion === undefined ? {} : { compilerVersion: meta.compilerVersion }),
    codeHash,
    deployedBytecodeSha256: createHash("sha256").update(deployedBytes).digest("hex"),
    deployedBytecodeBytes: deployedBytes.length
  };
}

/** Validate a runtime bytecode hex string supplied directly (e.g. address baseline). */
export function validateRuntimeBytecode(hex: string, field = "code"): string {
  if (typeof hex !== "string") fail(`${field} must be 0x-prefixed hex`);
  if (hex.length > MAX_BYTECODE_CHARS) fail(`${field} exceeds the ${MAX_BYTECODE_BYTES} byte bytecode cap`);
  if (!HEX_RE.test(hex) || hex.length % 2 !== 0) fail(`${field} must be 0x-prefixed even-length hex`);
  return hex.toLowerCase();
}
