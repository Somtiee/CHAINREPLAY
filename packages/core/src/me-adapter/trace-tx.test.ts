import { describe, expect, it } from "vitest";
import { EvmRpcClient } from "./evm-client.js";
import { CometRpcClient } from "./hub-client.js";
import { RecordedEvmChannel, RecordedJsonHttpChannel } from "./recorded.js";
import { TraceTxClient, type StructTrace, type CallFrame, type PrestateTrace } from "./trace-tx.js";
import { RECORDED_KNOWN_GOOD, RECORDED_KNOWN_GOOD_BLOCK, RECORDED_TRACE_REACHABILITY, RECORDED_TRACES } from "./__fixtures__/recorded.js";
import type { JsonRpcRawResponse } from "./evm-client.js";

const KNOWN_GOOD_HASH = "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f";

function traceResponse(name: string): JsonRpcRawResponse {
  const response = RECORDED_TRACES.responses[name];
  if (response === undefined) throw new Error(`Missing recorded ${name} response`);
  return response;
}

function makeEvm(): EvmRpcClient {  return new EvmRpcClient({
    channel: new RecordedEvmChannel({
      calls: RECORDED_KNOWN_GOOD.calls,
      source: { recordedAt: RECORDED_TRACES.provenance.recordedAt, endpoints: RECORDED_TRACES.provenance.endpoints, component: "evm-rpc" }
    })
  });
}

function makeComet(abciResponse: JsonRpcRawResponse, abciStatus = 200): { comet: CometRpcClient; channel: RecordedJsonHttpChannel } {
  const channel = new RecordedJsonHttpChannel({
    routes: [
      {
        match: "prefix",
        path: "/block?height=5705856",
        response: { jsonrpc: "2.0", id: 1, result: RECORDED_KNOWN_GOOD_BLOCK }
      },
      { match: "prefix", path: "/abci_query", response: abciResponse, httpStatus: abciStatus }
    ],
    source: {
      recordedAt: RECORDED_TRACES.provenance.recordedAt,
      endpoints: RECORDED_TRACES.provenance.endpoints,
      component: "trace-tx"
    }
  });
  return { comet: new CometRpcClient(channel), channel };
}

function makeClient(abciResponse: JsonRpcRawResponse, abciStatus = 200) {
  const evm = makeEvm();
  const { comet, channel } = makeComet(abciResponse, abciStatus);
  const trace = new TraceTxClient({
    evm,
    comet,
    chainId: 400,
    hubChainId: "mechain_400-1",
    defaultStepLimit: 20,
    maxStepLimit: 50_000
  });
  return { evm, trace, channel };
}

describe("TraceTx client over recorded fixtures", () => {
  it("queries at H-1 with the recorded struct-logger request and matches receipt gas", async () => {
    const { evm, trace, channel } = makeClient(traceResponse("structLogger"));
    const result = await trace.traceTransaction(KNOWN_GOOD_HASH, { tracer: "structLogger", stepLimit: 20 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.blockNumber).toBe(5_705_856);
    expect(result.queryHeight).toBe(5_705_855);
    expect(result.traceGas).toBe(70_379);
    expect(result.recorded).toBe(true);
    expect(result.source.recorded).toBe(true);
    expect(result.source.label).toBe("RECORDED");

    const struct = result.data as StructTrace;
    expect(struct.failed).toBe(false);
    expect(struct.structLogs).toHaveLength(20);
    expect(struct.structLogs[0]?.op).toBe("PUSH1");

    const receipt = await evm.getTransactionReceipt(KNOWN_GOOD_HASH);
    expect(BigInt(result.traceGas ?? -1)).toBe(receipt?.gasUsed);

    const abciRequest = channel.requests.find((path) => path.startsWith("/abci_query"));
    expect(abciRequest).toBeDefined();
    expect(abciRequest).toContain("height=5705855");
    expect(abciRequest).toContain(`data=0x${RECORDED_TRACES.requests["structLogger"]}`);
  });

  it("decodes the recorded callTracer response", async () => {
    const { trace } = makeClient(traceResponse("callTracer"));
    const result = await trace.traceTransaction(KNOWN_GOOD_HASH, { tracer: "callTracer" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const call = result.data as CallFrame;
    expect(call.type).toBe("CALL");
    expect(call.to).toBe("0xc87ca3ea25359a3d537326427495876a7a63aab1");
    expect(call.calls).toHaveLength(3);
    expect(result.traceGas).toBeNull();
  });

  it("decodes the recorded prestateTracer response", async () => {
    const { trace } = makeClient(traceResponse("prestateTracer"));
    const result = await trace.traceTransaction(KNOWN_GOOD_HASH, { tracer: "prestateTracer" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const prestate = result.data as PrestateTrace;
    expect(Object.keys(prestate)).toHaveLength(3);
    expect(prestate["0x496d1b73bf7379cfec8d81480bac7cfc382f83ff"]?.balance).toBeDefined();
  });

  it("returns a typed forbidden error for HTTP 403", async () => {
    const { trace } = makeClient({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "forbidden" } }, 403);
    const result = await trace.traceTransaction(KNOWN_GOOD_HASH, { tracer: "callTracer" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("forbidden");
      expect(result.error.httpStatus).toBe(403);
    }
  });

  it("returns a typed unavailable error for an ABCI application error", async () => {
    const { trace } = makeClient({
      jsonrpc: "2.0",
      id: 1,
      result: { response: { code: 18, log: "msg is required", value: "" } }
    });
    const result = await trace.traceTransaction(KNOWN_GOOD_HASH, { tracer: "callTracer" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("unavailable");
      expect(result.error.abciCode).toBe(18);
    }
  });

  it("reports reachability from the recorded minimal probe", async () => {
    const channel = new RecordedJsonHttpChannel({
      routes: [{ match: "prefix", path: "/abci_query", response: RECORDED_TRACE_REACHABILITY.response }],
      source: {
        recordedAt: RECORDED_TRACE_REACHABILITY.provenance.recordedAt,
        endpoints: RECORDED_TRACE_REACHABILITY.provenance.endpoints,
        component: "trace-tx"
      }
    });
    const trace = new TraceTxClient({ evm: makeEvm(), comet: new CometRpcClient(channel), chainId: 400 });
    const probe = await trace.reachabilityProbe();
    expect(probe.reachable).toBe(true);
    expect(probe.verified).toBe(false);
    expect(probe.abciCode).toBe(18);
  });

  it("bounds the struct-logger step limit", async () => {
    const { trace } = makeClient(traceResponse("structLogger"));
    await expect(trace.traceTransaction(KNOWN_GOOD_HASH, { stepLimit: 0 })).rejects.toThrow(/stepLimit/);
    await expect(trace.traceTransaction(KNOWN_GOOD_HASH, { stepLimit: 50_001 })).rejects.toThrow(/stepLimit/);
  });
});
