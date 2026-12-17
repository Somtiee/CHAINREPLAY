import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { encodeAbiParameters, encodeErrorResult, encodeEventTopics, parseAbi, type Hex } from "viem";
import { AbiRegistry, validateAbi, validateAbiArtifact } from "./abi-registry.js";
import { decodeCalldata, decodeLog, decodeRevert, selectorOfSignature, topicOfSignature } from "./decode.js";
import { MeAdapterError } from "../me-adapter/errors.js";

const ARTIFACT_PATH = fileURLToPath(
  new URL("../../../../contracts/out/VaultV2Fixed.sol/VaultV2Fixed.json", import.meta.url)
);
const artifactText = readFileSync(ARTIFACT_PATH, "utf8");
const artifact = JSON.parse(artifactText) as { abi: unknown };
const VAULT = "0xf9ac164420c6acd08c921b68e1b1de715023afcc";

function vaultRegistry(): AbiRegistry {
  const registry = new AbiRegistry();
  registry.addArtifact(artifactText, { address: VAULT, name: "VaultV2Fixed" });
  return registry;
}

describe("ABI validation (THREAT_MODEL T2)", () => {
  it("accepts the compiled VaultV2Fixed artifact and enforces caps", () => {
    const validated = validateAbiArtifact(artifactText);
    expect(validated.abi.length).toBeGreaterThan(0);
    expect(validated.bytecode).toBeDefined();
    expect((validated.bytecode ?? "").length).toBeLessThan(2 + 48 * 1024 * 2);
    const onlyAbi = validateAbi(artifact.abi);
    expect(onlyAbi.length).toBe(validated.abi.length);
  });

  it("rejects prototype-pollution keys", () => {
    const evil = '{"type":"function","name":"x","inputs":[],"__proto__":{"polluted":true}}';
    expect(() => validateAbi(`[${evil}]`)).toThrow(MeAdapterError);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    const constructorKey = JSON.parse('[{"type":"function","name":"x","inputs":[],"constructor":{}}]') as unknown;
    expect(() => validateAbi(constructorKey)).toThrow(MeAdapterError);
  });

  it("rejects more than 2,000 ABI entries", () => {
    const entries = Array.from({ length: 2_001 }, (_, index) => ({
      type: "function",
      name: `f${index}`,
      inputs: [],
      outputs: [],
      stateMutability: "view"
    }));
    expect(() => validateAbi(entries)).toThrow(/2,000|2000|too_big/);
  });

  it("rejects documents over 1 MB and bytecode over 48 KB", () => {
    expect(() => validateAbi("[" + " ".repeat(1024 * 1024) + "]")).toThrow(MeAdapterError);
    const bigBytecode = "0x" + "00".repeat(48 * 1024 + 1);
    expect(() => validateAbiArtifact({ abi: [], bytecode: bigBytecode })).toThrow(/cap|48/);
  });

  it("rejects unknown keys and invalid parameter types", () => {
    expect(() =>
      validateAbi([{ type: "function", name: "x", inputs: [], outputs: [], stateMutability: "view", extra: 1 }])
    ).toThrow(MeAdapterError);
    expect(() =>
      validateAbi([{ type: "function", name: "x", inputs: [{ name: "a", type: "not a type!" }], outputs: [] }])
    ).toThrow(MeAdapterError);
  });
});

