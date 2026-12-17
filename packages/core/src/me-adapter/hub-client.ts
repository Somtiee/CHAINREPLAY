/**
 * Hub-side readers: CometBFT RPC and Cosmos REST.
 *
 * Cosmos and EVM hashes are different identifiers. The only reliable bridge is
 * the `ethereum_tx.ethereumTxHash` event attribute recorded in the Cosmos tx
 * response. REST paging uses `page` + `limit`; `pagination.limit` is ignored by
 * the ME gateway and must never be used.
 */

import { JsonRpcFailure, MeAdapterError } from "./errors.js";
import { asArray, asRecord, asString, type JsonHttpChannel } from "./http-channel.js";
import type { SourceProvenance } from "./types.js";
import { normalizeCosmosHash, normalizeEthHash } from "./validation.js";

export interface Sourced<T> {
  readonly data: T;
  readonly source: SourceProvenance;
}

// ------------------------------------------------------------------ CometBFT RPC

export interface CometStatusResult {
  readonly node_info: {
    readonly network: string;
    readonly version?: string;
    readonly moniker?: string;
    readonly other?: Record<string, string>;
  };
  readonly sync_info: {
    readonly latest_block_hash: string;
    readonly latest_block_height: string;
    readonly latest_block_time: string;
    readonly earliest_block_height?: string;
    readonly catching_up: boolean;
  };
}

export interface CometBlockHeader {
  readonly height: string;
  readonly time: string;
  readonly chain_id?: string;
  readonly proposer_address: string;
}

export interface CometBlockResult {
  readonly block_id: { readonly hash: string };
  readonly block: {
    readonly header: CometBlockHeader;
    readonly data: { readonly txs: string[] };
  };
}

export interface CometTxResult {
  readonly hash: string;
  readonly height: string;
  readonly index: number;
  readonly tx_result?: { readonly code?: number; readonly log?: string; readonly gas_used?: string };
}

export interface AbciQueryResult {
  readonly code: number;
  readonly log?: string;
  readonly info?: string;
  /** Base64-encoded protobuf bytes of the query response. */
  readonly value?: string;
  readonly height?: string;
  readonly codespace?: string;
}

function unwrapCometResult(command: string, response: { json: unknown; source: SourceProvenance }): { result: Record<string, unknown>; source: SourceProvenance } {
  const root = asRecord(response.json);
  if (root === null) throw new MeAdapterError("RPC_ERROR", `${command} returned non-JSON`);
  const error = asRecord(root["error"]);
  if (error !== null) {
    throw new JsonRpcFailure(command, Number(error["code"] ?? -32000), String(error["message"] ?? "CometBFT error"));
  }
  const result = asRecord(root["result"]);
  if (result === null) throw new MeAdapterError("RPC_ERROR", `${command} returned no result`);
  return { result, source: response.source };
}

export class CometRpcClient {
  constructor(private readonly channel: JsonHttpChannel) {}

  describe(): SourceProvenance {
    return this.channel.describe();
  }

  async status(): Promise<Sourced<CometStatusResult>> {
    const response = await this.channel.request("/status");
    const { result, source } = unwrapCometResult("/status", response);
    const node = asRecord(result["node_info"]);
    const sync = asRecord(result["sync_info"]);
    if (node === null || sync === null) throw new MeAdapterError("RPC_ERROR", "CometBFT /status is missing node_info/sync_info");
    const network = asString(node["network"]);
    const latestBlockHeight = asString(sync["latest_block_height"]);
    if (network === null || latestBlockHeight === null) {
      throw new MeAdapterError("RPC_ERROR", "CometBFT /status is missing required fields");
    }
    const otherRaw = asRecord(node["other"]);
    const other: Record<string, string> = {};
    if (otherRaw !== null) {
      for (const [key, value] of Object.entries(otherRaw)) {
        if (typeof value === "string") other[key] = value;
      }
    }
    return {
      data: {
        node_info: {
          network,
          ...(asString(node["version"]) === null ? {} : { version: asString(node["version"]) as string }),
          ...(asString(node["moniker"]) === null ? {} : { moniker: asString(node["moniker"]) as string }),
          other
        },
        sync_info: {
          latest_block_hash: asString(sync["latest_block_hash"]) ?? "",
          latest_block_height: latestBlockHeight,
          latest_block_time: asString(sync["latest_block_time"]) ?? "",
          ...(asString(sync["earliest_block_height"]) === null
            ? {}
            : { earliest_block_height: asString(sync["earliest_block_height"]) as string }),
          catching_up: sync["catching_up"] === true
        }
      },
      source
    };
  }

