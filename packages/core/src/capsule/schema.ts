/**
 * ReplayCapsule v1 schema (strict zod).
 *
 * Unknown fields are rejected at every level. Limits follow ARCHITECTURE §16
 * and THREAT_MODEL T2/T7/T8/T9/T12. Evidence tiers are a closed enum and are
 * never merged: one evidence item carries exactly one tier.
 */

import { z } from "zod";
import { CapsuleSchemaError } from "./errors.js";

// ----------------------------------------------------------- size limits (T8, §16)
export const MAX_COMPRESSED_BYTES = 20 * 1024 * 1024;
export const MAX_EXPANDED_BYTES = 100 * 1024 * 1024;
/** Compressed:expanded ratio cap 1:20. */
export const MAX_DECOMPRESSION_RATIO = 20;

// ----------------------------------------------------------- structural caps
export const MAX_EVIDENCE_ITEMS = 500;
export const CAPSULE_MAX_ABI_ENTRIES = 2_000;
export const MAX_ABI_MAPS = 200;
export const MAX_SOURCE_FILES = 100;
export const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
export const MAX_SIGNATURES = 32;
export const MAX_TAGS = 32;
export const MAX_REDACTIONS = 1_000;
export const MAX_RAW_TX_BYTES = 8 * 1024 * 1024;
export const MAX_TX_INPUT_HEX = 2 * 1024 * 1024;

// Prestate caps match `validatePrestate` in replay/offline-seed.ts (Task 06).
export const CAPSULE_MAX_PRESTATE_ACCOUNTS = 2_000;
export const CAPSULE_MAX_PRESTATE_SLOTS = 10_000;
export const CAPSULE_MAX_PRESTATE_CODE_BYTES = 256 * 1024;

export const CAPSULE_FORMAT = "chainreplay.capsule/v1" as const;
export const SUPPORTED_EVM_CHAIN_ID = 400 as const;
export const SUPPORTED_HUB_CHAIN_ID = "mechain_400-1" as const;
export const CONTENT_HASH_PREFIX = "sha256:" as const;

export const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
export const BYTES32_RE = /^0x[0-9a-f]{64}$/;
export const COSMOS_HASH_RE = /^[0-9A-F]{64}$/;
export const HEX_QUANTITY_RE = /^0x(?:0|[1-9a-f][0-9a-f]*)$/;
export const HEX_DATA_RE = /^0x(?:[0-9a-f]{2})*$/;
export const CONTENT_HASH_RE = /^sha256:[0-9a-f]{64}$/;
export const STRICT_BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
export const KEY_ID_RE = /^ed25519:[0-9a-f]{16}$/;
export const EIP191_SIG_RE = /^0x[0-9a-f]{130}$/;

export const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function isStrictBase64(value: string): boolean {
  return value.length > 0 && value.length % 4 === 0 && STRICT_BASE64_RE.test(value);
}

export function base64DecodedLength(value: string): number {
  if (!isStrictBase64(value)) return -1;
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  return (value.length / 4) * 3 - padding;
}

// ----------------------------------------------------------- primitives
const addressSchema = z.string().regex(ADDRESS_RE, "expected lowercase 0x-prefixed 20-byte address");
const bytes32Schema = z.string().regex(BYTES32_RE, "expected lowercase 0x-prefixed 32-byte hex");
const hexQuantitySchema = z.string().regex(HEX_QUANTITY_RE, "expected canonical 0x-prefixed hex quantity");
const hexDataSchema = z.string().regex(HEX_DATA_RE, "expected even-length 0x-prefixed hex");
const timestampSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const shortString = (max: number) => z.string().max(max);

const base64Exact = (bytes: number) =>
  z
    .string()
    .max(Math.ceil(bytes / 3) * 4)
    .refine((value) => isStrictBase64(value) && base64DecodedLength(value) === bytes, `expected base64 encoding of ${bytes} bytes`);

// ----------------------------------------------------------- subject
export const networkSchema = z.strictObject({
  hubChainId: z.literal(SUPPORTED_HUB_CHAIN_ID),
  evmChainId: z.literal(SUPPORTED_EVM_CHAIN_ID)
});

export const subjectSchema = z.strictObject({
  network: networkSchema,
  ethTxHash: bytes32Schema,
  cosmosTxHash: z.string().regex(COSMOS_HASH_RE, "expected 64 uppercase hex characters").optional(),
  blockNumber: timestampSchema,
  blockHash: bytes32Schema.optional(),
  txIndex: timestampSchema
});

// ----------------------------------------------------------- environment
export const blockContextSchema = z.strictObject({
  timestamp: timestampSchema,
  baseFee: hexQuantitySchema,
  coinbase: addressSchema,
  gasLimit: hexQuantitySchema
});

