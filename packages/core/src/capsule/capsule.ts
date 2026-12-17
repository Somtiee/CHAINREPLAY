/**
 * ReplayCapsule v1 public API: create, preview, export, import, verify.
 *
 * Export container (per ARCHITECTURE §7): a single gzip-compressed RFC 8785
 * canonical JSON document named `*.rcap.json.gz`. There is no archive format,
 * no paths and no extraction: the bytes are gunzipped in memory under a hard
 * expanded-size and decompression-ratio limit, parsed as one JSON document and
 * strictly validated.
 *
 * Import order (THREAT_MODEL T8/T9): compressed size cap -> gzip header/size
 * and ratio caps -> JSON.parse -> strict schema -> recompute hash -> verify
 * signatures. Nothing in an imported capsule is executed here.
 */

import { gunzipSync, gzipSync, constants as zlibConstants } from "node:zlib";
import {
  CapsuleError,
  CapsuleHashMismatchError,
  CapsuleRedactionBlockedError,
  CapsuleSchemaError,
  CapsuleSizeLimitError
} from "./errors.js";
import { canonicalize, JcsError } from "./jcs.js";
import { computeContentHash, canonicalCapsuleBody, stripIntegrity } from "./hash.js";
import { assertExportable, redactCapsule, type RedactOptions, type RedactionFinding } from "./redaction.js";
import {
  CAPSULE_FORMAT,
  MAX_COMPRESSED_BYTES,
  MAX_DECOMPRESSION_RATIO,
  MAX_EXPANDED_BYTES,
  parseCapsuleBody,
  parseCapsuleDocument,
  type Anchor,
  type CapsuleBody,
  type CapsuleDocument,
  type CapsuleDraft,
  type RedactionEntry
} from "./schema.js";
import { signCapsule, type Ed25519SignerInput } from "./signatures.js";
import { assertSignaturesValid, verifyCapsule, type CapsuleVerification, type VerifyCapsuleOptions } from "./verify.js";

export const CAPSULE_FILE_EXTENSION = ".rcap.json.gz" as const;
/** Gzip compression level: fixed so exports are deterministic for the same document. */
export const CAPSULE_GZIP_LEVEL = 9 as const;

export interface PreviewOptions extends RedactOptions {
  /** Include attached sources in the preview. Sources are excluded by default (T7). */
  readonly includeSources?: boolean;
}

export interface ExportPreview {
  /** Sanitized capsule body that would be hashed/exported (no integrity). */
  readonly body: CapsuleBody;
  /** Redaction log recorded in the body. */
  readonly redactions: readonly RedactionEntry[];
  /** Non-secret findings. */
  readonly findings: readonly RedactionFinding[];
  /** True when any non-allowlisted high-confidence secret was found. Export must not proceed. */
  readonly blocked: boolean;
  /** Always false: attached sources are excluded by default. Present for the preview UI. */
  readonly sourcesIncluded: boolean;
  /** True when the draft had attached sources that were stripped for the preview. */
  readonly sourcesRemoved: boolean;
}

function draftBody(draft: CapsuleDraft): CapsuleBody {
  const prepared: Record<string, unknown> = {
    format: CAPSULE_FORMAT,
    subject: draft.subject,
    environment: draft.environment,
    inputs: draft.inputs,
    state: draft.state,
    evidence: draft.evidence,
    artifacts: draft.artifacts,
    notes: draft.notes,
    redactions: draft.redactions ?? []
  };
  return parseCapsuleBody(prepared);
}

/**
 * Preview exactly what will be shared (T7): validates the draft, excludes
 * attached sources unless explicitly requested, scans user text and sources
 * for high-confidence secrets, and returns the sanitized body plus the
 * redaction log and the blocked flag. Never returns secret values.
 */
export function previewExport(draft: CapsuleDraft, options: PreviewOptions = {}): ExportPreview {
  const parsed = draftBody(draft);
  const artifacts = parsed.artifacts as { abis: Record<string, unknown[]>; sources: Record<string, string> | null };
  const hadSources = artifacts.sources !== null;
  let working: CapsuleBody = parsed;
  if (options.includeSources !== true) {
    working = parseCapsuleBody({
      ...parsed,
      artifacts: { abis: artifacts.abis, sources: null }
    });
  }
  const result = redactCapsule(working, options);
  return {
    body: result.body,
    redactions: result.redactions,
    findings: result.findings,
    blocked: result.blocked,
    sourcesIncluded: options.includeSources === true,
    sourcesRemoved: hadSources && options.includeSources !== true
  };
}

export interface CreateCapsuleOptions extends PreviewOptions {
  /**
   * Server attestation signer(s) (non-wallet Ed25519). When omitted the
   * capsule is created unsigned; `signCapsule` can sign it later.
   */
  readonly signer?: Ed25519SignerInput | readonly Ed25519SignerInput[];
  /** Optional anchor declaration (shape validated only). */
  readonly anchor?: Anchor;
  /** Fixed timestamp for deterministic signatures in tests. */
  readonly signedAt?: string;
}

