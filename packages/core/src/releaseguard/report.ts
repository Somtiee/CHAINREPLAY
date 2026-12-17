/**
 * ReleaseGuard signed report.
 *
 * Determinism: the report is hashed as
 *   reportHash = "sha256:" + hex(SHA-256(UTF-8(JCS(report without "integrity"))))
 * using the Task 07 RFC 8785 canonicaliser. `generatedAt` is injectable so a
 * run can be reproduced byte-for-byte; when omitted the current time is used.
 *
 * Signature: Ed25519 over the ASCII bytes of the reportHash string, with the
 * same key format and keyId as ReplayCapsule (`signContentHashEd25519`). The
 * key is the server attestation key (`.secrets/capsule-ed25519.pem` or
 * CAPSULE_SIGNING_KEY_PATH), never a wallet key.
 *
 * Export: one gzip-compressed canonical JSON document (`.rguard.json.gz`),
 * same deterministic gzip settings and import limits as capsules (20 MB
 * compressed, 100 MB expanded, 1:20 ratio).
 *
 * On-chain: `buildAttestCalldata(result, releaseId)` returns
 * `{ to: registry, data, value: "0" }` for
 * `ReleaseAttestor.attest(bytes32 codeHash, bytes32 reportHash, uint8 verdict, bytes32 releaseId)`
 * using viem encoding only. Nothing is signed or broadcast here.
 */

import { gunzipSync, gzipSync } from "node:zlib";
import { encodeFunctionData, parseAbi, type Hex } from "viem";
import { canonicalize, JcsError } from "../capsule/jcs.js";
import { sha256Text, isValidContentHash } from "../capsule/hash.js";
import { signContentHashEd25519, verifyEd25519Signature, type Ed25519SignerInput } from "../capsule/signatures.js";
import { MAX_COMPRESSED_BYTES, MAX_DECOMPRESSION_RATIO, MAX_EXPANDED_BYTES, type Ed25519Signature } from "../capsule/schema.js";
import { ReleaseGuardError } from "./errors.js";
import { VERDICT_BY_CODE, VERDICT_CODES, type ReleaseGuardReport, type Verdict } from "./types.js";

export const REPORT_FORMAT = "chainreplay.releaseguard/v1" as const;
export const REPORT_FILE_SUFFIX = ".rguard.json.gz" as const;
export const RELEASE_ATTESTOR_ABI = parseAbi([
  "function attest(bytes32 codeHash, bytes32 reportHash, uint8 verdict, bytes32 releaseId)"
]);
export const RELEASE_ATTESTOR_CONTRACT = "0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa" as const; // chain 400, docs/RUN_RECORDS.md
export const RELEASE_ATTESTOR_SELECTOR = "0xd039fa03" as const; // keccak256("attest(bytes32,bytes32,uint8,bytes32)")[0:4]

type UnsignedReport = Omit<ReleaseGuardReport, "integrity">;

function stripIntegrity(report: ReleaseGuardReport): UnsignedReport {
  const { integrity: _integrity, ...rest } = report;
  return rest;
}

/** Canonical JCS string of the report body (everything except `integrity`). */
export function canonicalReportBody(report: ReleaseGuardReport | UnsignedReport): string {
  try {
    return canonicalize("integrity" in report ? stripIntegrity(report as ReleaseGuardReport) : report);
  } catch (error) {
    if (error instanceof JcsError) throw new ReleaseGuardError("REPORT_INVALID", `Report cannot be canonicalized: ${error.reason}`);
    throw error;
  }
}

/** reportHash = sha256:<hex> over the JCS canonical report body. */
export function computeReportHash(report: ReleaseGuardReport | UnsignedReport): string {
  return sha256Text(canonicalReportBody(report));
}

/** Canonical JCS string of the full report including integrity. */
export function canonicalReportDocument(report: ReleaseGuardReport): string {
  try {
    return canonicalize(report);
  } catch (error) {
    if (error instanceof JcsError) throw new ReleaseGuardError("REPORT_INVALID", `Report cannot be canonicalized: ${error.reason}`);
    throw error;
  }
}

