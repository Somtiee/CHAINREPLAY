import { describe, expect, it } from "vitest";
import { capsuleSendObject, replayCapsuleDocument } from "./capsule-replay.js";
import type { CapsuleDocument } from "../capsule/schema.js";

const SENDER = "0x" + "11".repeat(20);
const TARGET = "0x" + "22".repeat(20);
const TX_HASH = "0x" + "33".repeat(32);
const CONTENT_HASH = "sha256:" + "44".repeat(32);

function documentWith(txOverrides: Record<string, unknown>, overrides: Partial<CapsuleDocument> = {}): CapsuleDocument {
  return {
    format: "chainreplay.capsule/v1",
    subject: {
      network: { hubChainId: "mechain_400-1", evmChainId: 400 },
      ethTxHash: TX_HASH,
      blockNumber: 100,
      txIndex: 0
    },
    environment: {
      hardfork: "london",
      blockContext: { timestamp: 1_800_000_000, baseFee: "0x7", coinbase: "0x" + "fa".repeat(20), gasLimit: "0xffffffff" },
      tools: { anvil: "anvil/v1.7.1", chainreplay: "0.0.0" }
    },
    inputs: {
      tx: {
        from: SENDER,
        to: TARGET,
        nonce: 1,
        gas: "0x186a0",
        gasPrice: "0x7",
        value: "0x0",
        input: "0x",
        type: "0x0",
        ...txOverrides
      } as CapsuleDocument["inputs"]["tx"]
    },
    state: {
      prestate: { [SENDER]: { balance: "0xde0b6b3a7640000", nonce: 1, code: "0x", storage: {} } },
      source: "B:prestateTracer"
    },
    evidence: [],
    artifacts: { abis: {}, sources: null },
    notes: { title: "t", description: "d", tags: [] },
    redactions: [],
    integrity: { contentHash: CONTENT_HASH, signatures: [] },
    ...overrides
  } as CapsuleDocument;
}

describe("capsule replay helpers", () => {
  it("builds legacy, EIP-2930 and EIP-1559 send objects from the capsule transaction", () => {
    expect(capsuleSendObject(documentWith({ type: "0x0", gasPrice: "0x7" }))).toMatchObject({
      from: SENDER,
      to: TARGET,
      nonce: "0x1",
      gas: "0x186a0",
      value: "0x0",
      input: "0x",
      type: "0x0",
      gasPrice: "0x7"
    });
    const eip1559 = capsuleSendObject(
      documentWith({
        type: "0x2",
        gasPrice: undefined,
        maxFeePerGas: "0xf",
        maxPriorityFeePerGas: "0x1",
        accessList: [{ address: TARGET, storageKeys: ["0x" + "00".repeat(32)] }]
      })
    );
    expect(eip1559).toMatchObject({ type: "0x2", maxFeePerGas: "0xf", maxPriorityFeePerGas: "0x1" });
    expect(eip1559["accessList"]).toEqual([{ address: TARGET, storageKeys: ["0x" + "00".repeat(32)] }]);
    expect(() => capsuleSendObject(documentWith({ type: "0x2", gasPrice: undefined }))).toThrow();
  });

  it("refuses contract-creation capsules and invalid prestates without starting Anvil", async () => {
    const creation = await replayCapsuleDocument(documentWith({ to: null }));
    expect(creation.comparison).toBe("NOT_COMPARABLE");
    expect(creation.reasons.some((reason) => reason.code === "unsupported-tx-type")).toBe(true);
    expect(creation.tier).toBe("C");

    const empty = await replayCapsuleDocument(
      documentWith({}, { state: { prestate: {}, source: "B:prestateTracer" } })
    );
    expect(empty.comparison).toBe("NOT_COMPARABLE");
    expect(empty.reasons.some((reason) => reason.code === "prestate-invalid")).toBe(true);
    expect(empty.anvil).toBeNull();
  });

  it("reports a failed local send as a typed reason rather than throwing", async () => {
    // A fake local client that answers the setup RPCs but rejects eth_sendTransaction.
    const calls: string[] = [];
    const result = await replayCapsuleDocument(
      documentWith({ nonce: 1 }),
      {
        findPort: async () => 46000,
        anvilVersion: "anvil/v1.7.1",
        startAnvil: async () =>
          ({
            port: 46000,
            url: "http://127.0.0.1:46000",
            pid: 1,
            args: ["--host", "127.0.0.1"],
            tempDir: "",
            cacheDir: null,
            startedAt: 0,
            readyMs: 1,
            version: "anvil/v1.7.1",
            stderr: () => "",
            exited: () => false,
            stop: async () => {}
          }) as never,
        createLocalClient: () =>
          ({
            async request(method: string): Promise<unknown> {
              calls.push(method);
              switch (method) {
                case "eth_chainId":
                  return "0x190";
                case "anvil_nodeInfo":
                  return { forkConfig: { forkUrl: null } };
                case "eth_getTransactionCount":
                  return "0x1";
                case "eth_getBalance":
                  return "0xde0b6b3a7640000";
                case "eth_sendTransaction":
                  throw new Error("sender nonce too low");
                default:
                  return "0x";
              }
            }
          }) as never
      }
    );
    expect(result.comparison).toBe("NOT_COMPARABLE");
    expect(result.reasons.some((reason) => reason.code === "replay-error")).toBe(true);
    expect(result.anvil?.stopped).toBe(true);
    expect(calls).toContain("eth_sendTransaction");
  });
});