  async block(height: number): Promise<Sourced<CometBlockResult>> {
    if (!Number.isSafeInteger(height) || height < 1) {
      throw new MeAdapterError("INVALID_INPUT", "Block height must be a positive safe integer");
    }
    const response = await this.channel.request(`/block?height=${height}`);
    const { result, source } = unwrapCometResult("/block", response);
    const blockId = asRecord(result["block_id"]);
    const block = asRecord(result["block"]);
    const header = asRecord(block?.["header"]);
    const data = asRecord(block?.["data"]);
    const txs = asArray(data?.["txs"]);
    const blockHash = asString(blockId?.["hash"]);
    const headerHeight = asString(header?.["height"]);
    const time = asString(header?.["time"]);
    const proposer = asString(header?.["proposer_address"]);
    if (
      blockId === null ||
      block === null ||
      header === null ||
      txs === null ||
      blockHash === null ||
      headerHeight === null ||
      time === null ||
      proposer === null
    ) {
      throw new MeAdapterError("RPC_ERROR", `CometBFT /block?height=${height} is missing required block fields`);
    }
    if (Number(headerHeight) !== height) {
      throw new MeAdapterError("RPC_ERROR", `CometBFT returned height ${headerHeight} for requested height ${height}`);
    }
    const strings = txs.filter((tx): tx is string => typeof tx === "string");
    if (strings.length !== txs.length) {
      throw new MeAdapterError("RPC_ERROR", "CometBFT block contains non-string transaction data");
    }
    return {
      data: {
        block_id: { hash: blockHash },
        block: {
          header: {
            height: headerHeight,
            time,
            ...(asString(header["chain_id"]) === null ? {} : { chain_id: asString(header["chain_id"]) as string }),
            proposer_address: proposer
          },
          data: { txs: strings }
        }
      },
      source
    };
  }

  async tx(cosmosHash: string): Promise<Sourced<CometTxResult>> {
    const hash = normalizeCosmosHash(cosmosHash);
    const response = await this.channel.request(`/tx?hash=0x${hash}`);
    const { result, source } = unwrapCometResult("/tx", response);
    const height = asString(result["height"]);
    const txHash = asString(result["hash"]);
    const index = typeof result["index"] === "number" ? result["index"] : Number(result["index"]);
    if (height === null || txHash === null || !Number.isSafeInteger(index)) {
      throw new MeAdapterError("RPC_ERROR", "CometBFT /tx response is missing required fields");
    }
    const txResult = asRecord(result["tx_result"]);
    return {
      data: {
        hash: txHash,
        height,
        index,
        ...(txResult === null
          ? {}
          : {
              tx_result: {
                ...(typeof txResult["code"] === "number" ? { code: txResult["code"] } : {}),
                ...(asString(txResult["log"]) === null ? {} : { log: asString(txResult["log"]) as string }),
                ...(asString(txResult["gas_used"]) === null ? {} : { gas_used: asString(txResult["gas_used"]) as string })
              }
            })
      },
      source
    };
  }

