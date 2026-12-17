/**
 * Typed errors for ReplayCapsule creation, export, import and storage.
 *
 * Error messages never include capsule content, detected secrets, key
 * material or user-provided values. Schema errors carry only the failing
 * path and zod issue code.
 */

export type CapsuleErrorCode =
  | "INVALID_INPUT"
  | "INVALID_SCHEMA"
  | "INVALID_CONTAINER"
  | "HASH_MISMATCH"
  | "SIGNATURE_INVALID"
  | "SIZE_LIMIT"
  | "REDACTION_BLOCK"
  | "ANCHOR_INVALID"
  | "KEY_ERROR"
  | "STORAGE_ERROR"
  | "NOT_FOUND";

export interface CapsuleErrorDetails {
  readonly path?: string;
  readonly code?: string;
  readonly limit?: number;
  readonly actual?: number;
  readonly index?: number;
  readonly reason?: string;
  readonly counts?: Readonly<Record<string, number>>;
}

export class CapsuleError extends Error {
  readonly code: CapsuleErrorCode;
  readonly details: CapsuleErrorDetails | undefined;

  constructor(code: CapsuleErrorCode, message: string, details?: CapsuleErrorDetails) {
    super(message);
    this.name = "CapsuleError";
    this.code = code;
    this.details = details;
  }
}

export class CapsuleSchemaError extends CapsuleError {
  constructor(issues: readonly { readonly path: string; readonly code: string }[]) {
    const shown = issues.slice(0, 12);
    const listing = shown.map((issue) => `${issue.path || "(root)"}: ${issue.code}`).join("; ");
    const more = issues.length > shown.length ? `; and ${issues.length - shown.length} more` : "";
    super(
      "INVALID_SCHEMA",
      `Capsule schema validation failed: ${listing}${more}`,
      issues[0] === undefined ? undefined : { path: issues[0].path, code: issues[0].code }
    );
    this.name = "CapsuleSchemaError";
  }
}

export class CapsuleHashMismatchError extends CapsuleError {
  readonly declaredHash: string;
  readonly computedHash: string;

  constructor(declaredHash: string, computedHash: string) {
    super(
      "HASH_MISMATCH",
      "Capsule content hash does not match the recomputed SHA-256 of its canonical content",
      { reason: "content-hash-mismatch" }
    );
    this.name = "CapsuleHashMismatchError";
    this.declaredHash = declaredHash;
    this.computedHash = computedHash;
  }
}

export class CapsuleSignatureError extends CapsuleError {
  constructor(message: string, details?: CapsuleErrorDetails) {
    super("SIGNATURE_INVALID", message, details);
    this.name = "CapsuleSignatureError";
  }
}

export class CapsuleSizeLimitError extends CapsuleError {
  constructor(message: string, details?: CapsuleErrorDetails) {
    super("SIZE_LIMIT", message, details);
    this.name = "CapsuleSizeLimitError";
  }
}

export class CapsuleRedactionBlockedError extends CapsuleError {
  readonly redactions: readonly { readonly path: string; readonly reason: string }[];

  constructor(redactions: readonly { readonly path: string; readonly reason: string }[]) {
    const reasons = [...new Set(redactions.map((entry) => entry.reason))].sort().join(", ");
    super(
      "REDACTION_BLOCK",
      `Capsule export blocked: ${redactions.length} potential secret(s) detected (${reasons || "pattern"}). Remove or allowlist them, then preview again.`,
      { reason: reasons || "pattern", counts: { redactions: redactions.length } }
    );
    this.name = "CapsuleRedactionBlockedError";
    this.redactions = redactions.map((entry) => ({ path: entry.path, reason: entry.reason }));
  }
}
