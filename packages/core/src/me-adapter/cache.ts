/**
 * Disk cache for finalised chain data.
 *
 * CometBFT has instant finality, so block-keyed data never changes. Entries are
 * stored under `data/cache/<sha256>.json`:
 *   - the file name is a SHA-256 over a canonical key, never user text, so path
 *     traversal is impossible by construction;
 *   - writes are atomic (temp file + rename);
 *   - every entry carries provenance (endpoint, method, params, recordedAt) and
 *     is explicitly marked `source: "live"` or `source: "recorded"` with the
 *     `RECORDED` label for fixtures.
 *
 * Tests use a temp directory. Nothing depends on `data/` being pre-populated.
 */

import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { join, resolve } from "node:path";
import { MeAdapterError } from "./errors.js";
import type { EndpointTransport, SourceComponent } from "./types.js";

export interface RpcCacheKey {
  readonly evmChainId: number;
  readonly method: string;
  readonly params: readonly unknown[];
}

export interface BlockCacheKey {
  readonly evmChainId: number;
  readonly blockHash: string;
  readonly name: string;
}

export type CacheKey = RpcCacheKey | BlockCacheKey;

export interface CacheProvenance {
  readonly source: "live" | "recorded";
  readonly label?: "RECORDED";
  readonly component?: SourceComponent;
  readonly endpoint: string;
  readonly endpointHost: string;
  readonly endpointTransport?: EndpointTransport;
  readonly endpointFingerprint: string;
  readonly method: string;
  readonly params: readonly unknown[];
  readonly recordedAt: string;
}

export interface CacheEntry<T = unknown> {
  readonly schema: "chainreplay.cache/v1";
  readonly key: CacheKey;
  readonly keyHash: string;
  readonly provenance: CacheProvenance;
  readonly data: T;
}

export interface CacheHit<T = unknown> {
  readonly data: T;
  readonly provenance: CacheProvenance;
  readonly path: string;
  readonly recordedLabel: "RECORDED" | null;
}

export type CacheSetResult =
  | { readonly ok: true; readonly path: string; readonly bytes: number }
  | { readonly ok: false; readonly reason: "too_large" | "write_error" | "invalid_key"; readonly message: string };

export interface DiskCacheOptions {
  readonly dir: string;
  readonly maxEntries?: number;
  readonly maxEntryBytes?: number;
}

export interface DiskCacheStats {
  hits: number;
  misses: number;
  writes: number;
  pruned: number;
  errors: number;
}

const CACHE_SCHEMA = "chainreplay.cache/v1" as const;
const DEFAULT_MAX_ENTRIES = 10_000;
const DEFAULT_MAX_ENTRY_BYTES = 5 * 1024 * 1024;

