import { describe, expect, it } from "vitest";
import { MeAdapterError } from "./errors.js";
import { CometRpcClient, HubRestClient, extractCosmosEvents, findEthereumTxEvent, parseCosmosTxResponse } from "./hub-client.js";
import { RecordedJsonHttpChannel } from "./recorded.js";
import {
  RECORDED_CORRELATION,
  RECORDED_KNOWN_GOOD_BLOCK,
  RECORDED_STATUS,
  RECORDED_TRACE_REACHABILITY
} from "./__fixtures__/recorded.js";

const CORRELATION_SOURCE = {
  recordedAt: RECORDED_CORRELATION.provenance.recordedAt,
  endpoints: RECORDED_CORRELATION.provenance.endpoints,
  component: "hub-rest" as const
};

function correlationChannel(): RecordedJsonHttpChannel {
  return new RecordedJsonHttpChannel({
    routes: [
      { match: "prefix", path: "/cosmos/tx/v1beta1/txs?", response: RECORDED_CORRELATION.search.json },
      { match: "prefix", path: "/cosmos/tx/v1beta1/txs/", response: RECORDED_CORRELATION.tx.json }
    ],
    source: CORRELATION_SOURCE
  });
}

function cosmosHash(): string {
  const tx = RECORDED_CORRELATION.tx.json as { tx_response: { txhash: string } };
  return tx.tx_response.txhash;
}

describe("Cosmos hash correlation (recorded event shape)", () => {
  it("reads ethereumTxHash from the recorded Cosmos tx", async () => {
    const hub = new HubRestClient(correlationChannel());
    const result = await hub.correlateCosmosHash(cosmosHash());
    expect(result.found).toBe(true);
    if (!result.found) return;
    expect(result.ethTxHash).toBe(RECORDED_CORRELATION.ethereumTxHash);
    expect(result.cosmosTxHash).toBe(cosmosHash());
    expect(result.height).toBe(5_879_289);
    expect(result.txIndex).toBe(0);
    expect(result.gasUsed).toBe(1_000_000n);
    expect(result.source.recorded).toBe(true);
    expect(result.source.label).toBe("RECORDED");
  });

  it("finds the Cosmos wrapper by searching the bridge event", async () => {
    const channel = correlationChannel();
    const hub = new HubRestClient(channel);
    const result = await hub.correlateEthHash(RECORDED_CORRELATION.ethereumTxHash);
    expect(result.found).toBe(true);
    if (!result.found) return;
    expect(result.cosmosTxHash).toBe(cosmosHash());
    expect(channel.requests[0]).toContain("page=1");
    expect(channel.requests[0]).toContain("limit=5");
    expect(channel.requests[0]).not.toContain("pagination.limit");
    expect(channel.requests[0]).toContain(encodeURIComponent("ethereum_tx.ethereumTxHash"));
  });

  it("returns a typed not_evm result for a Cosmos tx without the bridge event", async () => {
    const channel = new RecordedJsonHttpChannel({
      routes: [
        {
          match: "prefix",
          path: "/cosmos/tx/v1beta1/txs/",
          response: { tx: {}, tx_response: { height: "1", txhash: "A".repeat(64), events: [] } }
        }
      ],
      source: CORRELATION_SOURCE
    });
    const hub = new HubRestClient(channel);
    const result = await hub.correlateCosmosHash("A".repeat(64));
    expect(result.found).toBe(false);
    if (!result.found) expect(result.reason).toBe("not_evm");
  });

  it("parses the recorded event shape defensively", () => {
    const tx = RECORDED_CORRELATION.tx.json as { tx_response: unknown };
    const parsed = parseCosmosTxResponse(tx.tx_response);
    expect(parsed?.txhash).toBe(cosmosHash());
    const event = findEthereumTxEvent(extractCosmosEvents(parsed!));
    expect(event?.ethereumTxHash).toBe(RECORDED_CORRELATION.ethereumTxHash);
    expect(event?.txGasUsed).toBe("1000000");
  });
});