export interface CreateCapsuleResult {
  readonly document: CapsuleDocument;
  readonly redactions: readonly RedactionEntry[];
  readonly findings: readonly RedactionFinding[];
  readonly blocked: boolean;
}

/**
 * Create a capsule from a draft. Runs the redaction pipeline first; when a
 * high-confidence secret is found export is blocked (CapsuleRedactionBlockedError)
 * unless the caller asked for `previewExport` or supplied an explicit allowlist.
 * Attached sources are excluded by default.
 */
export function createCapsule(draft: CapsuleDraft, options: CreateCapsuleOptions = {}): CreateCapsuleResult {
  const preview = previewExport(draft, options);
  if (preview.blocked) throw new CapsuleRedactionBlockedError(preview.findings.map((finding) => ({ path: finding.path, reason: finding.reason })));
  const unsigned = parseCapsuleBody(preview.body);
  const signed: CapsuleDocument = options.signer === undefined
    ? withUnsignedIntegrity(unsigned, options.anchor)
    : signCapsule(unsigned, options.signer, {
        ...(options.anchor === undefined ? {} : { anchor: options.anchor }),
        ...(options.signedAt === undefined ? {} : { signedAt: options.signedAt })
      });
  return { document: signed, redactions: preview.redactions, findings: preview.findings, blocked: false };
}

/** Build a document with an empty signature list (hash recomputed). */
export function withUnsignedIntegrity(body: CapsuleBody, anchor?: Anchor): CapsuleDocument {
  const parsed = parseCapsuleBody(body);
  const contentHash = computeContentHash(parsed);
  return parseCapsuleDocument({
    ...parsed,
    integrity: {
      contentHash,
      signatures: [],
      ...(anchor === undefined ? {} : { anchor })
    }
  });
}

// ----------------------------------------------------------- export
export interface ExportCapsuleOptions extends VerifyCapsuleOptions {
  /**
   * Re-verify the document before export. Default true: refuses to export a
   * capsule whose hash or signatures do not verify (T9).
   */
  readonly verifyBeforeExport?: boolean;
  /** Redaction allowlist for any remaining findings (should be empty after creation). */
  readonly allowlist?: readonly { readonly path: string; readonly reason: string }[];
}

/**
 * Export a capsule document as a single gzip-compressed canonical JSON file
 * (`*.rcap.json.gz`). The compressed bytes are deterministic for the same
 * document (fixed gzip level and zero mtime/OS header fields are not needed
 * because Node's gzip output is deterministic for identical input/options).
 * Refuses to export documents containing non-allowlisted secrets or invalid signatures.
 */
export async function exportCapsule(document: CapsuleDocument, options: ExportCapsuleOptions = {}): Promise<Buffer> {
  const parsed = parseCapsuleDocument(document);
  // Redaction guard before hashing/export (T7): scan the body text fields.
  assertExportable(stripIntegrity(parsed), { ...(options.allowlist === undefined ? {} : { allowlist: options.allowlist }) });
  if (options.verifyBeforeExport !== false) {
    const report = await verifyCapsule(parsed, options);
    if (!report.hashValid) throw new CapsuleHashMismatchError(report.declaredHash, report.computedHash);
    assertSignaturesValid(report);
  }
  const canonical = canonicalDocumentText(parsed);
  const compressed = gzipDeterministic(Buffer.from(canonical, "utf8"));
  if (compressed.length > MAX_COMPRESSED_BYTES) {
    throw new CapsuleSizeLimitError(`Exported capsule compressed size exceeds the ${MAX_COMPRESSED_BYTES} byte limit`, {
      limit: MAX_COMPRESSED_BYTES,
      actual: compressed.length
    });
  }
  const expandedBytes = Buffer.byteLength(canonical, "utf8");
  if (expandedBytes > MAX_EXPANDED_BYTES) {
    throw new CapsuleSizeLimitError(`Exported capsule expanded size exceeds the ${MAX_EXPANDED_BYTES} byte limit`, {
      limit: MAX_EXPANDED_BYTES,
      actual: expandedBytes
    });
  }
  if (expandedBytes > compressed.length * MAX_DECOMPRESSION_RATIO) {
    throw new CapsuleSizeLimitError(`Exported capsule exceeds the 1:${MAX_DECOMPRESSION_RATIO} compression ratio limit`, {
      limit: MAX_DECOMPRESSION_RATIO,
      actual: Math.ceil(expandedBytes / Math.max(1, compressed.length))
    });
  }
  return compressed;
}

function canonicalDocumentText(document: CapsuleDocument): string {
  try {
    return canonicalize(document);
  } catch (error) {
    if (error instanceof JcsError) throw new CapsuleError("INVALID_INPUT", `Capsule document cannot be canonicalized: ${error.reason}`);
    throw error;
  }
}

