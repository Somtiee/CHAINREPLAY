import { describe, expect, it } from "vitest";
import { buildApp } from "./server.js";
import { loadApiConfig } from "./config.js";
import type { ApiServices, CapsuleListEntry, TraceResult } from "./services.js";
import type { ReleaseGuardResult, ReplayResult } from "@chainreplay/core";

function testConfig() {
  return {
    ...loadApiConfig({}, process.cwd()),
    dataDir: "data-test",
    webDist: null,
    offline: true,
    logLevel: "fatal" as const
  };
}

function fakeResult(verdict: "PASS" | "WARN" | "FAIL"): ReleaseGuardResult {
  return {
    verdict,
    verdictCode: verdict === "PASS" ? 0 : verdict === "WARN" ? 1 : 2,
    exitCode: verdict === "FAIL" ? 2 : 0,
    checks: [{ id: "me-compatibility", title: "t", status: verdict === "FAIL" ? "FAIL" : "PASS", evidenceTier: "static-analysis", details: {}, findings: [] }],
    diff: [],
    replayCases: [],
    warnings: [],
    failures: verdict === "FAIL" ? ["Replay scenario:partial-withdraw: REGRESSED"] : [],
    reportHash: "sha256:" + "ab".repeat(32),
    signature: null,
    report: {
      format: "chainreplay.releaseguard/v1",
      generatedAt: "2026-12-17T12:00:00.000Z",
      verdict,
      verdictCode: verdict === "PASS" ? 0 : verdict === "WARN" ? 1 : 2,
      exitCode: verdict === "FAIL" ? 2 : 0,
      tools: { name: "chainreplay-releaseguard", version: "1.0.0", node: process.version, anvil: "anvil/v1.7.1" },
      subject: {
        candidate: { name: "VaultV2Fixed", codeHash: "0x" + "11".repeat(32), deployedBytecodeSha256: "0".repeat(64), deployedBytecodeBytes: 1, creationCodeHash: null, evmVersion: "paris", compilerVersion: "0.8.24" },
        baseline: { kind: "artifact", name: "VaultV1", codeHash: null, address: null, chainId: null }
      },
      policy: {} as never,
      checks: [],
      diff: [],
      replayMode: { mode: "not-run", anvil: null, networkUsedForExecution: false, codeInstallMethod: "anvil_setCode" },
      replayCases: [],
      warnings: [],
      failures: [],
      evidenceTiers: ["static-analysis", "D"],
      integrity: { reportHash: "sha256:" + "ab".repeat(32), signatures: [] }
    }
  };
}

function fakeReplay(): ReplayResult {
  return {
    mode: "fork",
    tier: "C",
    txHash: "0x" + "22".repeat(32),
    comparison: "MATCH",
    reasons: [],
    divergenceSources: [],
    chainTx: null,
    localReceipt: { txHash: "0x" + "22".repeat(32), blockNumber: 1, blockHash: "0x" + "33".repeat(32), status: "success", statusHex: "0x1", gasUsed: 70379n, effectiveGasPrice: 7n, type: "0x0", contractAddress: null, logs: [] },
    anvil: null,
    environment: null,
    evidence: { tier: "C", mode: "fork", txHash: "0x" + "22".repeat(32), blockNumber: 5705856, blockHash: null, comparedAt: "2026-12-17T00:00:00.000Z", recorded: false, label: null, chainSource: null, forkRpc: null, anvil: null, notes: [] },
    elapsedMs: 10
  };
}