describe("calldata decoding with the VaultV2Fixed ABI", () => {
  it("decodes withdraw(0) from the recorded reverted transaction", () => {
    const decoded = decodeCalldata(
      "0x2e1a7d4d0000000000000000000000000000000000000000000000000000000000000000",
      vaultRegistry(),
      { address: VAULT }
    );
    expect(decoded.kind).toBe("function");
    if (decoded.kind !== "function") return;
    expect(decoded.name).toBe("withdraw");
    expect(decoded.signature).toBe("withdraw(uint256)");
    expect(decoded.args).toEqual([{ name: "amount", type: "uint256", value: "0" }]);
  });

  it("decodes deposit() and unknown selectors without throwing", () => {
    const deposit = decodeCalldata("0xd0e30db0", vaultRegistry(), { address: VAULT });
    expect(deposit.kind).toBe("function");
    if (deposit.kind === "function") expect(deposit.name).toBe("deposit");

    const unknown = decodeCalldata("0xdeadbeef", vaultRegistry(), { address: VAULT });
    expect(unknown.kind).toBe("unknown");
    if (unknown.kind === "unknown") expect(unknown.selector).toBe("0xdeadbeef");

    const empty = decodeCalldata("0x", vaultRegistry());
    expect(empty.kind).toBe("empty");
  });

  it("decodes a recorded-shape Deposited event", () => {
    const registry = vaultRegistry();
    const deposited = registry.eventsFor(VAULT).find((event) => event.name === "Deposited");
    expect(deposited).toBeDefined();
    if (deposited === undefined) return;
    const account = "0xD4d3E342902766344075D06c94391e61A9bB7e60";
    const topics = encodeEventTopics({
      abi: [deposited],
      eventName: "Deposited",
      args: { account }
    }).filter((topic): topic is Hex => typeof topic === "string");
    const data = encodeAbiParameters([{ type: "uint256" }], [1_000_000_000_000_000n]);
    const decoded = decodeLog({ address: VAULT, topics, data, logIndex: 0 }, registry);
    expect(decoded.kind).toBe("event");
    if (decoded.kind !== "event") return;
    expect(decoded.eventName).toBe("Deposited");
    expect(decoded.signature).toBe("Deposited(address,uint256)");
    expect((decoded.args[0]?.value as string).toLowerCase()).toBe(account.toLowerCase());
    expect(decoded.args[1]?.value).toBe("1000000000000000");
    expect(topicOfSignature(decoded.signature)).toBe(topics[0]?.toLowerCase());
  });

  it("labels unknown logs instead of guessing", () => {
    const decoded = decodeLog(
      {
        address: VAULT,
        topics: ["0x" + "11".repeat(32)],
        data: "0x",
        logIndex: 1
      },
      vaultRegistry()
    );
    expect(decoded.kind).toBe("unknown");
  });
});

describe("revert decoding", () => {
  it("decodes the recorded ZeroAmount() custom error", () => {
    const decoded = decodeRevert("0x1f2a2005", vaultRegistry());
    expect(decoded.kind).toBe("custom");
    if (decoded.kind !== "custom") return;
    expect(decoded.name).toBe("ZeroAmount");
    expect(decoded.signature).toBe("ZeroAmount()");
    expect(decoded.args).toEqual([]);
  });

  it("decodes WithdrawalNotAllowed(uint256,uint256) via its selector", () => {
    const selector = selectorOfSignature("WithdrawalNotAllowed(uint256,uint256)");
    const data = selector + encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [1n, 2n]).slice(2);
    const decoded = decodeRevert(data, vaultRegistry());
    expect(decoded.kind).toBe("custom");
    if (decoded.kind !== "custom") return;
    expect(decoded.name).toBe("WithdrawalNotAllowed");
    expect(decoded.args.map((arg) => arg.value)).toEqual(["1", "2"]);
  });

  it("decodes Error(string) and Panic(uint256)", () => {
    const errorString = encodeErrorResult({
      abi: parseAbi(["error Error(string)"]),
      errorName: "Error",
      args: ["boom"]
    });
    const decodedString = decodeRevert(errorString);
    expect(decodedString.kind).toBe("error-string");
    if (decodedString.kind === "error-string") expect(decodedString.message).toBe("boom");

    const panic = encodeErrorResult({
      abi: parseAbi(["error Panic(uint256)"]),
      errorName: "Panic",
      args: [0x11n]
    });
    const decodedPanic = decodeRevert(panic);
    expect(decodedPanic.kind).toBe("panic");
    if (decodedPanic.kind === "panic") {
      expect(decodedPanic.code).toBe(0x11);
      expect(decodedPanic.description).toContain("overflow");
    }
  });

  it("labels unknown revert data and empty reverts", () => {
    const unknown = decodeRevert("0x12345678 ");
    expect(unknown.kind).toBe("unknown");
    expect(decodeRevert("0x").kind).toBe("none");
    expect(decodeRevert(undefined).kind).toBe("none");
  });
});