export interface SignReportOptions {
  readonly signer?: Ed25519SignerInput;
  readonly signedAt?: string;
}

/**
 * Recompute the report hash and attach an Ed25519 signature. With no signer
 * the report is returned with an empty signature list.
 */
export function signReport(report: ReleaseGuardReport | UnsignedReport, options: SignReportOptions = {}): ReleaseGuardReport {
  const body = stripIntegrity(report as ReleaseGuardReport);
  const reportHash = computeReportHash(body);
  const signatures: Ed25519Signature[] =
    options.signer === undefined ? [] : [signContentHashEd25519(reportHash, options.signer, options.signedAt === undefined ? {} : { signedAt: options.signedAt })];
  return { ...body, integrity: { reportHash, signatures } };
}

export interface VerifyReportOptions {
  /** Trusted attestation public keys (raw 32 bytes, base64, hex, PEM or KeyObject). */
  readonly trustedAttestationKeys?: readonly (import("node:crypto").KeyObject | Uint8Array | Buffer | string)[];
  readonly trustedKeyIds?: readonly string[];
}

export interface ReportVerification {
  readonly hashValid: boolean;
  readonly declaredHash: string;
  readonly computedHash: string;
  readonly valid: boolean;
  readonly signedByChainReplay: boolean;
  readonly signatures: readonly { readonly keyId: string; readonly valid: boolean; readonly trusted: boolean }[];
  readonly errors: readonly string[];
}

function trustedKeyIds(options: VerifyReportOptions): { ids: Set<string>; rawHex: Set<string> } {
  const ids = new Set<string>(options.trustedKeyIds ?? []);
  const rawHex = new Set<string>();
  for (const key of options.trustedAttestationKeys ?? []) {
    try {
      if (typeof key === "string") {
        const trimmed = key.trim();
        if (/^ed25519:[0-9a-f]{16}$/.test(trimmed)) {
          ids.add(trimmed);
        } else if (/^[A-Za-z0-9+/]{43}=$/.test(trimmed)) {
          const raw = Buffer.from(trimmed, "base64");
          if (raw.length !== 32) continue;
          rawHex.add(raw.toString("hex"));
          ids.add(`ed25519:${sha256Text(raw).slice(7, 23)}`);
        } else if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
          const raw = Buffer.from(trimmed, "hex");
          rawHex.add(raw.toString("hex"));
          ids.add(`ed25519:${sha256Text(raw).slice(7, 23)}`);
        }
      } else if (key instanceof Uint8Array) {
        const buffer = Buffer.from(key);
        if (buffer.length === 32) {
          rawHex.add(buffer.toString("hex"));
          ids.add(`ed25519:${sha256Text(buffer).slice(7, 23)}`);
        } else if (buffer.length === 44) {
          const raw = buffer.subarray(12, 44);
          rawHex.add(raw.toString("hex"));
          ids.add(`ed25519:${sha256Text(raw).slice(7, 23)}`);
        }
      }
    } catch {
      // ignore malformed trusted entries
    }
  }
  return { ids, rawHex };
}

/** Verify a report: strict shape, recomputed hash, Ed25519 signatures. */
export function verifyReport(report: ReleaseGuardReport, options: VerifyReportOptions = {}): ReportVerification {
  if (report === null || typeof report !== "object" || report.format !== REPORT_FORMAT) {
    throw new ReleaseGuardError("REPORT_INVALID", "Not a chainreplay.releaseguard/v1 report");
  }
  if (report.integrity === null || typeof report.integrity !== "object" || !Array.isArray(report.integrity.signatures)) {
    throw new ReleaseGuardError("REPORT_INVALID", "Report integrity block is missing or malformed");
  }
  const declaredHash = report.integrity.reportHash;
  if (!isValidContentHash(declaredHash)) throw new ReleaseGuardError("REPORT_INVALID", "Report hash is not a sha256:<hex> string");
  const computedHash = computeReportHash(report);
  const hashValid = declaredHash === computedHash;
  const trusted = trustedKeyIds(options);
  const signatures = report.integrity.signatures.map((signature) => {
    const valid = verifyEd25519Signature(declaredHash, signature);
    const rawKey = Buffer.from(signature.publicKey, "base64").toString("hex");
    const isTrusted = valid && (trusted.ids.has(signature.keyId) || trusted.rawHex.has(rawKey));
    return { keyId: signature.keyId, valid, trusted: isTrusted };
  });
  const allValid = signatures.every((signature) => signature.valid);
  const signedByChainReplay = hashValid && signatures.some((signature) => signature.valid && signature.trusted);
  const errors: string[] = [];
  if (!hashValid) errors.push("report-hash-mismatch");
  signatures.forEach((signature, index) => {
    if (!signature.valid) errors.push(`ed25519-signature-invalid:${index}`);
  });
  return {
    hashValid,
    declaredHash,
    computedHash,
    valid: hashValid && allValid,
    signedByChainReplay,
    signatures,
    errors
  };
}

