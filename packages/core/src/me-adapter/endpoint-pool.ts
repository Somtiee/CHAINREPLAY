/**
 * Endpoint pool: the only path from the adapter to the ME network.
 *
 * - per-host token bucket (default 4 requests/second, burst 8)
 * - exponential backoff with jitter on 403 / 429 / 5xx and network errors
 * - circuit breaker per endpoint, so a proxy that starts returning 403 is not
 *   hammered for an hour (measured during the Phase 01 audit)
 * - ordered failover: HTTPS first, then the configured plain-HTTP raw-IP host
 * - request timeout and response-size limit
 *
 * The pool never polls in a loop and never retries without bound.
 */

import { MeAdapterError } from "./errors.js";
import { endpointProvenance } from "./config.js";
import type { EndpointKind, EndpointProvenance, EndpointSpec } from "./types.js";

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
};

export class TokenBucket {
  private tokens: number;
  private lastRefill: number;

  constructor(
    readonly ratePerSecond: number,
    readonly burst: number,
    private readonly clock: Clock = systemClock
  ) {
    if (!(ratePerSecond > 0)) throw new MeAdapterError("INVALID_INPUT", "ratePerSecond must be > 0");
    if (!Number.isSafeInteger(burst) || burst < 1) throw new MeAdapterError("INVALID_INPUT", "burst must be >= 1");
    this.tokens = burst;
    this.lastRefill = clock.now();
  }

  private refill(): void {
    const now = this.clock.now();
    const elapsedMs = Math.max(0, now - this.lastRefill);
    if (elapsedMs === 0) return;
    this.tokens = Math.min(this.burst, this.tokens + (elapsedMs / 1000) * this.ratePerSecond);
    this.lastRefill = now;
  }

  /** Milliseconds until one token is available. 0 means available now. */
  delayUntilAvailable(): number {
    this.refill();
    if (this.tokens >= 1) return 0;
    return Math.ceil(((1 - this.tokens) / this.ratePerSecond) * 1000);
  }

  tryConsume(): boolean {
    this.refill();
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  async acquire(): Promise<void> {
    // The loop is bounded by real progress: each iteration waits > 0 ms or consumes.
    for (let guard = 0; guard < 1_000_000; guard += 1) {
      if (this.tryConsume()) return;
      const waitMs = this.delayUntilAvailable();
      await this.clock.sleep(Math.max(1, waitMs));
    }
    throw new MeAdapterError("CIRCUIT_OPEN", "Token bucket did not release a token");
  }
}

export interface EndpointHealth {
  readonly id: string;
  readonly url: string;
  readonly kind: EndpointKind;
  readonly transport: EndpointSpec["transport"];
  requests: number;
  successes: number;
  failures: number;
  consecutiveFailures: number;
  circuitOpenUntil: number | null;
  lastStatusCode: number | null;
  lastError: string | null;
  lastUsedAt: string | null;
  lastSuccessAt: string | null;
  totalBackoffMs: number;
}

export interface PoolSuccess {
  readonly ok: true;
  readonly status: number;
  readonly body: string;
  readonly endpoint: EndpointSpec;
  readonly source: EndpointProvenance;
  readonly durationMs: number;
  readonly attempts: number;
}

export type PoolErrorKind = "http" | "network" | "timeout" | "circuit_open" | "no_endpoints" | "response_too_large";

export interface PoolFailure {
  readonly ok: false;
  readonly error: {
    readonly kind: PoolErrorKind;
    readonly status: number | null;
    readonly message: string;
    readonly retryable: boolean;
  };
  readonly attempts: number;
  readonly endpointsTried: readonly string[];
}

export type PoolResult = PoolSuccess | PoolFailure;

/** Convert a pool failure into a typed adapter error; preserves the HTTP status. */
export function poolFailureToError(failure: PoolFailure["error"]): MeAdapterError {
  if (failure.kind === "network" && /CHAINREPLAY_OFFLINE/.test(failure.message)) {
    return new MeAdapterError("OFFLINE", "Live network access is disabled (CHAINREPLAY_OFFLINE=1)");
  }
  const code = failure.kind === "http" || failure.kind === "response_too_large" ? "HTTP_ERROR" : "RPC_ERROR";
  return new MeAdapterError(code, failure.message, {
    details: {
      kind: failure.kind,
      httpStatus: failure.status,
      retryable: failure.retryable
    }
  });
}

export interface EndpointPoolOptions {
  readonly endpoints: readonly EndpointSpec[];
  readonly ratePerSecond?: number;
  readonly burst?: number;
  readonly timeoutMs?: number;
  readonly maxResponseBytes?: number;
  readonly maxAttemptsPerEndpoint?: number;
  readonly backoffBaseMs?: number;
  readonly backoffMaxMs?: number;
  readonly circuitFailureThreshold?: number;
  readonly circuitCooldownMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly clock?: Clock;
  readonly random?: () => number;
  readonly offline?: boolean;
}

export interface PoolRequestInit {
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

type FailureState =
  | { readonly kind: "http"; readonly status: number; readonly message: string; readonly retryable: boolean }
  | { readonly kind: "network"; readonly status: null; readonly message: string; readonly retryable: boolean }
  | { readonly kind: "timeout"; readonly status: null; readonly message: string; readonly retryable: true }
  | {
      readonly kind: "response_too_large";
      readonly status: number;
      readonly message: string;
      readonly retryable: false;
    };

export class EndpointPool {
  private readonly endpoints: readonly EndpointSpec[];
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;
  private readonly maxAttemptsPerEndpoint: number;
  private readonly backoffBaseMs: number;
  private readonly backoffMaxMs: number;
  private readonly circuitFailureThreshold: number;
  private readonly circuitCooldownMs: number;
  private readonly clock: Clock;
  private readonly random: () => number;
  private readonly fetchImpl: typeof fetch | null;
  private readonly offline: boolean;
  private readonly buckets = new Map<string, TokenBucket>();
  private readonly health = new Map<string, EndpointHealth>();