export const toolsSchema = z.strictObject({
  anvil: shortString(64).min(1),
  chainreplay: shortString(64).min(1)
});

export const environmentSchema = z.strictObject({
  hardfork: z.literal("london"),
  blockContext: blockContextSchema,
  tools: toolsSchema
});

// ----------------------------------------------------------- inputs
const accessListEntrySchema = z.strictObject({
  address: addressSchema,
  storageKeys: z.array(bytes32Schema).max(CAPSULE_MAX_PRESTATE_SLOTS)
});

export const txInputSchema = z.strictObject({
  from: addressSchema,
  to: addressSchema.nullable(),
  nonce: timestampSchema,
  gas: hexQuantitySchema,
  gasPrice: hexQuantitySchema.optional(),
  maxFeePerGas: hexQuantitySchema.optional(),
  maxPriorityFeePerGas: hexQuantitySchema.optional(),
  value: hexQuantitySchema,
  input: hexDataSchema.max(2 + MAX_TX_INPUT_HEX),
  type: z.string().regex(/^0x[0-2]$/, "expected transaction type 0x0, 0x1 or 0x2"),
  accessList: z.array(accessListEntrySchema).max(2_000).optional(),
  chainId: hexQuantitySchema.optional(),
  v: z.string().regex(/^0x[0-9a-f]{1,16}$/).optional(),
  r: z.string().regex(/^0x[0-9a-f]{1,64}$/).optional(),
  s: z.string().regex(/^0x[0-9a-f]{1,64}$/).optional()
});

export const rawMsgEthereumTxSchema = z
  .string()
  .max(Math.ceil(MAX_RAW_TX_BYTES / 3) * 4)
  .refine(
    (value) => isStrictBase64(value) && base64DecodedLength(value) <= MAX_RAW_TX_BYTES,
    "expected strict base64 with padded length and at most 8 MB decoded"
  );

export const inputsSchema = z.strictObject({
  tx: txInputSchema,
  rawMsgEthereumTx: rawMsgEthereumTxSchema.optional()
});

// ----------------------------------------------------------- state
const slotHexSchema = z.string().regex(/^0x[0-9a-f]{1,64}$/, "expected 0x-prefixed slot hex up to 32 bytes");
const storageValueSchema = z.string().regex(/^0x[0-9a-f]{1,64}$/, "expected 0x-prefixed value hex up to 32 bytes");

export const prestateAccountSchema = z.strictObject({
  balance: hexQuantitySchema.optional(),
  nonce: timestampSchema.optional(),
  code: hexDataSchema.optional(),
  storage: z.record(slotHexSchema, storageValueSchema).optional()
});

export const prestateSchema = z
  .record(addressSchema, prestateAccountSchema)
  .superRefine((prestate, ctx) => {
    const accounts = Object.keys(prestate);
    if (accounts.length > CAPSULE_MAX_PRESTATE_ACCOUNTS) {
      ctx.addIssue({
        code: "custom",
        path: [],
        message: `prestate has ${accounts.length} accounts; limit is ${CAPSULE_MAX_PRESTATE_ACCOUNTS}`
      });
    }
    let slots = 0;
    for (const address of accounts) {
      const account = prestate[address];
      if (account === undefined) continue;
      const storage = account.storage;
      if (storage !== undefined) slots += Object.keys(storage).length;
      const code = account.code;
      if (code !== undefined && code !== "0x" && (code.length - 2) / 2 > CAPSULE_MAX_PRESTATE_CODE_BYTES) {
        ctx.addIssue({
          code: "custom",
          path: [address, "code"],
          message: `prestate code exceeds ${CAPSULE_MAX_PRESTATE_CODE_BYTES} bytes`
        });
      }
    }
    if (slots > CAPSULE_MAX_PRESTATE_SLOTS) {
      ctx.addIssue({
        code: "custom",
        path: [],
        message: `prestate has ${slots} storage slots; limit is ${CAPSULE_MAX_PRESTATE_SLOTS}`
      });
    }
  });

/**
 * Task 06 offline replay spike: PROVEN. `state.source` therefore accepts the
 * tier-B prestateTracer capture or an Anvil-sourced prestate only.
 */
export const STATE_SOURCES = ["B:prestateTracer", "C:anvil"] as const;
export const stateSchema = z.strictObject({
  prestate: prestateSchema,
  source: z.enum(STATE_SOURCES)
});

// ----------------------------------------------------------- evidence
export const EVIDENCE_TIERS = ["A", "B", "C", "D"] as const;
export const EVIDENCE_LABELS = ["RECORDED", "LIVE"] as const;

