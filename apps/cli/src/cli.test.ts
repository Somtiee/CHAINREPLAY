import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseArgs, oneValue } from "./args.js";
import { CliError } from "./errors.js";
import type { CliIO } from "./io.js";
import { runCli } from "./index.js";
import { runInspectCommand } from "./commands/inspect.js";
import { runGuardCommand } from "./commands/guard.js";
import { runCapsuleCommand } from "./commands/capsule.js";
import { capsuleInputsFromTx, capsulePrestateFromTrace } from "./commands/capsule.js";
import { KNOWN_GOOD_HASH, VAULT_REVERT_HASH, LEGACY_HASH, requireTxHash } from "./context.js";
import type { InspectionResult, ReleaseGuardResult } from "@chainreplay/core";

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "chainreplay-cli-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function captureIO(env: Record<string, string> = {}, cwd = process.cwd()): { io: CliIO; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
      env: env as NodeJS.ProcessEnv,
      cwd
    }
  };
}

describe("argument parser", () => {
  it("parses value flags, boolean flags, equals form, repeated flags and positionals", () => {
    const parsed = parseArgs(["tx", "--abi", "a.json", "--json", "--tag=one", "--tag", "two", "--", "--not-a-flag"], { value: ["abi", "tag"], boolean: ["json"] }, "test");
    expect(parsed.positionals).toEqual(["tx", "--not-a-flag"]);
    expect(parsed.booleans.has("json")).toBe(true);
    expect(oneValue(parsed, "abi")).toBe("a.json");
    expect(parsed.values.get("tag")).toEqual(["one", "two"]);
  });

  it("rejects unknown options, missing values and stray short flags with usage errors", () => {
    expect(() => parseArgs(["--nope"], { value: [], boolean: [] }, "test")).toThrow(CliError);
    expect(() => parseArgs(["--abi"], { value: ["abi"], boolean: [] }, "test")).toThrow(CliError);
    expect(() => parseArgs(["--json=1"], { value: [], boolean: ["json"] }, "test")).toThrow(CliError);
    expect(() => parseArgs(["-x"], { value: [], boolean: [] }, "test")).toThrow(CliError);
  });
});

describe("input validation", () => {
  it("accepts only 0x + 64 hex hashes and normalises case", () => {
    expect(requireTxHash("0x" + "AB".repeat(32))).toBe("0x" + "ab".repeat(32));
    expect(() => requireTxHash("0x1234")).toThrow(CliError);
    expect(() => requireTxHash("not-a-hash")).toThrow(CliError);
    expect(() => requireTxHash("")).toThrow(CliError);
  });
});

describe("top-level dispatch", () => {
  it("--version prints the version and exits 0", async () => {
    const { io, out } = captureIO();
    expect(await runCli(["--version"], io)).toBe(0);
    expect(out.join("\n")).toMatch(/^chainreplay \d+\.\d+\.\d+$/);
  });

  it("--help prints usage and exits 0; no arguments exits 2 with usage", async () => {
    const help = captureIO();
    expect(await runCli(["--help"], help.io)).toBe(0);
    expect(help.out.join("\n")).toContain("inspect <tx-hash>");
    expect(help.out.join("\n")).toContain("guard --baseline --candidate");
    const none = captureIO();
    expect(await runCli([], none.io)).toBe(2);
    expect(none.out.join("\n")).toContain("Usage:");
  });

  it("unknown command exits 2 with an error on stderr and no stack trace", async () => {
    const { io, err } = captureIO();
    expect(await runCli(["frobnicate"], io)).toBe(2);
    expect(err.join("\n")).toContain("Unknown command");
    expect(err.join("\n")).not.toContain("at ");
  });

  it("command help exits 0 for each command", async () => {
    for (const command of ["inspect", "replay", "capsule", "guard", "network"]) {
      const { io, out } = captureIO();
      expect(await runCli([command, "--help"], io)).toBe(0);
      expect(out.join("\n")).toContain("Usage:");
    }
  });

  it("inspect with an invalid hash exits 2", async () => {
    const { io, err } = captureIO();
    expect(await runCli(["inspect", "0x1234"], io)).toBe(2);
    expect(err.join("\n")).toContain("Invalid transaction hash");
  });

  it("replay without a hash exits 2", async () => {
    const { io, err } = captureIO();
    expect(await runCli(["replay"], io)).toBe(2);
    expect(err.join("\n")).toContain("exactly one transaction hash");
  });
});

