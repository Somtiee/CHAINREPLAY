/** Creation-only artifacts (issue I-4): parsing, constructor arguments and the guard flow without Anvil. */

import { describe, expect, it } from "vitest";
import { keccak256, type Hex } from "viem";
import { parseArtifact, parseArtifactSource } from "./artifact.js";
import { constructorSignature, encodeConstructorArgs, type CreationOnlyArtifact, type DerivedRuntime } from "./creation.js";
import { ReleaseGuardError } from "./errors.js";
import { runReleaseGuard } from "./guard.js";
import { vaultArtifactObject } from "./fixtures.js";

const ERC20_CTOR = [
  { type: "string", name: "name_" },
  { type: "string", name: "symbol_" },
  { type: "uint8", name: "decimals_" },
  { type: "uint256", name: "initialSupply" }
] as const;

/** An SDK-style artifact: abi + creation bytecode only, evmVersion/compilerVersion at the top level. */
function creationOnly(name: string, withCtor: boolean): Record<string, unknown> {
  const vault = vaultArtifactObject("VaultV2Fixed");
  const bytecode = (vault["bytecode"] as { object: string }).object;
  const abi = [...(vault["abi"] as unknown[])];
  if (withCtor) abi.push({ type: "constructor", stateMutability: "nonpayable", inputs: ERC20_CTOR.map((input) => ({ ...input, internalType: input.type })) });
  return { contractName: name, sourceName: `${name}.sol`, compilerVersion: "0.8.30", evmVersion: "paris", abi, bytecode };
}

function fakeDerive(runtime: string): (artifact: CreationOnlyArtifact, args: unknown) => Promise<DerivedRuntime> {
  return async (artifact, args) => {
    const { encoded, json } = encodeConstructorArgs(artifact.constructorInputs, args);
    return {
      runtimeCode: runtime,
      creationCodeHash: keccak256(artifact.bytecode as Hex),
      constructorArgsHash: keccak256(encoded),
      constructorArgsJson: json,
      anvilVersion: null
    };
  };
}

describe("creation-only artifacts", () => {
  it("parses an SDK-style artifact as creation-only, with top-level evmVersion and compilerVersion", () => {
    const parsed = parseArtifactSource(creationOnly("ERC20Token", true));
    expect("kind" in parsed && parsed.kind).toBe("creation-only");
    if (!("kind" in parsed)) return;
    expect(parsed.name).toBe("ERC20Token");
    expect(parsed.evmVersion).toBe("paris");
    expect(parsed.compilerVersion).toBe("0.8.30");
    expect(constructorSignature(parsed.constructorInputs)).toBe("(string name_, string symbol_, uint8 decimals_, uint256 initialSupply)");
  });

  it("parseArtifact still refuses it, and says how to proceed", () => {
    expect(() => parseArtifact(creationOnly("ERC20Token", true))).toThrow(/no deployedBytecode.*\(string name_, string symbol_, uint8 decimals_, uint256 initialSupply\).*--candidate-args/);
  });

  it("rejects an artifact with neither bytecode", () => {
    const artifact = creationOnly("Empty", false);
    delete artifact["bytecode"];
    expect(() => parseArtifactSource(artifact)).toThrow(/missing deployedBytecode \(and has no creation bytecode\)/);
  });

  it("encodes constructor arguments from JSON, integers as numbers or strings", () => {
    const { encoded, json } = encodeConstructorArgs(ERC20_CTOR, ["Demo", "DMO", 18, "1000000000000000000000"]);
    expect(json).toBe('["Demo","DMO",18,"1000000000000000000000"]');
    expect(encoded.startsWith("0x")).toBe(true);
    expect((encoded.length - 2) / 2).toBe(32 * 8); // 4 head words + 2 length words + 2 data words
  });

  it("rejects wrong counts, wrong types and unsafe numbers with the constructor signature", () => {
    expect(() => encodeConstructorArgs(ERC20_CTOR, ["Demo"])).toThrow(/expected 4 value\(s\) for \(string name_, .*\), got 1/);
    expect(() => encodeConstructorArgs(ERC20_CTOR, ["Demo", "DMO", "eighteen", "1"])).toThrow(/decimals_ must be an integer/);
    expect(() => encodeConstructorArgs(ERC20_CTOR, ["Demo", "DMO", 18, 1e30])).toThrow(/initialSupply is not a safe integer/);
    expect(() => encodeConstructorArgs(ERC20_CTOR, ["Demo", "DMO", 300, "1"])).toThrow(ReleaseGuardError);
    expect(() => encodeConstructorArgs([{ type: "address", name: "owner" }], ["not-an-address"])).toThrow(/owner must be 0x-prefixed hex/);
    expect(() => encodeConstructorArgs(ERC20_CTOR, { name: "Demo" })).toThrow(/must be a JSON array/);
  });

  it("guard: derives the candidate, records creationCodeHash and a disclosing warning", async () => {
    const vault = vaultArtifactObject("VaultV2Fixed");
    const runtime = (vault["deployedBytecode"] as { object: string }).object.toLowerCase();
    const candidate = creationOnly("ERC20Token", true);
    const result = await runReleaseGuard(
      {
        candidate,
        candidateConstructorArgs: ["Demo", "DMO", 18, "1000"],
        baseline: { kind: "artifact", artifact: vault },
        replay: { disabled: true },
        policy: { requireReplay: false },
        generatedAt: "2026-12-20T00:00:00.000Z"
      },
      { deriveRuntime: fakeDerive(runtime) }
    );
    expect(result.report.subject.candidate.creationCodeHash).toBe(keccak256((candidate["bytecode"] as string) as Hex));
    expect(result.report.subject.candidate.codeHash).toBe(keccak256(runtime as Hex));
    const warning = result.warnings.find((text) => text.startsWith('Candidate "ERC20Token" had no deployedBytecode'));
    expect(warning).toContain('= ["Demo","DMO",18,"1000"]');
    expect(warning).toContain("It was not read from a deployment.");
  });

  it("guard: never guesses constructor arguments", async () => {
    await expect(
      runReleaseGuard(
        { candidate: creationOnly("ERC20Token", true), baseline: { kind: "artifact", artifact: vaultArtifactObject("VaultV2Fixed") }, replay: { disabled: true } },
        { deriveRuntime: fakeDerive("0x00") }
      )
    ).rejects.toThrow(/no deployedBytecode/);
  });

  it("guard: derives a creation-only baseline too, and a constructor without inputs needs no arguments", async () => {
    const vault = vaultArtifactObject("VaultV2Fixed");
    const runtime = (vault["deployedBytecode"] as { object: string }).object.toLowerCase();
    const result = await runReleaseGuard(
      {
        candidate: vault,
        baseline: { kind: "artifact", artifact: creationOnly("VaultV2Fixed-creation", false) },
        replay: { disabled: true },
        policy: { requireReplay: false },
        generatedAt: "2026-12-20T00:00:00.000Z"
      },
      { deriveRuntime: fakeDerive(runtime) }
    );
    expect(result.warnings.some((text) => text.startsWith('Baseline "VaultV2Fixed-creation" had no deployedBytecode') && text.includes("() = []"))).toBe(true);
    expect(result.report.subject.candidate.creationCodeHash).toBeNull();
  });
});