/** Deterministic gzip of the canonical report document (same settings as capsule export). */
export function exportReport(report: ReleaseGuardReport, options: VerifyReportOptions & { readonly verifyBeforeExport?: boolean } = {}): Buffer {
  const verification = verifyReport(report, options);
  if (options.verifyBeforeExport !== false && !verification.hashValid) {
    throw new ReleaseGuardError("REPORT_INVALID", "Report hash does not match its canonical content; refusing to export");
  }
  if (options.verifyBeforeExport !== false && !verification.valid) {
    throw new ReleaseGuardError("SIGNATURE_INVALID", "Report signature verification failed; refusing to export");
  }
  const canonical = canonicalReportDocument(report);
  const expanded = Buffer.byteLength(canonical, "utf8");
  if (expanded > MAX_EXPANDED_BYTES) throw new ReleaseGuardError("REPORT_INVALID", "Report exceeds the expanded size limit");
  const compressed = gzipSync(Buffer.from(canonical, "utf8"), { level: 9 });
  if (compressed.length > MAX_COMPRESSED_BYTES) throw new ReleaseGuardError("REPORT_INVALID", "Report exceeds the compressed size limit");
  if (expanded > compressed.length * MAX_DECOMPRESSION_RATIO) throw new ReleaseGuardError("REPORT_INVALID", "Report exceeds the decompression ratio limit");
  return compressed;
}

/** Import a gzip-compressed report document with size/ratio caps, hash and signature verification. */
export function importReport(
  input: Uint8Array | Buffer,
  options: VerifyReportOptions & { readonly requireTrustedSignature?: boolean } = {}
): { readonly report: ReleaseGuardReport; readonly verification: ReportVerification } {
  const bytes = Buffer.from(input);
  if (bytes.length === 0) throw new ReleaseGuardError("REPORT_INVALID", "Report input is empty");
  if (bytes.length > MAX_COMPRESSED_BYTES) throw new ReleaseGuardError("REPORT_INVALID", "Report exceeds the compressed size limit");
  if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    throw new ReleaseGuardError("REPORT_INVALID", "Report must be a gzip-compressed JSON document");
  }
  let expanded: Buffer;
  try {
    expanded = gunzipSync(bytes, { maxOutputLength: MAX_EXPANDED_BYTES });
  } catch (error) {
    const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
    if (code === "ERR_BUFFER_TOO_LARGE") throw new ReleaseGuardError("REPORT_INVALID", "Report exceeds the expanded size limit");
    throw new ReleaseGuardError("REPORT_INVALID", "Report gzip stream is malformed");
  }
  if (expanded.length > bytes.length * MAX_DECOMPRESSION_RATIO) {
    throw new ReleaseGuardError("REPORT_INVALID", "Report exceeds the 1:20 decompression ratio limit");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(expanded.toString("utf8")) as unknown;
  } catch {
    throw new ReleaseGuardError("REPORT_INVALID", "Report content is not valid JSON");
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new ReleaseGuardError("REPORT_INVALID", "Report must be a JSON object");
  const report = raw as ReleaseGuardReport;
  const verification = verifyReport(report, options);
  if (!verification.hashValid) throw new ReleaseGuardError("REPORT_INVALID", "Report hash does not match its content");
  if (!verification.valid) throw new ReleaseGuardError("SIGNATURE_INVALID", "Report signature verification failed");
  if (options.requireTrustedSignature === true && !verification.signedByChainReplay) {
    throw new ReleaseGuardError("SIGNATURE_INVALID", "Report is not signed by a trusted CHAINREPLAY attestation key");
  }
  return { report, verification };
}

