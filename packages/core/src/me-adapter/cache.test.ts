import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DiskCache,
  blockCacheKey,
  cacheFileName,
  cacheKeyHash,
  rpcCacheKey,
  type CacheProvenance
} from "./cache.js";

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "chainreplay-cache-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function provenance(overrides: Partial<CacheProvenance> = {}): CacheProvenance {
  return {
    source: "live",
    component: "evm-rpc",
    endpoint: "http://127.0.0.1:8545",
    endpointHost: "127.0.0.1:8545",
    endpointTransport: "http",
    endpointFingerprint: "ep_0123456789abcdef",
    method: "eth_getTransactionReceipt",
    params: ["0xabc"],
    recordedAt: "2026-12-17T00:00:00.000Z",
    ...overrides
  };
}

describe("disk cache keys", () => {
  it("hashes canonical keys to SHA-256 file names", () => {
    const key = rpcCacheKey(400, "eth_getTransactionReceipt", ["0xabc"]);
    const hash = cacheKeyHash(key);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(cacheFileName(key)).toBe(`${hash}.json`);
    expect(cacheKeyHash(rpcCacheKey(400, "eth_getTransactionReceipt", ["0xabc"]))).toBe(hash);
    expect(cacheKeyHash(rpcCacheKey(400, "eth_getTransactionReceipt", ["0xabd"]))).not.toBe(hash);
  });

  it("supports block-hash keyed entries", () => {
    const key = blockCacheKey(400, "0x618F05F72956137830B690D2B044D82FF832FC18207961E51FDFA7384574EB40", "block");
    expect(cacheKeyHash(key)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("never uses user text as a path", () => {
    const key = rpcCacheKey(400, "../../../../evil", ["..\\..\\escape"]);
    expect(cacheFileName(key)).toMatch(/^[0-9a-f]{64}\.json$/);
  });
});

describe("disk cache behaviour", () => {
  it("writes and reads an entry with provenance", () => {
    const cache = new DiskCache({ dir: tempDir() });
    const key = rpcCacheKey(400, "eth_getTransactionReceipt", ["0xabc"]);
    const written = cache.set(key, { status: "0x1" }, provenance());
    expect(written.ok).toBe(true);
    if (!written.ok) return;
    const hit = cache.get<{ status: string }>(key);
    expect(hit?.data).toEqual({ status: "0x1" });
    expect(hit?.provenance.endpointFingerprint).toBe("ep_0123456789abcdef");
    expect(hit?.recordedLabel).toBeNull();
    expect(cache.statsSnapshot().hits).toBe(1);
    const raw = JSON.parse(readFileSync(written.path, "utf8")) as Record<string, unknown>;
    expect(raw["schema"]).toBe("chainreplay.cache/v1");
  });

  it("marks recorded fixtures with the RECORDED label", () => {
    const cache = new DiskCache({ dir: tempDir() });
    const key = rpcCacheKey(400, "eth_getTransactionByHash", ["0xabc"]);
    cache.set(key, { ok: true }, provenance({ source: "recorded", label: "RECORDED" }));
    const hit = cache.get(key);
    expect(hit?.recordedLabel).toBe("RECORDED");
    expect(hit?.provenance.recordedAt).toBe("2026-12-17T00:00:00.000Z");
  });

  it("returns a miss for corrupt entries instead of throwing", () => {
    const dir = tempDir();
    const cache = new DiskCache({ dir });
    const key = rpcCacheKey(400, "eth_getBalance", ["0xabc", "0x1"]);
    writeFileSync(join(dir, cacheFileName(key)), "{not json", "utf8");
    expect(cache.get(key)).toBeNull();
    expect(cache.statsSnapshot().errors).toBe(1);
  });

  it("refuses entries above the size limit", () => {
    const cache = new DiskCache({ dir: tempDir(), maxEntryBytes: 20 });
    const result = cache.set(rpcCacheKey(400, "x", []), { value: "too long" }, provenance());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("too_large");
  });

  it("prunes oldest entries over the entry limit and leaves no temp files", () => {
    const cache = new DiskCache({ dir: tempDir(), maxEntries: 2 });
    for (let index = 0; index < 4; index += 1) {
      cache.set(rpcCacheKey(400, "m", [index]), { index }, provenance());
    }
    expect(cache.statsSnapshot().pruned).toBeGreaterThanOrEqual(2);
    const files = readdirSync(cache.dir);
    expect(files.filter((name) => name.endsWith(".json"))).toHaveLength(2);
    expect(files.filter((name) => name.endsWith(".tmp"))).toHaveLength(0);
  });
});
