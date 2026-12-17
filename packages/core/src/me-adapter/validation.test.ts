import { describe, expect, it } from "vitest";
import { MeAdapterError } from "./errors.js";
import { FORBIDDEN_RPC_EXAMPLES, assertReadOnlyMethod } from "./rpc-allowlist.js";
import {
  assertBlockRange,
  normalizeAddress,
  normalizeCosmosHash,
  normalizeEthHash,
  planLogChunks
} from "./validation.js";

describe("input validation (THREAT_MODEL T1)", () => {
  it("normalises and validates EVM hashes", () => {
    expect(normalizeEthHash("  0x57A8196D66B70FC6DEB19595185DC0D04D408AB078BFA06A2CB0B05088209B2F ")).toBe(
      "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f"
    );
    expect(() => normalizeEthHash("0x1234")).toThrow(MeAdapterError);
    expect(() => normalizeEthHash("0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2g")).toThrow(
      MeAdapterError
    );
  });

  it("validates Cosmos hashes and addresses", () => {
    expect(normalizeCosmosHash("45543352573573a3585cbdf2450020b61c9e40d5b75ca33c5d6a1717cda817a8")).toBe(
      "45543352573573A3585CBDF2450020B61C9E40D5B75CA33C5D6A1717CDA817A8"
    );
    expect(() => normalizeCosmosHash("0x1234")).toThrow(MeAdapterError);
    expect(normalizeAddress("0xF9Ac164420c6aCD08C921b68E1b1DE715023aFCc")).toBe(
      "0xf9ac164420c6acd08c921b68e1b1de715023afcc"
    );
    expect(() => normalizeAddress("0xnot-an-address")).toThrow(MeAdapterError);
  });

  it("rejects block ranges above the 10,000-block upstream limit", () => {
    expect(assertBlockRange({ fromBlock: 1, toBlock: 10_000 })).toEqual({ fromBlock: 1, toBlock: 10_000 });
    expect(() => assertBlockRange({ fromBlock: 1, toBlock: 10_001 })).toThrow(MeAdapterError);
    expect(() => assertBlockRange({ fromBlock: 10, toBlock: 9 })).toThrow(MeAdapterError);
  });

  it("plans log chunks of at most 10,000 blocks", () => {
    expect(planLogChunks(100, 25_099)).toEqual([
      { fromBlock: 100, toBlock: 10_099 },
      { fromBlock: 10_100, toBlock: 20_099 },
      { fromBlock: 20_100, toBlock: 25_099 }
    ]);
    expect(planLogChunks(1, 10_001)).toEqual([
      { fromBlock: 1, toBlock: 10_000 },
      { fromBlock: 10_001, toBlock: 10_001 }
    ]);
  });
});

describe("read-only JSON-RPC allowlist (THREAT_MODEL T3)", () => {
  it("allows the tier-A read methods", () => {
    for (const method of ["eth_getTransactionByHash", "eth_getLogs", "eth_call", "rpc_modules"]) {
      expect(() => assertReadOnlyMethod(method)).not.toThrow();
    }
  });

  it("refuses signing, broadcasting and wallet methods", () => {
    for (const method of FORBIDDEN_RPC_EXAMPLES) {
      expect(() => assertReadOnlyMethod(method)).toThrow(MeAdapterError);
    }
    expect(() => assertReadOnlyMethod("anvil_setCode")).toThrow(MeAdapterError);
  });
});
