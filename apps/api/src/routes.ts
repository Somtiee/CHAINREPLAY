/** Typed route handlers for the CHAINREPLAY API. */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { buildAttestCalldata, type CapsuleDocument, type ReleaseGuardResult, type ReplayResult } from "@chainreplay/core";
import { ApiError, apiError, sendError } from "./errors.js";
import { jsonSafe, normalizeHash } from "./config.js";
import {
  CAPSULE_REGISTRY_ADDRESS,
  CAPSULE_REGISTRY_ABI,
  ME_CHAIN_ID,
  ME_EXPLORER,
  ME_RPC_HTTPS,
  RELEASE_ATTESTOR_ADDRESS,
  RELEASE_ATTESTOR_ABI,
  WALLET_CHAIN_CONFIG,
  type ApiServices,
  type TraceResult
} from "./services.js";
import { encodeFunctionData } from "viem";

const hashParamSchema = z.object({ hash: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "expected 0x-prefixed 32-byte hash") });
const idParamSchema = z.object({ id: z.string().regex(/^(?:sha256:)?[a-f0-9]{64}$/, "expected a sha256 content hash") });
const bytes32Schema = z.string().regex(/^0x[0-9a-f]{64}$/, "expected lowercase 0x-prefixed 32-byte hex");

const replayBodySchema = z.object({ hash: z.string().regex(/^0x[0-9a-fA-F]{64}$/) }).strict();

/** The ABI document itself is capped at 1 MB by the core validator; JSON escaping can add overhead. */
const INSPECT_ABI_BODY_LIMIT = 2 * 1024 * 1024;
const inspectAbiBodySchema = z
  .object({
    recorded: z.boolean().optional(),
    /** ABI array, artifact object with an `abi` field, or either as JSON text. Validated strictly in core. */
    abi: z.union([z.array(z.unknown()), z.record(z.string(), z.unknown()), z.string().max(2 * 1024 * 1024)]),
    abiAddress: z.string().regex(/^0x[0-9a-fA-F]{40}$/, "expected a 0x-prefixed 20-byte address").optional()
  })
  .strict();

const capsuleCreateSchema = z
  .object({
    txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(20_000).optional(),
    tags: z.array(z.string().min(1).max(64)).max(32).optional(),
    recorded: z.boolean().optional(),
    previewOnly: z.boolean().optional()
  })
  .strict();

const releaseIdSchema = bytes32Schema.refine((value) => !/^0x0+$/.test(value), "releaseId must be non-zero");

const guardArtifactRefSchema = z.union([
  z.object({ name: z.enum(["VaultV1", "VaultV2Broken", "VaultV2Fixed"]) }).strict(),
  z.object({ artifact: z.record(z.string(), z.unknown()) }).strict()
]);

const guardRunSchema = z
  .object({
    baseline: guardArtifactRefSchema,
    candidate: guardArtifactRefSchema,
    policy: z.record(z.string(), z.unknown()).optional(),
    timeoutMs: z.number().int().min(1_000).max(600_000).optional(),
    /** Constructor arguments for creation-only artifacts (runtime code derived on local Anvil). */
    baselineConstructorArgs: z.array(z.unknown()).max(64).optional(),
    candidateConstructorArgs: z.array(z.unknown()).max(64).optional()
  })
  .strict();

const anchorPrepareSchema = z
  .object({
    kind: z.enum(["capsule", "attestation"]),
    contentHash: z.string().regex(/^sha256:[0-9a-f]{64}$/).optional(),
    reportHash: z.string().regex(/^sha256:[0-9a-f]{64}$/).optional(),
    report: z.record(z.string(), z.unknown()).optional(),
    releaseId: releaseIdSchema.optional(),
    kindCode: z.number().int().min(1).max(255).optional(),
    uriHash: bytes32Schema.optional()
  })
  .strict();

const anchorStateQuerySchema = z.object({
  kind: z.enum(["capsule", "attestation"]),
  bytes32: bytes32Schema
});

const ARTIFACT_NAMES = ["VaultV1", "VaultV2Broken", "VaultV2Fixed"] as const;

function loadNamedArtifact(name: (typeof ARTIFACT_NAMES)[number], cwd: string): Record<string, unknown> {
  const path = resolve(cwd, "contracts", "out", `${name}.sol`, `${name}.json`);
  if (!existsSync(path)) throw apiError(404, "ARTIFACT_NOT_FOUND", `Artifact ${name} is not built; run forge build.`);
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    return typeof parsed["contractName"] === "string" ? parsed : { ...parsed, contractName: name };
  } catch {
    throw apiError(500, "ARTIFACT_UNREADABLE", `Artifact ${name} could not be read.`);
  }
}

