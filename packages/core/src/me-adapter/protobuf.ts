/**
 * Minimal protobuf codec for Ethermint's TraceTx query.
 *
 * Ported from `scripts/network-audit/trace-probe.mjs` (the probe that was proven
 * live on ME testnet). The field numbers and wire format below are the proven
 * recipe; do not "improve" them without a live check.
 *
 * Request (`ethermint.evm.v1.QueryTraceTxRequest`):
 *   1 msg            MsgEthereumTx bytes taken verbatim from the block
 *   3 trace_config   { 1 tracer name, 9 step limit, ... }
 *   4 predecessors   earlier EVM messages in the same block, in order
 *   5 block_number
 *   6 block_hash     hex string (UTF-8), not raw bytes
 *   7 block_time     google.protobuf.Timestamp { 1 seconds, 2 nanos }
 *   8 proposer_address raw bytes
 *   9 chain_id       must be 400
 *
 * Response (`QueryTraceTxResponse`): field 1 holds the JSON trace bytes.
 * The query is sent to CometBFT `abci_query` at height H - 1.
 */

import { Buffer } from "node:buffer";
import { MeAdapterError } from "./errors.js";

export const TRACE_TX_QUERY_PATH = "/ethermint.evm.v1.Query/TraceTx";
export const MSG_ETHEREUM_TX_TYPE_URL = "/ethermint.evm.v1.MsgEthereumTx";

export const TRACE_REQUEST_FIELD = {
  msg: 1,
  traceConfig: 3,
  predecessors: 4,
  blockNumber: 5,
  blockHash: 6,
  blockTime: 7,
  proposerAddress: 8,
  chainId: 9
} as const;

export const TRACE_CONFIG_FIELD = {
  tracer: 1,
  stepLimit: 9
} as const;

export type ProtoValue = bigint | Buffer;

export interface ProtoField {
  readonly no: number;
  readonly wt: number;
  readonly v: ProtoValue;
}

export interface EthMessage {
  /** Original MsgEthereumTx protobuf bytes, exactly as found in the block. */
  readonly bytes: Buffer;
  /** Ethereum transaction hash carried in MsgEthereumTx field 3. */
  readonly hash: string;
}

export type TracerName = "callTracer" | "prestateTracer";

export interface TraceBlockContext {
  readonly height: number;
  /** CometBFT block_id.hash: an uppercase hex string, encoded as UTF-8. */
  readonly blockHash: string;
  /** RFC 3339 timestamp from the CometBFT header. */
  readonly blockTime: string;
  /** Proposer address as hex, encoded as raw bytes. */
  readonly proposerAddress: string;
  readonly chainId: number;
}

export interface TraceConfigInput {
  /** Omit for the default struct logger (opcode trace). */
  readonly tracer?: TracerName;
  /** trace_config field 9. Required for struct logs; optional for call tracers. */
  readonly stepLimit?: number;
}

export interface BuildTraceRequestInput {
  readonly target: EthMessage;
  readonly predecessors: readonly EthMessage[];
  readonly context: TraceBlockContext;
  readonly traceConfig?: Buffer;
}

function decodeError(message: string): never {
  throw new MeAdapterError("DECODE_ERROR", message);
}

/** Read an unsigned protobuf varint from `buf` starting at `pos`. */
export function readVarint(buf: Uint8Array, pos: number): [bigint, number] {
  let result = 0n;
  let shift = 0n;
  let cursor = pos;
  for (;;) {
    if (cursor >= buf.length) decodeError(`Truncated varint at offset ${cursor}`);
    const byte = buf[cursor];
    cursor += 1;
    if (byte === undefined) decodeError(`Truncated varint at offset ${cursor - 1}`);
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return [result, cursor];
    shift += 7n;
    if (shift > 70n) decodeError("Varint is longer than 10 bytes");
  }
}