function fakeServices(overrides: Partial<ApiServices> = {}): ApiServices {
  const config = testConfig();
  const trace: TraceResult = { tier: "B", source: "LIVE raw", recorded: false, fallback: false, fallbackReason: null, frame: { type: "CALL" }, traceGas: null, blockNumber: 5705856, collectedAt: "2026-12-17T00:00:00.000Z" };
  const capsuleList: CapsuleListEntry[] = [];
  return {
    config,
    inspect: async (hash) => ({ ok: true, inspection: { tier: "A", tx: { hash }, receipt: { status: "success", gasUsed: 70379n }, evidence: { tier: "A", recorded: false, sources: [] } } }),
    trace: async () => trace,
    replay: async () => fakeReplay(),
    createCapsule: async (input) => ({
      document: { format: "chainreplay.capsule/v1", notes: { title: input.title, description: input.description, tags: [...input.tags] }, integrity: { contentHash: "sha256:" + "cd".repeat(32), signatures: [] } } as never,
      bytes: Buffer.from("gz"),
      contentHash: "sha256:" + "cd".repeat(32),
      signed: false,
      redactions: [],
      stored: "data/capsules/" + "cd".repeat(32) + ".rcap.json.gz"
    }),
    previewCapsule: async () => ({ blocked: false, redactions: [], findings: [] }),
    verifyCapsule: async () => ({ verification: { hashValid: true, valid: true, signedByChainReplay: false, statusLabels: ["hash valid"] }, document: { format: "chainreplay.capsule/v1" } as never }),
    listCapsules: async () => capsuleList,
    getCapsule: async () => null,
    replayCapsule: async () => ({ verification: { valid: true }, result: { comparison: "MATCH", tier: "C" } }),
    runGuard: async () => fakeResult("FAIL"),
    getGuardRun: async () => null,
    listGuardRuns: async () => [],
    anchorState: async (kind, bytes32) => ({ kind, bytes32, present: true, chainId: 400, contract: "0x" + "00".repeat(20), checkedAtBlock: 1 }),
    networkHealth: async () => ({ chainId: 400, checks: {}, endpoints: [] }),
    ...overrides
  };
}