  /**
   * CometBFT `abci_query`. `path` is the protobuf query path (without quotes);
   * CometBFT expects it quoted in the query string. `data` is 0x-prefixed hex.
   */
  async abciQuery(params: { path: string; data: string; height?: number }): Promise<Sourced<AbciQueryResult>> {
    const { path, data, height } = params;
    if (typeof path !== "string" || !path.startsWith("/") || path.length > 160 || /[\u0000-\u001f"]/.test(path)) {
      throw new MeAdapterError("INVALID_INPUT", "Invalid ABCI query path");
    }
    if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(data)) {
      throw new MeAdapterError("INVALID_INPUT", "ABCI query data must be 0x-prefixed even-length hex");
    }
    if (height !== undefined && (!Number.isSafeInteger(height) || height < 1)) {
      throw new MeAdapterError("INVALID_INPUT", "ABCI query height must be a positive safe integer");
    }
    const quotedPath = encodeURIComponent(JSON.stringify(path));
    const heightParam = height === undefined ? "" : `&height=${height}`;
    const response = await this.channel.request(`/abci_query?path=${quotedPath}&data=${data}${heightParam}`);
    const { result, source } = unwrapCometResult("/abci_query", response);
    const abci = asRecord(result["response"]);
    if (abci === null) throw new MeAdapterError("RPC_ERROR", "ABCI response is missing response");
    const code = typeof abci["code"] === "number" ? abci["code"] : Number(abci["code"]);
    if (!Number.isSafeInteger(code)) throw new MeAdapterError("RPC_ERROR", "ABCI response has no numeric code");
    return {
      data: {
        code,
        ...(asString(abci["log"]) === null ? {} : { log: asString(abci["log"]) as string }),
        ...(asString(abci["info"]) === null ? {} : { info: asString(abci["info"]) as string }),
        ...(asString(abci["value"]) === null ? {} : { value: asString(abci["value"]) as string }),
        ...(asString(abci["height"]) === null ? {} : { height: asString(abci["height"]) as string }),
        ...(asString(abci["codespace"]) === null ? {} : { codespace: asString(abci["codespace"]) as string })
      },
      source
    };
  }
}

// ------------------------------------------------------------------ Cosmos REST

export interface CosmosEventAttribute {
  readonly key: string;
  readonly value: string;
  readonly index?: boolean;
}

export interface CosmosEvent {
  readonly type: string;
  readonly attributes: readonly CosmosEventAttribute[];
}

export interface CosmosTxLog {
  readonly msg_index?: number;
  readonly log?: string;
  readonly events?: readonly CosmosEvent[];
}

export interface CosmosTxResponse {
  readonly height: string;
  readonly txhash: string;
  readonly code?: number;
  readonly codespace?: string;
  readonly raw_log?: string;
  readonly logs?: readonly CosmosTxLog[];
  readonly events?: readonly CosmosEvent[];
  readonly gas_wanted?: string;
  readonly gas_used?: string;
  readonly timestamp?: string;
  readonly tx?: { readonly body?: { readonly messages?: readonly unknown[] } };
}

export interface CosmosTxSearchResponse {
  readonly txs?: readonly unknown[];
  readonly tx_responses?: readonly unknown[];
  readonly total?: string;
  readonly pagination?: { readonly total?: string; readonly next_key?: string | null };
}

export interface CosmosTxGetResponse {
  readonly tx?: unknown;
  readonly tx_response?: CosmosTxResponse;
}

export interface EvmTxEventInfo {
  readonly ethereumTxHash: string;
  readonly txIndex: string | null;
  readonly txGasUsed: string | null;
  readonly attributes: Readonly<Record<string, string>>;
}

export interface CorrelationFound {
  readonly found: true;
  readonly ethTxHash: string;
  readonly cosmosTxHash: string;
  readonly height: number;
  readonly txIndex: number | null;
  readonly gasUsed: bigint | null;
  readonly cosmosCode: number | null;
  readonly events: EvmTxEventInfo;
  readonly source: SourceProvenance;
}

export interface CorrelationMissing {
  readonly found: false;
  readonly reason: "not_found" | "not_evm" | "invalid_response";
  readonly message: string;
  readonly source?: SourceProvenance;
}

export type HashCorrelation = CorrelationFound | CorrelationMissing;

export interface TxSearchParams {
  readonly events?: string;
  readonly page?: number;
  readonly limit?: number;
  readonly orderBy?: "ORDER_BY_DESC" | "ORDER_BY_ASC";
}

