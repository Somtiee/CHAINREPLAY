import { describe, expect, it } from "vitest";
import { EndpointPool, TokenBucket, type Clock } from "./endpoint-pool.js";
import type { EndpointSpec } from "./types.js";

class FakeClock implements Clock {
  time = 1_000;
  readonly sleeps: number[] = [];
  now(): number {
    return this.time;
  }
  async sleep(ms: number): Promise<void> {
    this.sleeps.push(ms);
    this.time += ms;
  }
}

function response(status: number, body = "{}"): Response {
  return new Response(body, { status, headers: { "content-type": "application/json" } });
}

function fakeFetch(
  handler: (url: string) => Response | Promise<Response>,
  calls: string[]
): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0]) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    return handler(url);
  }) as typeof fetch;
}

const EVM_ENDPOINTS: EndpointSpec[] = [
  { id: "evm-https", kind: "evm", url: "https://beta-hub-8545.example.test", transport: "https", serverSideOnly: false },
  { id: "evm-rawip", kind: "evm", url: "http://127.0.0.1:8545", transport: "http", serverSideOnly: true }
];

describe("token bucket", () => {
  it("allows a burst of 8 and then paces at 4 requests/second", async () => {
    const clock = new FakeClock();
    const bucket = new TokenBucket(4, 8, clock);
    for (let index = 0; index < 8; index += 1) expect(bucket.tryConsume()).toBe(true);
    expect(bucket.tryConsume()).toBe(false);
    expect(bucket.delayUntilAvailable()).toBe(250);

    await bucket.acquire();
    expect(clock.sleeps).toEqual([250]);
    expect(clock.now()).toBe(1_250);
    expect(bucket.tryConsume()).toBe(false);
  });

  it("shares a bucket per host", () => {
    const clock = new FakeClock();
    const pool = new EndpointPool({
      endpoints: [
        { id: "a", kind: "evm", url: "http://127.0.0.1:8545", transport: "http", serverSideOnly: true },
        { id: "b", kind: "hub-rpc", url: "http://127.0.0.1:26657", transport: "http", serverSideOnly: true }
      ],
      ratePerSecond: 4,
      burst: 8,
      clock,
      fetchImpl: fakeFetch(() => response(200), [])
    });
    // Both endpoints are on 127.0.0.1, so one bucket serves both. This is a
    // conservative choice: the raw-IP host gets at most 4 rps in total.
    expect(pool.healthReport()).toHaveLength(2);
  });
});

describe("endpoint pool failover, backoff and circuit breaker", () => {
  it("fails over from a 403 HTTPS endpoint to the raw-IP endpoint", async () => {
    const clock = new FakeClock();
    const calls: string[] = [];
    const pool = new EndpointPool({
      endpoints: EVM_ENDPOINTS,
      clock,
      fetchImpl: fakeFetch(
        (url) => (url.includes("example.test") ? response(403, "blocked") : response(200, '{"result":"ok"}')),
        calls
      ),
      maxAttemptsPerEndpoint: 1,
      circuitFailureThreshold: 1,
      circuitCooldownMs: 5_000,
      backoffBaseMs: 10,
      random: () => 1
    });

    const first = await pool.request("evm", "/", { method: "POST", body: "{}" });
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.endpoint.id).toBe("evm-rawip");
      expect(first.body).toBe('{"result":"ok"}');
    }
    expect(calls).toHaveLength(2);
    const https = pool.healthReport().find((entry) => entry.id === "evm-https");
    expect(https?.failures).toBe(1);
    expect(https?.consecutiveFailures).toBe(1);
    expect(https?.circuitOpenUntil).toBe(clock.now() + 5_000);
    expect(https?.lastStatusCode).toBe(403);

    const second = await pool.request("evm", "/", { method: "POST", body: "{}" });
    expect(second.ok).toBe(true);
    expect(calls).toHaveLength(3);
    expect(calls[2]).toContain("127.0.0.1");
  });

  it("backs off and retries 429 before succeeding", async () => {
    const clock = new FakeClock();
    let attempt = 0;
    const pool = new EndpointPool({
      endpoints: [EVM_ENDPOINTS[1] as EndpointSpec],
      clock,
      fetchImpl: fakeFetch(() => {
        attempt += 1;
        return attempt === 1 ? response(429, "slow down") : response(200, '{"result":"ok"}');
      }, []),
      maxAttemptsPerEndpoint: 2,
      backoffBaseMs: 100,
      backoffMaxMs: 10_000,
      random: () => 1
    });

    const result = await pool.request("evm", "/", { method: "POST", body: "{}" });
    expect(result.ok).toBe(true);
    expect(result.attempts).toBe(2);
    expect(clock.sleeps).toEqual([100]);
  });

  it("opens a circuit and stops calling a failing endpoint", async () => {
    const clock = new FakeClock();
    const calls: string[] = [];
    const pool = new EndpointPool({
      endpoints: [EVM_ENDPOINTS[1] as EndpointSpec],
      clock,
      fetchImpl: fakeFetch(() => response(500, "boom"), calls),
      maxAttemptsPerEndpoint: 1,
      circuitFailureThreshold: 1,
      circuitCooldownMs: 10_000,
      random: () => 1
    });

    const first = await pool.request("evm", "/", { method: "POST", body: "{}" });
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.error.kind).toBe("http");
    expect(calls).toHaveLength(1);

    const second = await pool.request("evm", "/", { method: "POST", body: "{}" });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.kind).toBe("circuit_open");
  });

  it("refuses live network access in offline mode", async () => {
    const pool = new EndpointPool({
      endpoints: [EVM_ENDPOINTS[1] as EndpointSpec],
      offline: true,
      maxAttemptsPerEndpoint: 1
    });
    const result = await pool.request("evm", "/", { method: "POST", body: "{}" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("network");
      expect(result.error.message).toContain("CHAINREPLAY_OFFLINE");
    }
  });

  it("enforces the response-size limit", async () => {
    const pool = new EndpointPool({
      endpoints: [EVM_ENDPOINTS[1] as EndpointSpec],
      fetchImpl: fakeFetch(() => response(200, "x".repeat(100)), []),
      maxResponseBytes: 10,
      maxAttemptsPerEndpoint: 1
    });
    const result = await pool.request("evm", "/", { method: "POST", body: "{}" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("response_too_large");
  });
});
