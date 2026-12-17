/**
 * Capsule signatures.
 *
 * Signed message (both algorithms): the ASCII/UTF-8 bytes of the
 * `sha256:<64 lowercase hex>` contentHash string (71 bytes), no extra prefix.
 *
 * - Ed25519 (server attestation key): RFC 8032 raw Ed25519 signature over
 *   those bytes. The entry carries the raw 32-byte public key (base64) so a
 *   holder can verify the signature offline; `keyId` is
 *   `ed25519:` + the first 16 hex chars of SHA-256(raw 32-byte public key).
 *   The attestation key is a non-wallet Ed25519 key stored in `.secrets/`
 *   (path from CAPSULE_SIGNING_KEY_PATH); it never holds funds and is never
 *   used for Ethereum transactions.
 * - EIP-191 (author wallet, verify only): `personal_sign` over the same
 *   contentHash string. The server never creates this signature and stores no
 *   wallet keys; it only recovers and compares the signer address.
 */

import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject
} from "node:crypto";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { recoverMessageAddress } from "viem";
import { CapsuleError, CapsuleHashMismatchError, CapsuleSignatureError, CapsuleSchemaError } from "./errors.js";
import { computeContentHash, isValidContentHash, sha256Hex, stripIntegrity } from "./hash.js";
import {
  parseCapsuleBody,
  parseCapsuleDocument,
  type Anchor,
  type CapsuleBody,
  type CapsuleDocument,
  type Ed25519Signature,
  type Eip191Signature,
  type CapsuleSignature
} from "./schema.js";

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const RAW_PUBLIC_KEY_RE = /^[A-Za-z0-9+/]{43}=$/;
const RAW_PRIVATE_KEY_RE = /^[0-9a-f]{64}$/i;

export const DEFAULT_ATTESTATION_KEY_PATH = ".secrets/capsule-ed25519.pem";
export const ATTESTATION_KEY_ENV = "CAPSULE_SIGNING_KEY_PATH";

/** Raw 32-byte Ed25519 public key bytes from a KeyObject, 32-byte raw buffer or DER SPKI buffer. */
export function ed25519PublicKeyRaw(publicKey: KeyObject | Buffer): Buffer {
  let spki: Buffer;
  if (Buffer.isBuffer(publicKey) && publicKey.length === 32) {
    return Buffer.from(publicKey);
  }
  if (Buffer.isBuffer(publicKey)) {
    spki = publicKey;
  } else if (publicKey.asymmetricKeyType === "ed25519" && publicKey.type === "public") {
    spki = Buffer.from(publicKey.export({ type: "spki", format: "der" }) as Uint8Array);
  } else {
    throw new CapsuleError("KEY_ERROR", "Expected an Ed25519 public key");
  }
  if (spki.length !== 44 || !spki.subarray(0, 12).equals(ED25519_SPKI_PREFIX)) {
    throw new CapsuleError("KEY_ERROR", "Public key is not a raw Ed25519 SPKI key");
  }
  return Buffer.from(spki.subarray(12, 44));
}

/** Stable key id: `ed25519:` + first 16 hex chars of SHA-256(raw public key). */
export function attestationKeyId(publicKey: KeyObject | Buffer): string {
  return `ed25519:${sha256Hex(ed25519PublicKeyRaw(publicKey)).slice(0, 16)}`;
}

/** Build a KeyObject from raw 32-byte public key bytes. */
export function publicKeyFromRaw(raw: Uint8Array): KeyObject {
  if (raw.length !== 32) throw new CapsuleError("KEY_ERROR", "Ed25519 public key must be 32 bytes");
  try {
    return createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(raw)]),
      format: "der",
      type: "spki"
    });
  } catch {
    throw new CapsuleError("KEY_ERROR", "Invalid Ed25519 public key");
  }
}

/** Build a private KeyObject from a 32-byte seed (used for tests and key restore). */
export function privateKeyFromSeed(seed: Uint8Array): KeyObject {
  if (seed.length !== 32) throw new CapsuleError("KEY_ERROR", "Ed25519 seed must be 32 bytes");
  try {
    return createPrivateKey({
      key: Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(seed)]),
      format: "der",
      type: "pkcs8"
    });
  } catch {
    throw new CapsuleError("KEY_ERROR", "Invalid Ed25519 seed");
  }
}