/** Iterate over protobuf fields. Throws on unsupported wire types or truncation. */
export function* fields(buf: Uint8Array): Generator<ProtoField> {
  let pos = 0;
  while (pos < buf.length) {
    let key: bigint;
    [key, pos] = readVarint(buf, pos);
    const no = Number(key >> 3n);
    const wt = Number(key & 7n);
    if (no <= 0) decodeError(`Invalid protobuf field number ${no}`);
    if (wt === 0) {
      let value: bigint;
      [value, pos] = readVarint(buf, pos);
      yield { no, wt, v: value };
    } else if (wt === 2) {
      let length: bigint;
      [length, pos] = readVarint(buf, pos);
      const end = pos + Number(length);
      if (Number(length) > buf.length - pos) decodeError(`Truncated length-delimited field ${no}`);
      yield { no, wt, v: Buffer.from(buf.subarray(pos, end)) };
      pos = end;
    } else if (wt === 1) {
      if (pos + 8 > buf.length) decodeError(`Truncated fixed64 field ${no}`);
      yield { no, wt, v: Buffer.from(buf.subarray(pos, pos + 8)) };
      pos += 8;
    } else if (wt === 5) {
      if (pos + 4 > buf.length) decodeError(`Truncated fixed32 field ${no}`);
      yield { no, wt, v: Buffer.from(buf.subarray(pos, pos + 4)) };
      pos += 4;
    } else {
      decodeError(`Unsupported protobuf wire type ${wt}`);
    }
  }
}

/** Encode an unsigned integer as a protobuf varint. */
export function varint(value: number | bigint): Buffer {
  let n = BigInt(value);
  if (n < 0n) decodeError("Varint cannot encode a negative number");
  const out: number[] = [];
  do {
    let byte = Number(n & 0x7fn);
    n >>= 7n;
    if (n !== 0n) byte |= 0x80;
    out.push(byte);
  } while (n !== 0n);
  return Buffer.from(out);
}

/** Encode a length-delimited (wire type 2) field. */
export function tagLen(fieldNumber: number, bytes: Uint8Array): Buffer {
  if (!Number.isSafeInteger(fieldNumber) || fieldNumber <= 0) decodeError("Invalid field number");
  return Buffer.concat([varint((fieldNumber << 3) | 2), varint(bytes.length), Buffer.from(bytes)]);
}

/** Encode a varint (wire type 0) field. */
export function tagVar(fieldNumber: number, value: number | bigint): Buffer {
  if (!Number.isSafeInteger(fieldNumber) || fieldNumber <= 0) decodeError("Invalid field number");
  return Buffer.concat([varint(fieldNumber << 3), varint(value)]);
}

/**
 * Extract every MsgEthereumTx from a CometBFT raw transaction
 * (TxRaw field 1 body_bytes -> TxBody messages -> Any).
 */
export function extractEthMsgsFromRawTx(raw: Uint8Array): EthMessage[] {
  const out: EthMessage[] = [];
  for (const field of fields(raw)) {
    if (field.no !== 1 || field.wt !== 2 || !(field.v instanceof Buffer)) continue;
    for (const bodyField of fields(field.v)) {
      if (bodyField.no !== 1 || bodyField.wt !== 2 || !(bodyField.v instanceof Buffer)) continue;
      let typeUrl = "";
      let value: Buffer | undefined;
      for (const anyField of fields(bodyField.v)) {
        if (anyField.no === 1 && anyField.wt === 2 && anyField.v instanceof Buffer) {
          typeUrl = anyField.v.toString("utf8");
        } else if (anyField.no === 2 && anyField.wt === 2 && anyField.v instanceof Buffer) {
          value = anyField.v;
        }
      }
      if (typeUrl !== MSG_ETHEREUM_TX_TYPE_URL || value === undefined) continue;
      let hash = "";
      for (const msgField of fields(value)) {
        if (msgField.no === 3 && msgField.wt === 2 && msgField.v instanceof Buffer) {
          hash = msgField.v.toString("utf8");
        }
      }
      out.push({ bytes: Buffer.from(value), hash });
    }
  }
  return out;
}

/** Extract MsgEthereumTx payloads from a CometBFT block's base64 tx list. */
export function extractEthMsgsFromBlockTxs(txsBase64: readonly string[]): EthMessage[] {
  const out: EthMessage[] = [];
  for (const encoded of txsBase64) {
    if (typeof encoded !== "string" || encoded.length === 0) continue;
    const raw = Buffer.from(encoded, "base64");
    out.push(...extractEthMsgsFromRawTx(raw));
  }
  return out;
}

