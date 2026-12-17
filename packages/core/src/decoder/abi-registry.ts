/**
 * Strict, capped ABI registry (THREAT_MODEL T2).
 *
 * Inputs are untrusted JSON: JSON.parse + a strict zod schema, an explicit
 * prototype-pollution key scan, a depth/node scan, and hard caps:
 *   - 2,000 ABI entries
 *   - 1 MB per ABI / artifact document
 *   - 48 KB of bytecode
 *
 * viem does the actual ABI decoding; nothing here ever evaluates code.
 */

import { Buffer } from "node:buffer";
import { z } from "zod";
import type { Abi, AbiEvent, AbiFunction } from "viem";
import { MeAdapterError } from "../me-adapter/errors.js";
import { normalizeAddress } from "../me-adapter/validation.js";

export const MAX_ABI_ENTRIES = 2_000;
export const MAX_ABI_DOCUMENT_BYTES = 1024 * 1024;
export const MAX_BYTECODE_BYTES = 48 * 1024;
const MAX_JSON_DEPTH = 64;
const MAX_JSON_NODES = 50_000;
const MAX_PARAMETERS = 1_024;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const identifierPattern = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const typePattern = /^[A-Za-z][A-Za-z0-9]*(\[[0-9]*\])*$/;

const parameterSchema: z.ZodType = z.lazy(() =>
  z
    .object({
      name: z.string().max(256),
      type: z.string().max(256).regex(typePattern, "Invalid ABI parameter type"),
      internalType: z.string().max(256).optional(),
      components: z.array(parameterSchema).max(MAX_PARAMETERS).optional(),
      indexed: z.boolean().optional()
    })
    .strict()
);

const stateMutability = z.enum(["pure", "view", "nonpayable", "payable"]);

const functionSchema = z
  .object({
    type: z.literal("function"),
    name: z.string().max(256).regex(identifierPattern),
    inputs: z.array(parameterSchema).max(MAX_PARAMETERS),
    outputs: z.array(parameterSchema).max(MAX_PARAMETERS).optional(),
    stateMutability: stateMutability.optional(),
    constant: z.boolean().optional(),
    payable: z.boolean().optional()
  })
  .strict();

const eventSchema = z
  .object({
    type: z.literal("event"),
    name: z.string().max(256).regex(identifierPattern),
    inputs: z.array(parameterSchema).max(MAX_PARAMETERS),
    anonymous: z.boolean().optional()
  })
  .strict();

const errorSchema = z
  .object({
    type: z.literal("error"),
    name: z.string().max(256).regex(identifierPattern),
    inputs: z.array(parameterSchema).max(MAX_PARAMETERS)
  })
  .strict();

const constructorSchema = z
  .object({
    type: z.literal("constructor"),
    inputs: z.array(parameterSchema).max(MAX_PARAMETERS),
    stateMutability: stateMutability.optional()
  })
  .strict();

const fallbackSchema = z
  .object({
    type: z.literal("fallback"),
    stateMutability: stateMutability.optional()
  })
  .strict();

const receiveSchema = z
  .object({
    type: z.literal("receive"),
    stateMutability: stateMutability.optional()
  })
  .strict();

export const abiSchema = z
  .array(
    z.discriminatedUnion("type", [functionSchema, eventSchema, errorSchema, constructorSchema, fallbackSchema, receiveSchema])
  )
  .max(MAX_ABI_ENTRIES);

function invalid(message: string): never {
  throw new MeAdapterError("ABI_INVALID", message);
}

function assertSafeJson(value: unknown): void {
  let nodes = 0;
  const stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) break;
    const { value: item, depth } = current;
    nodes += 1;
    if (nodes > MAX_JSON_NODES) invalid(`ABI JSON has more than ${MAX_JSON_NODES} nodes`);
    if (depth > MAX_JSON_DEPTH) invalid(`ABI JSON is nested deeper than ${MAX_JSON_DEPTH} levels`);
    if (Array.isArray(item)) {
      for (const child of item) stack.push({ value: child, depth: depth + 1 });
    } else if (item !== null && typeof item === "object") {
      for (const key of Object.keys(item as Record<string, unknown>)) {
        if (FORBIDDEN_KEYS.has(key)) invalid(`ABI JSON contains forbidden key ${key}`);
        stack.push({ value: (item as Record<string, unknown>)[key], depth: depth + 1 });
      }
    }
  }
}

function parseJsonDocument(input: unknown): unknown {
  let value = input;
  if (typeof input === "string") {
    if (Buffer.byteLength(input, "utf8") > MAX_ABI_DOCUMENT_BYTES) {
      invalid(`ABI document exceeds ${MAX_ABI_DOCUMENT_BYTES} bytes`);
    }
    try {
      value = JSON.parse(input) as unknown;
    } catch (error) {
      throw new MeAdapterError("ABI_INVALID", "ABI input is not valid JSON", { cause: error });
    }
  } else if (input !== null && typeof input === "object") {
    let size: number;
    try {
      size = Buffer.byteLength(JSON.stringify(input), "utf8");
    } catch {
      invalid("ABI input is not JSON-serialisable");
    }
    if (size > MAX_ABI_DOCUMENT_BYTES) invalid(`ABI document exceeds ${MAX_ABI_DOCUMENT_BYTES} bytes`);
  }
  assertSafeJson(value);
  return value;
}

