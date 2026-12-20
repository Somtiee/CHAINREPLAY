import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AbiRegistry } from "../decoder/abi-registry.js";
import { EvmRpcClient } from "./evm-client.js";
import { HubRestClient } from "./hub-client.js";
import { inspectTransaction } from "./inspect.js";
import { RecordedEvmChannel, RecordedJsonHttpChannel } from "./recorded.js";
import {
  RECORDED_CORRELATION,
  RECORDED_KNOWN_GOOD,
  RECORDED_VAULT_REVERT
} from "./__fixtures__/recorded.js";
import type { RecordedRpcCall } from "./__fixtures__/recorded.js";

const VAULT_HASH = "0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34";
const LEGACY_HASH = "0x752d5069402665de400c48efac4727e7fbbfd2726e63dd36ba7e3c0b15728840";
const KNOWN_GOOD_HASH = "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f";
const VAULT = "0xf9ac164420c6acd08c921b68e1b1de715023afcc";

function evmFrom(calls: readonly RecordedRpcCall[], recordedAt: string): EvmRpcClient {
  return new EvmRpcClient({
    channel: new RecordedEvmChannel({
      calls,
      source: { recordedAt, endpoints: ["recorded fixture"], component: "evm-rpc" }
    })
  });
}

function hubFromRecorded(): HubRestClient {
  return new HubRestClient(
    new RecordedJsonHttpChannel({
      routes: [
        { match: "prefix", path: "/cosmos/tx/v1beta1/txs?", response: RECORDED_CORRELATION.search.json },
        { match: "prefix", path: "/cosmos/tx/v1beta1/txs/", response: RECORDED_CORRELATION.tx.json }
      ],
      source: {
        recordedAt: RECORDED_CORRELATION.provenance.recordedAt,
        endpoints: RECORDED_CORRELATION.provenance.endpoints,
        component: "hub-rest"
      }
    })
  );
}

function registry(): AbiRegistry {
  const artifactPath = fileURLToPath(new URL("../../../../contracts/out/VaultV2Fixed.sol/VaultV2Fixed.json", import.meta.url));
  const abiRegistry = new AbiRegistry();
  abiRegistry.addArtifact(readFileSync(artifactPath, "utf8"), { address: VAULT, name: "VaultV2Fixed" });
  return abiRegistry;
}