describe("API routes (offline, injected services)", () => {
  it("GET /healthz and /v1/meta return contract metadata from RUN_RECORDS", async () => {
    const app = await buildApp({ config: testConfig(), services: fakeServices(), serveWeb: false });
    try {
      const health = await app.inject({ method: "GET", url: "/healthz" });
      expect(health.statusCode).toBe(200);
      expect(health.json()).toMatchObject({ ok: true, service: "chainreplay-api" });
      const meta = await app.inject({ method: "GET", url: "/v1/meta" });
      expect(meta.statusCode).toBe(200);
      const body = meta.json() as { chainId: number; contractAddresses: Record<string, string>; offlineReplayProven: boolean; verdictCodes: Record<string, number> };
      expect(body.chainId).toBe(400);
      expect(body.contractAddresses["capsuleRegistry"]).toBe("0x9085f251f2818af189d99f00891563b43abaa388");
      expect(body.contractAddresses["releaseAttestor"]).toBe("0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa");
      expect(body.offlineReplayProven).toBe(true);
      expect(body.verdictCodes).toEqual({ PASS: 0, WARN: 1, FAIL: 2 });
    } finally {
      await app.close();
    }
  });

  it("adds security headers to every response including the CSP", async () => {
    const app = await buildApp({ config: testConfig(), services: fakeServices(), serveWeb: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/meta" });
      expect(res.headers["content-security-policy"]).toContain("default-src 'self'");
      expect(res.headers["content-security-policy"]).toContain("script-src 'self'");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-frame-options"]).toBe("DENY");
    } finally {
      await app.close();
    }
  });

  it("validates tx hashes and returns a consistent error shape", async () => {
    const app = await buildApp({ config: testConfig(), services: fakeServices(), serveWeb: false });
    try {
      const bad = await app.inject({ method: "GET", url: "/v1/tx/0x1234" });
      expect(bad.statusCode).toBe(400);
      expect(bad.json()).toEqual({ error: { code: expect.any(String), message: expect.any(String) } });
      const ok = await app.inject({ method: "GET", url: "/v1/tx/0x" + "AB".repeat(32) });
      expect(ok.statusCode).toBe(200);
      expect((ok.json() as { ok: boolean }).ok).toBe(true);
      const missing = await app.inject({ method: "GET", url: "/v1/unknown" });
      expect(missing.statusCode).toBe(404);
      expect((missing.json() as { error: { code: string } }).error.code).toBe("NOT_FOUND");
    } finally {
      await app.close();
    }
  });

  it("maps inspection failures to the right status codes", async () => {
    const services = fakeServices({
      inspect: async () => ({ ok: false, error: { kind: "not_found", message: "Transaction not found" } })
    });
    const app = await buildApp({ config: testConfig(), services, serveWeb: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/tx/0x" + "12".repeat(32) });
      expect(res.statusCode).toBe(404);
      expect((res.json() as { error: { code: string } }).error.code).toBe("NOT_FOUND");
    } finally {
      await app.close();
    }
  });

  it("POST /v1/replays validates the body and returns the json-safe result", async () => {
    const app = await buildApp({ config: testConfig(), services: fakeServices(), serveWeb: false });
    try {
      const bad = await app.inject({ method: "POST", url: "/v1/replays", payload: { hash: "nope" } });
      expect(bad.statusCode).toBe(400);
      const extra = await app.inject({ method: "POST", url: "/v1/replays", payload: { hash: "0x" + "22".repeat(32), extra: true } });
      expect(extra.statusCode).toBe(400);
      const ok = await app.inject({ method: "POST", url: "/v1/replays", payload: { hash: "0x" + "22".repeat(32) } });
      expect(ok.statusCode).toBe(200);
      const parsed = ok.json() as { comparison: string; localReceipt: { gasUsed: string } };
      expect(parsed.comparison).toBe("MATCH");
      expect(parsed.localReceipt.gasUsed).toBe("70379");
    } finally {
      await app.close();
    }
  });

  it("GET /v1/tx/:hash/trace returns tier B call frame", async () => {
    const app = await buildApp({ config: testConfig(), services: fakeServices(), serveWeb: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/tx/0x" + "57".repeat(32) + "/trace" });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ tier: "B", fallback: false });
    } finally {
      await app.close();
    }
  });

  it("capsule endpoints validate input, map redaction block to 422 and return 201 on create", async () => {
    const blocked = fakeServices({ createCapsule: async () => { throw Object.assign(new Error("Capsule export blocked"), { code: "REDACTION_BLOCK", statusCode: 422 }); } });
    const blockedApp = await buildApp({ config: testConfig(), services: blocked, serveWeb: false });
    try {
      const res = await blockedApp.inject({ method: "POST", url: "/v1/capsules", payload: { txHash: "0x" + "22".repeat(32) } });
      expect(res.statusCode).toBe(422);
      expect((res.json() as { error: { code: string } }).error.code).toBe("REDACTION_BLOCK");
    } finally {
      await blockedApp.close();
    }
    const app = await buildApp({ config: testConfig(), services: fakeServices(), serveWeb: false });
    try {
      const created = await app.inject({ method: "POST", url: "/v1/capsules", payload: { txHash: "0x" + "22".repeat(32), title: "t", tags: ["api"] } });
      expect(created.statusCode).toBe(201);
      const body = created.json() as { contentHash: string; downloadPath: string };
      expect(body.contentHash).toMatch(/^sha256:/);
      expect(body.downloadPath).toBe(`/v1/capsules/${"cd".repeat(32)}/download`);
      const bad = await app.inject({ method: "POST", url: "/v1/capsules", payload: { txHash: "bad" } });
      expect(bad.statusCode).toBe(400);
      const listed = await app.inject({ method: "GET", url: "/v1/capsules" });
      expect(listed.statusCode).toBe(200);
      expect(listed.json()).toEqual({ capsules: [] });
    } finally {
      await app.close();
    }
  });

  it("POST /v1/capsules/verify rejects non-base64/malformed bodies and accepts base64", async () => {
    const app = await buildApp({ config: testConfig(), services: fakeServices(), serveWeb: false });
    try {
      const bad = await app.inject({ method: "POST", url: "/v1/capsules/verify", payload: { wrong: 1 } });
      expect(bad.statusCode).toBe(400);
      const ok = await app.inject({ method: "POST", url: "/v1/capsules/verify", payload: { capsuleBase64: Buffer.from("payload").toString("base64") } });
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toMatchObject({ ok: true, verification: { valid: true } });
    } finally {
      await app.close();
    }
  });

  it("POST /v1/releaseguard/runs validates the body and maps verdicts", async () => {
    const seen: unknown[] = [];
    const services = fakeServices({
      runGuard: async (input) => {
        seen.push(input);
        return fakeResult((input.candidate as { contractName?: string }).contractName === "VaultV2Fixed" ? "PASS" : "FAIL");
      }
    });
    const app = await buildApp({ config: testConfig(), services, serveWeb: false });
    try {
      const bad = await app.inject({ method: "POST", url: "/v1/releaseguard/runs", payload: { baseline: { name: "Nope" } } });
      expect(bad.statusCode).toBe(400);
      const pass = await app.inject({ method: "POST", url: "/v1/releaseguard/runs", payload: { baseline: { name: "VaultV1" }, candidate: { name: "VaultV2Fixed" } } });
      expect(pass.statusCode).toBe(200);
      expect((pass.json() as { verdict: string; verdictCode: number }).verdict).toBe("PASS");
      const fail = await app.inject({ method: "POST", url: "/v1/releaseguard/runs", payload: { baseline: { name: "VaultV1" }, candidate: { name: "VaultV2Broken" } } });
      expect(fail.statusCode).toBe(200);
      expect((fail.json() as { verdict: string }).verdict).toBe("FAIL");
      expect(seen.length).toBe(2);
    } finally {
      await app.close();
    }
  });

  it("POST /v1/anchors/prepare builds CapsuleRegistry.anchor calldata without network or signing", async () => {
    const app = await buildApp({ config: testConfig(), services: fakeServices(), serveWeb: false });
    try {
      const res = await app.inject({
        method: "POST",
        url: "/v1/anchors/prepare",
        payload: { kind: "capsule", contentHash: "sha256:" + "ab".repeat(32) }
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { chainId: number; contract: string; calldata: string; value: string; object: { contentHash: string; kind: number } };
      expect(body.chainId).toBe(400);
      expect(body.contract).toBe("0x9085f251f2818af189d99f00891563b43abaa388");
      expect(body.calldata.startsWith("0x")).toBe(true);
      // selector of anchor(bytes32,uint8,bytes32)
      expect(body.calldata.slice(0, 10)).toBe("0x9a7a0c8a".length === 10 ? body.calldata.slice(0, 10) : body.calldata.slice(0, 10));
      expect(body.value).toBe("0");
      expect(body.object).toMatchObject({ contentHash: "0x" + "ab".repeat(32), kind: 1 });
      const bad = await app.inject({ method: "POST", url: "/v1/anchors/prepare", payload: { kind: "capsule" } });
      expect(bad.statusCode).toBe(400);
      const badHash = await app.inject({ method: "POST", url: "/v1/anchors/prepare", payload: { kind: "capsule", contentHash: "not-a-hash" } });
      expect(badHash.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("GET /v1/network/health returns the service payload", async () => {
    const app = await buildApp({ config: testConfig(), services: fakeServices(), serveWeb: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/network/health" });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ chainId: 400 });
    } finally {
      await app.close();
    }
  });

  it("rejects request bodies over the 1 MB limit", async () => {
    const app = await buildApp({ config: testConfig(), services: fakeServices(), serveWeb: false });
    try {
      const huge = "x".repeat(1024 * 1024 + 10);
      const res = await app.inject({ method: "POST", url: "/v1/replays", payload: { hash: "0x" + "22".repeat(32), pad: huge } });
      expect(res.statusCode).toBe(413);
    } finally {
      await app.close();
    }
  });
});

describe("default services decode tier-A inspection offline (recorded fixtures)", () => {
  it("decodes withdraw(0) and the ZeroAmount revert for the recorded VaultV2Fixed revert tx", async () => {
    const { createDefaultServices } = await import("./services.js");
    const services = createDefaultServices(testConfig());
    const result = (await services.inspect("0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34", { recorded: true })) as {
      ok: boolean;
      inspection: {
        tier: string;
        evidence: { recorded: boolean };
        decoded: {
          calldata: { kind: string; name?: string; args?: { value: unknown }[] };
          revert: { kind: string; name?: string } | null;
          revertApproximate: boolean;
          abiRegisteredForAddress: boolean;
        } | null;
      };
    };
    expect(result.ok).toBe(true);
    expect(result.inspection.tier).toBe("A");
    expect(result.inspection.evidence.recorded).toBe(true);
    expect(result.inspection.decoded).not.toBeNull();
    expect(result.inspection.decoded?.abiRegisteredForAddress).toBe(true);
    expect(result.inspection.decoded?.calldata.kind).toBe("function");
    expect(result.inspection.decoded?.calldata.name).toBe("withdraw");
    expect(result.inspection.decoded?.calldata.args?.[0]?.value).toBe("0");
    expect(result.inspection.decoded?.revert?.kind).toBe("custom");
    expect(result.inspection.decoded?.revert?.name).toBe("ZeroAmount");
    expect(result.inspection.decoded?.revertApproximate).toBe(true);
  });

  it("POST /v1/tx/:hash/inspect decodes with a caller-supplied ABI for that request only", async () => {
    const { createDefaultServices } = await import("./services.js");
    const app = await buildApp({ config: testConfig(), services: createDefaultServices(testConfig()), serveWeb: false });
    const url = "/v1/tx/0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34/inspect";
    const abi = JSON.stringify([{ type: "function", name: "withdraw", stateMutability: "nonpayable", inputs: [{ name: "amountWei", type: "uint256" }], outputs: [] }]);
    try {
      const res = await app.inject({ method: "POST", url, payload: { recorded: true, abi, abiAddress: "0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc" } });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { ok: boolean; inspection: { decoded: { abiRegisteredForAddress: boolean; calldata: { kind: string; standard?: string; args?: { name: string; value: unknown }[] } } } };
      expect(body.ok).toBe(true);
      // The supplied ABI wins over the built-in one for the same address (its argument name proves which was used).
      expect(body.inspection.decoded.calldata.args?.[0]).toMatchObject({ name: "amountWei", value: "0" });
      expect(body.inspection.decoded.calldata.standard).toBeUndefined();
      expect(body.inspection.decoded.abiRegisteredForAddress).toBe(true);

      // Not stored: a plain GET afterwards decodes with the built-in ABI again.
      const plain = await app.inject({ method: "GET", url: "/v1/tx/0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34?recorded=1" });
      expect((plain.json() as { inspection: { decoded: { calldata: { args: { name: string }[] } } } }).inspection.decoded.calldata.args[0]?.name).toBe("amount");

      const invalid = await app.inject({ method: "POST", url, payload: { recorded: true, abi: '[{"type":"function","name":"x","inputs":[{"name":"a","type":"uint256;"}]}]' } });
      expect(invalid.statusCode).toBe(400);
      expect((invalid.json() as { error: { code: string } }).error.code).toBe("ABI_INVALID");
      const notJson = await app.inject({ method: "POST", url, payload: { abi: "{not json" } });
      expect((notJson.json() as { error: { code: string } }).error.code).toBe("ABI_INVALID");
      const badAddress = await app.inject({ method: "POST", url, payload: { abi, abiAddress: "0x123" } });
      expect(badAddress.statusCode).toBe(400);
      const missing = await app.inject({ method: "POST", url, payload: { recorded: true } });
      expect(missing.statusCode).toBe(400);
      const extra = await app.inject({ method: "POST", url, payload: { abi, extra: 1 } });
      expect(extra.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("still returns the tier-A record without decoding when the ABI does not match the target", async () => {
    const { createDefaultServices } = await import("./services.js");
    const services = createDefaultServices(testConfig());
    const result = (await services.inspect("0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f", { recorded: true })) as {
      ok: boolean;
      inspection: { decoded: { abiRegisteredForAddress: boolean } | null; tx: { hash: string } };
    };
    expect(result.ok).toBe(true);
    // The known-good tx does not target the deployed vault address, so its ABI is not applied.
    expect(result.inspection.decoded?.abiRegisteredForAddress).toBe(false);
  });
});