/** Validate a raw ABI array (or JSON text containing one). */
export function validateAbi(input: unknown): Abi {
  const value = parseJsonDocument(input);
  const parsed = abiSchema.safeParse(value);
  if (!parsed.success) {
    throw new MeAdapterError("ABI_INVALID", `Invalid ABI: ${parsed.error.issues[0]?.message ?? "schema error"}`, {
      details: { issues: parsed.error.issues.slice(0, 10).map((issue) => ({ path: issue.path.join("."), message: issue.message })) }
    });
  }
  return parsed.data as unknown as Abi;
}

export interface ValidatedArtifact {
  readonly abi: Abi;
  readonly bytecode?: string;
  readonly deployedBytecode?: string;
}

function parseBytecode(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  let hex: unknown = value;
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    hex = (value as Record<string, unknown>)["object"];
  }
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]*$/.test(hex) || hex.length % 2 !== 0) {
    invalid(`${field} must be 0x-prefixed even-length hex`);
  }
  const bytes = (hex.length - 2) / 2;
  if (bytes > MAX_BYTECODE_BYTES) invalid(`${field} is ${bytes} bytes; the cap is ${MAX_BYTECODE_BYTES}`);
  return hex.toLowerCase();
}

/**
 * Validate either a bare ABI array or an artifact-shaped object with an `abi`
 * field and optional bytecode. Unknown artifact fields are ignored, but the
 * document size and the ABI schema are still enforced.
 */
export function validateAbiArtifact(input: unknown): ValidatedArtifact {
  const value = parseJsonDocument(input);
  if (Array.isArray(value)) {
    return { abi: validateAbi(value) };
  }
  if (value === null || typeof value !== "object") invalid("Artifact must be an ABI array or an object with an abi field");
  const record = value as Record<string, unknown>;
  if (!("abi" in record)) invalid("Artifact is missing the abi field");
  const abi = validateAbi(record["abi"]);
  const bytecode = parseBytecode(record["bytecode"], "bytecode");
  const deployedBytecode = parseBytecode(record["deployedBytecode"], "deployedBytecode");
  return {
    abi,
    ...(bytecode === undefined ? {} : { bytecode }),
    ...(deployedBytecode === undefined ? {} : { deployedBytecode })
  };
}

export interface AbiRegistryEntry {
  readonly id: string;
  readonly address?: string;
  readonly name?: string;
  readonly abi: Abi;
  readonly addedAt: string;
}

export interface RegisterAbiOptions {
  readonly address?: string;
  readonly name?: string;
  readonly id?: string;
}

/** In-memory ABI registry. Address-specific ABIs are consulted before global ones. */
export class AbiRegistry {
  private readonly items: AbiRegistryEntry[] = [];
  private counter = 0;

  addAbi(input: unknown, options: RegisterAbiOptions = {}): AbiRegistryEntry {
    const abi = validateAbi(input);
    return this.insert(abi, options);
  }

  addArtifact(input: unknown, options: RegisterAbiOptions = {}): AbiRegistryEntry {
    const artifact = validateAbiArtifact(input);
    return this.insert(artifact.abi, options);
  }

  private insert(abi: Abi, options: RegisterAbiOptions): AbiRegistryEntry {
    this.counter += 1;
    const address = options.address === undefined ? undefined : normalizeAddress(options.address);
    const entry: AbiRegistryEntry = {
      id: options.id ?? `abi-${this.counter}`,
      ...(address === undefined ? {} : { address }),
      ...(options.name === undefined ? {} : { name: options.name }),
      abi,
      addedAt: new Date().toISOString()
    };
    this.items.push(entry);
    return entry;
  }

  entries(): readonly AbiRegistryEntry[] {
    return [...this.items];
  }

  /** ABIs relevant to an address: exact matches first, then ABIs registered without an address. */
  abisForAddress(address?: string): Abi[] {
    if (address === undefined) return this.items.map((item) => item.abi);
    const normalized = normalizeAddress(address);
    const exact = this.items.filter((item) => item.address === normalized).map((item) => item.abi);
    const global = this.items.filter((item) => item.address === undefined).map((item) => item.abi);
    return [...exact, ...global];
  }

  functionsFor(address?: string): AbiFunction[] {
    return collectItems(this.abisForAddress(address), (type) => type === "function") as AbiFunction[];
  }

  eventsFor(address?: string): AbiEvent[] {
    return collectItems(this.abisForAddress(address), (type) => type === "event") as AbiEvent[];
  }

  errorsFor(address?: string): Array<Extract<Abi[number], { type: "error" }>> {
    return collectItems(this.abisForAddress(address), (type) => type === "error") as Array<
      Extract<Abi[number], { type: "error" }>
    >;
  }

  clear(): void {
    this.items.length = 0;
    this.counter = 0;
  }

  size(): number {
    return this.items.length;
  }
}

function collectItems(abis: readonly Abi[], predicate: (type: string) => boolean): Abi[number][] {
  const out: Abi[number][] = [];
  for (const abi of abis) {
    for (const item of abi) {
      if (predicate(item.type)) out.push(item);
    }
  }
  return out;
}