function parseEventAttribute(value: unknown): CosmosEventAttribute | null {
  const record = asRecord(value);
  if (record === null) return null;
  const key = asString(record["key"]);
  const attrValue = asString(record["value"]);
  if (key === null || attrValue === null) return null;
  return { key, value: attrValue, ...(record["index"] === true ? { index: true } : {}) };
}

function parseEvent(value: unknown): CosmosEvent | null {
  const record = asRecord(value);
  if (record === null) return null;
  const type = asString(record["type"]);
  const attrs = asArray(record["attributes"]);
  if (type === null || attrs === null) return null;
  const attributes = attrs.map(parseEventAttribute).filter((item): item is CosmosEventAttribute => item !== null);
  return { type, attributes };
}

function parseEvents(value: unknown): CosmosEvent[] {
  const array = asArray(value);
  if (array === null) return [];
  return array.map(parseEvent).filter((item): item is CosmosEvent => item !== null);
}

function parseRawLog(value: unknown): CosmosEvent[] {
  const text = asString(value);
  if (text === null || text === "") return [];
  try {
    const parsed = JSON.parse(text) as unknown;
    const entries = asArray(parsed);
    if (entries === null) return [];
    const events: CosmosEvent[] = [];
    for (const entry of entries) {
      const record = asRecord(entry);
      if (record === null) continue;
      events.push(...parseEvents(record["events"]));
    }
    return events;
  } catch {
    return [];
  }
}

/** Collect events from the tx response's top-level events, logs, or raw_log. */
export function extractCosmosEvents(response: CosmosTxResponse): CosmosEvent[] {
  const topLevel = parseEvents(response.events);
  if (topLevel.length > 0) return topLevel;
  const fromLogs: CosmosEvent[] = [];
  for (const log of response.logs ?? []) {
    fromLogs.push(...parseEvents(log.events));
  }
  if (fromLogs.length > 0) return fromLogs;
  return parseRawLog(response.raw_log);
}

/** Find the EVM hash bridge event: type `ethereum_tx`, key `ethereumTxHash`. */
export function findEthereumTxEvent(events: readonly CosmosEvent[]): EvmTxEventInfo | null {
  let merged: Record<string, string> | null = null;
  let ethHash: string | null = null;
  for (const event of events) {
    if (event.type !== "ethereum_tx") continue;
    const attributes: Record<string, string> = {};
    for (const attribute of event.attributes) attributes[attribute.key] = attribute.value;
    const rawHash = attributes["ethereumTxHash"];
    if (rawHash === undefined) continue;
    const hash = rawHash.toLowerCase();
    if (!/^0x[0-9a-f]{64}$/.test(hash)) continue;
    if (merged === null) {
      merged = { ...attributes };
      ethHash = hash;
    } else if (hash === ethHash) {
      // The node emits several ethereum_tx events for one tx; merge them so
      // txGasUsed/txIndex are available even when the first event omits them.
      for (const [key, value] of Object.entries(attributes)) {
        if (merged[key] === undefined || merged[key] === "") merged[key] = value;
      }
    }
  }
  if (merged === null || ethHash === null) return null;
  return {
    ethereumTxHash: ethHash,
    txIndex: merged["txIndex"] ?? null,
    txGasUsed: merged["txGasUsed"] ?? null,
    attributes: merged
  };
}

