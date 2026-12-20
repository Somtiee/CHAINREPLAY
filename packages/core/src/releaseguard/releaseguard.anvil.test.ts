/**
 * End-to-end ReleaseGuard differential replay with a REAL local Anvil
 * (127.0.0.1, non-forked, seeded state, `anvil_setCode`). Offline: no network.
 *
 * Gated on Anvil availability: when the Anvil binary cannot be found the
 * suite is skipped with a clear reason. On this machine Foundry is installed
 * at %USERPROFILE%\.foundry\bin\anvil.exe, so it runs in the default suite.
 *
 * Acceptance: baseline VaultV1 vs candidate VaultV2Broken -> FAIL;
 * baseline VaultV1 vs candidate VaultV2Fixed -> PASS.
 */

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { attestationSignerFromSeed } from "../capsule/signatures.js";
import { buildAttestCalldata, exportReport, importReport, verifyReport } from "./report.js";
import { runReleaseGuard } from "./guard.js";
import { resolveAnvilBinary } from "../replay/anvil.js";
import { VAULT_CONTRACT_ADDRESS, ZERO_AMOUNT_SELECTOR } from "./corpus.js";
import type { ReleaseGuardResult } from "./types.js";
import { EXPECTED_CODE_HASHES, TEST_SIGNER_SEED, vaultArtifactObject } from "./fixtures.js";
import { parseArtifactSource } from "./artifact.js";
import { deriveRuntimeFromCreation } from "./creation.js";

function anvilAvailable(): boolean {
  const bin = resolveAnvilBinary();
  return bin === "anvil" || bin === "anvil.exe" || existsSync(bin);
}

const skipReason = anvilAvailable()
  ? null
  : "Anvil binary not found (install Foundry and add %USERPROFILE%\\.foundry\\bin to PATH); ReleaseGuard differential replay integration test skipped";

const generatedAt = "2026-12-17T10:00:00.000Z";
const signedAt = "2026-12-17T10:00:01.000Z";
const signer = attestationSignerFromSeed(TEST_SIGNER_SEED);

function logResult(label: string, result: ReleaseGuardResult): void {
  console.log(`RELEASEGUARD ${label}: verdict=${result.verdict} (code ${result.verdictCode}, exit ${result.exitCode}) reportHash=${result.reportHash}`);
  for (const check of result.checks) {
    console.log(`  check ${check.id}: ${check.status} [${check.evidenceTier}]`);
  }
  for (const item of result.diff) console.log(`  diff ${item.id} ${item.change} [${item.severity}] ${item.message}`);
  for (const item of result.replayCases) {
    console.log(
      `  case ${item.id} outcome=${item.outcome} verdict=${item.verdict} baseline=${item.baseline.status}/${item.baseline.gasUsed} candidate=${item.candidate.status}/${item.candidate.gasUsed} reasons=${item.reasons.join("; ")}`
    );
  }
  if (result.signature !== null) console.log(`  signature keyId=${result.signature.keyId} alg=${result.signature.alg}`);
}