function artifactFromRef(ref: { readonly name?: string; readonly artifact?: Record<string, unknown> }, cwd: string): unknown {
  if (ref.name !== undefined) return loadNamedArtifact(ref.name as (typeof ARTIFACT_NAMES)[number], cwd);
  return ref.artifact;
}

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue === undefined ? "" : issue.path.join(".");
    throw apiError(400, "INVALID_INPUT", `Invalid input${path === "" ? "" : ` at ${path}`}: ${issue?.message ?? "validation failed"}`);
  }
  return parsed.data;
}

/** Serialize an inspection result with a summary used by the UI. */
function inspectionPayload(result: Awaited<ReturnType<ApiServices["inspect"]>>): unknown {
  return jsonSafe(result);
}

export interface RouteDeps {
  readonly services: ApiServices;
  readonly cwd: string;
  /** Max JSON body for guard artifact uploads. */
  readonly guardBodyLimit: number;
}

export function registerRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const { services, cwd } = deps;

  app.get("/healthz", async () => ({ ok: true, service: "chainreplay-api", version: "0.0.0", time: new Date().toISOString() }));

  app.get("/v1/meta", async () => ({
    chainId: ME_CHAIN_ID,
    hubChainId: "mechain_400-1",
    rpcUrls: { evmHttps: ME_RPC_HTTPS, explorer: ME_EXPLORER },
    contractAddresses: {
      capsuleRegistry: CAPSULE_REGISTRY_ADDRESS,
      releaseAttestor: RELEASE_ATTESTOR_ADDRESS,
      vaultV2Fixed: "0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc"
    },
    walletChainConfig: WALLET_CHAIN_CONFIG,
    artifacts: [...ARTIFACT_NAMES],
    offlineReplayProven: true,
    evidenceTiers: { A: "historical record", B: "node trace (TraceTx)", C: "local reproduction (Anvil)", D: "fresh simulation with modified inputs or code" },
    verdictCodes: { PASS: 0, WARN: 1, FAIL: 2 },
    capsuleRegistryAbi: CAPSULE_REGISTRY_ABI,
    releaseAttestorAbi: RELEASE_ATTESTOR_ABI
  }));

  // ----------------------------------------------------------- inspection & trace
  app.get("/v1/tx/:hash", async (request: FastifyRequest, reply: FastifyReply) => {
    const { hash: raw } = parseOrThrow(hashParamSchema, request.params);
    const hash = normalizeHash(raw);
    if (hash === null) throw apiError(400, "INVALID_INPUT", "Invalid transaction hash.");
    const query = request.query as Record<string, string | undefined>;
    const recorded = query["recorded"] === "1" || query["recorded"] === "true";
    const result = (await services.inspect(hash, { recorded })) as { ok?: boolean; error?: { kind: string; message: string } };
    if (result.ok === false && result.error !== undefined) {
      const status = result.error.kind === "invalid_input" ? 400 : result.error.kind === "not_found" ? 404 : 502;
      sendError(reply, status, result.error.kind === "not_found" ? "NOT_FOUND" : result.error.kind === "invalid_input" ? "INVALID_INPUT" : "UPSTREAM_ERROR", result.error.message);
      return;
    }
    return inspectionPayload(result as never);
  });

  // Same inspection with a caller-supplied ABI (or artifact) for this request only.
  app.post("/v1/tx/:hash/inspect", { bodyLimit: INSPECT_ABI_BODY_LIMIT }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { hash: raw } = parseOrThrow(hashParamSchema, request.params);
    const hash = normalizeHash(raw);
    if (hash === null) throw apiError(400, "INVALID_INPUT", "Invalid transaction hash.");
    const body = parseOrThrow(inspectAbiBodySchema, request.body);
    let result: { ok?: boolean; error?: { kind: string; message: string } };
    try {
      result = (await services.inspect(hash, {
        recorded: body.recorded === true,
        abi: body.abi,
        ...(body.abiAddress === undefined ? {} : { abiAddress: body.abiAddress.toLowerCase() })
      })) as { ok?: boolean; error?: { kind: string; message: string } };
    } catch (error) {
      if ((error as { code?: unknown }).code === "ABI_INVALID") {
        throw apiError(400, "ABI_INVALID", error instanceof Error ? error.message.slice(0, 300) : "Invalid ABI.");
      }
      throw error;
    }
    if (result.ok === false && result.error !== undefined) {
      const status = result.error.kind === "invalid_input" ? 400 : result.error.kind === "not_found" ? 404 : 502;
      sendError(reply, status, result.error.kind === "not_found" ? "NOT_FOUND" : result.error.kind === "invalid_input" ? "INVALID_INPUT" : "UPSTREAM_ERROR", result.error.message);
      return;
    }
    return inspectionPayload(result as never);
  });

  app.get("/v1/tx/:hash/trace", async (request: FastifyRequest) => {
    const { hash: raw } = parseOrThrow(hashParamSchema, request.params);
    const hash = normalizeHash(raw);
    if (hash === null) throw apiError(400, "INVALID_INPUT", "Invalid transaction hash.");
    return jsonSafe(await services.trace(hash));
  });

  // ----------------------------------------------------------- replay
  app.post("/v1/replays", async (request: FastifyRequest) => {
    const body = parseOrThrow(replayBodySchema, request.body);
    const hash = normalizeHash(body.hash);
    if (hash === null) throw apiError(400, "INVALID_INPUT", "Invalid transaction hash.");
    try {
      const result = await services.replay(hash);
      const cached = (await import("./services.js")).FileStore;
      void cached;
      return jsonSafe(result) as ReplayResult;
    } catch (error) {
      throw replayError(error);
    }
  });

  app.get("/v1/replays/:hash", async (request: FastifyRequest, reply: FastifyReply) => {
    const { hash: raw } = parseOrThrow(hashParamSchema, request.params);
    const hash = normalizeHash(raw);
    if (hash === null) throw apiError(400, "INVALID_INPUT", "Invalid transaction hash.");
    const store = new (await import("./services.js")).FileStore(services.config.dataDir);
    const cached = store.readJson<ReplayResult>("replays", hash);
    if (cached === null) {
      sendError(reply, 404, "NOT_FOUND", "No replay result is stored for this transaction.");
      return;
    }
    return jsonSafe(cached);
  });

  // ----------------------------------------------------------- capsules
  app.get("/v1/capsules", async () => ({ capsules: await services.listCapsules() }));

  app.post("/v1/capsules/preview", async (request: FastifyRequest) => {
    const body = parseOrThrow(capsuleCreateSchema, request.body);
    const hash = normalizeHash(body.txHash);
    if (hash === null) throw apiError(400, "INVALID_INPUT", "Invalid transaction hash.");
    try {
      return await services.previewCapsule({
        hash,
        title: body.title ?? `ReplayCapsule ${hash.slice(0, 10)}…${hash.slice(-4)}`,
        description: body.description ?? "ReplayCapsule created from the CHAINREPLAY console",
        tags: body.tags ?? ["console"],
        ...(body.recorded === undefined ? {} : { recorded: body.recorded })
      });
    } catch (error) {
      throw capsuleError(error);
    }
  });

  app.post("/v1/capsules", async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(capsuleCreateSchema, request.body);
    const hash = normalizeHash(body.txHash);
    if (hash === null) throw apiError(400, "INVALID_INPUT", "Invalid transaction hash.");
    if (body.previewOnly === true) {
      return await services.previewCapsule({
        hash,
        title: body.title ?? `ReplayCapsule ${hash.slice(0, 10)}…${hash.slice(-4)}`,
        description: body.description ?? "ReplayCapsule created from the CHAINREPLAY console",
        tags: body.tags ?? ["console"],
        ...(body.recorded === undefined ? {} : { recorded: body.recorded })
      });
    }
    try {
      const outcome = await services.createCapsule({
        hash,
        title: body.title ?? `ReplayCapsule ${hash.slice(0, 10)}…${hash.slice(-4)}`,
        description: body.description ?? "ReplayCapsule created from the CHAINREPLAY console",
        tags: body.tags ?? ["console"],
        ...(body.recorded === undefined ? {} : { recorded: body.recorded })
      });
      reply.code(201);
      return {
        contentHash: outcome.contentHash,
        signed: outcome.signed,
        redactions: outcome.redactions,
        bytes: outcome.bytes.length,
        document: outcome.document,
        downloadPath: `/v1/capsules/${outcome.contentHash.slice(7)}/download`
      };
    } catch (error) {
      throw capsuleError(error);
    }
  });

  app.post("/v1/capsules/verify", { bodyLimit: services.config.capsuleBodyLimit }, async (request: FastifyRequest) => {
    let bytes: Buffer;
    const contentType = request.headers["content-type"] ?? "";
    if (typeof request.body === "string" && request.body.length > 0) {
      bytes = Buffer.from(request.body, "binary");
    } else if (Buffer.isBuffer(request.body)) {
      bytes = request.body;
    } else if (request.body !== null && typeof request.body === "object" && "capsuleBase64" in (request.body as Record<string, unknown>)) {
      const b64 = (request.body as Record<string, unknown>)["capsuleBase64"];
      if (typeof b64 !== "string") throw apiError(400, "INVALID_INPUT", "capsuleBase64 must be a base64 string.");
      bytes = Buffer.from(b64, "base64");
    } else {
      void contentType;
      throw apiError(400, "INVALID_INPUT", "Send the capsule as base64 JSON { capsuleBase64 } or application/octet-stream.");
    }
    try {
      const result = await services.verifyCapsule(bytes);
      return { ok: true, verification: result.verification, document: result.document };
    } catch (error) {
      throw capsuleError(error);
    }
  });

  app.get("/v1/capsules/:id", async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const capsule = await services.getCapsule(id);
    if (capsule === null) {
      sendError(reply, 404, "NOT_FOUND", "Capsule not found.");
      return;
    }
    return jsonSafe({ document: capsule.document, verification: capsule.verification });
  });

  app.get("/v1/capsules/:id/download", async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const key = id.startsWith("sha256:") ? id.slice(7) : id;
    const path = resolve(services.config.dataDir, "capsules", `${key}.rcap.json.gz`);
    if (!existsSync(path)) {
      sendError(reply, 404, "NOT_FOUND", "Capsule file not found.");
      return;
    }
    const bytes = readFileSync(path);
    reply.header("Content-Type", "application/gzip");
    reply.header("Content-Disposition", `attachment; filename="${key}.rcap.json.gz"`);
    return reply.send(bytes);
  });

  app.post("/v1/capsules/:id/replay", async (request: FastifyRequest) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    try {
      return jsonSafe(await services.replayCapsule(id));
    } catch (error) {
      if (error instanceof Error && (error as { statusCode?: number }).statusCode !== undefined) throw error;
      throw apiError(502, "REPLAY_FAILED", error instanceof Error ? error.message.slice(0, 200) : "Capsule replay failed.");
    }
  });

  // ----------------------------------------------------------- releaseguard
  app.get("/v1/releaseguard/runs", async () => ({ runs: await services.listGuardRuns() }));

  app.get("/v1/releaseguard/artifacts", async () => {
    const artifacts: Record<string, { name: string; evmVersion: string | null; abiEntries: number; codeHash: string | null; deployedBytes: number }> = {};
    for (const name of ARTIFACT_NAMES) {
      try {
        const raw = loadNamedArtifact(name, cwd);
        const deployed = (raw["deployedBytecode"] as { object?: string } | undefined)?.object ?? "";
        const meta = raw["metadata"] as { settings?: { evmVersion?: string } } | undefined;
        artifacts[name] = {
          name,
          evmVersion: meta?.settings?.evmVersion ?? null,
          abiEntries: Array.isArray(raw["abi"]) ? (raw["abi"] as unknown[]).length : 0,
          codeHash: null,
          deployedBytes: Math.max(0, (deployed.length - 2) / 2)
        };
      } catch {
        // artifact not built
      }
    }
    return { artifacts };
  });

  app.post("/v1/releaseguard/runs", { bodyLimit: deps.guardBodyLimit }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(guardRunSchema, request.body);
    const baselineArtifact = artifactFromRef(body.baseline, cwd);
    const candidateArtifact = artifactFromRef(body.candidate, cwd);
    try {
      const result = await services.runGuard({
        baseline: {
          kind: "artifact",
          artifact: baselineArtifact,
          ...(body.baselineConstructorArgs === undefined ? {} : { constructorArgs: body.baselineConstructorArgs })
        },
        candidate: candidateArtifact,
        ...(body.candidateConstructorArgs === undefined ? {} : { candidateConstructorArgs: body.candidateConstructorArgs }),
        ...(body.policy === undefined ? {} : { policy: body.policy }),
        ...(body.timeoutMs === undefined ? {} : { timeoutMs: body.timeoutMs })
      });
      reply.code(200);
      return jsonSafe({
        id: result.reportHash.slice(7),
        verdict: result.verdict,
        verdictCode: result.verdictCode,
        exitCode: result.exitCode,
        reportHash: result.reportHash,
        signature: result.signature,
        checks: result.checks,
        diff: result.diff,
        replayCases: result.replayCases,
        warnings: result.warnings,
        failures: result.failures,
        report: result.report
      });
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 300) : "ReleaseGuard failed.";
      const status = /INVALID|schema|missing/i.test(message) ? 400 : 502;
      throw apiError(status, "RELEASEGUARD_FAILED", message);
    }
  });

  app.get("/v1/releaseguard/runs/:id", async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const run = await services.getGuardRun(id.startsWith("sha256:") ? id.slice(7) : id);
    if (run === null) {
      sendError(reply, 404, "NOT_FOUND", "ReleaseGuard run not found.");
      return;
    }
    return jsonSafe(run);
  });

  // ----------------------------------------------------------- anchors
  app.post("/v1/anchors/prepare", async (request: FastifyRequest) => {
    const body = parseOrThrow(anchorPrepareSchema, request.body);
    if (body.kind === "capsule") {
      const contentHash = body.contentHash ?? body.reportHash;
      if (contentHash === undefined) throw apiError(400, "INVALID_INPUT", "contentHash (sha256:<hex>) is required to prepare a capsule anchor.");
      const bytes32 = `0x${contentHash.slice(7)}` as `0x${string}`;
      const kindCode = body.kindCode ?? 1;
      const uriHash = (body.uriHash ?? `0x${"00".repeat(32)}`) as `0x${string}`;
      const calldata = encodeFunctionData({
        abi: CAPSULE_REGISTRY_ABI,
        functionName: "anchor",
        args: [bytes32, kindCode, uriHash] as const
      });
      return {
        kind: "capsule",
        chainId: ME_CHAIN_ID,
        contract: CAPSULE_REGISTRY_ADDRESS,
        function: "anchor(bytes32 contentHash, uint8 kind, bytes32 uriHash)",
        calldata,
        value: "0",
        object: { chainId: ME_CHAIN_ID, registryAddress: CAPSULE_REGISTRY_ADDRESS, contentHash: bytes32, kind: kindCode, uriHash },
        chainConfig: WALLET_CHAIN_CONFIG,
        note: "Sign and send this from your own wallet on chain 400. CHAINREPLAY never signs or broadcasts. Only the hash and public metadata go on-chain."
      };
    }
    // Attestation
    if (body.reportHash === undefined || body.releaseId === undefined) {
      throw apiError(400, "INVALID_INPUT", "reportHash and releaseId are required to prepare an attestation.");
    }
    const report = body.report as unknown as ReleaseGuardResult["report"] | undefined;
    if (report === undefined) throw apiError(400, "INVALID_INPUT", "report is required to prepare an attestation.");
    let prepared;
    try {
      prepared = buildAttestCalldata({ report }, body.releaseId as `0x${string}`, { attestor: RELEASE_ATTESTOR_ADDRESS });
    } catch (error) {
      throw apiError(400, "INVALID_INPUT", error instanceof Error ? error.message.slice(0, 200) : "Invalid attestation report.");
    }
    return {
      kind: "attestation",
      chainId: ME_CHAIN_ID,
      contract: prepared.to,
      function: "attest(bytes32 codeHash, bytes32 reportHash, uint8 verdict, bytes32 releaseId)",
      calldata: prepared.data,
      value: "0",
      object: { chainId: ME_CHAIN_ID, attestor: prepared.to, ...prepared.args },
      chainConfig: WALLET_CHAIN_CONFIG,
      note: "Sign and send this from your own wallet on chain 400. CHAINREPLAY never signs or broadcasts."
    };
  });

  app.get("/v1/anchors/state", async (request: FastifyRequest) => {
    const query = parseOrThrow(anchorStateQuerySchema, request.query);
    return jsonSafe(await services.anchorState(query.kind, query.bytes32 as `0x${string}`));
  });

  // ----------------------------------------------------------- network health
  app.get("/v1/network/health", async () => jsonSafe(await services.networkHealth()));
}