/** Parse an untrusted REST `tx_response` object into a typed subset. */
export function parseCosmosTxResponse(value: unknown): CosmosTxResponse | null {
  const record = asRecord(value);
  if (record === null) return null;
  const txhash = asString(record["txhash"]);
  const height = asString(record["height"]);
  if (txhash === null || height === null) return null;
  const logsRaw = asArray(record["logs"]);
  const logs: CosmosTxLog[] = [];
  if (logsRaw !== null) {
    for (const entry of logsRaw) {
      const log = asRecord(entry);
      if (log === null) continue;
      logs.push({
        ...(typeof log["msg_index"] === "number" ? { msg_index: log["msg_index"] } : {}),
        ...(asString(log["log"]) === null ? {} : { log: asString(log["log"]) as string }),
        events: parseEvents(log["events"])
      });
    }
  }
  const tx = asRecord(record["tx"]);
  const body = asRecord(tx?.["body"]);
  const messages = asArray(body?.["messages"]);
  return {
    height,
    txhash,
    ...(typeof record["code"] === "number" ? { code: record["code"] } : {}),
    ...(asString(record["codespace"]) === null ? {} : { codespace: asString(record["codespace"]) as string }),
    ...(asString(record["raw_log"]) === null ? {} : { raw_log: asString(record["raw_log"]) as string }),
    ...(logs.length === 0 ? {} : { logs }),
    events: parseEvents(record["events"]),
    ...(asString(record["gas_wanted"]) === null ? {} : { gas_wanted: asString(record["gas_wanted"]) as string }),
    ...(asString(record["gas_used"]) === null ? {} : { gas_used: asString(record["gas_used"]) as string }),
    ...(asString(record["timestamp"]) === null ? {} : { timestamp: asString(record["timestamp"]) as string }),
    ...(messages === null ? {} : { tx: { body: { messages } } })
  };
}

export interface HubRestClientOptions {
  /** Hard cap on pages fetched by searchTxsAll. Default 20. */
  readonly maxPages?: number;
}

export class HubRestClient {
  private readonly maxPages: number;

  constructor(
    private readonly channel: JsonHttpChannel,
    options: HubRestClientOptions = {}
  ) {
    this.maxPages = options.maxPages ?? 20;
  }

  describe(): SourceProvenance {
    return this.channel.describe();
  }

  async getTx(cosmosHashInput: string): Promise<Sourced<CosmosTxGetResponse>> {
    const hash = normalizeCosmosHash(cosmosHashInput);
    const response = await this.channel.request(`/cosmos/tx/v1beta1/txs/${hash}`);
    const root = asRecord(response.json);
    if (root === null) throw new MeAdapterError("RPC_ERROR", "Cosmos REST tx lookup returned non-JSON");
    if (typeof root["code"] === "number") {
      throw new MeAdapterError("RPC_ERROR", `Cosmos REST tx lookup failed: ${String(root["message"] ?? root["code"])}`);
    }
    const txResponse = parseCosmosTxResponse(root["tx_response"]);
    if (txResponse === null) {
      throw new MeAdapterError("RPC_ERROR", "Cosmos REST tx lookup response is missing tx_response");
    }
    return { data: { tx: root["tx"], tx_response: txResponse }, source: response.source };
  }