/** Encode a google.protobuf.Timestamp (seconds + nanos) as field 7 content. */
export function encodeBlockTimestamp(iso: string): Buffer {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,12}))?(Z|[+-]\d{2}:\d{2})$/.exec(iso);
  if (match === null) decodeError(`Invalid RFC 3339 block time: ${iso.slice(0, 80)}`);
  const seconds = Math.floor(Date.parse(iso) / 1000);
  if (!Number.isFinite(seconds)) decodeError(`Invalid block time: ${iso.slice(0, 80)}`);
  const fraction = match[2] ?? "";
  const nanos = Number((fraction + "0".repeat(9)).slice(0, 9));
  return Buffer.concat([tagVar(1, seconds), tagVar(2, nanos)]);
}

/** Build the trace_config bytes. Struct logger = omit field 1 and set field 9. */
export function buildTraceConfig(config: TraceConfigInput): Buffer {
  const parts: Buffer[] = [];
  if (config.tracer !== undefined) {
    if (config.tracer !== "callTracer" && config.tracer !== "prestateTracer") {
      decodeError(`Unsupported tracer ${String(config.tracer)}`);
    }
    parts.push(tagLen(TRACE_CONFIG_FIELD.tracer, Buffer.from(config.tracer, "utf8")));
  }
  if (config.stepLimit !== undefined) {
    if (!Number.isSafeInteger(config.stepLimit) || config.stepLimit < 0) {
      decodeError("stepLimit must be a non-negative safe integer");
    }
    parts.push(tagVar(TRACE_CONFIG_FIELD.stepLimit, config.stepLimit));
  }
  return Buffer.concat(parts);
}

/** Build the protobuf TraceTx request body from the original block messages. */
export function buildTraceRequest(input: BuildTraceRequestInput): Buffer {
  const { target, predecessors, context, traceConfig } = input;
  const { height, blockHash, blockTime, proposerAddress, chainId } = context;
  if (!Number.isSafeInteger(height) || height < 0) decodeError("height must be a non-negative safe integer");
  if (!Number.isSafeInteger(chainId) || chainId <= 0) decodeError("chainId must be a positive safe integer");
  if (!/^[0-9A-Fa-f]{64}$/.test(blockHash)) decodeError("blockHash must be 64 hex characters");
  if (!/^[0-9A-Fa-f]{40}$/.test(proposerAddress)) decodeError("proposerAddress must be 40 hex characters");
  const parts: Buffer[] = [tagLen(TRACE_REQUEST_FIELD.msg, target.bytes)];
  if (traceConfig !== undefined && traceConfig.length > 0) {
    parts.push(tagLen(TRACE_REQUEST_FIELD.traceConfig, traceConfig));
  }
  for (const predecessor of predecessors) {
    parts.push(tagLen(TRACE_REQUEST_FIELD.predecessors, predecessor.bytes));
  }
  parts.push(tagVar(TRACE_REQUEST_FIELD.blockNumber, height));
  parts.push(tagLen(TRACE_REQUEST_FIELD.blockHash, Buffer.from(blockHash, "utf8")));
  parts.push(tagLen(TRACE_REQUEST_FIELD.blockTime, encodeBlockTimestamp(blockTime)));
  parts.push(tagLen(TRACE_REQUEST_FIELD.proposerAddress, Buffer.from(proposerAddress, "hex")));
  parts.push(tagVar(TRACE_REQUEST_FIELD.chainId, chainId));
  return Buffer.concat(parts);
}

/**
 * Decode QueryTraceTxResponse. Field 1 is the JSON trace; everything else is
 * ignored. Malformed responses are a typed decode error, never a crash.
 */
export function decodeTraceTxResponseValue(valueBase64: string): unknown {
  if (typeof valueBase64 !== "string" || valueBase64.length === 0) {
    decodeError("TraceTx response has no value bytes");
  }
  const raw = Buffer.from(valueBase64, "base64");
  const chunks: Buffer[] = [];
  for (const field of fields(raw)) {
    if (field.no === 1 && field.wt === 2 && field.v instanceof Buffer) chunks.push(field.v);
  }
  if (chunks.length === 0) decodeError("TraceTx response has no JSON field (field 1)");
  const jsonText = Buffer.concat(chunks).toString("utf8");
  try {
    return JSON.parse(jsonText) as unknown;
  } catch (error) {
    throw new MeAdapterError("DECODE_ERROR", "TraceTx JSON is not valid JSON", { cause: error });
  }
}

/** Convenience encoder for tests and the live check: protobuf field 1 with JSON. */
export function encodeTraceTxResponseValue(jsonText: string): string {
  return tagLen(1, Buffer.from(jsonText, "utf8")).toString("base64");
}