describe("tier-A inspection over recorded fixtures", () => {
  it("assembles tx, reverted receipt, block, Cosmos wrapper and decoded data", async () => {
    const result = await inspectTransaction(VAULT_HASH, {
      evm: evmFrom(RECORDED_VAULT_REVERT.calls, RECORDED_VAULT_REVERT.provenance.recordedAt),
      hub: hubFromRecorded(),
      registry: registry()
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const inspection = result.inspection;

    expect(inspection.tier).toBe("A");
    expect(inspection.status).toBe("complete");
    expect(inspection.tx.hash).toBe(VAULT_HASH);
    expect(inspection.receipt?.status).toBe("reverted");
    expect(inspection.receipt?.gasUsed).toBe(1_000_000n);
    expect(inspection.logs).toEqual([]);
    expect(inspection.block?.number).toBe(5_879_289n);
    expect(inspection.block?.hash?.toLowerCase()).toBe("0x999c43717e97fd938f9d96537e4fff39014ecfb5168cfacb5c81b5868290f82b");

    expect(inspection.cosmos?.status).toBe("found");
    expect(inspection.cosmos?.ethTxHash).toBe(VAULT_HASH);
    expect(inspection.cosmos?.cosmosTxHash).toBe("45543352573573A3585CBDF2450020B61C9E40D5B75CA33C5D6A1717CDA817A8");
    expect(inspection.cosmos?.source?.recorded).toBe(true);

    expect(inspection.decoded?.calldata.kind).toBe("function");
    if (inspection.decoded?.calldata.kind === "function") {
      expect(inspection.decoded.calldata.name).toBe("withdraw");
      expect(inspection.decoded.calldata.args[0]?.value).toBe("0");
    }
    expect(inspection.decoded?.revert?.kind).toBe("custom");
    if (inspection.decoded?.revert?.kind === "custom") {
      expect(inspection.decoded.revert.name).toBe("ZeroAmount");
    }
    expect(inspection.decoded?.revertSource).toBe("parent-state-eth-call");
    expect(inspection.decoded?.revertApproximate).toBe(true);
    expect(inspection.decoded?.abiRegisteredForAddress).toBe(true);

    expect(inspection.evidence.tier).toBe("A");
    expect(inspection.evidence.recorded).toBe(true);
    expect(inspection.evidence.label).toBe("RECORDED");
    expect(inspection.evidence.sources.length).toBeGreaterThanOrEqual(2);
    expect(inspection.evidence.sources.every((source) => source.recorded)).toBe(true);
    expect(inspection.evidence.sources.some((source) => source.endpoints.some((endpoint) => endpoint.fingerprint.startsWith("ep_")))).toBe(true);
    expect(inspection.issues.some((issue) => issue.code === "REVERT_PROBE_APPROXIMATE")).toBe(true);
  });

  it("flags the ME legacy chain-100 receipt bug instead of fabricating a receipt", async () => {
    const result = await inspectTransaction(LEGACY_HASH, {
      evm: evmFrom(RECORDED_KNOWN_GOOD.calls, RECORDED_KNOWN_GOOD.provenance.recordedAt)
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const inspection = result.inspection;
    expect(inspection.status).toBe("partial");
    expect(inspection.receipt).toBeNull();
    expect(inspection.legacyReceiptBug?.flag).toBe("ME_LEGACY_CHAIN_100_RECEIPT_BUG");
    expect(inspection.legacyReceiptBug?.rpcMessage).toContain("invalid chain id for signer");
    expect(inspection.issues.some((issue) => issue.code === "LEGACY_CHAIN_100_RECEIPT")).toBe(true);
    expect(inspection.tx.input).toBe("0x7d64bcb4");
    expect(inspection.evidence.recorded).toBe(true);
  });

  it("reads a complete tier-A record without inventing a decoded summary", async () => {
    const result = await inspectTransaction(KNOWN_GOOD_HASH, {
      evm: evmFrom(RECORDED_KNOWN_GOOD.calls, RECORDED_KNOWN_GOOD.provenance.recordedAt),
      standardInterfaces: false
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const inspection = result.inspection;
    expect(inspection.status).toBe("complete");
    expect(inspection.receipt?.gasUsed).toBe(70_379n);
    expect(inspection.logs).toHaveLength(1);
    expect(inspection.decoded).toBeNull();
    expect(inspection.issues.some((issue) => issue.code === "ABI_NOT_SUPPLIED")).toBe(true);
    expect(inspection.evidence.label).toBe("RECORDED");
  });

  it("without an ABI, decodes only through standard signatures and labels them", async () => {
    // VaultV2Fixed.withdraw(uint256) shares the WETH9 selector: decoded, but labelled as a standard signature.
    const vault = await inspectTransaction(VAULT_HASH, {
      evm: evmFrom(RECORDED_VAULT_REVERT.calls, RECORDED_VAULT_REVERT.provenance.recordedAt),
      attemptParentRevertProbe: false
    });
    expect(vault.ok).toBe(true);
    if (!vault.ok) return;
    expect(vault.inspection.decoded?.calldata).toMatchObject({ kind: "function", name: "withdraw", standard: "WETH9" });
    expect(vault.inspection.decoded?.abiRegisteredForAddress).toBe(false);
    expect(vault.inspection.issues.find((item) => item.code === "ABI_NOT_SUPPLIED")?.message).toContain("standard");

    // A selector and event outside the standard set stay unknown rather than guessed.
    const other = await inspectTransaction(KNOWN_GOOD_HASH, {
      evm: evmFrom(RECORDED_KNOWN_GOOD.calls, RECORDED_KNOWN_GOOD.provenance.recordedAt)
    });
    expect(other.ok).toBe(true);
    if (!other.ok) return;
    expect(other.inspection.decoded?.calldata).toMatchObject({ kind: "unknown", selector: "0x5804d8b6" });
    expect(other.inspection.decoded?.events.every((event) => event.kind === "unknown")).toBe(true);
  });

  it("reports a contract creation as such, never as a function selector", async () => {
    const created = "0xbc6a84934ed39ab96259022ac80d18c4b3d143cc";
    const tx = {
      hash: KNOWN_GOOD_HASH,
      from: "0x43eef80bb4ac4d5157863e666ff49e822b1ec7b9",
      to: null,
      input: "0x6080604052348015600e575f80fd5b50",
      value: 0n,
      gas: 3_000_000n,
      blockNumber: 10n,
      blockHash: `0x${"11".repeat(32)}`
    };
    const evm = {
      source: () => ({ component: "evm-rpc", endpoints: [], recorded: true, recordedAt: "2026-12-20T00:00:00.000Z" }),
      getTransaction: async () => tx,
      getTransactionReceipt: async () => ({ status: "success", gasUsed: 2_866_099n, logs: [], contractAddress: created }),
      getBlockByNumber: async () => ({ number: 10n, hash: tx.blockHash, timestamp: 1n })
    } as unknown as EvmRpcClient;
    const result = await inspectTransaction(KNOWN_GOOD_HASH, { evm, registry: registry() });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.inspection.decoded?.calldata).toEqual({ kind: "creation", initCodeBytes: 16, contractAddress: created });
    expect(result.inspection.issues.some((issue) => issue.code === "ABI_NOT_SUPPLIED")).toBe(false);
  });

  it("returns a typed not_found result for an unknown hash", async () => {
    const evm = evmFrom(
      [
        { method: "eth_chainId", response: { jsonrpc: "2.0", id: 1, result: "0x190" } },
        { method: "eth_getTransactionByHash", params: [KNOWN_GOOD_HASH], response: { jsonrpc: "2.0", id: 1, result: null } }
      ],
      "2026-12-17T00:00:00.000Z"
    );
    const result = await inspectTransaction(KNOWN_GOOD_HASH, { evm });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("not_found");
  });
});