  /**
   * Search Cosmos txs. Paging uses `page` + `limit`. `pagination.limit` is
   * ignored by the ME gateway and is never sent.
   */
  async searchTxs(params: TxSearchParams): Promise<Sourced<CosmosTxSearchResponse>> {
    const page = params.page ?? 1;
    const limit = params.limit ?? 50;
    if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) {
      throw new MeAdapterError("INVALID_INPUT", "page must be a positive integer");
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new MeAdapterError("INVALID_INPUT", "limit must be between 1 and 100");
    }
    const events = params.events?.trim();
    if (events !== undefined && (events.length === 0 || events.length > 500 || /[\u0000-\u001f]/.test(events))) {
      throw new MeAdapterError("INVALID_INPUT", "Tx search events query is invalid");
    }
    const orderBy = params.orderBy ?? "ORDER_BY_DESC";
    if (orderBy !== "ORDER_BY_DESC" && orderBy !== "ORDER_BY_ASC") {
      throw new MeAdapterError("INVALID_INPUT", "order_by must be ORDER_BY_DESC or ORDER_BY_ASC");
    }
    const query = new URLSearchParams();
    if (events !== undefined) query.set("events", events);
    query.set("order_by", orderBy);
    query.set("page", String(page));
    query.set("limit", String(limit));
    const response = await this.channel.request(`/cosmos/tx/v1beta1/txs?${query.toString()}`);
    const root = asRecord(response.json);
    if (root === null) throw new MeAdapterError("RPC_ERROR", "Cosmos REST tx search returned non-JSON");
    if (typeof root["code"] === "number") {
      throw new MeAdapterError("RPC_ERROR", `Cosmos REST tx search failed: ${String(root["message"] ?? root["code"])}`);
    }
    const totalText = asString(root["total"]) ?? undefined;
    const pagination = asRecord(root["pagination"]);
    const total = totalText ?? (pagination === null ? undefined : asString(pagination["total"]) ?? undefined);
    return {
      data: {
        txs: asArray(root["txs"]) ?? [],
        tx_responses: asArray(root["tx_responses"]) ?? [],
        ...(total === undefined ? {} : { total })
      },
      source: response.source
    };
  }

  /** Fetch up to maxPages of a tx search, honouring page/limit paging. */
  async searchTxsAll(params: Omit<TxSearchParams, "page">): Promise<Sourced<{ responses: CosmosTxResponse[]; total: number | null; pages: number }>> {
    const limit = params.limit ?? 50;
    const responses: CosmosTxResponse[] = [];
    let total: number | null = null;
    let pages = 0;
    let source: SourceProvenance | null = null;
    for (let page = 1; page <= this.maxPages; page += 1) {
      const result = await this.searchTxs({ ...params, page, limit });
      pages += 1;
      source = result.source;
      total = result.data.total === undefined ? total : Number(result.data.total);
      const pageResponses = result.data.tx_responses ?? [];
      for (const item of pageResponses) {
        const parsed = parseCosmosTxResponse(item);
        if (parsed !== null) responses.push(parsed);
      }
      if (pageResponses.length < limit) break;
      if (total !== null && responses.length >= total) break;
    }
    if (source === null) throw new MeAdapterError("RPC_ERROR", "Tx search returned no pages");
    return { data: { responses, total, pages }, source };
  }

  /** Find the Cosmos wrapper for an Ethereum hash using the bridge event. */
  async correlateEthHash(ethHashInput: string): Promise<HashCorrelation> {
    const ethHash = normalizeEthHash(ethHashInput);
    const events = `ethereum_tx.ethereumTxHash='${ethHash}'`;
    const result = await this.searchTxs({ events, page: 1, limit: 5, orderBy: "ORDER_BY_DESC" });
    for (const item of result.data.tx_responses ?? []) {
      const parsed = parseCosmosTxResponse(item);
      if (parsed === null) continue;
      const evmEvent = findEthereumTxEvent(extractCosmosEvents(parsed));
      if (evmEvent === null || evmEvent.ethereumTxHash !== ethHash) continue;
      return correlationFound(parsed, evmEvent, result.source);
    }
    return {
      found: false,
      reason: "not_found",
      message: `No Cosmos wrapper found for Ethereum hash ${ethHash}`,
      source: result.source
    };
  }

  /** Read the Ethereum hash bridging event from a Cosmos hash. */
  async correlateCosmosHash(cosmosHashInput: string): Promise<HashCorrelation> {
    const cosmosHash = normalizeCosmosHash(cosmosHashInput);
    const result = await this.getTx(cosmosHash);
    const txResponse = result.data.tx_response;
    if (txResponse === undefined) {
      return { found: false, reason: "invalid_response", message: "Cosmos tx has no tx_response", source: result.source };
    }
    const evmEvent = findEthereumTxEvent(extractCosmosEvents(txResponse));
    if (evmEvent === null) {
      return {
        found: false,
        reason: "not_evm",
        message: `Cosmos tx ${cosmosHash} has no ethereum_tx.ethereumTxHash event`,
        source: result.source
      };
    }
    return correlationFound(txResponse, evmEvent, result.source);
  }
}

function correlationFound(txResponse: CosmosTxResponse, event: EvmTxEventInfo, source: SourceProvenance): CorrelationFound {
  const height = Number(txResponse.height);
  const txIndex = event.txIndex === null ? null : Number(event.txIndex);
  return {
    found: true,
    ethTxHash: event.ethereumTxHash,
    cosmosTxHash: txResponse.txhash,
    height: Number.isSafeInteger(height) ? height : -1,
    txIndex: Number.isSafeInteger(txIndex) ? txIndex : null,
    gasUsed: event.txGasUsed === null ? null : BigInt(event.txGasUsed),
    cosmosCode: txResponse.code ?? null,
    events: event,
    source
  };
}