describe("inspect command", () => {
  it("prints tier-A RECORDED output for the vault revert fixture (no network)", async () => {
    const { io, out } = captureIO();
    const dir = tempDir();
    // Prefer contracts/out; fall back to the committed vault snapshot fixture (same ABI).
    let abiPath: string | undefined;
    const outPath = join(process.cwd(), "contracts", "out", "VaultV2Fixed.sol", "VaultV2Fixed.json");
    if (existsSync(outPath)) {
      abiPath = outPath;
    } else {
      const snapshot = JSON.parse(readFileSync(join(process.cwd(), "packages", "core", "src", "releaseguard", "__fixtures__", "vaults.json"), "utf8")) as { VaultV2Fixed?: { abi?: unknown } };
      if (snapshot.VaultV2Fixed?.abi !== undefined) {
        abiPath = join(dir, "VaultV2Fixed.json");
        writeFileSync(abiPath, JSON.stringify(snapshot.VaultV2Fixed.abi));
      }
    }
    const code = await runInspectCommand(
      abiPath === undefined ? [VAULT_REVERT_HASH, "--recorded"] : [VAULT_REVERT_HASH, "--recorded", "--abi", abiPath],
      io
    );
    expect(code).toBe(0);
    const text = out.join("\n");
    expect(text).toContain("Tier A | RECORDED");
    expect(text).toContain(VAULT_REVERT_HASH);
    expect(text).toContain("status:  REVERTED");
    expect(text).toContain("gasUsed: 1000000");
    if (abiPath !== undefined) {
      expect(text).toContain("decoded calldata: withdraw(uint256)");
      expect(text).toContain("ZeroAmount");
    }
    expect(text).toContain("cosmos:  found");
  }, 30_000);

  it("flags the ME legacy chain-100 receipt bug on the recorded legacy fixture", async () => {
    const { io, out } = captureIO();
    const code = await runInspectCommand([LEGACY_HASH, "--recorded", "--no-revert-probe"], io);
    expect(code).toBe(0);
    const text = out.join("\n");
    expect(text).toContain("ME_LEGACY_CHAIN_100_RECEIPT_BUG");
    expect(text).toContain("status:  UNKNOWN");
  });

  it("supports --json output", async () => {
    const { io, out } = captureIO();
    const code = await runInspectCommand([KNOWN_GOOD_HASH, "--recorded", "--json"], io);
    expect(code).toBe(0);
    const parsed = JSON.parse(out.join("\n")) as { ok: boolean; recorded: boolean; inspection: { tier: string; tx: { hash: string }; receipt: { status: string; gasUsed: string } } };
    expect(parsed.ok).toBe(true);
    expect(parsed.recorded).toBe(true);
    expect(parsed.inspection.tier).toBe("A");
    expect(parsed.inspection.tx.hash).toBe(KNOWN_GOOD_HASH);
    expect(parsed.inspection.receipt.status).toBe("success");
    expect(parsed.inspection.receipt.gasUsed).toBe("70379");
  });

  it("exits 1 when the inspection fails (missing transaction via injected seam)", async () => {
    const { io, err } = captureIO();
    const fake = async (): Promise<InspectionResult> => ({ ok: false, error: { kind: "not_found", message: "Transaction 0x... was not found on ME testnet" } });
    const code = await runInspectCommand([KNOWN_GOOD_HASH], io, { inspect: fake });
    expect(code).toBe(1);
    expect(err.join("\n")).toContain("not found");
  });

  it("rejects an invalid --abi-address and a missing ABI file", async () => {
    const { io } = captureIO();
    await expect(runInspectCommand([KNOWN_GOOD_HASH, "--abi-address", "nope"], io)).rejects.toBeInstanceOf(CliError);
    await expect(runInspectCommand([KNOWN_GOOD_HASH, "--abi", "does-not-exist.json"], io)).rejects.toBeInstanceOf(CliError);
  });
});