describe("Cosmos REST paging", () => {
  it("uses page and limit and never pagination.limit", async () => {
    const channel = new RecordedJsonHttpChannel({
      routes: [{ match: "prefix", path: "/cosmos/tx/v1beta1/txs?", response: { txs: [], tx_responses: [], total: "0" } }],
      source: CORRELATION_SOURCE
    });
    const hub = new HubRestClient(channel);
    await hub.searchTxs({ events: "message.action='/ethermint.evm.v1.MsgEthereumTx'", page: 2, limit: 25 });
    expect(channel.requests[0]).toContain("page=2");
    expect(channel.requests[0]).toContain("limit=25");
    expect(channel.requests[0]).not.toContain("pagination.limit");
  });

  it("caps limit at 100", async () => {
    const hub = new HubRestClient(correlationChannel());
    await expect(hub.searchTxs({ limit: 101 })).rejects.toThrow(/limit/);
  });
});

describe("CometBFT RPC", () => {
  it("reads the recorded block for the known-good trace transaction", async () => {
    const channel = new RecordedJsonHttpChannel({
      routes: [
        {
          match: "prefix",
          path: "/block?height=5705856",
          response: { jsonrpc: "2.0", id: 1, result: RECORDED_KNOWN_GOOD_BLOCK }
        }
      ],
      source: { recordedAt: RECORDED_CORRELATION.provenance.recordedAt, endpoints: ["recorded"], component: "hub-rpc" }
    });
    const comet = new CometRpcClient(channel);
    const result = await comet.block(5_705_856);
    expect(result.data.block.header.height).toBe("5705856");
    expect(result.data.block_id.hash).toBe("618F05F72956137830B690D2B044D82FF832FC18207961E51FDFA7384574EB40");
    expect(result.data.block.data.txs).toHaveLength(2);
  });

  it("reads the recorded status", async () => {
    const channel = new RecordedJsonHttpChannel({
      routes: [{ match: "exact", path: "/status", response: RECORDED_STATUS }],
      source: { recordedAt: RECORDED_CORRELATION.provenance.recordedAt, endpoints: ["recorded"], component: "hub-rpc" }
    });
    const comet = new CometRpcClient(channel);
    const status = await comet.status();
    expect(status.data.node_info.network).toBe("mechain_400-1");
    expect(status.data.sync_info.catching_up).toBe(false);
  });

  it("propagates the recorded TraceTx reachability app error", async () => {
    const channel = new RecordedJsonHttpChannel({
      routes: [{ match: "prefix", path: "/abci_query", response: RECORDED_TRACE_REACHABILITY.response }],
      source: {
        recordedAt: RECORDED_TRACE_REACHABILITY.provenance.recordedAt,
        endpoints: RECORDED_TRACE_REACHABILITY.provenance.endpoints,
        component: "trace-tx"
      }
    });
    const comet = new CometRpcClient(channel);
    const result = await comet.abciQuery({ path: "/ethermint.evm.v1.Query/TraceTx", data: "0x1a024801" });
    expect(result.data.code).toBe(18);
    expect(result.data.log).toContain("msg is required");
    expect(channel.requests[0]).toContain("path=%22%2Fethermint.evm.v1.Query%2FTraceTx%22");
  });

  it("surfaces a recorded HTTP 403 as a typed HTTP error", async () => {
    const channel = new RecordedJsonHttpChannel({
      routes: [{ match: "prefix", path: "/abci_query", response: {}, httpStatus: 403 }],
      source: { recordedAt: "2026-12-17T00:00:00.000Z", endpoints: ["https proxy"], component: "trace-tx" }
    });
    const comet = new CometRpcClient(channel);
    try {
      await comet.abciQuery({ path: "/ethermint.evm.v1.Query/TraceTx", data: "0x" });
      throw new Error("expected an error");
    } catch (error) {
      expect(error).toBeInstanceOf(MeAdapterError);
      expect((error as MeAdapterError).details?.["httpStatus"]).toBe(403);
    }
  });
});
