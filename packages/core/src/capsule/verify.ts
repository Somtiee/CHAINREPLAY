/**
 * Capsule verification: recompute the content hash, verify Ed25519
 * attestation signatures and optional EIP-191 author signatures, and classify
 * the result as "hash valid", "signed by CHAINREPLAY", "signed by 0x…" and/or
 * "anchored" (anchor shape validated; not verified on-chain here).
 *
 * Never trusts `integrity.contentHash` or signature claims.
 */

import { createPublicKey, type KeyObject } from "node:crypto";
import { CapsuleSignatureError } from "./errors.js";
import { computeContentHash, isValidContentHash, stripIntegrity } from "./hash.js";
import { parseCapsuleDocument, type Anchor, type CapsuleDocument, type CapsuleSignature } from "./schema.js";
import {
  attestationKeyId,
  ed25519PublicKeyRaw,
  publicIdentityFromPrivateKey,
  verifyEd25519Signature,
  verifyEip191Signature
} from "./signatures.js";

export type TrustedKeyInput = KeyObject | Uint8Array | Buffer | string;

export interface VerifyCapsuleOptions {
  /** Trusted CHAINREPLAY attestation public keys (raw 32 bytes, SPKI DER/PEM, base64/hex string or Ed25519 KeyObject). */
  readonly trustedAttestationKeys?: readonly TrustedKeyInput[];
  /** Trusted key ids (`ed25519:<16 hex>`) as an alternative or addition to keys. */
  readonly trustedKeyIds?: readonly string[];
  /** Verify EIP-191 author signatures with viem recovery. Default true. */
  readonly verifyEip191?: boolean;
}

export interface VerifiedSignature {
  readonly alg: "ed25519" | "eip191";
  readonly keyId: string | null;
  readonly signer: string | null;
  readonly valid: boolean;
  readonly trusted: boolean;
}

export interface CapsuleVerification {
  /** The declared `integrity.contentHash` equals the recomputed hash of the canonical body. */
  readonly hashValid: boolean;
  readonly declaredHash: string;
  readonly computedHash: string;
  /** hashValid AND every present signature verifies. Unsigned bodies can still be valid. */
  readonly valid: boolean;
  readonly signatures: readonly VerifiedSignature[];
  readonly signedByChainReplay: boolean;
  /** EIP-191 signer addresses whose signatures verify. */
  readonly signedBy: readonly string[];
  /** A well-formed anchor object is present (on-chain anchoring is not verified here). */
  readonly anchored: boolean;
  readonly anchor: Anchor | null;
  /** Distinct labels: "hash valid", "signed by CHAINREPLAY", "signed by 0x…", "anchored …". */
  readonly statusLabels: readonly string[];
  /** Machine-readable failure reasons, never content. */
  readonly errors: readonly string[];
}

interface TrustedSet {
  readonly rawHex: Set<string>;
  readonly keyIds: Set<string>;
}

function addTrustedKey(trusted: TrustedSet, key: TrustedKeyInput): void {
  try {
    if (typeof key === "string") {
      const trimmed = key.trim();
      if (/^ed25519:[0-9a-f]{16}$/.test(trimmed)) {
        trusted.keyIds.add(trimmed);
      } else if (/^[A-Za-z0-9+/]{43}=$/.test(trimmed)) {
        const raw = Buffer.from(trimmed, "base64");
        if (raw.length !== 32) return;
        trusted.rawHex.add(raw.toString("hex"));
        trusted.keyIds.add(attestationKeyId(raw));
      } else if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
        const raw = Buffer.from(trimmed, "hex");
        trusted.rawHex.add(raw.toString("hex"));
        trusted.keyIds.add(attestationKeyId(raw));
      } else {
        const publicKey = createPublicKey(trimmed);
        if (publicKey.asymmetricKeyType !== "ed25519") return;
        const raw = ed25519PublicKeyRaw(publicKey);
        trusted.rawHex.add(raw.toString("hex"));
        trusted.keyIds.add(attestationKeyId(raw));
      }
      return;
    }
    if (key instanceof Uint8Array) {
      const buffer = Buffer.from(key);
      if (buffer.length === 32) {
        trusted.rawHex.add(buffer.toString("hex"));
        trusted.keyIds.add(attestationKeyId(buffer));
      } else if (buffer.length === 44) {
        const raw = ed25519PublicKeyRaw(buffer);
        trusted.rawHex.add(raw.toString("hex"));
        trusted.keyIds.add(attestationKeyId(raw));
      }
      return;
    }
    const publicKey = createPublicKey(key);
    if (publicKey.asymmetricKeyType !== "ed25519") return;
    const raw = ed25519PublicKeyRaw(publicKey);
    trusted.rawHex.add(raw.toString("hex"));
    trusted.keyIds.add(attestationKeyId(raw));
  } catch {
    // Ignore malformed trusted-key entries; they simply trust nothing.
  }
}

