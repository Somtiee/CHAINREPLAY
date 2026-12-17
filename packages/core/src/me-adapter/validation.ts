/**
 * Input validation for the ME adapter (THREAT_MODEL T1/T3).
 *
 * Nothing user-supplied reaches an upstream endpoint without passing through
 * these helpers. Hashes are pinned to the exact ME formats, block ranges are
 * bounded, and no caller may inject an arbitrary JSON-RPC method.
 */

import { MeAdapterError } from "./errors.js";

export const ETH_HASH_PATTERN = /^0x[0-9a-f]{64}$/;
export const COSMOS_HASH_PATTERN = /^[0-9A-F]{64}$/;
export const ADDRESS_PATTERN = /^0x[0-9a-f]{40}$/;
export const HEX_DATA_PATTERN = /^0x(?:[0-9a-f]{2})*$/;
export const QUANTITY_PATTERN = /^0x(?:0|[1-9a-f][0-9a-f]*)$/;

export const LOGS_MAX_BLOCK_SPAN = 10_000;
export const LOGS_MAX_RESULTS = 10_000;
export const DEFAULT_MAX_BLOCK_RANGE = 1_000_000;

function invalid(message: string): never {
  throw new MeAdapterError("INVALID_INPUT", message);
}

/** Normalise and validate an Ethereum/EVM transaction or block hash. */
export function normalizeEthHash(input: string): string {
  if (typeof input !== "string") invalid("Hash must be a string");
  const hash = input.trim().toLowerCase();
  if (!ETH_HASH_PATTERN.test(hash)) {
    invalid(`Invalid EVM hash (expected 0x + 64 lowercase hex characters): ${input.slice(0, 80)}`);
  }
  return hash;
}

/** Normalise and validate a CometBFT/Cosmos transaction hash (uppercase hex, no 0x). */
export function normalizeCosmosHash(input: string): string {
  if (typeof input !== "string") invalid("Cosmos hash must be a string");
  const hash = input.trim().replace(/^0x/i, "").toUpperCase();
  if (!COSMOS_HASH_PATTERN.test(hash)) {
    invalid(`Invalid Cosmos hash (expected 64 uppercase hex characters): ${input.slice(0, 80)}`);
  }
  return hash;
}

/** Normalise an EVM address to lowercase. Accepts any case in the input hex. */
export function normalizeAddress(input: string): string {
  if (typeof input !== "string") invalid("Address must be a string");
  const address = input.trim().toLowerCase();
  if (!ADDRESS_PATTERN.test(address)) {
    invalid(`Invalid EVM address: ${input.slice(0, 80)}`);
  }
  return address;
}

/** Normalise an EVM address to lowercase but return null instead of throwing. */
export function tryNormalizeAddress(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const address = input.trim().toLowerCase();
  return ADDRESS_PATTERN.test(address) ? address : null;
}

/** Validate a 0x-prefixed hex data string (even number of nibbles). */
export function assertHexData(input: string, field = "data"): string {
  if (typeof input !== "string") invalid(`${field} must be a string`);
  const data = input.trim().toLowerCase();
  if (!HEX_DATA_PATTERN.test(data)) invalid(`${field} must be 0x-prefixed even-length hex`);
  return data;
}

/** Validate a 0x-prefixed JSON-RPC quantity (no leading zeros). */
export function assertQuantity(input: string, field = "quantity"): string {
  if (typeof input !== "string") invalid(`${field} must be a string`);
  const quantity = input.trim().toLowerCase();
  if (!QUANTITY_PATTERN.test(quantity)) invalid(`${field} must be a 0x-prefixed quantity`);
  return quantity;
}

export function assertSafeBlockNumber(value: number, field = "blockNumber"): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    invalid(`${field} must be a non-negative safe integer`);
  }
  return value;
}

export interface BlockRange {
  readonly fromBlock: number;
  readonly toBlock: number;
}

/**
 * Validate an inclusive block range. The upstream rejects `[from, to]` spans
 * larger than 10,000 blocks, so callers must chunk before sending.
 */
export function assertBlockRange(range: BlockRange, options: { maxSpan?: number; maxRange?: number } = {}): BlockRange {
  const maxSpan = options.maxSpan ?? LOGS_MAX_BLOCK_SPAN;
  const maxRange = options.maxRange ?? DEFAULT_MAX_BLOCK_RANGE;
  assertSafeBlockNumber(range.fromBlock, "fromBlock");
  assertSafeBlockNumber(range.toBlock, "toBlock");
  if (range.toBlock < range.fromBlock) invalid("toBlock must be >= fromBlock");
  const blocks = range.toBlock - range.fromBlock + 1;
  if (blocks > maxRange) {
    invalid(`Block range covers ${blocks} blocks; maximum allowed is ${maxRange}`);
  }
  if (blocks > maxSpan) {
    // A single eth_getLogs request must stay within the upstream span limit.
    invalid(`Block range covers ${blocks} blocks; a single eth_getLogs call is limited to ${maxSpan}`);
  }
  return range;
}

/** Split an inclusive block range into chunks of at most `maxSpan` blocks. */
export function planLogChunks(fromBlock: number, toBlock: number, maxSpan = LOGS_MAX_BLOCK_SPAN): BlockRange[] {
  assertSafeBlockNumber(fromBlock, "fromBlock");
  assertSafeBlockNumber(toBlock, "toBlock");
  if (toBlock < fromBlock) invalid("toBlock must be >= fromBlock");
  if (!Number.isSafeInteger(maxSpan) || maxSpan < 1) invalid("maxSpan must be a positive safe integer");
  const chunks: BlockRange[] = [];
  let start = fromBlock;
  while (start <= toBlock) {
    const end = Math.min(toBlock, start + maxSpan - 1);
    chunks.push({ fromBlock: start, toBlock: end });
    start = end + 1;
  }
  return chunks;
}

/** Parse a decimal or 0x-hex block number into a safe integer. */
export function parseBlockNumber(input: string | number, field = "blockNumber"): number {
  if (typeof input === "number") return assertSafeBlockNumber(input, field);
  if (typeof input !== "string") invalid(`${field} must be a number or hex string`);
  const text = input.trim();
  if (/^0x[0-9a-f]+$/i.test(text)) {
    const value = Number(BigInt(text));
    return assertSafeBlockNumber(value, field);
  }
  if (/^\d+$/.test(text)) return assertSafeBlockNumber(Number(text), field);
  invalid(`${field} must be a decimal or 0x-hex block number`);
}

/** True when a JSON-RPC block parameter is an explicit number rather than a mutable tag. */
export function isExplicitBlockParam(value: unknown): value is string {
  return typeof value === "string" && /^0x[0-9a-f]+$/i.test(value) && !isBlockTag(value);
}

export function isBlockTag(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const tag = value.toLowerCase();
  return tag === "latest" || tag === "pending" || tag === "earliest" || tag === "safe" || tag === "finalized";
}
