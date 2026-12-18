/**
 * API configuration and shared helpers (no secrets; operator env only).
 */

import { resolve } from "node:path";
import type { FastifyRequest } from "fastify";

export interface ApiConfig {
  readonly host: string;
  readonly port: number;
  readonly dataDir: string;
  /** Directory of the built SPA (apps/web/dist) when present. */
  readonly webDist: string | null;
  readonly offline: boolean;
  readonly bodyLimit: number;
  readonly capsuleBodyLimit: number;
  readonly guardBodyLimit: number;
  readonly logLevel: "fatal" | "error" | "warn" | "info" | "debug";
  /** Optional permissive CORS origins for local tooling; empty means same-origin only. */
  readonly corsOrigins: readonly string[];
}

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): ApiConfig {
  const port = Number(env["API_PORT"] ?? env["PORT"] ?? 8787);
  const host = (env["API_HOST"] ?? "127.0.0.1").trim() || "127.0.0.1";
  const dataDir = resolve(cwd, env["CHAINREPLAY_DATA_DIR"]?.trim() || "data");
  const webDistEnv = env["CHAINREPLAY_WEB_DIST"]?.trim();
  const webDist = webDistEnv === undefined || webDistEnv === "" ? resolve(cwd, "apps", "web", "dist") : resolve(cwd, webDistEnv);
  const logLevelRaw = (env["API_LOG_LEVEL"] ?? "info").toLowerCase();
  const logLevel = (["fatal", "error", "warn", "info", "debug"] as const).includes(logLevelRaw as never) ? (logLevelRaw as ApiConfig["logLevel"]) : "info";
  return {
    host,
    port: Number.isSafeInteger(port) && port > 0 && port < 65536 ? port : 8787,
    dataDir,
    webDist,
    offline: env["CHAINREPLAY_OFFLINE"] === "1",
    bodyLimit: 1024 * 1024,
    capsuleBodyLimit: 20 * 1024 * 1024,
    guardBodyLimit: 2 * 1024 * 1024,
    logLevel,
    corsOrigins: (env["API_CORS_ORIGINS"] ?? "").split(",").map((item) => item.trim()).filter((item) => item.length > 0)
  };
}

export const IP_HASH_RE = /^0x[0-9a-f]{64}$/;
export const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
export const BYTES32_RE = /^0x[0-9a-f]{64}$/;

export function normalizeHash(value: string): string | null {
  const lower = value.trim().toLowerCase();
  return IP_HASH_RE.test(lower) ? lower : null;
}

/** Transport-safe JSON: bigint -> decimal string. */
export function jsonSafe(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => jsonSafe(item));
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key.startsWith("_")) continue;
    out[key] = jsonSafe(item);
  }
  return out;
}

/** Build a small in-memory mutation guard so adapters are not shared concurrently. */
export class KeyedLock {
  private readonly chains = new Map<string, Promise<unknown>>();

  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolveNext) => {
      release = resolveNext;
    });
    this.chains.set(key, previous.then(() => next));
    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.chains.get(key) === undefined) this.chains.delete(key);
    }
  }
}

/** Bounded concurrency semaphore (replay and ReleaseGuard jobs). */
export class Semaphore {
  private active = 0;
  private readonly waiters: (() => void)[] = [];

  constructor(private readonly max: number) {}

  get inFlight(): number {
    return this.active;
  }

  async acquire(): Promise<() => void> {
    if (this.active < this.max) {
      this.active += 1;
      return () => this.release();
    }
    await new Promise<void>((resolveWait) => this.waiters.push(resolveWait));
    return () => this.release();
  }

  private release(): void {
    const next = this.waiters.shift();
    if (next !== undefined) next();
    else this.active = Math.max(0, this.active - 1);
  }
}

/** Request id from Fastify (for logging correlation only; never echoed as a secret). */
export function requestIdOf(request: FastifyRequest): string {
  return typeof request.id === "string" ? request.id : "unknown";
}