function trustedKeys(options: VerifyCapsuleOptions): TrustedSet {
  const trusted: TrustedSet = { rawHex: new Set<string>(), keyIds: new Set<string>(options.trustedKeyIds ?? []) };
  for (const key of options.trustedAttestationKeys ?? []) addTrustedKey(trusted, key);
  // An Ed25519 private KeyObject also contributes its public identity (convenient for local attestation keys).
  for (const key of options.trustedAttestationKeys ?? []) {
    if (typeof key === "object" && key !== null && !(key instanceof Uint8Array) && "type" in key && key.type === "private") {
      try {
        const identity = publicIdentityFromPrivateKey(key);
        trusted.rawHex.add(Buffer.from(identity.publicKeyRawBase64, "base64").toString("hex"));
        trusted.keyIds.add(identity.keyId);
      } catch {
        // ignore
      }
    }
  }
  return trusted;
}

async function checkSignature(
  contentHash: string,
  signature: CapsuleSignature,
  trusted: TrustedSet,
  verifyEip191: boolean
): Promise<VerifiedSignature> {
  if (signature.alg === "ed25519") {
    const valid = verifyEd25519Signature(contentHash, signature);
    const rawPublicKeyHex = Buffer.from(signature.publicKey, "base64").toString("hex");
    const isTrusted = valid && (trusted.keyIds.has(signature.keyId) || trusted.rawHex.has(rawPublicKeyHex));
    return { alg: "ed25519", keyId: signature.keyId, signer: null, valid, trusted: isTrusted };
  }
  if (!verifyEip191) {
    return { alg: "eip191", keyId: null, signer: signature.signer, valid: false, trusted: false };
  }
  const valid = await verifyEip191Signature(contentHash, signature);
  return { alg: "eip191", keyId: null, signer: signature.signer, valid, trusted: false };
}

/**
 * Verify a capsule document. Recomputes the hash, checks every signature,
 * validates the anchor shape (schema-enforced) and returns separate labels
 * for the four trust states.
 */
export async function verifyCapsule(input: CapsuleDocument, options: VerifyCapsuleOptions = {}): Promise<CapsuleVerification> {
  const document = parseCapsuleDocument(input);
  const declaredHash = document.integrity.contentHash;
  const computedHash = computeContentHash(stripIntegrity(document));
  const hashValid = isValidContentHash(declaredHash) && declaredHash === computedHash;
  const trusted = trustedKeys(options);
  const verifyEip191 = options.verifyEip191 !== false;

  const signatures: VerifiedSignature[] = [];
  for (const signature of document.integrity.signatures) {
    signatures.push(await checkSignature(declaredHash, signature, trusted, verifyEip191));
  }
  const allSignaturesValid = signatures.every((signature) => signature.valid);
  // A signature only counts as "signed by CHAINREPLAY"/"signed by 0x…" when the
  // content hash itself recomputes; a signature over a tampered body proves nothing.
  const signedByChainReplay =
    hashValid && signatures.some((signature) => signature.alg === "ed25519" && signature.valid && signature.trusted);
  const signedBy = hashValid
    ? signatures
        .filter((signature): signature is VerifiedSignature & { signer: string } => signature.alg === "eip191" && signature.valid && signature.signer !== null)
        .map((signature) => signature.signer)
    : [];
  const anchored = document.integrity.anchor !== undefined;
  const valid = hashValid && allSignaturesValid;

  const statusLabels: string[] = [];
  if (hashValid) statusLabels.push("hash valid");
  if (signedByChainReplay) statusLabels.push("signed by CHAINREPLAY");
  for (const signer of signedBy) statusLabels.push(`signed by ${signer}`);
  if (anchored) statusLabels.push(`anchored at tx ${document.integrity.anchor?.tx ?? ""}`);

  const errors: string[] = [];
  if (!hashValid) errors.push("content-hash-mismatch");
  signatures.forEach((signature, index) => {
    if (!signature.valid) {
      errors.push(signature.alg === "ed25519" ? `ed25519-signature-invalid:${index}` : `eip191-signature-invalid:${index}`);
    }
  });

  return {
    hashValid,
    declaredHash,
    computedHash,
    valid,
    signatures,
    signedByChainReplay,
    signedBy,
    anchored,
    anchor: document.integrity.anchor ?? null,
    statusLabels,
    errors
  };
}

/** Throw CapsuleSignatureError if the capsule hash or any signature is invalid (used by import). */
export function assertSignaturesValid(report: CapsuleVerification): void {
  if (!report.valid) {
    const invalid = report.signatures.find((signature) => !signature.valid);
    const reason = invalid === undefined ? "hash-mismatch" : invalid.alg === "ed25519" ? "ed25519-invalid" : "eip191-invalid";
    throw new CapsuleSignatureError("Capsule signature verification failed", { reason });
  }
}
