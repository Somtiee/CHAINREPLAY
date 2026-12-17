/**
 * ME EVM compatibility check (PUSH0 / post-London opcodes / evmVersion).
 *
 * ME testnet (Ethermint 0.22.0 on go-ethereum 1.10.26, chain 400) is
 * London-level and rejects PUSH0 (EIP-3855). The decoder skips PUSH1..PUSH32
 * immediate data, so 0x5f bytes inside push data are never reported as PUSH0.
 * Ported from scripts/verify-no-push0.mjs with the same semantics.
 */

import type { BytecodeFinding, EvmVersionCheck, SeveritySetting } from "./types.js";

const PUSH0 = 0x5f;
const PUSH1 = 0x60;
const PUSH32 = 0x7f;

/** Opcodes introduced after London; all invalid on ME (go-ethereum 1.10.26). */
export const POST_LONDON_OPCODES: Readonly<Record<number, { readonly name: string; readonly eip: string }>> = {
  0x49: { name: "BLOBHASH", eip: "EIP-4844 (Cancun)" },
  0x4a: { name: "BLOBBASEFEE", eip: "EIP-7516 (Cancun)" },
  0x5c: { name: "TLOAD", eip: "EIP-1153 (Cancun)" },
  0x5d: { name: "TSTORE", eip: "EIP-1153 (Cancun)" },
  0x5e: { name: "MCOPY", eip: "EIP-5656 (Cancun)" }
};

const EVM_VERSION_ORDER = [
  "homestead",
  "tangerinewhistle",
  "spuriousdragon",
  "byzantium",
  "constantinople",
  "petersburg",
  "istanbul",
  "berlin",
  "london",
  "paris",
  "shanghai",
  "cancun",
  "prague",
  "osaka"
] as const;

export interface DecodeResult {
  readonly findings: readonly BytecodeFinding[];
  readonly decodedInstructions: number;
  readonly bytes: number;
  readonly push0Offsets: readonly number[];
  readonly postLondon: readonly { readonly offset: number; readonly opcode: number; readonly name: string; readonly eip: string }[];
  readonly truncatedPush: number | null;
}

export interface DecodeOptions {
  readonly stream: "deployedBytecode" | "bytecode";
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) throw new Error("odd-length hex");
  if (!/^[0-9a-fA-F]*$/.test(clean)) throw new Error("non-hex characters in bytecode");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Opcode-aware disassembly: PUSH1..PUSH32 consume their immediate bytes. */
export function decodeBytecode(bytecodeHex: string, options: DecodeOptions = { stream: "deployedBytecode" }): DecodeResult {
  const bytes = hexToBytes(bytecodeHex);
  const findings: BytecodeFinding[] = [];
  const push0Offsets: number[] = [];
  const postLondon: { offset: number; opcode: number; name: string; eip: string }[] = [];
  let truncatedPush: number | null = null;
  let i = 0;
  let decoded = 0;
  while (i < bytes.length) {
    const op = bytes[i] as number;
    decoded += 1;
    if (op === PUSH0) {
      push0Offsets.push(i);
      findings.push({
        code: "PUSH0",
        stream: options.stream,
        opcode: "0x5f",
        name: "PUSH0",
        offset: i,
        eip: "EIP-3855 (Shanghai)",
        message: `Executable PUSH0 at ${options.stream} byte offset ${i}; ME rejects PUSH0`
      });
      i += 1;
    } else if (op >= PUSH1 && op <= PUSH32) {
      const n = op - PUSH1 + 1;
      if (i + 1 + n > bytes.length) {
        truncatedPush = i;
        findings.push({
          code: "TRUNCATED_PUSH",
          stream: options.stream,
          opcode: `0x${op.toString(16)}`,
          name: `PUSH${n}`,
          offset: i,
          message: `Truncated PUSH${n} immediate at ${options.stream} byte offset ${i}`
        });
        i = bytes.length;
      } else {
        i += 1 + n;
      }
    } else {
      const post = POST_LONDON_OPCODES[op];
      if (post !== undefined) {
        postLondon.push({ offset: i, opcode: op, name: post.name, eip: post.eip });
        findings.push({
          code: "POST_LONDON_OPCODE",
          stream: options.stream,
          opcode: `0x${op.toString(16)}`,
          name: post.name,
          offset: i,
          eip: post.eip,
          message: `Post-London opcode ${post.name} (0x${op.toString(16)}, ${post.eip}) at ${options.stream} byte offset ${i}; ME is London-level`
        });
      }
      i += 1;
    }
  }
  return { findings, decodedInstructions: decoded, bytes: bytes.length, push0Offsets, postLondon, truncatedPush };
}