function capsuleError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof Error) {
    const status = (error as { statusCode?: number }).statusCode;
    const code = (error as { code?: string }).code ?? "CAPSULE_ERROR";
    if (code === "REDACTION_BLOCK") return apiError(422, code, error.message.slice(0, 300));
    if (status !== undefined) return apiError(status, code, error.message.slice(0, 300));
    if (code === "INVALID_SCHEMA" || code === "INVALID_CONTAINER" || code === "INVALID_INPUT") return apiError(400, code, error.message.slice(0, 300));
    if (code === "SIZE_LIMIT") return apiError(413, code, error.message.slice(0, 300));
    if (code === "HASH_MISMATCH" || code === "SIGNATURE_INVALID") return apiError(422, code, error.message.slice(0, 300));
    if (/not found/i.test(error.message)) return apiError(404, "NOT_FOUND", error.message.slice(0, 200));
    return apiError(502, "CAPSULE_ERROR", error.message.slice(0, 300));
  }
  return apiError(500, "INTERNAL_ERROR", "Capsule operation failed.");
}

function replayError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof Error) return apiError(502, "REPLAY_FAILED", error.message.slice(0, 300));
  return apiError(502, "REPLAY_FAILED", "Replay failed.");
}

export type { CapsuleDocument, TraceResult };