export interface AttestationKeyPair {
  /** PKCS#8 PEM. Never log or commit this value. */
  readonly privateKeyPem: string;
  readonly publicKeyPem: string;
  readonly keyId: string;
  readonly publicKeyRawBase64: string;
}

/** Generate a fresh non-wallet Ed25519 attestation key pair (ephemeral in memory). */
export function generateAttestationKeyPair(): AttestationKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const raw = ed25519PublicKeyRaw(publicKey);
  return {
    privateKeyPem,
    publicKeyPem,
    keyId: `ed25519:${sha256Hex(raw).slice(0, 16)}`,
    publicKeyRawBase64: raw.toString("base64")
  };
}

export interface Ed25519SignerInput {
  readonly privateKey: KeyObject | string | Uint8Array;
}

function resolvePrivateKey(input: Ed25519SignerInput | KeyObject | string | Uint8Array): KeyObject {
  const value = typeof input === "object" && input !== null && "privateKey" in input ? input.privateKey : input;
  if (typeof value === "object" && value !== null && "asymmetricKeyType" in value) {
    const key = value as KeyObject;
    if (key.type !== "private" || key.asymmetricKeyType !== "ed25519") {
      throw new CapsuleError("KEY_ERROR", "Signer key must be an Ed25519 private key");
    }
    return key;
  }
  if (typeof value === "string") {
    const text = value.trim();
    try {
      const key = RAW_PRIVATE_KEY_RE.test(text)
        ? createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(text, "hex")]), format: "der", type: "pkcs8" })
        : createPrivateKey({ key: text, format: "pem" });
      if (key.type !== "private" || key.asymmetricKeyType !== "ed25519") {
        throw new CapsuleError("KEY_ERROR", "Signer key must be an Ed25519 private key");
      }
      return key;
    } catch (error) {
      if (error instanceof CapsuleError) throw error;
      throw new CapsuleError("KEY_ERROR", "Signer key could not be parsed as an Ed25519 private key");
    }
  }
  if (value instanceof Uint8Array) return privateKeyFromSeed(value);
  throw new CapsuleError("KEY_ERROR", "Unsupported signer key input");
}

/** Derive the public key and keyId from an Ed25519 private key. */
export function publicIdentityFromPrivateKey(privateKey: KeyObject | string | Uint8Array): {
  readonly publicKey: KeyObject;
  readonly publicKeyRawBase64: string;
  readonly keyId: string;
  readonly publicKeyPem: string;
} {
  const key = resolvePrivateKey(privateKey);
  const publicKey = createPublicKey(key);
  const raw = ed25519PublicKeyRaw(publicKey);
  return {
    publicKey,
    publicKeyRawBase64: raw.toString("base64"),
    keyId: `ed25519:${sha256Hex(raw).slice(0, 16)}`,
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString()
  };
}

export interface LoadedAttestationKey {
  readonly privateKey: KeyObject;
  readonly publicKey: KeyObject;
  readonly keyId: string;
  readonly publicKeyRawBase64: string;
  readonly publicKeyPem: string;
  readonly path: string;
}

/**
 * Load the server attestation key from a PEM file (explicit path or
 * CAPSULE_SIGNING_KEY_PATH). The file must contain a PKCS#8 Ed25519 private
 * key. Wallet keys and Ethereum secp256k1 keys are rejected.
 */
export function loadAttestationKey(options: { readonly path?: string; readonly env?: NodeJS.ProcessEnv } = {}): LoadedAttestationKey {
  const env = options.env ?? process.env;
  const configured = options.path ?? (env[ATTESTATION_KEY_ENV]?.trim() || DEFAULT_ATTESTATION_KEY_PATH);
  let pem: string;
  try {
    pem = readFileSync(configured, "utf8");
  } catch {
    throw new CapsuleError("KEY_ERROR", `Attestation key file not found or unreadable (${ATTESTATION_KEY_ENV} or default .secrets path). Generate a server Ed25519 key; never use a wallet key.`);
  }
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey({ key: pem, format: "pem" });
  } catch {
    throw new CapsuleError("KEY_ERROR", "Attestation key file is not a valid PEM private key");
  }
  if (privateKey.type !== "private" || privateKey.asymmetricKeyType !== "ed25519") {
    throw new CapsuleError("KEY_ERROR", "Attestation key must be an Ed25519 private key, not a wallet or other key type");
  }
  const publicKey = createPublicKey(privateKey);
  const raw = ed25519PublicKeyRaw(publicKey);
  return {
    privateKey,
    publicKey,
    keyId: `ed25519:${sha256Hex(raw).slice(0, 16)}`,
    publicKeyRawBase64: raw.toString("base64"),
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    path: configured
  };
}