  constructor(options: EndpointPoolOptions) {
    this.endpoints = options.endpoints;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.maxResponseBytes = options.maxResponseBytes ?? 50 * 1024 * 1024;
    this.maxAttemptsPerEndpoint = options.maxAttemptsPerEndpoint ?? 2;
    this.backoffBaseMs = options.backoffBaseMs ?? 250;
    this.backoffMaxMs = options.backoffMaxMs ?? 10_000;
    this.circuitFailureThreshold = options.circuitFailureThreshold ?? 3;
    this.circuitCooldownMs = options.circuitCooldownMs ?? 60_000;
    this.fetchImpl = options.fetchImpl ?? null;
    this.clock = options.clock ?? systemClock;
    this.random = options.random ?? Math.random;
    this.offline = options.offline ?? process.env["CHAINREPLAY_OFFLINE"] === "1";

    const rate = options.ratePerSecond ?? 4;
    const burst = options.burst ?? 8;
    for (const spec of this.endpoints) {
      this.health.set(spec.id, {
        id: spec.id,
        url: spec.url,
        kind: spec.kind,
        transport: spec.transport,
        requests: 0,
        successes: 0,
        failures: 0,
        consecutiveFailures: 0,
        circuitOpenUntil: null,
        lastStatusCode: null,
        lastError: null,
        lastUsedAt: null,
        lastSuccessAt: null,
        totalBackoffMs: 0
      });
      const host = new URL(spec.url).hostname;
      if (!this.buckets.has(host)) {
        // One bucket per hostname: the three raw-IP services share 118.175.0.249.
        this.buckets.set(host, new TokenBucket(rate, burst, this.clock));
      }
    }
  }

  healthReport(): EndpointHealth[] {
    return [...this.health.values()].map((entry) => ({ ...entry }));
  }

  resetHealth(): void {
    for (const entry of this.health.values()) {
      entry.requests = 0;
      entry.successes = 0;
      entry.failures = 0;
      entry.consecutiveFailures = 0;
      entry.circuitOpenUntil = null;
      entry.lastStatusCode = null;
      entry.lastError = null;
      entry.lastUsedAt = null;
      entry.lastSuccessAt = null;
      entry.totalBackoffMs = 0;
    }
  }

  endpointFor(kind: EndpointKind): readonly EndpointSpec[] {
    return this.endpoints.filter((spec) => spec.kind === kind);
  }

  /** Perform a request for the first healthy endpoint of `kind`, with bounded retries. */
  async request(kind: EndpointKind, path: string, init: PoolRequestInit = {}): Promise<PoolResult> {
    const candidates = this.endpoints.filter((spec) => spec.kind === kind);
    if (candidates.length === 0) {
      return {
        ok: false,
        error: { kind: "no_endpoints", status: null, message: `No endpoints configured for ${kind}`, retryable: false },
        attempts: 0,
        endpointsTried: []
      };
    }

    let attempts = 0;
    const tried: string[] = [];
    let lastFailure: FailureState | null = null;
    let sawCircuitOpen = false;

    for (const spec of candidates) {
      const state = this.health.get(spec.id);
      if (state === undefined) continue;
      if (this.isCircuitOpen(state)) {
        sawCircuitOpen = true;
        continue;
      }
      tried.push(spec.id);
      for (let attempt = 1; attempt <= this.maxAttemptsPerEndpoint; attempt += 1) {
        attempts += 1;
        const outcome = await this.attempt(spec, state, path, init);
        if (outcome.ok) {
          return { ...outcome, attempts };
        }
        lastFailure = outcome.error;
        if (!outcome.error.retryable) {
          return { ok: false, error: outcome.error, attempts, endpointsTried: tried };
        }
        if (attempt < this.maxAttemptsPerEndpoint) {
          const delay = this.backoffMs(attempt);
          state.totalBackoffMs += delay;
          await this.clock.sleep(delay);
        }
      }
    }

    if (lastFailure === null) {
      return {
        ok: false,
        error: {
          kind: "circuit_open",
          status: null,
          message: sawCircuitOpen
            ? `All ${kind} endpoints are circuit-open`
            : `No usable ${kind} endpoint`,
          retryable: true
        },
        attempts,
        endpointsTried: tried
      };
    }
    return { ok: false, error: lastFailure, attempts, endpointsTried: tried };
  }