describe.skipIf(skipReason !== null)("ReleaseGuard differential replay (real seeded Anvil, offline)", () => {
  it("VaultV1 baseline vs VaultV2Broken candidate gives FAIL with partial-withdraw regression", async () => {
    const result = await runReleaseGuard(
      {
        candidate: vaultArtifactObject("VaultV2Broken"),
        baseline: { kind: "artifact", artifact: vaultArtifactObject("VaultV1") },
        generatedAt,
        signedAt,
        signer: { privateKey: signer.privateKey }
      },
      {}
    );
    logResult("VaultV2Broken", result);
    expect(result.verdict).toBe("FAIL");
    expect(result.verdictCode).toBe(2);
    expect(result.exitCode).toBe(2);
    expect(result.checks.find((check) => check.id === "me-compatibility")?.status).toBe("PASS");
    expect(result.checks.find((check) => check.id === "abi-diff")?.status).toBe("PASS");
    expect(result.checks.find((check) => check.id === "differential-replay")?.status).toBe("FAIL");

    const partial = result.replayCases.find((item) => item.id === "scenario:partial-withdraw");
    expect(partial?.baseline.status).toBe("success");
    expect(partial?.candidate.status).toBe("revert");
    expect(partial?.outcome).toBe("REGRESSED");
    expect(partial?.verdict).toBe("FAIL");
    expect(partial?.candidate.revertData).toBe("0x37dda784" + (400000000000000000n).toString(16).padStart(64, "0") + (1000000000000000000n).toString(16).padStart(64, "0"));
    expect(partial?.expectation).toEqual({ kind: "preserve" });

    const full = result.replayCases.find((item) => item.id === "scenario:full-withdraw");
    expect(full?.baseline.status).toBe("revert");
    expect(full?.candidate.status).toBe("success");
    expect(full?.outcome).toBe("FIXED");

    const zero = result.replayCases.find((item) => item.id === "scenario:zero-withdraw");
    expect(zero?.candidate.status).toBe("revert");
    expect(zero?.candidate.revertData).toBe(ZERO_AMOUNT_SELECTOR);
    expect(zero?.outcome).toBe("PRESERVED");

    // Every case is tier D; nothing claims tier A/B.
    expect(result.replayCases.every((item) => item.tier === "D")).toBe(true);
    expect(result.report.replayMode.mode).toBe("seeded-nonforked-anvil");
    expect(result.report.replayMode.networkUsedForExecution).toBe(false);
    expect(result.report.replayMode.anvil?.host).toBe("127.0.0.1");
    expect(result.report.replayMode.anvil?.forkUrl).toBeNull();
    expect(result.report.replayMode.anvil?.args).not.toContain("--fork-url");
    expect(result.report.replayMode.anvil?.stopped).toBe(true);
    expect(result.failures.some((failure) => failure.includes("scenario:partial-withdraw"))).toBe(true);

    // Report verifies and imports.
    const verification = verifyReport(result.report, { trustedAttestationKeys: [signer.publicKeyRawBase64] });
    expect(verification.valid).toBe(true);
    expect(verification.hashValid).toBe(true);
    expect(verification.signedByChainReplay).toBe(true);
    const exported = exportReport(result.report, { trustedAttestationKeys: [signer.publicKeyRawBase64] });
    const imported = importReport(exported, { trustedAttestationKeys: [signer.publicKeyRawBase64], requireTrustedSignature: true });
    expect(imported.report.integrity.reportHash).toBe(result.reportHash);
    // The FAIL report's attestation calldata encodes verdict 2.
    const calldata = buildAttestCalldata(result, ("0x" + "cd".repeat(32)) as `0x${string}`);
    expect(calldata.args.verdict).toBe(2);
  });

  it("VaultV1 baseline vs VaultV2Fixed candidate gives PASS", async () => {
    const result = await runReleaseGuard(
      {
        candidate: vaultArtifactObject("VaultV2Fixed"),
        baseline: { kind: "artifact", artifact: vaultArtifactObject("VaultV1") },
        generatedAt,
        signedAt,
        signer: { privateKey: signer.privateKey }
      },
      {}
    );
    logResult("VaultV2Fixed", result);
    expect(result.verdict).toBe("PASS");
    expect(result.verdictCode).toBe(0);
    expect(result.exitCode).toBe(0);
    expect(result.failures).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.checks.find((check) => check.id === "me-compatibility")?.status).toBe("PASS");
    expect(result.checks.find((check) => check.id === "abi-diff")?.status).toBe("PASS");
    expect(result.checks.find((check) => check.id === "differential-replay")?.status).toBe("PASS");

    const partial = result.replayCases.find((item) => item.id === "scenario:partial-withdraw");
    expect(partial?.baseline.status).toBe("success");
    expect(partial?.candidate.status).toBe("success");
    expect(partial?.outcome).toBe("PRESERVED");
    expect(partial?.verdict).toBe("PASS");
    expect(partial?.checks.logsEqual).toBe(true);

    const full = result.replayCases.find((item) => item.id === "scenario:full-withdraw");
    expect(full?.baseline.status).toBe("revert");
    expect(full?.candidate.status).toBe("success");
    expect(full?.outcome).toBe("FIXED");
    expect(full?.verdict).toBe("PASS");

    const zero = result.replayCases.find((item) => item.id === "scenario:zero-withdraw");
    expect(zero?.candidate.status).toBe("revert");
    expect(zero?.candidate.revertData).toBe(ZERO_AMOUNT_SELECTOR);
    expect(zero?.outcome).toBe("PRESERVED");

    // Report verifies and the attestation calldata encodes verdict 0 and the candidate codeHash.
    const verification = verifyReport(result.report, { trustedAttestationKeys: [signer.publicKeyRawBase64] });
    expect(verification.hashValid).toBe(true);
    expect(verification.valid).toBe(true);
    expect(verification.signedByChainReplay).toBe(true);
    const calldata = buildAttestCalldata(result, ("0x" + "ef".repeat(32)) as `0x${string}`);
    expect(calldata.args.verdict).toBe(0);
    expect(calldata.args.codeHash).toBe("0xf2cf10e8b6b3c3b76499b6fd6f53046bc9515c237fcdc7a0677bb2f4a9db2b39");
    expect(calldata.args.reportHash).toBe("0x" + result.reportHash.slice(7));
  });

  it("VaultV1 baseline vs VaultV1 candidate (no change) gives FAIL: the bug is not fixed", async () => {
    const result = await runReleaseGuard(
      {
        candidate: vaultArtifactObject("VaultV1"),
        baseline: { kind: "artifact", artifact: vaultArtifactObject("VaultV1") },
        generatedAt
      },
      {}
    );
    logResult("VaultV1 as candidate", result);
    expect(result.verdict).toBe("FAIL");
    expect(result.verdictCode).toBe(2);
    const full = result.replayCases.find((item) => item.id === "scenario:full-withdraw");
    expect(full?.outcome).toBe("BUG_NOT_FIXED");
    expect(full?.verdict).toBe("FAIL");
  });

  it("VaultV1 baseline vs VaultV2Broken with a Shanghai PUSH0 candidate gives FAIL on compatibility", async () => {
    const candidate = { ...vaultArtifactObject("VaultV2Fixed") };
    const deployed = (candidate["deployedBytecode"] as { object: string }).object;
    candidate["deployedBytecode"] = { object: "0x5f" + deployed.slice(2) };
    const baseline = vaultArtifactObject("VaultV1");
    // Avoid replaying malformed bytecode in this compatibility-focused test.
    const result = await runReleaseGuard(
      {
        candidate,
        baseline: { kind: "artifact", artifact: baseline },
        replay: { disabled: true },
        policy: { requireReplay: false },
        generatedAt
      },
      {}
    );
    expect(result.verdict).toBe("FAIL");
    const me = result.checks.find((check) => check.id === "me-compatibility");
    expect(me?.status).toBe("FAIL");
    expect(me?.findings.some((finding) => finding.includes("PUSH0") && finding.includes("offset 0"))).toBe(true);
  });

  it("replays tagged capsules from the Task 07 capsule store as capsule regression cases (tier D)", async () => {
    const { createCapsule, storeCapsuleDocument, exportCapsule } = await import("../capsule/index.js");
    const sender = "0x000000000000000000000000000000000000a11c";
    const contract = VAULT_CONTRACT_ADDRESS;
    // Vault storage layout (both V1 and V2): slot 0 = balanceOf mapping, slot 1 = totalDeposits.
    // Prestate: sender has 1 ether recorded; contract holds 1 ether. No initial deposit step is needed.
    const balanceSlot = "0x4df3ced26eeec1ed9b325277c125883880918ffa14ee973dcd62beb5e1853dfd";
    const totalDepositsSlot = "0x" + "0".repeat(63) + "1";
    const oneEtherHex = "0x" + (10n ** 18n).toString(16).padStart(64, "0");
    const validHash = "0x" + "ab".repeat(32);
    function capsuleFor(amountWei: bigint, title: string, description: string, tags: string[]) {
      const draft = {
        subject: {
          network: { hubChainId: "mechain_400-1" as const, evmChainId: 400 as const },
          ethTxHash: validHash,
          blockNumber: 5705856,
          txIndex: 0
        },
        environment: {
          hardfork: "london" as const,
          blockContext: {
            timestamp: 1796575123,
            baseFee: "0x7",
            coinbase: "0x" + "fa".repeat(20),
            gasLimit: "0xffffffff"
          },
          tools: { anvil: "anvil/v1.7.1", chainreplay: "0.0.0" }
        },
        inputs: {
          tx: {
            from: sender,
            to: contract,
            nonce: 0,
            gas: "0x1e8480",
            gasPrice: "0x7",
            value: "0x0",
            input: "0x2e1a7d4d" + amountWei.toString(16).padStart(64, "0"),
            type: "0x0" as const
          }
        },
        state: {
          source: "B:prestateTracer" as const,
          prestate: {
            [sender]: { balance: "0x8ac7230489e80000", nonce: 0, code: "0x", storage: {} },
            [contract]: {
              balance: "0xde0b6b3a7640000",
              nonce: 1,
              code: "0x",
              storage: { [balanceSlot]: oneEtherHex, [totalDepositsSlot]: oneEtherHex }
            }
          }
        },
        evidence: [],
        artifacts: { abis: {}, sources: null },
        notes: { title, description, tags }
      };
      return createCapsule(draft as never, { signer: { privateKey: signer.privateKey } }).document;
    }

    const dir = mkdtempSync(join(tmpdir(), "chainreplay-rg-capsules-"));
    try {
      // Bug capsule: full withdraw fails on VaultV1 (baseline), must succeed under a fix.
      const bugCapsule = capsuleFor(10n ** 18n, "Full withdraw bug", "Bug capsule: failing full withdraw must succeed once fixed", ["releaseguard", "vault"]);
      // Preserve capsule: partial withdraw works on VaultV1 and must keep working.
      const preserveCapsule = capsuleFor(400_000_000_000_000_000n, "Partial withdraw", "Expected behaviour: partial withdrawal works", ["releaseguard", "vault"]);
      for (const doc of [bugCapsule, preserveCapsule]) {
        const bytes = await exportCapsule(doc);
        storeCapsuleDocument(doc, bytes, { dataDir: dir });
      }

      const fixed = await runReleaseGuard(
        {
          candidate: vaultArtifactObject("VaultV2Fixed"),
          baseline: { kind: "artifact", artifact: vaultArtifactObject("VaultV1") },
          capsules: { store: { dataDir: dir, tag: "releaseguard" } },
          includeVaultScenario: false,
          generatedAt
        },
        {}
      );
      const fixedBug = fixed.replayCases.find((item) => item.id.endsWith(bugCapsule.integrity.contentHash.slice(8, 16)) || item.capsuleContentHash === bugCapsule.integrity.contentHash);
      const fixedPreserve = fixed.replayCases.find((item) => item.capsuleContentHash === preserveCapsule.integrity.contentHash);
      expect(fixedBug?.baseline.status).toBe("revert");
      expect(fixedBug?.candidate.status).toBe("success");
      expect(fixedBug?.outcome).toBe("FIXED");
      expect(fixedBug?.verdict).toBe("PASS");
      expect(fixedBug?.tier).toBe("D");
      expect(fixedPreserve?.baseline.status).toBe("success");
      expect(fixedPreserve?.candidate.status).toBe("success");
      expect(fixedPreserve?.outcome).toBe("PRESERVED");
      expect(fixedPreserve?.verdict).toBe("PASS");
      expect(fixed.verdict).toBe("PASS");

      const broken = await runReleaseGuard(
        {
          candidate: vaultArtifactObject("VaultV2Broken"),
          baseline: { kind: "artifact", artifact: vaultArtifactObject("VaultV1") },
          capsules: { store: { dataDir: dir, tag: "releaseguard" } },
          includeVaultScenario: false,
          generatedAt
        },
        {}
      );
      const brokenPreserve = broken.replayCases.find((item) => item.capsuleContentHash === preserveCapsule.integrity.contentHash);
      expect(brokenPreserve?.baseline.status).toBe("success");
      expect(brokenPreserve?.candidate.status).toBe("revert");
      expect(brokenPreserve?.outcome).toBe("REGRESSED");
      expect(brokenPreserve?.verdict).toBe("FAIL");
      expect(broken.verdict).toBe("FAIL");
      expect(broken.failures.some((failure) => failure.includes("REGRESSED"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(skipReason !== null)("Creation-only artifact: runtime derived on real non-forked Anvil (I-4)", () => {
  it("reproduces the compiled runtime bytecode byte for byte, and the guard reports it", async () => {
    const vault = vaultArtifactObject("VaultV2Fixed");
    const expected = (vault["deployedBytecode"] as { object: string }).object.toLowerCase();
    const creationOnly = { contractName: "VaultV2Fixed", abi: vault["abi"], bytecode: (vault["bytecode"] as { object: string }).object, evmVersion: "paris" };
    const parsed = parseArtifactSource(creationOnly);
    expect("kind" in parsed).toBe(true);
    if (!("kind" in parsed)) return;
    const derived = await deriveRuntimeFromCreation(parsed, []);
    expect(derived.runtimeCode).toBe(expected);

    const result = await runReleaseGuard(
      { candidate: creationOnly, baseline: { kind: "artifact", artifact: vault }, includeVaultScenario: false, policy: { requireReplay: false }, generatedAt },
      {}
    );
    logResult("creation-only VaultV2Fixed vs VaultV2Fixed", result);
    expect(result.report.subject.candidate.codeHash).toBe(EXPECTED_CODE_HASHES.VaultV2Fixed);
    expect(result.report.subject.candidate.creationCodeHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(result.warnings.some((text) => text.includes("had no deployedBytecode"))).toBe(true);
    expect(result.diff).toEqual([]);
  });
});

describe.skipIf(skipReason === null)("ReleaseGuard differential replay (Anvil unavailable)", () => {
  it("is skipped when Anvil is not installed", () => {
    expect(skipReason).toContain("Anvil");
  });
});