/**
 * One evidence item, one tier. `data` is arbitrary JSON; the tier is never
 * merged across items.
 */
export const evidenceItemSchema = z.strictObject({
  tier: z.enum(EVIDENCE_TIERS),
  kind: shortString(128).min(1),
  source: shortString(512).min(1),
  data: z.json(),
  blockRef: shortString(128).optional(),
  collectedAt: z.iso.datetime().optional(),
  recorded: z.boolean().optional(),
  label: z.enum(EVIDENCE_LABELS).optional(),
  note: shortString(2_000).optional()
});

export const evidenceSchema = z.array(evidenceItemSchema).max(MAX_EVIDENCE_ITEMS);

// ----------------------------------------------------------- artifacts
const sourceFileNameSchema = z
  .string()
  .min(1)
  .max(256)
  .refine(
    (name) => !name.includes("/") && !name.includes("\\") && !name.includes("..") && !name.includes("\0") && !/^[A-Za-z]:/.test(name),
    "source file names must be plain names, not paths"
  );

export const artifactsSchema = z
  .strictObject({
    abis: z.record(addressSchema, z.array(z.json()).max(CAPSULE_MAX_ABI_ENTRIES)),
    sources: z.record(sourceFileNameSchema, z.string().max(MAX_SOURCE_BYTES)).nullable()
  })
  .superRefine((artifacts, ctx) => {
    const abiMaps = Object.keys(artifacts.abis);
    if (abiMaps.length > MAX_ABI_MAPS) {
      ctx.addIssue({ code: "custom", path: ["abis"], message: `too many ABI entries: limit is ${MAX_ABI_MAPS} contracts` });
    }
    if (artifacts.sources !== null) {
      const entries = Object.entries(artifacts.sources);
      if (entries.length > MAX_SOURCE_FILES) {
        ctx.addIssue({ code: "custom", path: ["sources"], message: `too many source files: limit is ${MAX_SOURCE_FILES}` });
      }
      let total = 0;
      for (const [, content] of entries) total += content.length;
      if (total > MAX_SOURCE_BYTES) {
        ctx.addIssue({ code: "custom", path: ["sources"], message: `sources total exceeds ${MAX_SOURCE_BYTES} bytes` });
      }
    }
  });

// ----------------------------------------------------------- notes & redactions
export const notesSchema = z.strictObject({
  title: shortString(200).min(1),
  description: shortString(100_000),
  tags: z.array(shortString(64)).max(MAX_TAGS)
});

export const redactionEntrySchema = z.strictObject({
  path: shortString(512).min(1),
  reason: shortString(160).min(1)
});

export const redactionsSchema = z.array(redactionEntrySchema).max(MAX_REDACTIONS);

// ----------------------------------------------------------- integrity & signatures
export const ed25519SignatureSchema = z.strictObject({
  alg: z.literal("ed25519"),
  keyId: z.string().regex(KEY_ID_RE, "expected ed25519:<16 lowercase hex>"),
  publicKey: base64Exact(32),
  sig: base64Exact(64),
  signedAt: z.iso.datetime().optional()
});

export const eip191SignatureSchema = z.strictObject({
  alg: z.literal("eip191"),
  signer: addressSchema,
  sig: z.string().regex(EIP191_SIG_RE, "expected 0x-prefixed 65-byte signature"),
  signedAt: z.iso.datetime().optional()
});

export const signatureSchema = z.discriminatedUnion("alg", [ed25519SignatureSchema, eip191SignatureSchema]);

export const anchorSchema = z.strictObject({
  chainId: z.literal(SUPPORTED_EVM_CHAIN_ID),
  registry: addressSchema,
  tx: bytes32Schema
});

export const integritySchema = z
  .strictObject({
    contentHash: z.string().regex(CONTENT_HASH_RE, "expected sha256:<64 lowercase hex>"),
    signatures: z.array(signatureSchema).max(MAX_SIGNATURES),
    anchor: anchorSchema.optional()
  })
  .superRefine((integrity, ctx) => {
    const seen = new Set<string>();
    integrity.signatures.forEach((signature, index) => {
      if (signature.alg !== "ed25519") return;
      if (seen.has(signature.keyId)) {
        ctx.addIssue({ code: "custom", path: ["signatures", index, "keyId"], message: "duplicate ed25519 keyId" });
      }
      seen.add(signature.keyId);
    });
  });

const definedOnly = <T extends z.ZodRawShape>(shape: T) => z.strictObject(shape);

/** Full capsule document including `integrity`. */
export const capsuleDocumentSchema = definedOnly({
  format: z.literal(CAPSULE_FORMAT),
  subject: subjectSchema,
  environment: environmentSchema,
  inputs: inputsSchema,
  state: stateSchema,
  evidence: evidenceSchema,
  artifacts: artifactsSchema,
  notes: notesSchema,
  redactions: redactionsSchema,
  integrity: integritySchema
});