describe("guard command", () => {
  function sampleResult(verdict: "PASS" | "WARN" | "FAIL"): ReleaseGuardResult {
    return {
      verdict,
      verdictCode: verdict === "PASS" ? 0 : verdict === "WARN" ? 1 : 2,
      exitCode: verdict === "FAIL" ? 2 : 0,
      checks: [
        { id: "me-compatibility", title: "t", status: verdict === "FAIL" ? "FAIL" : "PASS", evidenceTier: "static-analysis", details: {}, findings: verdict === "FAIL" ? ["Executable PUSH0 at deployedBytecode byte offset 0"] : [] }
      ],
      diff: [],
      replayCases: [
        {
          id: "scenario:partial-withdraw",
          source: "scenario",
          tier: "D",
          description: "d",
          expectation: { kind: "preserve" },
          baseline: { status: "success", gasUsed: "100", logCount: 1, logsHash: "h", returnData: "0x", revertData: null },
          candidate: { status: verdict === "FAIL" ? "revert" : "success", gasUsed: "100", logCount: verdict === "FAIL" ? 0 : 1, logsHash: "h", returnData: "0x", revertData: verdict === "FAIL" ? "0x37dda784" : null },
          checks: { statusEqual: verdict !== "FAIL", logsEqual: verdict !== "FAIL", returnDataEqual: verdict !== "FAIL", gasDelta: "0", gasIncreasePercent: 0, gasWithinTolerance: true, gasExceedsFailThreshold: false },
          outcome: verdict === "FAIL" ? "REGRESSED" : "PRESERVED",
          verdict,
          reasons: verdict === "FAIL" ? ["candidate regressed a previously successful outcome to revert"] : ["outcome preserved"]
        }
      ],
      warnings: [],
      failures: verdict === "FAIL" ? ["Replay scenario:partial-withdraw: REGRESSED"] : [],
      reportHash: "sha256:" + "ab".repeat(32),
      signature: null,
      report: {} as ReleaseGuardResult["report"]
    };
  }

  function writeArtifacts(dir: string): { baseline: string; candidate: string } {
    const baseline = join(dir, "baseline.json");
    const candidate = join(dir, "candidate.json");
    writeFileSync(baseline, JSON.stringify({ abi: [], deployedBytecode: { object: "0x6001" } }));
    writeFileSync(candidate, JSON.stringify({ abi: [], deployedBytecode: { object: "0x6001" } }));
    return { baseline, candidate };
  }

  it("exits 0 for PASS and 2 for FAIL (non-zero on FAIL)", async () => {
    const dir = tempDir();
    const { baseline, candidate } = writeArtifacts(dir);
    const pass = captureIO();
    const passCode = await runGuardCommand(["--baseline", baseline, "--candidate", candidate, "--generated-at", "2026-12-17T10:00:00.000Z"], pass.io, {
      runGuard: (async () => sampleResult("PASS")) as never
    });
    expect(passCode).toBe(0);
    expect(pass.out.join("\n")).toContain("verdict: PASS");

    const fail = captureIO();
    const failCode = await runGuardCommand(["--baseline", baseline, "--candidate", candidate, "--json"], fail.io, {
      runGuard: (async () => sampleResult("FAIL")) as never
    });
    expect(failCode).toBe(2);
    const parsed = JSON.parse(fail.out.join("\n")) as { verdict: string; verdictCode: number; exitCode: number; failures: string[] };
    expect(parsed.verdict).toBe("FAIL");
    expect(parsed.verdictCode).toBe(2);
    expect(parsed.exitCode).toBe(2);
    expect(parsed.failures.some((failure) => failure.includes("REGRESSED"))).toBe(true);
  });

  it("exits 0 for WARN (documented policy: only FAIL is non-zero)", async () => {
    const dir = tempDir();
    const { baseline, candidate } = writeArtifacts(dir);
    const { io, out } = captureIO();
    const code = await runGuardCommand(["--baseline", baseline, "--candidate", candidate], io, {
      runGuard: (async () => sampleResult("WARN")) as never
    });
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("verdict: WARN");
  });

  it("requires --baseline and --candidate and validates them", async () => {
    const dir = tempDir();
    const { baseline, candidate } = writeArtifacts(dir);
    const missing = captureIO();
    expect(await runCli(["guard", "--candidate", candidate], missing.io)).toBe(2);
    expect(missing.err.join("\n")).toContain("--baseline");

    const badJson = join(dir, "bad.json");
    writeFileSync(badJson, "not json");
    const bad = captureIO();
    expect(await runCli(["guard", "--baseline", baseline, "--candidate", badJson], bad.io)).toBe(1);
    expect(bad.err.join("\n")).toContain("not valid JSON");
    const missingFile = captureIO();
    expect(await runCli(["guard", "--baseline", baseline, "--candidate", join(dir, "nope.json")], missingFile.io)).toBe(1);
    expect(missingFile.err.join("\n")).toContain("not found");
  });

  it("passes --candidate-args / --baseline-args (inline JSON or a file) to ReleaseGuard", async () => {
    const dir = tempDir();
    const { baseline, candidate } = writeArtifacts(dir);
    const argsFile = join(dir, "args.json");
    writeFileSync(argsFile, JSON.stringify(["Base", "BSE", 18, "1"]));
    let seen: { candidateConstructorArgs?: unknown; baseline?: { constructorArgs?: unknown } } = {};
    const { io } = captureIO();
    const code = await runGuardCommand(
      ["--baseline", baseline, "--baseline-args", argsFile, "--candidate", candidate, "--candidate-args", '["Demo","DMO",18,"1000"]'],
      io,
      { runGuard: (async (input: typeof seen) => { seen = input; return sampleResult("PASS"); }) as never }
    );
    expect(code).toBe(0);
    expect(seen.candidateConstructorArgs).toEqual(["Demo", "DMO", 18, "1000"]);
    expect(seen.baseline?.constructorArgs).toEqual(["Base", "BSE", 18, "1"]);

    const bad = captureIO();
    expect(await runCli(["guard", "--baseline", baseline, "--candidate", candidate, "--candidate-args", "[not json"], bad.io)).toBe(2);
    expect(bad.err.join("\n")).toContain("--candidate-args is not valid JSON");
    const notArray = join(dir, "obj.json");
    writeFileSync(notArray, JSON.stringify({ name: "x" }));
    const obj = captureIO();
    expect(await runCli(["guard", "--baseline", baseline, "--candidate", candidate, "--candidate-args", notArray], obj.io)).toBe(2);
    expect(obj.err.join("\n")).toContain("must be a JSON array");
  });

  it("passes an address baseline with --baseline-code", async () => {
    const dir = tempDir();
    const { candidate } = writeArtifacts(dir);
    const { io } = captureIO();
    let seenBaseline: unknown = null;
    const code = await runGuardCommand(
      ["--baseline-address", "0x" + "AB".repeat(20), "--baseline-code", "0x6001", "--candidate", candidate],
      io,
      {
        runGuard: (async (input: { baseline: unknown }) => {
          seenBaseline = input.baseline;
          return sampleResult("PASS");
        }) as never
      }
    );
    expect(code).toBe(0);
    expect(seenBaseline).toMatchObject({ kind: "address", address: "0x" + "ab".repeat(20), code: "0x6001" });
  });
});