/** Check a metadata evmVersion string against ME (paris or lower is compatible). */
export function checkEvmVersion(evmVersion: string | undefined): EvmVersionCheck {
  if (evmVersion === undefined || evmVersion.trim() === "") {
    return {
      value: null,
      status: "unknown",
      message: "No metadata.settings.evmVersion in the artifact; relying on the opcode scan"
    };
  }
  const normalized = evmVersion.trim().toLowerCase();
  const index = EVM_VERSION_ORDER.indexOf(normalized as (typeof EVM_VERSION_ORDER)[number]);
  if (index < 0) {
    return { value: evmVersion, status: "unknown", message: `Unrecognised evmVersion "${evmVersion}"; relying on the opcode scan` };
  }
  if (index <= EVM_VERSION_ORDER.indexOf("paris")) {
    return { value: evmVersion, status: "compatible", message: `evmVersion ${evmVersion} is paris or lower (ME-compatible)` };
  }
  return {
    value: evmVersion,
    status: "incompatible",
    message: `evmVersion ${evmVersion} targets a post-Paris EVM; ME rejects PUSH0 and post-London opcodes`
  };
}

export interface CompatibilityCheckResult {
  readonly compatible: boolean;
  readonly status: "PASS" | "FAIL" | "WARN";
  readonly findings: readonly BytecodeFinding[];
  readonly findingsByStream: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly evmVersion: EvmVersionCheck;
  readonly decodedInstructions: Readonly<Record<string, number>>;
  readonly bytes: Readonly<Record<string, number>>;
  readonly messages: readonly string[];
}

export interface CompatibilityInput {
  readonly deployedBytecode: string;
  readonly bytecode?: string;
  readonly evmVersion?: string;
}

export interface CompatibilityPolicySlice {
  readonly compatibility: "FAIL" | "WARN";
}

/**
 * Run the ME compatibility check over the candidate's runtime and (when
 * present) creation bytecode plus the metadata evmVersion.
 */
export function checkMeCompatibility(candidate: CompatibilityInput, policy: CompatibilityPolicySlice = { compatibility: "FAIL" }): CompatibilityCheckResult {
  const deployed = decodeBytecode(candidate.deployedBytecode, { stream: "deployedBytecode" });
  const creation = candidate.bytecode === undefined ? null : decodeBytecode(candidate.bytecode, { stream: "bytecode" });
  const findings: BytecodeFinding[] = [...deployed.findings, ...(creation?.findings ?? [])];
  const evmVersion = checkEvmVersion(candidate.evmVersion);
  const messages: string[] = [];
  if (findings.length > 0) {
    const byCode = new Map<string, number>();
    for (const finding of findings) byCode.set(finding.code, (byCode.get(finding.code) ?? 0) + 1);
    const summary = [...byCode.entries()].map(([code, count]) => `${code}=${count}`).join(", ");
    messages.push(`Incompatible bytecode findings: ${summary}`);
  }
  if (evmVersion.status === "incompatible") messages.push(evmVersion.message);
  if (evmVersion.status === "unknown") messages.push(evmVersion.message);
  const incompatible = findings.length > 0 || evmVersion.status === "incompatible";
  const status: "PASS" | "FAIL" | "WARN" = !incompatible ? "PASS" : (policy.compatibility satisfies SeveritySetting) === "FAIL" ? "FAIL" : "WARN";
  return {
    compatible: !incompatible,
    status,
    findings,
    findingsByStream: {
      deployedBytecode: { bytes: deployed.bytes, decodedInstructions: deployed.decodedInstructions, push0: deployed.push0Offsets, postLondon: deployed.postLondon, truncatedPush: deployed.truncatedPush },
      ...(creation === null
        ? {}
        : { bytecode: { bytes: creation.bytes, decodedInstructions: creation.decodedInstructions, push0: creation.push0Offsets, postLondon: creation.postLondon, truncatedPush: creation.truncatedPush } })
    },
    evmVersion,
    decodedInstructions: {
      deployedBytecode: deployed.decodedInstructions,
      ...(creation === null ? {} : { bytecode: creation.decodedInstructions })
    },
    bytes: {
      deployedBytecode: deployed.bytes,
      ...(creation === null ? {} : { bytecode: creation.bytes })
    },
    messages
  };
}