/** Capsule content without `integrity` (the hashed body). */
export const capsuleBodySchema = definedOnly({
  format: z.literal(CAPSULE_FORMAT),
  subject: subjectSchema,
  environment: environmentSchema,
  inputs: inputsSchema,
  state: stateSchema,
  evidence: evidenceSchema,
  artifacts: artifactsSchema,
  notes: notesSchema,
  redactions: redactionsSchema
});

export type Network = z.infer<typeof networkSchema>;
export type Subject = z.infer<typeof subjectSchema>;
export type BlockContext = z.infer<typeof blockContextSchema>;
export type Tools = z.infer<typeof toolsSchema>;
export type Environment = z.infer<typeof environmentSchema>;
export type TxInput = z.infer<typeof txInputSchema>;
export type Inputs = z.infer<typeof inputsSchema>;
export type CapsulePrestateAccount = z.infer<typeof prestateAccountSchema>;
export type Prestate = z.infer<typeof prestateSchema>;
export type StateSource = (typeof STATE_SOURCES)[number];
export type CapsuleState = z.infer<typeof stateSchema>;
export type CapsuleEvidenceTier = (typeof EVIDENCE_TIERS)[number];
export type EvidenceItem = z.infer<typeof evidenceItemSchema>;
export type Artifacts = z.infer<typeof artifactsSchema>;
export type Notes = z.infer<typeof notesSchema>;
export type RedactionEntry = z.infer<typeof redactionEntrySchema>;
export type Ed25519Signature = z.infer<typeof ed25519SignatureSchema>;
export type Eip191Signature = z.infer<typeof eip191SignatureSchema>;
export type CapsuleSignature = z.infer<typeof signatureSchema>;
export type Anchor = z.infer<typeof anchorSchema>;
export type Integrity = z.infer<typeof integritySchema>;
export type CapsuleDocument = z.infer<typeof capsuleDocumentSchema>;
export type CapsuleBody = z.infer<typeof capsuleBodySchema>;

/** Input for `createCapsule`: body parts without format/integrity. */
export interface CapsuleDraft {
  readonly subject: Subject;
  readonly environment: Environment;
  readonly inputs: Inputs;
  readonly state: CapsuleState;
  readonly evidence: readonly EvidenceItem[];
  readonly artifacts: Artifacts;
  readonly notes: Notes;
  readonly redactions?: readonly RedactionEntry[];
}

/**
 * Walk a parsed value and reject prototype-pollution keys at any depth.
 * Returns true when the value is safe (own JSON keys only).
 */
export function hasForbiddenKeys(value: unknown, depth = 0): boolean {
  if (depth > 256) return true;
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some((item) => hasForbiddenKeys(item, depth + 1));
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKeys((value as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

export function formatZodPath(path: readonly PropertyKey[]): string {
  let out = "";
  for (const segment of path) {
    if (typeof segment === "number") out += `[${segment}]`;
    else if (out === "") out += String(segment);
    else out += `.${String(segment)}`;
  }
  return out;
}

function sanitizedIssues(error: z.ZodError): { path: string; code: string }[] {
  // Only the path and the issue code: never message text or input values (T15).
  return error.issues.map((issue) => ({ path: formatZodPath(issue.path), code: String(issue.code) }));
}

/** Strictly validate a full capsule document, throwing a sanitized typed error. */
export function parseCapsuleDocument(value: unknown): CapsuleDocument {
  if (hasForbiddenKeys(value)) {
    throw new CapsuleSchemaError([{ path: "", code: "forbidden_key" }]);
  }
  const result = capsuleDocumentSchema.safeParse(value);
  if (!result.success) throw new CapsuleSchemaError(sanitizedIssues(result.error));
  return result.data;
}

/** Strictly validate a capsule body (no integrity), throwing a sanitized typed error. */
export function parseCapsuleBody(value: unknown): CapsuleBody {
  if (hasForbiddenKeys(value)) {
    throw new CapsuleSchemaError([{ path: "", code: "forbidden_key" }]);
  }
  const result = capsuleBodySchema.safeParse(value);
  if (!result.success) throw new CapsuleSchemaError(sanitizedIssues(result.error));
  return result.data;
}

/** Validate the body part of a draft (subject/environment/.../notes/redactions). */
export function parseCapsuleDraft(value: unknown): CapsuleBody {
  const candidate =
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? { ...(value as Record<string, unknown>), format: CAPSULE_FORMAT }
      : value;
  return parseCapsuleBody(candidate);
}