  private isCircuitOpen(state: EndpointHealth): boolean {
    if (state.circuitOpenUntil === null) return false;
    if (this.clock.now() < state.circuitOpenUntil) return true;
    // Cooldown elapsed: half-open. The next failure re-opens immediately.
    state.circuitOpenUntil = null;
    state.consecutiveFailures = 0;
    return false;
  }

  private backoffMs(attempt: number): number {
    const exponential = this.backoffBaseMs * 2 ** Math.max(0, attempt - 1);
    const jitter = 0.5 + this.random() * 0.5;
    return Math.min(this.backoffMaxMs, Math.round(exponential * jitter));
  }

  private markFailure(state: EndpointHealth, failure: FailureState): void {
    state.failures += 1;
    state.consecutiveFailures += 1;
    state.lastStatusCode = failure.status;
    state.lastError = failure.message.slice(0, 300);
    if (state.consecutiveFailures >= this.circuitFailureThreshold) {
      state.circuitOpenUntil = this.clock.now() + this.circuitCooldownMs;
    }
  }

  private async attempt(
    spec: EndpointSpec,
    state: EndpointHealth,
    path: string,
    init: PoolRequestInit
  ): Promise<{ ok: true; status: number; body: string; endpoint: EndpointSpec; source: EndpointProvenance; durationMs: number } | { ok: false; error: FailureState }> {
    const started = this.clock.now();
    state.requests += 1;
    state.lastUsedAt = new Date(this.clock.now()).toISOString();
    const bucket = this.buckets.get(new URL(spec.url).hostname);
    if (bucket !== undefined) await bucket.acquire();

    if (this.fetchImpl === null && this.offline) {
      const failure: FailureState = {
        kind: "network",
        status: null,
        message: "CHAINREPLAY_OFFLINE=1: live network access is disabled",
        retryable: false
      };
      this.markFailure(state, failure);
      return { ok: false, error: failure };
    }

    const url = new URL(path.startsWith("/") ? path : `/${path}`, `${spec.url}/`).toString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("request timeout")), this.timeoutMs);
    try {
      const fetchFn = this.fetchImpl ?? globalThis.fetch;
      const response = await fetchFn(url, {
        method: init.method ?? "GET",
        headers: { accept: "application/json", ...(init.headers ?? {}) },
        ...(init.body === undefined ? {} : { body: init.body }),
        signal: controller.signal
      });
      const body = await response.text();
      const bytes = Buffer.byteLength(body, "utf8");
      if (bytes > this.maxResponseBytes) {
        const failure: FailureState = {
          kind: "response_too_large",
          status: response.status,
          message: `Response body ${bytes} bytes exceeds limit ${this.maxResponseBytes}`,
          retryable: false
        };
        this.markFailure(state, failure);
        return { ok: false, error: failure };
      }
      state.lastStatusCode = response.status;
      if (response.status >= 200 && response.status < 300) {
        state.successes += 1;
        state.consecutiveFailures = 0;
        state.circuitOpenUntil = null;
        state.lastSuccessAt = new Date(this.clock.now()).toISOString();
        return {
          ok: true,
          status: response.status,
          body,
          endpoint: spec,
          source: endpointProvenance(spec),
          durationMs: this.clock.now() - started
        };
      }
      const retryable = response.status === 403 || response.status === 429 || response.status >= 500;
      const failure: FailureState = {
        kind: "http",
        status: response.status,
        message: `HTTP ${response.status} from ${new URL(spec.url).host}`,
        retryable
      };
      this.markFailure(state, failure);
      return { ok: false, error: failure };
    } catch (error) {
      const aborted = controller.signal.aborted;
      const name = error instanceof Error ? error.name : "";
      const isTimeout = aborted || name === "TimeoutError" || name === "AbortError";
      const failure: FailureState = {
        kind: isTimeout ? "timeout" : "network",
        status: null,
        message: isTimeout ? `Request timed out after ${this.timeoutMs} ms` : `Network error: ${String(error).slice(0, 200)}`,
        retryable: true
      };
      this.markFailure(state, failure);
      return { ok: false, error: failure };
    } finally {
      clearTimeout(timer);
    }
  }
}
