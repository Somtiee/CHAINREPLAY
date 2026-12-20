/**
 * File storage helpers for ReplayCapsules (reduced scope §6: files under
 * `data/`, no database).
 *
 * Capsules are stored content-addressed at
 *   <dataDir>/capsules/<sha256-hex>.rcap.json.gz
 * where <sha256-hex> is the 64 lowercase hex digest from
 * `integrity.contentHash` (without the `sha256:` prefix). The file name is
 * validated against `^[0-9a-f]{64}$` so a caller can never traverse paths.
 * Writes are atomic (temp file in the same directory + rename) and size
 * checked. Secrets are never written to logs or error messages.
 */

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { CapsuleError, CapsuleSizeLimitError } from "./errors.js";
import { computeContentHash, isValidContentHash, stripIntegrity } from "./hash.js";
import { importCapsule, parseCapsuleJsonText, type ImportCapsuleOptions, type ImportedCapsule } from "./capsule.js";
import { MAX_COMPRESSED_BYTES, MAX_EXPANDED_BYTES, parseCapsuleDocument, type CapsuleDocument } from "./schema.js";

export const CAPSULE_STORAGE_SUBDIR = "capsules" as const;
export const CAPSULE_FILE_SUFFIX = ".rcap.json.gz" as const;
const HASH_FILE_RE = /^([0-9a-f]{64})\.rcap\.json\.gz$/;

export interface CapsuleStorageOptions {
  /** Root data directory (default `CHAINREPLAY_DATA_DIR` or `data`). */
  readonly dataDir?: string;
}

/** Resolve the capsules directory under the data dir. */
export function capsuleStorageDir(options: CapsuleStorageOptions = {}): string {
  const base = options.dataDir ?? process.env["CHAINREPLAY_DATA_DIR"]?.trim() ?? "data";
  return resolve(base, CAPSULE_STORAGE_SUBDIR);
}

/** Validate a content hash or bare hex digest and return the bare 64-hex file key. */
export function capsuleFileKey(contentHash: string): string {
  const text = contentHash.startsWith("sha256:") ? contentHash.slice(7) : contentHash;
  if (!/^[0-9a-f]{64}$/.test(text)) {
    throw new CapsuleError("INVALID_INPUT", "Capsule storage key must be a lowercase SHA-256 hex digest");
  }
  return text;
}

/** Safe absolute path for a capsule key; rejects any other key. */
export function capsuleFilePath(contentHash: string, options: CapsuleStorageOptions = {}): string {
  return join(capsuleStorageDir(options), `${capsuleFileKey(contentHash)}${CAPSULE_FILE_SUFFIX}`);
}