/** Generate and store a new PEM attestation key (owner-only permissions, refuses to overwrite). */
export function writeNewAttestationKeyFile(filePath: string): AttestationKeyPair {
  const pair = generateAttestationKeyPair();
  try {
    mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
    writeFileSync(filePath, pair.privateKeyPem, { encoding: "utf8", mode: 0o600, flag: "wx" });
  } catch {
    throw new CapsuleError("KEY_ERROR", "Could not write the attestation key file (it may already exist)");
  }
  return pair;
}

/** Sign a contentHash string with Ed25519; returns a signature entry. */
export function signContentHashEd25519(
  contentHash: string,
  signer: Ed25519SignerInput,
  options: { readonly signedAt?: string } = {}
): Ed25519Signature {
  if (!isValidContentHash(contentHash)) {
    throw new CapsuleError("INVALID_INPUT", "contentHash must have the form sha256:<64 lowercase hex>");
  }
  const key = resolvePrivateKey(signer);
  const identity = publicIdentityFromPrivateKey(key);
  let sig: Buffer;
  try {
    sig = cryptoSign(null, Buffer.from(contentHash, "utf8"), key);
  } catch {
    throw new CapsuleError("KEY_ERROR", "Ed25519 signing failed");
  }
  if (sig.length !== 64) throw new CapsuleError("KEY_ERROR", "Ed25519 signing produced an unexpected length");
  return {
    alg: "ed25519",
    keyId: identity.keyId,
    publicKey: identity.publicKeyRawBase64,
    sig: sig.toString("base64"),
    ...(options.signedAt === undefined ? {} : { signedAt: options.signedAt })
  };
}

/** Verify an Ed25519 signature entry against the `sha256:<hex>` contentHash. Never throws. */
export function verifyEd25519Signature(contentHash: string, signature: Ed25519Signature): boolean {
  try {
    if (!isValidContentHash(contentHash)) return false;
    if (typeof signature.publicKey !== "string" || !RAW_PUBLIC_KEY_RE.test(signature.publicKey)) return false;
    const raw = Buffer.from(signature.publicKey, "base64");
    if (raw.length !== 32) return false;
    const publicKey = publicKeyFromRaw(raw);
    if (attestationKeyId(publicKey) !== signature.keyId) return false;
    const sig = Buffer.from(signature.sig, "base64");
    if (sig.length !== 64 || sig.toString("base64") !== signature.sig) return false;
    return cryptoVerify(null, Buffer.from(contentHash, "utf8"), publicKey, sig);
  } catch {
    return false;
  }
}

/** Verify an EIP-191 author signature over the contentHash string. Verify only; never signs. */
export async function verifyEip191Signature(contentHash: string, signature: Eip191Signature): Promise<boolean> {
  try {
    if (!isValidContentHash(contentHash)) return false;
    const recovered = await recoverMessageAddress({
      message: contentHash,
      signature: signature.sig as `0x${string}`
    });
    return recovered.toLowerCase() === signature.signer.toLowerCase();
  } catch {
    return false;
  }
}

export interface SignCapsuleOptions {
  readonly anchor?: Anchor;
  readonly signedAt?: string;
}

type SignerList = Ed25519SignerInput | readonly Ed25519SignerInput[];

function signerArray(signers: SignerList): readonly Ed25519SignerInput[] {
  if (Array.isArray(signers)) {
    if (signers.length === 0) throw new CapsuleError("INVALID_INPUT", "At least one signer is required");
    return signers as readonly Ed25519SignerInput[];
  }
  return [signers as Ed25519SignerInput];
}

/**
 * Sign a capsule body (or extend an existing document) and return the full
 * document with `integrity`. The content hash is always recomputed from the
 * validated body. When an existing document is given, its declared hash must
 * match the recomputed hash and its existing signatures are preserved unless
 * superseded by a new signature for the same keyId.
 */
