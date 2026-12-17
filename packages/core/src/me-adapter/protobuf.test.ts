import { describe, expect, it } from "vitest";
import { RECORDED_KNOWN_GOOD_BLOCK, RECORDED_TRACES } from "./__fixtures__/recorded.js";
import { MeAdapterError } from "./errors.js";
import {
  buildTraceConfig,
  buildTraceRequest,
  decodeTraceTxResponseValue,
  encodeTraceTxResponseValue,
  extractEthMsgsFromBlockTxs,
  fields,
  readVarint,
  tagLen,
  tagVar,
  varint,
  type TraceBlockContext
} from "./protobuf.js";

const KNOWN_GOOD_HASH = "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f";

function abciValue(response: unknown): string {
  const result = (response as { result?: { response?: { value?: unknown } } }).result;
  const value = result?.response?.value;
  if (typeof value !== "string") throw new Error("fixture has no ABCI value");
  return value;
}

function context(): TraceBlockContext {
  const header = RECORDED_KNOWN_GOOD_BLOCK.block.header;
  return {
    height: Number(header.height),
    blockHash: RECORDED_KNOWN_GOOD_BLOCK.block_id.hash,
    blockTime: header.time,
    proposerAddress: header.proposer_address,
    chainId: 400
  };
}

function buildForTracer(traceConfig: Buffer) {
  const messages = extractEthMsgsFromBlockTxs(RECORDED_KNOWN_GOOD_BLOCK.block.data.txs);
  const targetIndex = messages.findIndex((message) => message.hash.toLowerCase() === KNOWN_GOOD_HASH);
  expect(targetIndex).toBe(RECORDED_TRACES.targetIndex);
  const target = messages[targetIndex];
  if (target === undefined) throw new Error("target message missing");
  return buildTraceRequest({
    target,
    predecessors: messages.slice(0, targetIndex),
    context: context(),
    traceConfig
  });
}

describe("protobuf varint and field tags (recorded fixture)", () => {
  it("round-trips varints", () => {
    for (const value of [0n, 1n, 127n, 128n, 300n, 400n, 16384n, 2n ** 32n, 2n ** 53n]) {
      const encoded = varint(value);
      const [decoded, next] = readVarint(encoded, 0);
      expect(decoded).toBe(value);
      expect(next).toBe(encoded.length);
    }
  });

  it("encodes field numbers and wire types that the probe proved", () => {
    const encoded = Buffer.concat([tagVar(5, 12), tagLen(6, Buffer.from("abc", "utf8"))]);
    const decoded = [...fields(encoded)];
    expect(decoded).toHaveLength(2);
    expect(decoded[0]).toMatchObject({ no: 5, wt: 0, v: 12n });
    expect(decoded[1]?.no).toBe(6);
    expect(decoded[1]?.wt).toBe(2);
    expect((decoded[1]?.v as Buffer).toString("utf8")).toBe("abc");
  });

  it("throws a typed decode error on truncated data", () => {
    expect(() => readVarint(Buffer.from([0x80]), 0)).toThrow(MeAdapterError);
  });
});

describe("TraceTx request built from the recorded block", () => {
  it("extracts both MsgEthereumTx payloads and finds the target", () => {
    const messages = extractEthMsgsFromBlockTxs(RECORDED_KNOWN_GOOD_BLOCK.block.data.txs);
    expect(messages).toHaveLength(RECORDED_TRACES.totalEthMsgs);
    expect(messages[RECORDED_TRACES.targetIndex]?.hash.toLowerCase()).toBe(KNOWN_GOOD_HASH);
    expect(messages[RECORDED_TRACES.targetIndex]?.bytes.length).toBe(1006);
  });

  it("reproduces the recorded struct-logger request bytes exactly", () => {
    const built = buildForTracer(buildTraceConfig({ stepLimit: 20 }));
    expect(built.toString("hex")).toBe(RECORDED_TRACES.requests["structLogger"]);
  });

  it("reproduces the recorded callTracer request bytes with predecessors", () => {
    const built = buildForTracer(buildTraceConfig({ tracer: "callTracer" }));
    expect(built.toString("hex")).toBe(RECORDED_TRACES.requests["callTracer"]);
    const fieldNumbers = [...fields(built)].map((field) => field.no);
    expect(fieldNumbers).toContain(1); // msg
    expect(fieldNumbers).toContain(3); // trace_config
    expect(fieldNumbers).toContain(4); // predecessor
    expect(fieldNumbers).toContain(5); // block_number
    expect(fieldNumbers).toContain(6); // block_hash
    expect(fieldNumbers).toContain(7); // block_time
    expect(fieldNumbers).toContain(8); // proposer_address
    expect(fieldNumbers).toContain(9); // chain_id
  });

  it("reproduces the recorded prestateTracer request bytes", () => {
    const built = buildForTracer(buildTraceConfig({ tracer: "prestateTracer" }));
    expect(built.toString("hex")).toBe(RECORDED_TRACES.requests["prestateTracer"]);
  });
});

describe("TraceTx response decoding", () => {
  it("reads field 1 JSON from the recorded structLogger response", () => {
    const decoded = decodeTraceTxResponseValue(abciValue(RECORDED_TRACES.responses["structLogger"])) as {
      gas: number;
      failed: boolean;
      structLogs: Array<{ op: string }>;
    };
    expect(decoded.gas).toBe(70379);
    expect(decoded.failed).toBe(false);
    expect(decoded.structLogs).toHaveLength(20);
    expect(decoded.structLogs[0]?.op).toBe("PUSH1");
  });

  it("decodes the recorded callTracer and prestateTracer responses", () => {
    const call = decodeTraceTxResponseValue(abciValue(RECORDED_TRACES.responses["callTracer"])) as {
      type: string;
      calls: unknown[];
    };
    expect(call.type).toBe("CALL");
    expect(call.calls).toHaveLength(3);

    const prestate = decodeTraceTxResponseValue(abciValue(RECORDED_TRACES.responses["prestateTracer"])) as Record<
      string,
      unknown
    >;
    expect(Object.keys(prestate)).toHaveLength(3);
  });

  it("round-trips the response wrapper used by the tests", () => {
    const value = encodeTraceTxResponseValue('{"gas":1}');
    expect(decodeTraceTxResponseValue(value)).toEqual({ gas: 1 });
  });

  it("rejects malformed responses with a typed error", () => {
    expect(() => decodeTraceTxResponseValue("")).toThrow(MeAdapterError);
    expect(() => decodeTraceTxResponseValue(Buffer.from([0x08, 0x01]).toString("base64"))).toThrow(MeAdapterError);
  });
});