function sha256HexOf(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export interface StoredCapsule {
  readonly contentHash: string;
  readonly key: string;
  readonly filePath: string;
  /** SHA-256 of the stored compressed bytes (content-addressed file name uses the contentHash, not this). */
  readonly fileSha256: string;
  readonly bytes: number;
}

/**
 * Store exported capsule bytes (`exportCapsule` output) atomically under
 * `data/capsules/<contentHash-hex>.rcap.json.gz`. Rejects bytes that do not
 * decompress/validate or whose canonical content hash does not match the
 * file key. Refuses to overwrite an existing different file.
 */
export function writeCapsuleFile(contentHash: string, compressed: Uint8Array, options: CapsuleStorageOptions = {}): StoredCapsule {
  const key = capsuleFileKey(contentHash);
  if (!isValidContentHash(`sha256:${key}`)) throw new CapsuleError("INVALID_INPUT", "Invalid capsule content hash");
  if (compressed.length === 0) throw new CapsuleError("INVALID_INPUT", "Capsule bytes are empty");
  if (compressed.length > MAX_COMPRESSED_BYTES) {
    throw new CapsuleSizeLimitError(`Capsule compressed size exceeds the ${MAX_COMPRESSED_BYTES} byte limit`, {
      limit: MAX_COMPRESSED_BYTES,
      actual: compressed.length
    });
  }
  const dir = capsuleStorageDir(options);
  mkdirSync(dir, { recursive: true });
  const target = join(dir, `${key}${CAPSULE_FILE_SUFFIX}`);
  if (existsSync(target)) {
    const existing = readFileSync(target);
    if (sha256HexOf(existing) === sha256HexOf(compressed)) {
      return { contentHash: `sha256:${key}`, key, filePath: target, fileSha256: sha256HexOf(existing), bytes: existing.length };
    }
    throw new CapsuleError("STORAGE_ERROR", "A different capsule file already exists for this content hash", { reason: "storage-conflict" });
  }
  const tmp = join(dir, `.${key}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(tmp, compressed, { mode: 0o600 });
    renameSync(tmp, target);
  } catch {
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {
      // ignore cleanup failure
    }
    throw new CapsuleError("STORAGE_ERROR", "Could not write capsule file");
  }
  return { contentHash: `sha256:${key}`, key, filePath: target, fileSha256: sha256HexOf(compressed), bytes: compressed.length };
}

/** Store a validated capsule document. Its declared content hash must recompute correctly. */
export function storeCapsuleDocument(document: CapsuleDocument, compressed: Uint8Array, options: CapsuleStorageOptions = {}): StoredCapsule {
  const parsed = parseCapsuleDocument(document);
  const computed = computeContentHash(stripIntegrity(parsed));
  if (parsed.integrity.contentHash !== computed) {
    throw new CapsuleError("HASH_MISMATCH", "Capsule content hash does not match the recomputed hash; refusing to store");
  }
  return writeCapsuleFile(computed, compressed, options);
}

/** Read raw compressed bytes for a content hash. Never follows arbitrary paths. */
export function readCapsuleBytes(contentHash: string, options: CapsuleStorageOptions = {}): Buffer {
  const key = capsuleFileKey(contentHash);
  const path = capsuleFilePath(key, options);
  if (!existsSync(path)) throw new CapsuleError("NOT_FOUND", "Capsule file not found", { reason: "not-found" });
  const stats = statSync(path);
  if (!stats.isFile()) throw new CapsuleError("STORAGE_ERROR", "Capsule path is not a regular file", { reason: "not-a-file" });
  if (stats.size > MAX_COMPRESSED_BYTES) {
    throw new CapsuleSizeLimitError(`Stored capsule exceeds the ${MAX_COMPRESSED_BYTES} byte limit`, {
      limit: MAX_COMPRESSED_BYTES,
      actual: stats.size
    });
  }
  return readFileSync(path);
}

/** Read and validate a stored capsule (full import checks: size, ratio, schema, hash, signatures). */
export async function readCapsuleFile(contentHash: string, options: ImportCapsuleOptions & CapsuleStorageOptions = {}): Promise<ImportedCapsule> {
  const bytes = readCapsuleBytes(contentHash, options);
  const imported = await importCapsule(bytes, options);
  const expected = `sha256:${capsuleFileKey(contentHash)}`;
  if (imported.document.integrity.contentHash !== expected) {
    throw new CapsuleError("HASH_MISMATCH", "Stored capsule content hash does not match the requested key");
  }
  return imported;
}

/** Read a stored capsule as plain JSON text (for diagnostics/CLI). Validates schema and hash. */
export function readCapsuleJson(contentHash: string, options: CapsuleStorageOptions = {}): { readonly document: CapsuleDocument; readonly text: string } {
  const bytes = readCapsuleBytes(contentHash, options);
  let text: string;
  try {
    // Same hard expansion cap as importCapsule: a planted gzip bomb in the data directory cannot exhaust memory.
    text = gunzipSync(bytes, { maxOutputLength: MAX_EXPANDED_BYTES }).toString("utf8");
  } catch (error) {
    if (error instanceof Error && (error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") {
      throw new CapsuleSizeLimitError(`Stored capsule expanded size exceeds the ${MAX_EXPANDED_BYTES} byte limit`, { limit: MAX_EXPANDED_BYTES });
    }
    throw new CapsuleError("INVALID_CONTAINER", "Stored capsule is not a gzip-compressed JSON document");
  }
  const { document } = parseCapsuleJsonText(text);
  const expected = `sha256:${capsuleFileKey(contentHash)}`;
  if (document.integrity.contentHash !== expected) {
    throw new CapsuleError("HASH_MISMATCH", "Stored capsule content hash does not match the requested key");
  }
  return { document, text };
}

/** Delete a stored capsule. Returns false when it did not exist. */
export function deleteCapsuleFile(contentHash: string, options: CapsuleStorageOptions = {}): boolean {
  const path = capsuleFilePath(contentHash, options);
  if (!existsSync(path)) return false;
  try {
    unlinkSync(path);
    return true;
  } catch {
    throw new CapsuleError("STORAGE_ERROR", "Could not delete capsule file");
  }
}

export interface CapsuleListEntry {
  readonly contentHash: string;
  readonly key: string;
  readonly bytes: number;
  readonly filePath: string;
}

/** List stored capsules in deterministic key order. Only regular hashed filenames are returned. */
export function listCapsuleFiles(options: CapsuleStorageOptions = {}): readonly CapsuleListEntry[] {
  const dir = capsuleStorageDir(options);
  if (!existsSync(dir)) return [];
  const entries: CapsuleListEntry[] = [];
  for (const name of readdirSync(dir).sort()) {
    const match = HASH_FILE_RE.exec(name);
    if (match === null || match[1] === undefined) continue;
    const path = join(dir, name);
    try {
      const stats = statSync(path);
      if (!stats.isFile()) continue;
      entries.push({ contentHash: `sha256:${match[1]}`, key: match[1], bytes: stats.size, filePath: path });
    } catch {
      // skip entries that vanish concurrently
    }
  }
  return entries;
}