function canonicalise(value: unknown): string {
  if (value === null) return "null";
  const type = typeof value;
  if (type === "boolean" || type === "number" || type === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalise(item)).join(",")}]`;
  if (type === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalise(record[key])}`).join(",")}}`;
  }
  throw new MeAdapterError("INVALID_INPUT", `Cache keys cannot contain ${type} values`);
}

export function rpcCacheKey(evmChainId: number, method: string, params: readonly unknown[]): RpcCacheKey {
  return { evmChainId, method, params };
}

export function blockCacheKey(evmChainId: number, blockHash: string, name: string): BlockCacheKey {
  return { evmChainId, blockHash: blockHash.toLowerCase(), name };
}

export function cacheKeyString(key: CacheKey): string {
  return canonicalise(key);
}

export function cacheKeyHash(key: CacheKey): string {
  return createHash("sha256").update(cacheKeyString(key), "utf8").digest("hex");
}

/** The on-disk name is always 64 lowercase hex characters + `.json`. */
export function cacheFileName(key: CacheKey): string {
  const hash = cacheKeyHash(key);
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new MeAdapterError("CACHE_ERROR", "Invalid cache key hash");
  return `${hash}.json`;
}

export class DiskCache {
  readonly dir: string;
  private readonly maxEntries: number;
  private readonly maxEntryBytes: number;
  private readonly stats: DiskCacheStats = { hits: 0, misses: 0, writes: 0, pruned: 0, errors: 0 };

  constructor(options: DiskCacheOptions) {
    this.dir = resolve(options.dir);
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.maxEntryBytes = options.maxEntryBytes ?? DEFAULT_MAX_ENTRY_BYTES;
    if (!Number.isSafeInteger(this.maxEntries) || this.maxEntries < 1) {
      throw new MeAdapterError("INVALID_INPUT", "maxEntries must be a positive integer");
    }
    if (!Number.isSafeInteger(this.maxEntryBytes) || this.maxEntryBytes < 1) {
      throw new MeAdapterError("INVALID_INPUT", "maxEntryBytes must be a positive integer");
    }
    mkdirSync(this.dir, { recursive: true });
  }

  statsSnapshot(): DiskCacheStats {
    return { ...this.stats };
  }

  get<T = unknown>(key: CacheKey): CacheHit<T> | null {
    const hash = cacheKeyHash(key);
    const file = join(this.dir, `${hash}.json`);
    if (!existsSync(file)) {
      this.stats.misses += 1;
      return null;
    }
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<CacheEntry<T>>;
      if (parsed.schema !== CACHE_SCHEMA || parsed.keyHash !== hash || parsed.provenance === undefined) {
        this.stats.misses += 1;
        return null;
      }
      this.stats.hits += 1;
      return {
        data: parsed.data as T,
        provenance: parsed.provenance,
        path: file,
        recordedLabel: parsed.provenance.source === "recorded" ? "RECORDED" : null
      };
    } catch {
      // A corrupt or unreadable entry is a cache miss, never a crash.
      this.stats.errors += 1;
      this.stats.misses += 1;
      return null;
    }
  }

  has(key: CacheKey): boolean {
    return existsSync(join(this.dir, `${cacheKeyHash(key)}.json`));
  }

  set<T>(key: CacheKey, data: T, provenance: CacheProvenance): CacheSetResult {
    let hash: string;
    try {
      hash = cacheKeyHash(key);
    } catch (error) {
      this.stats.errors += 1;
      return {
        ok: false,
        reason: "invalid_key",
        message: error instanceof Error ? error.message : String(error)
      };
    }
    const entry: CacheEntry<T> = {
      schema: CACHE_SCHEMA,
      key,
      keyHash: hash,
      provenance,
      data
    };
    let text: string;
    try {
      text = JSON.stringify(entry);
    } catch (error) {
      this.stats.errors += 1;
      return { ok: false, reason: "invalid_key", message: `Entry is not JSON-serialisable: ${String(error)}` };
    }
    const bytes = Buffer.byteLength(text, "utf8");
    if (bytes > this.maxEntryBytes) {
      return {
        ok: false,
        reason: "too_large",
        message: `Entry ${bytes} bytes exceeds limit ${this.maxEntryBytes}`
      };
    }
    const file = join(this.dir, `${hash}.json`);
    const tmp = join(this.dir, `.${hash}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
    try {
      writeFileSync(tmp, text, { encoding: "utf8", mode: 0o600 });
      try {
        renameSync(tmp, file);
      } catch {
        // Windows does not always replace an existing file with rename.
        if (existsSync(file)) unlinkSync(file);
        renameSync(tmp, file);
      }
      this.stats.writes += 1;
      this.pruneIfNeeded();
      return { ok: true, path: file, bytes };
    } catch (error) {
      this.stats.errors += 1;
      try {
        if (existsSync(tmp)) unlinkSync(tmp);
      } catch {
        /* best effort */
      }
      return { ok: false, reason: "write_error", message: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Remove the oldest entries when the cache is over its entry limit. */
  pruneIfNeeded(): number {
    let files: string[];
    try {
      files = readdirSync(this.dir).filter((name) => /^[0-9a-f]{64}\.json$/.test(name));
    } catch {
      this.stats.errors += 1;
      return 0;
    }
    const excess = files.length - this.maxEntries;
    if (excess <= 0) return 0;
    const byAge = files
      .map((name) => {
        const path = join(this.dir, name);
        let mtimeMs = 0;
        try {
          mtimeMs = statSync(path).mtimeMs;
        } catch {
          this.stats.errors += 1;
        }
        return { path, mtimeMs };
      })
      .sort((a, b) => a.mtimeMs - b.mtimeMs);
    let removed = 0;
    for (const item of byAge.slice(0, excess)) {
      try {
        unlinkSync(item.path);
        removed += 1;
      } catch {
        this.stats.errors += 1;
      }
    }
    this.stats.pruned += removed;
    return removed;
  }
}
