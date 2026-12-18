#!/usr/bin/env node
// End-to-end API + UI smoke run for Task 10 (Windows cmd: node scripts\web-demo-check.mjs).
// Starts the built API server (serving apps/web/dist) on 127.0.0.1:8791, exercises
// the real demo flow over HTTP, then stops the server. Does not hit the live ME
// network for recorded paths; the replay/guard steps use loopback Anvil only.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const port = Number(process.env.DEMO_PORT ?? 8791);
const base = `http://127.0.0.1:${port}`;
const serverPath = resolve(root, "apps", "api", "dist", "server.js");
if (!existsSync(serverPath)) {
  console.error("apps/api/dist/server.js missing. Run pnpm api:build first.");
  process.exit(1);
}
const webIndex = resolve(root, "apps", "web", "dist", "index.html");
if (!existsSync(webIndex)) {
  console.error("apps/web/dist/index.html missing. Run pnpm web:build first.");
  process.exit(1);
}

const server = spawn(process.execPath, [serverPath], {
  cwd: root,
  env: { ...process.env, API_PORT: String(port), API_HOST: "127.0.0.1", API_LOG_LEVEL: "warn" },
  stdio: ["ignore", "pipe", "pipe"]
});
let serverLog = "";
server.stdout.on("data", (c) => (serverLog += c.toString()));
server.stderr.on("data", (c) => (serverLog += c.toString()));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitForServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`${base}/healthz`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await sleep(250);
  }
  throw new Error(`server did not start:\n${serverLog.slice(0, 800)}`);
}

async function j(method, path, body) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text.slice(0, 200) };
  }
  return { status: res.status, body: parsed, headers: res.headers };
}

const VAULT = "0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34";
const GOOD = "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f";

const out = {};
async function main() {
  await waitForServer();
  out.health = (await j("GET", "/healthz")).body;
  const rootRes = await fetch(`${base}/`);
  out.root = { status: rootRes.status, type: rootRes.headers.get("content-type"), csp: rootRes.headers.get("content-security-policy") };
  const meta = await j("GET", "/v1/meta");
  out.meta = { status: meta.status, chainId: meta.body.chainId, contracts: meta.body.contractAddresses };
  const missingHash = await j("GET", "/v1/tx/0x1234");
  out.invalidHash = { status: missingHash.status, body: missingHash.body };

  // Inspect (recorded fixture: no network)
  const inspect = await j("GET", `/v1/tx/${VAULT}?recorded=1`);
  out.inspectRecorded = {
    status: inspect.status,
    ok: inspect.body.ok,
    tier: inspect.body.inspection?.tier,
    recorded: inspect.body.inspection?.evidence?.recorded,
    status_: inspect.body.inspection?.receipt?.status,
    gasUsed: inspect.body.inspection?.receipt?.gasUsed,
    cosmos: inspect.body.inspection?.cosmos?.status
  };

  // Capsule create (recorded) -> list -> verify -> offline replay
  const created = await j("POST", "/v1/capsules", { txHash: GOOD, title: "API demo recorded capsule", tags: ["api-demo", "recorded"], recorded: true });
  out.capsuleCreate = {
    status: created.status,
    contentHash: created.body.contentHash,
    signed: created.body.signed,
    bytes: created.body.bytes,
    documentTier: created.body.document?.evidence?.map((e) => `${e.tier}:${e.kind}`)
  };
  if (created.status === 201) {
    const id = created.body.contentHash.slice(7);
    const detail = await j("GET", `/v1/capsules/${id}`);
    out.capsuleDetail = { status: detail.status, valid: detail.body.verification?.valid };
    const dl = await fetch(`${base}/v1/capsules/${id}/download`);
    const buf = Buffer.from(await dl.arrayBuffer());
    const verify = await j("POST", "/v1/capsules/verify", { capsuleBase64: buf.toString("base64") });
    out.capsuleVerify = { status: verify.status, valid: verify.body.verification?.valid, labels: verify.body.verification?.statusLabels };
    const replay = await j("POST", `/v1/capsules/${id}/replay`, {});
    out.capsuleReplay = {
      status: replay.status,
      comparison: replay.body.result?.comparison,
      localStatus: replay.body.result?.localReceipt?.status,
      gasUsed: replay.body.result?.localReceipt?.gasUsed,
      stateSource: replay.body.result?.stateSource,
      forkUrl: replay.body.result?.anvil?.nodeForkUrl,
      nonceAdjusted: replay.body.result?.nonceAdjusted
    };
  }

  // ReleaseGuard: Broken -> FAIL, Fixed -> PASS (tier D, local seeded Anvil)
  const broken = await j("POST", "/v1/releaseguard/runs", { baseline: { name: "VaultV1" }, candidate: { name: "VaultV2Broken" } });
  out.guardBroken = { status: broken.status, verdict: broken.body.verdict, verdictCode: broken.body.verdictCode, failures: broken.body.failures };
  const fixed = await j("POST", "/v1/releaseguard/runs", { baseline: { name: "VaultV1" }, candidate: { name: "VaultV2Fixed" } });
  out.guardFixed = { status: fixed.status, verdict: fixed.body.verdict, verdictCode: fixed.body.verdictCode, reportHash: fixed.body.reportHash, signed: fixed.body.signature !== null, cases: fixed.body.replayCases?.map((c) => `${c.id}:${c.outcome}`) };

  // Anchor prepare
  if (created.status === 201) {
    const prep = await j("POST", "/v1/anchors/prepare", { kind: "capsule", contentHash: created.body.contentHash });
    out.anchorPrepareCapsule = { status: prep.status, chainId: prep.body.chainId, contract: prep.body.contract, calldataPrefix: prep.body.calldata?.slice(0, 10), value: prep.body.value };
  }

  // Live read-only checks (throttled; skipped with CHAINREPLAY_DEMO_SKIP_LIVE=1)
  if (process.env.CHAINREPLAY_DEMO_SKIP_LIVE !== "1") {
    const health = await j("GET", "/v1/network/health");
    out.networkHealth = { status: health.status, chainId: health.body.checks?.chainId, hub: health.body.checks?.hub?.network ?? null, traceTx: health.body.checks?.traceTx?.reachable ?? null };
    const liveInspect = await j("GET", `/v1/tx/${GOOD}`);
    out.inspectLive = { status: liveInspect.status, ok: liveInspect.body.ok, tier: liveInspect.body.inspection?.tier, recorded: liveInspect.body.inspection?.evidence?.recorded, st: liveInspect.body.inspection?.receipt?.status, gasUsed: liveInspect.body.inspection?.receipt?.gasUsed };
    const replay = await j("POST", "/v1/replays", { hash: GOOD });
    out.replayLive = { status: replay.status, comparison: replay.body.comparison, onchain: replay.body.chainTx?.receipt?.gasUsed ?? null, local: replay.body.localReceipt?.gasUsed ?? null, anvil: replay.body.anvil?.version ?? null };
    const trace = await j("GET", `/v1/tx/${GOOD}/trace`);
    out.traceLive = { status: trace.status, tier: trace.body.tier, fallback: trace.body.fallback, hasFrame: trace.body.frame !== undefined };
  }

  console.log(JSON.stringify(out, null, 2));
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    server.kill();
    setTimeout(() => process.exit(process.exitCode ?? 0), 300);
  });
