/**
 * Content hash for ReplayCapsule v1.
 *
 * Format (off-chain text): `sha256:<64 lowercase hex>` where the hex digest is
 * SHA-256 over the UTF-8 bytes of the RFC 8785 (JCS) canonical form of the
 * capsule body — every top-level field except `integrity`.
 *
 * On-chain mapping: `CapsuleRegistry.anchor(bytes32 contentHash, uint8 kind,
 * bytes32 uriHash)` takes the 32 raw digest bytes. `contentHashToBytes32()`
 * strips the `sha256:` prefix and returns `0x` + the 64 hex characters;
 * `bytes32ToContentHash()` is the inverse. `integrity.contentHash` is never
 * trusted on import: it is always recomputed from the body and compared.
 */

import { createHash } from "node:crypto";
import { CapsuleError } from "./errors.js";
import { canonicalize, JcsError } from "./jcs.js";
import {
  capsuleDocumentSchema,
  CONTENT_HASH_PREFIX,
  CONTENT_HASH_RE,
  parseCapsuleBody,
  parseCapsuleDocument,
  type CapsuleBody,
  type CapsuleDocument
} from "./schema.js";

const SHA256_TEXT_RE = /^sha256:[0-9a-f]{64}$/;
const BYTES32_TEXT_RE = /^0x[0-9a-f]{64}$/;

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export function sha256Text(data: string | Uint8Array): string {
  return `${CONTENT_HASH_PREFIX}${sha256Hex(data)}`;
}

/** Canonical JSON string for a capsule body (everything except `integrity`). */
export function canonicalCapsuleBody(body: CapsuleBody | CapsuleDocument): string {
  try {
    const parsed = "integrity" in body ? stripIntegrity(body) : parseCapsuleBody(body);
    return canonicalize(parsed);
  } catch (error) {
    if (error instanceof JcsError) {
      throw new CapsuleError("INVALID_INPUT", `Capsule body cannot be canonicalized: ${error.reason}`);
    }
    throw error;
  }
}

/** Full capsule document canonical JSON string (including `integrity`). */
export function canonicalCapsuleDocument(document: CapsuleDocument): string {
  const parsed = parseCapsuleDocument(document);
  try {
    return canonicalize(parsed);
  } catch (error) {
    if (error instanceof JcsError) {
      throw new CapsuleError("INVALID_INPUT", `Capsule document cannot be canonicalized: ${error.reason}`);
    }
    throw error;
  }
}

/** Remove `integrity`, returning the validated body to be hashed. */
export function stripIntegrity(document: CapsuleDocument): CapsuleBody {
  if (!Object.prototype.hasOwnProperty.call(document, "integrity")) {
    return parseCapsuleBody(document);
  }
  const withoutIntegrity: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(document as unknown as Record<string, unknown>)) {
    if (key !== "integrity") withoutIntegrity[key] = value;
  }
  return parseCapsuleBody(withoutIntegrity);
}

/**
 * Compute `sha256:<hex>` over the JCS canonical form of the capsule body
 * (all fields except `integrity`). Accepts a body or a full document.
 */
export function computeContentHash(capsuleWithoutIntegrity: CapsuleBody | CapsuleDocument): string {
  let parsed: CapsuleBody;
  if (Object.prototype.hasOwnProperty.call(capsuleWithoutIntegrity, "integrity")) {
    parsed = stripIntegrity(capsuleWithoutIntegrity as CapsuleDocument);
  } else {
    parsed = parseCapsuleBody(capsuleWithoutIntegrity);
  }
  let canonical: string;
  try {
    canonical = canonicalize(parsed);
  } catch (error) {
    if (error instanceof JcsError) {
      throw new CapsuleError("INVALID_INPUT", `Capsule body cannot be canonicalized: ${error.reason}`);
    }
    throw error;
  }
  return sha256Text(canonical);
}

/** Compute the content hash from the JCS canonical form of a raw body object. */
export function computeCanonicalHash(canonicalBody: string): string {
  return sha256Text(canonicalBody);
}

/** Validate a `sha256:<hex>` content hash string. */
export function isValidContentHash(value: unknown): value is string {
  return typeof value === "string" && SHA256_TEXT_RE.test(value);
}

/** Map an off-chain `sha256:<hex>` content hash to the on-chain bytes32 form. */
export function contentHashToBytes32(contentHash: string): `0x${string}` {
  if (!isValidContentHash(contentHash)) {
    throw new CapsuleError("INVALID_INPUT", "contentHash must have the form sha256:<64 lowercase hex>");
  }
  return `0x${contentHash.slice(CONTENT_HASH_PREFIX.length)}` as `0x${string}`;
}

/** Map an on-chain bytes32 content hash back to the off-chain `sha256:<hex>` form. */
export function bytes32ToContentHash(bytes32: string): string {
  if (typeof bytes32 !== "string" || !BYTES32_TEXT_RE.test(bytes32.toLowerCase())) {
    throw new CapsuleError("INVALID_INPUT", "bytes32 content hash must be 0x-prefixed 32-byte hex");
  }
  return `${CONTENT_HASH_PREFIX}${bytes32.toLowerCase().slice(2)}`;
}

/** Validate a content hash string against the expected format. */
export function assertContentHashFormat(value: unknown): asserts value is string {
  if (typeof value !== "string" || !CONTENT_HASH_RE.test(value)) {
    throw new CapsuleError("INVALID_INPUT", "contentHash must have the form sha256:<64 lowercase hex>");
  }
}

export { capsuleDocumentSchema };