describe("capsule command", () => {
  it("capsule create --recorded builds a signed capsule and capsule verify accepts it; tampered file fails", async () => {
    const dir = tempDir();
    const keyPath = join(dir, "key.pem");
    const outPath = join(dir, "out.rcap.json.gz");
    // Generate a test-only Ed25519 key (non-wallet).
    const { generateAttestationKeyPair } = await import("@chainreplay/core");
    const pair = generateAttestationKeyPair();
    writeFileSync(keyPath, pair.privateKeyPem);
    const create = captureIO({}, dir);
    const code = await runCapsuleCommand(
      ["create", "--tx", KNOWN_GOOD_HASH, "--recorded", "--signing-key", keyPath, "--out", outPath, "--title", "CLI recorded capsule"],
      create.io
    );
    expect(code).toBe(0);
    expect(create.out.join("\n")).toContain("contentHash: sha256:");
    expect(create.out.join("\n")).toContain("signed: yes");

    const verify = captureIO({}, dir);
    const verifyCode = await runCapsuleCommand(["verify", outPath, "--signing-key", keyPath], verify.io);
    expect(verifyCode).toBe(0);
    const vtext = verify.out.join("\n");
    expect(vtext).toContain("hash valid: yes");
    expect(vtext).toContain("signed by CHAINREPLAY: yes");
    expect(vtext).toContain("VALID");

    // Tamper with the compressed file -> verify fails with exit 1.
    const bytes = readFileSync(outPath);
    const tampered = Buffer.from(bytes);
    tampered[tampered.length - 9] = (tampered[tampered.length - 9] ?? 0) ^ 0xff;
    const tamperedPath = join(dir, "tampered.rcap.json.gz");
    writeFileSync(tamperedPath, tampered);
    const badVerify = captureIO({}, dir);
    const badCode = await runCapsuleCommand(["verify", tamperedPath, "--signing-key", keyPath], badVerify.io);
    expect(badCode).toBe(1);
    expect(badVerify.err.join("\n")).toContain("capsule verification failed");
  }, 60_000);

  it("capsule create blocks on a high-confidence secret in the notes (exit 1, no file written)", async () => {
    const dir = tempDir();
    const outPath = join(dir, "blocked.rcap.json.gz");
    const { io, err } = captureIO({}, dir);
    const secretText = "private key " + "0x" + "4c".repeat(32);
    const code = await runCapsuleCommand(
      ["create", "--tx", KNOWN_GOOD_HASH, "--recorded", "--description", secretText, "--out", outPath],
      io
    );
    expect(code).toBe(1);
    expect(err.join("\n")).toContain("blocked");
    expect(err.join("\n")).not.toContain("4c".repeat(32));
    expect(() => readFileSync(outPath)).toThrow();
  }, 60_000);

  it("capsule verify rejects a missing file and non-gzip content", async () => {
    const dir = tempDir();
    const { io, err } = captureIO({}, dir);
    await expect(runCapsuleCommand(["verify", join(dir, "missing.rcap.json.gz")], io)).rejects.toBeInstanceOf(CliError);
    const junk = join(dir, "junk.rcap.json.gz");
    writeFileSync(junk, "not a capsule");
    const bad = captureIO({}, dir);
    expect(await runCapsuleCommand(["verify", junk], bad.io)).toBe(1);
    expect(bad.err.join("\n")).toContain("capsule verification failed");
    void err;
  });

  it("capsule with an unknown subcommand exits 2", async () => {
    const { io, err } = captureIO();
    expect(await runCli(["capsule", "frobnicate"], io)).toBe(2);
    expect(err.join("\n")).toContain("Unknown capsule subcommand");
  });

  it("maps a transaction to capsule inputs and prestate deterministically", () => {
    const tx = {
      type: "legacy",
      from: "0x" + "AB".repeat(20),
      to: "0x" + "CD".repeat(20),
      nonce: 7,
      gas: 100000n,
      value: 0n,
      input: "0x2e1a7d4d" + "0".repeat(64),
      v: 0x343n,
      r: "0x" + "11".repeat(32),
      s: "0x" + "22".repeat(32),
      chainId: 400,
      gasPrice: 7n,
      blockNumber: 100n,
      blockHash: "0x" + "aa".repeat(32),
      transactionIndex: 0,
      hash: "0x" + "bb".repeat(32)
    };
    const inputs = capsuleInputsFromTx(tx);
    expect(inputs.tx).toMatchObject({
      from: "0x" + "ab".repeat(20),
      to: "0x" + "cd".repeat(20),
      nonce: 7,
      gas: "0x186a0",
      gasPrice: "0x7",
      type: "0x0",
      chainId: "0x190",
      v: "0x343"
    });
    const prestate = capsulePrestateFromTrace({
      ["0x" + "ab".repeat(20)]: { balance: "0x0DE0B6B3A7640000", nonce: 1, code: "0x", storage: {} }
    });
    expect(prestate["0x" + "ab".repeat(20)]).toEqual({ balance: "0xde0b6b3a7640000", nonce: 1, code: "0x", storage: {} });
  });
});
