/** Built-in standard interface fallback (issue I-1): labelled, opt-in, never overrides a registered ABI. */

import { describe, expect, it } from "vitest";
import { encodeAbiParameters, encodeErrorResult, encodeEventTopics, encodeFunctionData, parseAbi, type Hex } from "viem";
import { AbiRegistry } from "./abi-registry.js";
import { decodeCalldata, decodeLog, decodeRevert } from "./decode.js";

const TOKEN = "0x73bc53fb104ca39e5fbfaf870ed185c94d81893e";
const A = "0x00000000000000000000000000000000000000aa";
const B = "0x00000000000000000000000000000000000000bb";

const ERC20_TRANSFER = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);
const ERC721_TRANSFER = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)"]);

function erc20TransferLog(): { address: string; topics: Hex[]; data: Hex; logIndex: number } {
  return {
    address: TOKEN,
    topics: encodeEventTopics({ abi: ERC20_TRANSFER, eventName: "Transfer", args: { from: A, to: B } }) as Hex[],
    data: encodeAbiParameters([{ type: "uint256" }], [9000n]),
    logIndex: 0
  };
}

describe("standard interface fallback", () => {
  it("is off unless requested", () => {
    const decoded = decodeLog(erc20TransferLog());
    expect(decoded.kind).toBe("unknown");
    if (decoded.kind === "unknown") expect(decoded.reason).toBe("topic0 is not in the ABI registry");
  });

  it("decodes an ERC-20 Transfer and labels it as standard", () => {
    const decoded = decodeLog(erc20TransferLog(), undefined, { standard: true });
    expect(decoded.kind).toBe("event");
    if (decoded.kind !== "event") return;
    expect(decoded.signature).toBe("Transfer(address,address,uint256)");
    expect(decoded.standard).toBe("ERC-20");
    expect(decoded.args.map((arg) => String(arg.value).toLowerCase())).toEqual([A, B, "9000"]);
  });

  it("tells ERC-721 Transfer (indexed tokenId) apart from ERC-20 Transfer", () => {
    const log = {
      address: TOKEN,
      topics: encodeEventTopics({ abi: ERC721_TRANSFER, eventName: "Transfer", args: { from: A, to: B, tokenId: 3n } }) as Hex[],
      data: "0x" as Hex,
      logIndex: 1
    };
    const decoded = decodeLog(log, undefined, { standard: true });
    expect(decoded.kind).toBe("event");
    if (decoded.kind === "event") {
      expect(decoded.standard).toBe("ERC-721");
      expect(decoded.args[2]).toEqual({ name: "tokenId", type: "uint256", value: "3" });
    }
  });

  it("decodes WETH9 deposit() calldata and ERC-20 transfer calldata", () => {
    const deposit = decodeCalldata("0xd0e30db0", undefined, { standard: true });
    expect(deposit).toMatchObject({ kind: "function", name: "deposit", signature: "deposit()", standard: "WETH9" });
    const data = encodeFunctionData({ abi: parseAbi(["function transfer(address to, uint256 value)"]), functionName: "transfer", args: [B, 5n] });
    expect(decodeCalldata(data, undefined, { standard: true })).toMatchObject({ kind: "function", name: "transfer", standard: "ERC-20" });
  });

  it("names both standards when they share a selector", () => {
    const data = encodeFunctionData({
      abi: parseAbi(["function transferFrom(address from, address to, uint256 value)"]),
      functionName: "transferFrom",
      args: [A, B, 1n]
    });
    expect(decodeCalldata(data, undefined, { standard: true })).toMatchObject({ kind: "function", standard: "ERC-20 or ERC-721" });
  });

  it("decodes EIP-6093 token errors", () => {
    const abi = parseAbi(["error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)"]);
    const data = encodeErrorResult({ abi, errorName: "ERC20InsufficientBalance", args: [A, 1n, 2n] });
    expect(decodeRevert(data, undefined, { standard: true })).toMatchObject({ kind: "custom", name: "ERC20InsufficientBalance", standard: "EIP-6093 token error" });
  });

  it("prefers a registered ABI and does not label its results", () => {
    const registry = new AbiRegistry();
    registry.addAbi(
      [{ type: "event", name: "Transfer", inputs: [{ name: "src", type: "address", indexed: true }, { name: "dst", type: "address", indexed: true }, { name: "wad", type: "uint256" }] }],
      { address: TOKEN }
    );
    const decoded = decodeLog(erc20TransferLog(), registry, { standard: true });
    expect(decoded.kind).toBe("event");
    if (decoded.kind === "event") {
      expect(decoded.standard).toBeUndefined();
      expect(decoded.args.map((arg) => arg.name)).toEqual(["src", "dst", "wad"]);
    }
  });

  it("still reports unknown selectors, with a reason that says the standard set was tried", () => {
    const decoded = decodeCalldata("0x12345678", undefined, { standard: true });
    expect(decoded).toMatchObject({ kind: "unknown", selector: "0x12345678", reason: "selector is not in the ABI registry or the built-in standard interfaces" });
  });
});