// ----------------------------------------------------------- on-chain calldata

export interface AttestCalldata {
  /** ReleaseAttestor address on ME chain 400 (override with options.attestor). */
  readonly to: `0x${string}`;
  /** viem-encoded `attest(bytes32 codeHash, bytes32 reportHash, uint8 verdict, bytes32 releaseId)`. */
  readonly data: `0x${string}`;
  readonly value: "0";
  readonly function: "attest";
  readonly args: {
    readonly codeHash: `0x${string}`;
    readonly reportHash: `0x${string}`;
    readonly verdict: 0 | 1 | 2;
    readonly releaseId: `0x${string}`;
  };
}

export function verdictToCode(verdict: Verdict): 0 | 1 | 2 {
  return VERDICT_CODES[verdict];
}

export function codeToVerdict(code: number): Verdict {
  if (code !== 0 && code !== 1 && code !== 2) throw new ReleaseGuardError("INVALID_INPUT", "Verdict code must be 0, 1 or 2");
  return VERDICT_BY_CODE[code];
}

/** reportHash `sha256:<hex>` -> bytes32 for ReleaseAttestor.attest. */
export function reportHashToBytes32(reportHash: string): `0x${string}` {
  if (!isValidContentHash(reportHash)) throw new ReleaseGuardError("INVALID_INPUT", "reportHash must be sha256:<64 lowercase hex>");
  return `0x${reportHash.slice(7)}` as `0x${string}`;
}

const ZERO_BYTES32 = /^0x0{64}$/;

/**
 * Build `ReleaseAttestor.attest(codeHash, reportHash, verdict, releaseId)`
 * calldata for the wallet to sign later. Does not sign or broadcast. The
 * report must verify (hash recomputes) before calldata is produced.
 */
export function buildAttestCalldata(
  reportOrResult: ReleaseGuardReport | { readonly report: ReleaseGuardReport },
  releaseId: `0x${string}`,
  options: { readonly attestor?: `0x${string}` } = {}
): AttestCalldata {
  const report = "report" in reportOrResult ? reportOrResult.report : reportOrResult;
  if (!/^0x[0-9a-f]{64}$/.test(releaseId) || ZERO_BYTES32.test(releaseId)) {
    throw new ReleaseGuardError("INVALID_INPUT", "releaseId must be a non-zero 0x-prefixed 32-byte hex string");
  }
  const codeHash = report.subject.candidate.codeHash;
  if (!/^0x[0-9a-f]{64}$/.test(codeHash)) throw new ReleaseGuardError("REPORT_INVALID", "Report subject codeHash is malformed");
  const recomputed = computeReportHash(report);
  if (recomputed !== report.integrity.reportHash) throw new ReleaseGuardError("REPORT_INVALID", "Report hash does not match its content");
  const verdict = VERDICT_CODES[report.verdict];
  const reportHash = reportHashToBytes32(report.integrity.reportHash);
  const attestor = options.attestor ?? RELEASE_ATTESTOR_CONTRACT;
  if (!/^0x[0-9a-fA-F]{40}$/.test(attestor)) throw new ReleaseGuardError("INVALID_INPUT", "attestor must be a 20-byte address");
  const data = encodeFunctionData({
    abi: RELEASE_ATTESTOR_ABI,
    functionName: "attest",
    args: [codeHash as Hex, reportHash, verdict, releaseId]
  });
  return {
    to: attestor as `0x${string}`,
    data,
    value: "0",
    function: "attest",
    args: { codeHash: codeHash as `0x${string}`, reportHash, verdict, releaseId }
  };
}