export function signCapsule(
  input: CapsuleBody | CapsuleDocument,
  signers: SignerList,
  options: SignCapsuleOptions = {}
): CapsuleDocument {
  const existingSignatures: CapsuleSignature[] = [];
  let body: CapsuleBody;
  if (Object.prototype.hasOwnProperty.call(input, "integrity")) {
    const document = parseCapsuleDocument(input);
    const declared = document.integrity.contentHash;
    const recomputed = computeContentHash(stripIntegrity(document));
    if (declared !== recomputed) throw new CapsuleHashMismatchError(declared, recomputed);
    body = stripIntegrity(document);
    existingSignatures.push(...document.integrity.signatures);
    const signatures = mergeSignatures(existingSignatures, signerArray(signers), recomputed, options.signedAt);
    const anchor = options.anchor ?? document.integrity.anchor;
    return parseCapsuleDocument({
      ...body,
      integrity: {
        contentHash: recomputed,
        signatures,
        ...(anchor === undefined ? {} : { anchor })
      }
    });
  }
  const parsedBody = parseCapsuleBody(input);
  body = parsedBody;
  const contentHash = computeContentHash(body);
  const signatures = mergeSignatures([], signerArray(signers), contentHash, options.signedAt);
  try {
    return parseCapsuleDocument({
      ...body,
      integrity: {
        contentHash,
        signatures,
        ...(options.anchor === undefined ? {} : { anchor: options.anchor })
      }
    });
  } catch (error) {
    if (error instanceof CapsuleSchemaError) {
      throw new CapsuleError("INVALID_INPUT", "Signed capsule failed schema validation; check anchor fields");
    }
    throw error;
  }
}

function mergeSignatures(
  existing: readonly CapsuleSignature[],
  signers: readonly Ed25519SignerInput[],
  contentHash: string,
  signedAt: string | undefined
): CapsuleSignature[] {
  const merged: CapsuleSignature[] = [...existing];
  for (const signer of signers) {
    const signature = signContentHashEd25519(contentHash, signer, signedAt === undefined ? {} : { signedAt });
    const index = merged.findIndex((entry) => entry.alg === "ed25519" && entry.keyId === signature.keyId);
    if (index >= 0) merged[index] = signature;
    else merged.push(signature);
  }
  return merged;
}

export interface AuthorSignatureInput {
  readonly signer: string;
  readonly sig: string;
  readonly signedAt?: string;
}

/**
 * Attach an author's EIP-191 signature to a signed document after verifying
 * it recovers to `signer`. The server never creates wallet signatures.
 */
export async function addAuthorSignature(document: CapsuleDocument, input: AuthorSignatureInput): Promise<CapsuleDocument> {
  const parsed = parseCapsuleDocument(document);
  const contentHash = parsed.integrity.contentHash;
  const signature: Eip191Signature = {
    alg: "eip191",
    signer: input.signer.toLowerCase(),
    sig: input.sig.toLowerCase(),
    ...(input.signedAt === undefined ? {} : { signedAt: input.signedAt })
  };
  const valid = await verifyEip191Signature(contentHash, signature);
  if (!valid) throw new CapsuleSignatureError("Author EIP-191 signature does not recover to the declared signer", { reason: "eip191-recovery-mismatch" });
  const others = parsed.integrity.signatures.filter((entry) => !(entry.alg === "eip191" && entry.signer === signature.signer));
  return parseCapsuleDocument({
    ...stripIntegrity(parsed),
    integrity: {
      contentHash: parsed.integrity.contentHash,
      signatures: [...others, signature],
      ...(parsed.integrity.anchor === undefined ? {} : { anchor: parsed.integrity.anchor })
    }
  });
}

/** Deterministic helper for tests: an Ed25519 key derived from a fixed 32-byte seed. */
export function attestationSignerFromSeed(seedHex: string): { readonly privateKey: KeyObject; readonly keyId: string; readonly publicKeyRawBase64: string } {
  const privateKey = privateKeyFromSeed(Buffer.from(seedHex, "hex"));
  const identity = publicIdentityFromPrivateKey(privateKey);
  return { privateKey, keyId: identity.keyId, publicKeyRawBase64: identity.publicKeyRawBase64 };
}

/** Random seed helper for tests (not used in production paths). */
export function randomSeedHex(): string {
  return randomBytes(32).toString("hex");
}

export type { CapsuleSignature };