function gzipDeterministic(input: Buffer): Buffer {
  // Node zlib writes mtime=0 and OS=unknown by default, so output is deterministic.
  return gzipSync(input, { level: CAPSULE_GZIP_LEVEL, strategy: zlibConstants.Z_DEFAULT_STRATEGY });
}

// ----------------------------------------------------------- import
export interface ImportCapsuleOptions extends VerifyCapsuleOptions {
  /**
   * Require at least one trusted Ed25519 attestation signature ("signed by
   * CHAINREPLAY"). Default false: an unsigned or self-signed capsule imports
   * with its verification report, never as trusted.
   */
  readonly requireTrustedSignature?: boolean;
}

export interface ImportedCapsule {
  readonly document: CapsuleDocument;
  readonly verification: CapsuleVerification;
  /** Compressed input size in bytes. */
  readonly compressedBytes: number;
  /** Expanded canonical JSON size in bytes. */
  readonly expandedBytes: number;
}

export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/**
 * Parse and validate uncompressed canonical/plain JSON capsule text. Used by
 * `importCapsule` after gunzip and exposed for tests/advanced callers; applies
 * the same expanded-size cap.
 */
export function parseCapsuleJsonText(text: string): { readonly document: CapsuleDocument } {
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > MAX_EXPANDED_BYTES) {
    throw new CapsuleSizeLimitError(`Capsule JSON size exceeds the ${MAX_EXPANDED_BYTES} byte expanded limit`, {
      limit: MAX_EXPANDED_BYTES,
      actual: bytes
    });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    throw new CapsuleError("INVALID_INPUT", "Capsule content is not valid JSON");
  }
  const document = parseCapsuleDocument(raw);
  return { document };
}

/**
 * Import a gzip-compressed capsule (`*.rcap.json.gz`). Enforces the 20 MB
 * compressed cap, 100 MB expanded cap and 1:20 decompression-ratio cap before
 * parsing; validates strictly; recomputes the hash; verifies every signature;
 * then checks the anchor shape. Throws typed CapsuleError subclasses on failure.
 */
export async function importCapsule(input: Uint8Array | Buffer, options: ImportCapsuleOptions = {}): Promise<ImportedCapsule> {
  const bytes = Buffer.from(input);
  if (bytes.length === 0) throw new CapsuleError("INVALID_CONTAINER", "Capsule input is empty");
  if (bytes.length > MAX_COMPRESSED_BYTES) {
    throw new CapsuleSizeLimitError(`Capsule compressed size exceeds the ${MAX_COMPRESSED_BYTES} byte limit`, {
      limit: MAX_COMPRESSED_BYTES,
      actual: bytes.length
    });
  }

  let expanded: Buffer;
  const compressedBytes = bytes.length;
  if (isGzip(bytes)) {
    // Cap the expander hard at the 100 MB ceiling; zlib throws if exceeded.
    try {
      expanded = gunzipSync(bytes, { maxOutputLength: MAX_EXPANDED_BYTES });
    } catch (error) {
      const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
      if (code === "ERR_BUFFER_TOO_LARGE") {
        throw new CapsuleSizeLimitError(`Capsule expanded size exceeds the ${MAX_EXPANDED_BYTES} byte limit`, {
          limit: MAX_EXPANDED_BYTES
        });
      }
      throw new CapsuleError("INVALID_CONTAINER", "Capsule gzip stream is malformed");
    }
    if (expanded.length > MAX_EXPANDED_BYTES) {
      throw new CapsuleSizeLimitError(`Capsule expanded size exceeds the ${MAX_EXPANDED_BYTES} byte limit`, {
        limit: MAX_EXPANDED_BYTES,
        actual: expanded.length
      });
    }
    const ratio = expanded.length / Math.max(1, compressedBytes);
    if (expanded.length > compressedBytes * MAX_DECOMPRESSION_RATIO) {
      throw new CapsuleSizeLimitError(`Capsule exceeds the 1:${MAX_DECOMPRESSION_RATIO} decompression ratio limit`, {
        limit: MAX_DECOMPRESSION_RATIO,
        actual: Math.ceil(ratio)
      });
    }
  } else {
    // The container is exactly one gzip-compressed JSON document; plain JSON,
    // archives and other formats are rejected (T8).
    throw new CapsuleError("INVALID_CONTAINER", "Capsule must be a single gzip-compressed JSON document (.rcap.json.gz)");
  }

  const text = expanded.toString("utf8");
  const { document } = parseCapsuleJsonText(text);
  const verification = await verifyCapsule(document, options);
  if (!verification.hashValid) {
    throw new CapsuleHashMismatchError(verification.declaredHash, verification.computedHash);
  }
  assertSignaturesValid(verification);
  if (options.requireTrustedSignature === true && !verification.signedByChainReplay) {
    throw new CapsuleError("SIGNATURE_INVALID", "Capsule is not signed by a trusted CHAINREPLAY attestation key", {
      reason: "untrusted-signature"
    });
  }
  return { document, verification, compressedBytes, expandedBytes: expanded.length };
}

export { canonicalCapsuleBody, CapsuleSchemaError };
