import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSync } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it } from "vitest";
import {
  addAuthorSignature,
  attestationKeyId,
  attestationSignerFromSeed,
  bytes32ToContentHash,
  canonicalCapsuleBody,
  capsuleFilePath,
  CapsuleError,
  CapsuleHashMismatchError,
  CapsuleRedactionBlockedError,
  CapsuleSchemaError,
  CapsuleSignatureError,
  CapsuleSizeLimitError,
  computeContentHash,
  contentHashToBytes32,
  createCapsule,
  deleteCapsuleFile,
  exportCapsule,
  generateAttestationKeyPair,
  importCapsule,
  listCapsuleFiles,
  loadAttestationKey,
  MAX_COMPRESSED_BYTES,
  MAX_EXPANDED_BYTES,
  parseCapsuleDocument,
  previewExport,
  readCapsuleFile,
  readCapsuleJson,
  redactCapsule,
  signCapsule,
  storeCapsuleDocument,
  verifyCapsule,
  writeCapsuleFile,
  writeNewAttestationKeyFile
} from "./index.js";
import { recordedDraft, TEST_SIGNER_SEED, TEST_SIGNER_SEED_2 } from "./fixtures.js";
import { canonicalize } from "./jcs.js";
import type { CapsuleDocument } from "./schema.js";

const signer = attestationSignerFromSeed(TEST_SIGNER_SEED);
const signer2 = attestationSignerFromSeed(TEST_SIGNER_SEED_2);
const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "chainreplay-capsule-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe("round trip: create -> hash -> sign -> export -> import -> verify", () => {
  it("verifies and is deterministic", async () => {
    const created = createCapsule(recordedDraft(), { signer, signedAt: "2026-12-17T09:00:00.000Z" });
    const doc = created.document;

    // Content hash is SHA-256 over the JCS canonical body.
    const body = { ...doc } as Record<string, unknown>;
    delete body["integrity"];
    const canonical = canonicalize(body);
    expect(canonicalCapsuleBody(doc)).toBe(canonical);
    expect(doc.integrity.contentHash).toBe(computeContentHash(doc));
    expect(doc.integrity.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);

    // Signed by the attestation key (Ed25519 over the contentHash string).
    expect(doc.integrity.signatures).toHaveLength(1);
    const sig = doc.integrity.signatures[0];
    expect(sig?.alg).toBe("ed25519");
    if (sig?.alg === "ed25519") {
      expect(sig.keyId).toBe(signer.keyId);
      expect(sig.publicKey).toBe(signer.publicKeyRawBase64);
      expect(sig.keyId).toBe(attestationKeyId(Buffer.from(sig.publicKey, "base64")));
    }

    const report = await verifyCapsule(doc, { trustedAttestationKeys: [signer.publicKeyRawBase64] });
    expect(report.hashValid).toBe(true);
    expect(report.valid).toBe(true);
    expect(report.signedByChainReplay).toBe(true);
    expect(report.anchored).toBe(false);
    expect(report.statusLabels).toEqual(["hash valid", "signed by CHAINREPLAY"]);

    // An untrusted key still verifies the hash and signature, but not as CHAINREPLAY.
    const untrusted = await verifyCapsule(doc);
    expect(untrusted.valid).toBe(true);
    expect(untrusted.signedByChainReplay).toBe(false);
    expect(untrusted.statusLabels).toEqual(["hash valid"]);

    // Export is deterministic gzip canonical JSON.
    const exportedA = await exportCapsule(doc);
    const exportedB = await exportCapsule(parseCapsuleDocument(JSON.parse(JSON.stringify(doc))));
    expect(exportedA.equals(exportedB)).toBe(true);
    expect(exportedA[0]).toBe(0x1f);
    expect(exportedA[1]).toBe(0x8b);

    // Import and verify.
    const imported = await importCapsule(exportedA, { trustedAttestationKeys: [signer.publicKeyRawBase64], requireTrustedSignature: true });
    expect(imported.document.integrity.contentHash).toBe(doc.integrity.contentHash);
    expect(imported.verification.hashValid).toBe(true);
    expect(imported.verification.signedByChainReplay).toBe(true);
    expect(imported.verification.valid).toBe(true);
    expect(imported.compressedBytes).toBe(exportedA.length);
    expect(imported.expandedBytes).toBeGreaterThan(imported.compressedBytes);
  });

  it("changing one character in notes content changes the content hash and fails verification", async () => {
    const doc = createCapsule(recordedDraft(), { signer }).document;
    const originalHash = doc.integrity.contentHash;

    const mutated: CapsuleDocument = JSON.parse(JSON.stringify(doc)) as CapsuleDocument;
    mutated.notes.description = mutated.notes.description.replace("success", "succesS");
    expect(computeContentHash(mutated)).not.toBe(originalHash);

    const report = await verifyCapsule(mutated, { trustedAttestationKeys: [signer.publicKeyRawBase64] });
    expect(report.hashValid).toBe(false);
    expect(report.valid).toBe(false);
    expect(report.signedByChainReplay).toBe(false);
    expect(report.errors).toContain("content-hash-mismatch");

    // Export refuses a document whose declared hash no longer matches.
    await expect(exportCapsule(mutated)).rejects.toBeInstanceOf(CapsuleHashMismatchError);

    // Force the old hash back in and gzip it: import detects the mismatch.
    const forced = JSON.parse(JSON.stringify(mutated)) as CapsuleDocument;
    forced.integrity.contentHash = originalHash;
    const rawGzip = gzipSync(Buffer.from(canonicalize(forced), "utf8"), { level: 9 });
    await expect(importCapsule(rawGzip)).rejects.toBeInstanceOf(CapsuleHashMismatchError);
  });

  it("changing one byte of tx input changes the hash and fails verification", async () => {
    const doc = createCapsule(recordedDraft(), { signer }).document;
    const mutated: CapsuleDocument = JSON.parse(JSON.stringify(doc)) as CapsuleDocument;
    const input = mutated.inputs.tx.input;
    const last = input.at(-1);
    mutated.inputs.tx.input = input.slice(0, -1) + (last === "0" ? "1" : "0");
    expect(computeContentHash(mutated)).not.toBe(doc.integrity.contentHash);
    const report = await verifyCapsule(mutated, { trustedAttestationKeys: [signer.publicKeyRawBase64] });
    expect(report.hashValid).toBe(false);
    expect(report.valid).toBe(false);
    await expect(exportCapsule(mutated)).rejects.toBeInstanceOf(CapsuleHashMismatchError);
  });

  it("flipping one bit in the exported compressed bytes fails import", async () => {
    const doc = createCapsule(recordedDraft(), { signer }).document;
    const exported = await exportCapsule(doc);
    const corrupted = Buffer.from(exported);
    corrupted[corrupted.length - 9] = (corrupted[corrupted.length - 9] ?? 0) ^ 0x01;
    await expect(importCapsule(corrupted)).rejects.toBeInstanceOf(CapsuleError);
  });

  it("rejects a wrong signature, a tampered signature and an unknown key", async () => {
    const doc = createCapsule(recordedDraft(), { signer }).document;

    // Signed by another key: valid signature, but not trusted CHAINREPLAY.
    const otherSigned = createCapsule(recordedDraft(), { signer: signer2 }).document;
    expect(otherSigned.integrity.contentHash).toBe(doc.integrity.contentHash);
    const otherReport = await verifyCapsule(otherSigned, { trustedAttestationKeys: [signer.publicKeyRawBase64] });
    expect(otherReport.valid).toBe(true);
    expect(otherReport.signedByChainReplay).toBe(false);
    const otherBytes = await exportCapsule(otherSigned);
    await expect(
      importCapsule(otherBytes, { trustedAttestationKeys: [signer.publicKeyRawBase64], requireTrustedSignature: true })
    ).rejects.toBeInstanceOf(CapsuleError);

    // Tamper with the signature bytes (still well-formed base64 of 64 bytes).
    const badSig: CapsuleDocument = JSON.parse(JSON.stringify(doc)) as CapsuleDocument;
    const sigEntry = badSig.integrity.signatures[0];
    if (sigEntry?.alg !== "ed25519") throw new Error("expected ed25519");
    const raw = Buffer.from(sigEntry.sig, "base64");
    raw[0] = (raw[0] ?? 0) ^ 0xff;
    sigEntry.sig = raw.toString("base64");
    const badReport = await verifyCapsule(badSig, { trustedAttestationKeys: [signer.publicKeyRawBase64] });
    expect(badReport.hashValid).toBe(true);
    expect(badReport.valid).toBe(false);
    expect(badReport.signedByChainReplay).toBe(false);
    expect(badReport.errors.some((error) => error.startsWith("ed25519-signature-invalid"))).toBe(true);
    const badBytes = await exportCapsule(badSig, { verifyBeforeExport: false });
    await expect(importCapsule(badBytes)).rejects.toBeInstanceOf(CapsuleSignatureError);

    // A signature made over a different content hash fails.
    const wrongDoc = createCapsule(recordedDraft(), { signer: attestationSignerFromSeed("33".repeat(32)) }).document;
    const relabeled: CapsuleDocument = JSON.parse(JSON.stringify(doc)) as CapsuleDocument;
    const forged = relabeled.integrity.signatures[0];
    const donor = wrongDoc.integrity.signatures[0];
    if (forged?.alg === "ed25519" && donor?.alg === "ed25519") forged.sig = donor.sig;
    const forgedReport = await verifyCapsule(relabeled, { trustedAttestationKeys: [signer.publicKeyRawBase64] });
    expect(forgedReport.hashValid).toBe(true);
    expect(forgedReport.valid).toBe(false);
  });

  it("supports multiple attestation signatures and keyId rotation", async () => {
    const first = createCapsule(recordedDraft(), { signer }).document;
    const both = signCapsule(first, signer2);
    expect(both.integrity.signatures).toHaveLength(2);
    const report = await verifyCapsule(both, { trustedAttestationKeys: [signer2.publicKeyRawBase64] });
    expect(report.valid).toBe(true);
    expect(report.signedByChainReplay).toBe(true);
    expect(report.signatures.map((entry) => entry.keyId).sort()).toEqual([signer.keyId, signer2.keyId].sort());
    // Re-signing with the same key replaces rather than duplicates.
    const resigned = signCapsule(both, signer2);
    expect(resigned.integrity.signatures.filter((entry) => entry.alg === "ed25519" && entry.keyId === signer2.keyId)).toHaveLength(1);
  });

  it("validates the optional anchor shape without claiming on-chain verification", async () => {
    const anchor = {
      chainId: 400 as const,
      registry: "0x9085f251f2818af189d99f00891563b43abaa388" as const,
      tx: ("0x" + "ab".repeat(32)) as `0x${string}`
    };
    const doc = createCapsule(recordedDraft(), { signer, anchor }).document;
    const report = await verifyCapsule(doc, { trustedAttestationKeys: [signer.publicKeyRawBase64] });
    expect(report.anchored).toBe(true);
    expect(report.anchor).toEqual(anchor);
    expect(report.statusLabels).toContain("hash valid");
    expect(report.statusLabels).toContain("signed by CHAINREPLAY");
    expect(report.statusLabels.some((label) => label.startsWith("anchored at tx "))).toBe(true);

    // On-chain bytes32 mapping.
    expect(contentHashToBytes32(doc.integrity.contentHash)).toBe("0x" + doc.integrity.contentHash.slice(7));
    expect(bytes32ToContentHash(contentHashToBytes32(doc.integrity.contentHash))).toBe(doc.integrity.contentHash);

    // Wrong chain is rejected by the strict schema.
    const bad = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
    (bad["integrity"] as Record<string, unknown>)["anchor"] = { ...anchor, chainId: 1 };
    expect(() => parseCapsuleDocument(bad)).toThrow(CapsuleSchemaError);
  });

  it("verifies an optional EIP-191 author signature (verify only, no wallet key stored)", async () => {
    // Synthetic wallet key used only to craft a test signature; never persisted.
    const account = privateKeyToAccount("0x0123456789012345678901234567890123456789012345678901234567890123");
    const doc = createCapsule(recordedDraft(), { signer }).document;
    const sig = await account.signMessage({ message: doc.integrity.contentHash });
    const withAuthor = await addAuthorSignature(doc, { signer: account.address, sig });
    const report = await verifyCapsule(withAuthor, { trustedAttestationKeys: [signer.publicKeyRawBase64] });
    expect(report.valid).toBe(true);
    expect(report.signedByChainReplay).toBe(true);
    expect(report.signedBy).toEqual([account.address.toLowerCase()]);
    expect(report.statusLabels).toContain(`signed by ${account.address.toLowerCase()}`);
    expect(report.statusLabels).toContain("signed by CHAINREPLAY");

    // Wrong signer address fails verification.
    const bad = JSON.parse(JSON.stringify(withAuthor)) as CapsuleDocument;
    const entry = bad.integrity.signatures.find((item) => item.alg === "eip191");
    if (entry?.alg === "eip191") entry.signer = "0x" + "11".repeat(20);
    const badReport = await verifyCapsule(bad, { trustedAttestationKeys: [signer.publicKeyRawBase64] });
    expect(badReport.valid).toBe(false);
    expect(badReport.signedBy).toEqual([]);
    await expect(addAuthorSignature(doc, { signer: account.address, sig: "0x" + "00".repeat(65) })).rejects.toBeInstanceOf(
      CapsuleSignatureError
    );
  });
});

describe("schema strictness and import limits", () => {
  it("rejects unknown fields at top level and nested levels", () => {
    const doc = createCapsule(recordedDraft(), { signer }).document;
    expect(() => parseCapsuleDocument({ ...doc, surprise: true })).toThrow(CapsuleSchemaError);
    const extraNested = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
    (extraNested["notes"] as Record<string, unknown>)["html"] = "<b>x</b>";
    expect(() => parseCapsuleDocument(extraNested)).toThrow(CapsuleSchemaError);
    const extraEvidence = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
    ((extraEvidence["evidence"] as Record<string, unknown>[])[0] as Record<string, unknown>)["tier2"] = "A";
    expect(() => parseCapsuleDocument(extraEvidence)).toThrow(CapsuleSchemaError);
  });

  it("rejects wrong format, chain and unsupported state source", () => {
    const doc = createCapsule(recordedDraft(), { signer }).document;
    expect(() => parseCapsuleDocument({ ...doc, format: "chainreplay.capsule/v2" })).toThrow(CapsuleSchemaError);
    const wrongState = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
    (wrongState["state"] as Record<string, unknown>)["source"] = "A:receipt";
    expect(() => parseCapsuleDocument(wrongState)).toThrow(CapsuleSchemaError);
    const wrongHardfork = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
    (wrongHardfork["environment"] as Record<string, unknown>)["hardfork"] = "shanghai";
    expect(() => parseCapsuleDocument(wrongHardfork)).toThrow(CapsuleSchemaError);
  });

  it("rejects __proto__/prototype-pollution keys", async () => {
    const doc = createCapsule(recordedDraft(), { signer }).document;
    const text = canonicalize(doc).replace(
      '"format":"chainreplay.capsule/v1"',
      '"__proto__":{"polluted":true},"format":"chainreplay.capsule/v1"'
    );
    expect(() => parseCapsuleDocument(JSON.parse(text))).toThrow(CapsuleSchemaError);
    const bytes = gzipSync(Buffer.from(text, "utf8"), { level: 9 });
    await expect(importCapsule(bytes)).rejects.toBeInstanceOf(CapsuleSchemaError);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("rejects malformed base64 in signature fields and rawMsgEthereumTx", () => {
    const doc = createCapsule(recordedDraft(), { signer }).document;
    const badSig = JSON.parse(JSON.stringify(doc)) as CapsuleDocument;
    const sig = badSig.integrity.signatures[0];
    if (sig?.alg === "ed25519") sig.sig = "not-base64!!";
    expect(() => parseCapsuleDocument(badSig)).toThrow(CapsuleSchemaError);

    const badRaw = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
    (badRaw["inputs"] as Record<string, unknown>)["rawMsgEthereumTx"] = "not base64";
    expect(() => parseCapsuleDocument(badRaw)).toThrow(CapsuleSchemaError);

    const goodRaw = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
    (goodRaw["inputs"] as Record<string, unknown>)["rawMsgEthereumTx"] = Buffer.from([0x0a, 0x01, 0xff]).toString("base64");
    expect(() => parseCapsuleDocument(goodRaw)).not.toThrow();
  });

  it("rejects a gzip bomb by decompression ratio (1:20 cap)", async () => {
    const draft = recordedDraft();
    const minimal = {
      ...draft,
      state: { prestate: { ["0x" + "00".repeat(19) + "01"]: { balance: "0x1", nonce: 0, code: "0x", storage: {} } }, source: "B:prestateTracer" as const },
      notes: { ...draft.notes, description: "a".repeat(99_000) }
    };
    const doc = createCapsule(minimal, { signer }).document;
    await expect(exportCapsule(doc)).rejects.toBeInstanceOf(CapsuleSizeLimitError);
    const canonical = Buffer.from(canonicalize(doc), "utf8");
    const bomb = gzipSync(canonical, { level: 9 });
    expect(canonical.length).toBeGreaterThan(bomb.length * 20);
    await expect(importCapsule(bomb)).rejects.toBeInstanceOf(CapsuleSizeLimitError);
  });

  it("rejects an oversized compressed input before gunzip", async () => {
    const big = Buffer.alloc(MAX_COMPRESSED_BYTES + 1, 0);
    await expect(importCapsule(big)).rejects.toBeInstanceOf(CapsuleSizeLimitError);
  });

  it("rejects a gzip stream expanding beyond the 100 MB ceiling", async () => {
    const huge = gzipSync(Buffer.alloc(MAX_EXPANDED_BYTES + 1024 * 1024, 0x61), { level: 9 });
    expect(huge.length).toBeLessThan(MAX_COMPRESSED_BYTES);
    await expect(importCapsule(huge)).rejects.toBeInstanceOf(CapsuleSizeLimitError);
  });

  it("rejects non-JSON, binary and empty inputs", async () => {
    await expect(importCapsule(Buffer.alloc(0))).rejects.toBeInstanceOf(CapsuleError);
    await expect(importCapsule(Buffer.from("not json"))).rejects.toBeInstanceOf(CapsuleError);
    await expect(importCapsule(Buffer.from('{"format":"chainreplay.capsule/v1"}'))).rejects.toBeInstanceOf(CapsuleError);
    await expect(importCapsule(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]))).rejects.toBeInstanceOf(CapsuleError);
    const doc = createCapsule(recordedDraft(), { signer }).document;
    const wrongJson = gzipSync(Buffer.from(JSON.stringify({ ...doc, format: "other" }), "utf8"));
    await expect(importCapsule(wrongJson)).rejects.toBeInstanceOf(CapsuleSchemaError);
  });

  it("enforces schema caps on prestate accounts and ABI entries", () => {
    const doc = createCapsule(recordedDraft(), { signer }).document;
    const prestate = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
    const accounts: Record<string, unknown> = {};
    for (let i = 0; i < 2001; i += 1) accounts["0x" + i.toString(16).padStart(40, "0")] = { nonce: i };
    (prestate["state"] as Record<string, unknown>)["prestate"] = accounts;
    expect(() => parseCapsuleDocument(prestate)).toThrow(CapsuleSchemaError);

    const manyAbi = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
    (manyAbi["artifacts"] as Record<string, unknown>)["abis"] = {
      ["0x" + "11".repeat(20)]: new Array(2001).fill({ type: "function", name: "f" })
    };
    expect(() => parseCapsuleDocument(manyAbi)).toThrow(CapsuleSchemaError);
  });

  it("requires kind/source/data on each evidence item and keeps tiers separate", () => {
    const draft = recordedDraft();
    const missing = { ...draft, evidence: [{ tier: "A", kind: "receipt" } as unknown as (typeof draft.evidence)[number]] };
    expect(() => createCapsule(missing)).toThrow(CapsuleSchemaError);
    const badTier = {
      ...draft,
      evidence: [{ tier: "E", kind: "x", source: "y", data: {} } as unknown as (typeof draft.evidence)[number]]
    };
    expect(() => createCapsule(badTier)).toThrow(CapsuleSchemaError);
    const nan = { ...draft, evidence: [{ tier: "A", kind: "x", source: "y", data: { value: Number.NaN } }] } as unknown as typeof draft;
    expect(() => createCapsule(nan)).toThrow(CapsuleError);
  });

  it("does not leak schema input values in error messages", () => {
    const draft = recordedDraft();
    const leak = recordedDraft({ notes: { ...draft.notes, description: "ok", tags: [123 as unknown as string] } });
    try {
      createCapsule(leak);
      expect.fail("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(CapsuleSchemaError);
      expect((error as Error).message).not.toContain("123");
    }
  });
});

describe("redaction pipeline", () => {
  it("blocks export and records synthetic private key, mnemonic, API keys and email", () => {
    const cases = [
      { text: `leaked key ${"0x" + "4c".repeat(32)} here`, reason: "pattern:private-key" },
      { text: "seed abandon ability able about above absent absorb abstract absurd abuse access accident", reason: "pattern:bip39-mnemonic" },
      { text: `aws ${"AKIA" + "Z7Q3".repeat(4)}`, reason: "pattern:api-key" },
      { text: "mail alice.synthetic@example.invalid please", reason: "pattern:email" }
    ] as const;
    for (const entry of cases) {
      const draft = recordedDraft();
      const bad = { ...draft, notes: { ...draft.notes, description: entry.text } };
      const preview = previewExport(bad);
      expect(preview.blocked).toBe(true);
      expect(preview.redactions.some((r) => r.path === "notes.description" && r.reason === entry.reason)).toBe(true);
      expect(preview.body.notes.description).not.toContain(entry.text);
      expect(JSON.stringify(preview)).not.toContain(entry.text);
      expect(() => createCapsule(bad)).toThrow(CapsuleRedactionBlockedError);
      expect(redactCapsule(bad).blocked).toBe(true);
    }
  });

  it("scans attached sources only when included; sources are excluded by default", () => {
    const draft = recordedDraft();
    const withSources = {
      ...draft,
      artifacts: { abis: {}, sources: { "notes.txt": `token ghp_${"A1b2C3d4E5".repeat(3)}f6G7h8` } }
    };
    const previewDefault = previewExport(withSources);
    expect(previewDefault.sourcesIncluded).toBe(false);
    expect(previewDefault.sourcesRemoved).toBe(true);
    expect(previewDefault.body.artifacts.sources).toBeNull();
    expect(previewDefault.blocked).toBe(false);

    const previewWith = previewExport(withSources, { includeSources: true });
    expect(previewWith.blocked).toBe(true);
    expect(previewWith.redactions.some((r) => r.path.startsWith("artifacts.sources") && r.reason === "pattern:api-key")).toBe(true);
    expect(JSON.stringify(previewWith)).not.toContain("ghp_");
  });

  it("passes a clean capsule with no findings", async () => {
    const preview = previewExport(recordedDraft());
    expect(preview.blocked).toBe(false);
    expect(preview.findings).toEqual([]);
    expect(preview.redactions).toEqual([]);
    const doc = createCapsule(recordedDraft(), { signer }).document;
    await expect(exportCapsule(doc)).resolves.toBeInstanceOf(Buffer);
  });

  it("supports an explicit allowlist: not blocked, recorded as allowlisted", () => {
    const draft = recordedDraft();
    const text = "contact dev@example.invalid for details";
    const withEmail = { ...draft, notes: { ...draft.notes, description: text } };
    const preview = previewExport(withEmail, { allowlist: [{ path: "notes.description", reason: "pattern:email" }] });
    expect(preview.blocked).toBe(false);
    expect(preview.body.notes.description).toBe(text);
    expect(preview.redactions).toEqual([{ path: "notes.description", reason: "allowlisted:pattern:email" }]);
  });

  it("sanitises user text and records redactions[].path without the secret", () => {
    const draft = recordedDraft();
    const secretText = `old key ${"ab".repeat(32)} and mail bob@example.invalid`;
    const result = redactCapsule({ ...draft, notes: { ...draft.notes, description: secretText } });
    expect(result.blocked).toBe(true);
    expect(result.body.notes.description).toBe("old key [REDACTED:private-key] and mail [REDACTED:email]");
    expect(result.body.redactions).toEqual([
      { path: "notes.description", reason: "pattern:email" },
      { path: "notes.description", reason: "pattern:private-key" }
    ]);
    expect(JSON.stringify(result)).not.toContain("ab".repeat(32));
    expect(JSON.stringify(result)).not.toContain("bob@example.invalid");
  });

  it("does not flag ordinary hashes, addresses and prose", () => {
    const preview = previewExport({
      ...recordedDraft(),
      notes: {
        title: "Analysis",
        description:
          "Tx 0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f at block 5705856 gas 70379. " +
          "Contract 0xc87ca3ea25359a3d537326427495876a7a63aab1 did not revert; balance 0x162b642da359d83.",
        tags: ["vault", "revert"]
      }
    });
    expect(preview.blocked).toBe(false);
    expect(preview.findings).toEqual([]);
  });

  it("detects 12-word and 24-word mnemonics in notes and a bare 64-hex key in tags", () => {
    const draft = recordedDraft();
    const m12 = previewExport({
      ...draft,
      notes: { ...draft.notes, description: "mnemonic: abandon ability able about above absent absorb abstract absurd abuse access accident" }
    });
    expect(m12.blocked).toBe(true);
    expect(m12.redactions).toContainEqual({ path: "notes.description", reason: "pattern:bip39-mnemonic" });

    const m24 = previewExport({
      ...draft,
      notes: {
        ...draft.notes,
        description:
          "abandon ability able about above absent absorb abstract absurd abuse access accident " +
          "account accuse achieve acid acoustic acquire across act action actor actress actual"
      }
    });
    expect(m24.blocked).toBe(true);
    expect(m24.redactions.some((r) => r.path === "notes.description" && r.reason === "pattern:bip39-mnemonic")).toBe(true);
    expect(m24.body.notes.description).toBe("[REDACTED:bip39-mnemonic]");

    const key = previewExport({ ...draft, notes: { ...draft.notes, tags: ["ab".repeat(32)] } });
    expect(key.blocked).toBe(true);
    expect(key.redactions).toContainEqual({ path: "notes.tags[0]", reason: "pattern:private-key" });
  });

  it("refuses to export a document containing an un-redacted secret even after signing", async () => {
    const doc = createCapsule(recordedDraft(), { signer }).document;
    const tampered: CapsuleDocument = JSON.parse(JSON.stringify(doc)) as CapsuleDocument;
    tampered.notes.description = "leaked " + "cd".repeat(32);
    await expect(exportCapsule(tampered, { verifyBeforeExport: false })).rejects.toBeInstanceOf(CapsuleRedactionBlockedError);
  });
});

describe("attestation key handling", () => {
  it("generates, writes and loads a PEM Ed25519 key with a stable keyId", () => {
    const dir = tempDir();
    const keyPath = join(dir, ".secrets", "capsule-ed25519.pem");
    const pair = writeNewAttestationKeyFile(keyPath);
    expect(pair.keyId).toMatch(/^ed25519:[0-9a-f]{16}$/);
    expect(() => writeNewAttestationKeyFile(keyPath)).toThrow(CapsuleError);
    const loaded = loadAttestationKey({ path: keyPath });
    expect(loaded.keyId).toBe(pair.keyId);
    expect(loaded.publicKeyRawBase64).toBe(pair.publicKeyRawBase64);
    const doc = createCapsule(recordedDraft(), { signer: { privateKey: loaded.privateKey } }).document;
    expect(doc.integrity.signatures[0]?.alg).toBe("ed25519");
  });

  it("loads the key path from CAPSULE_SIGNING_KEY_PATH and rejects missing or non-Ed25519 keys", () => {
    const dir = tempDir();
    const keyPath = join(dir, "key.pem");
    const pair = generateAttestationKeyPair();
    writeFileSync(keyPath, pair.privateKeyPem);
    const loaded = loadAttestationKey({ env: { CAPSULE_SIGNING_KEY_PATH: keyPath } as NodeJS.ProcessEnv });
    expect(loaded.keyId).toBe(pair.keyId);

    // secp256k1 (wallet-like) key is rejected: the attestation key is never a wallet key.
    const walletLike = generateKeyPairSync("ec", { namedCurve: "secp256k1" });
    const ecPath = join(dir, "ec.pem");
    writeFileSync(ecPath, walletLike.privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    expect(() => loadAttestationKey({ path: ecPath })).toThrow(CapsuleError);
    expect(() => loadAttestationKey({ path: join(dir, "missing.pem") })).toThrow(CapsuleError);

    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const rsaPath = join(dir, "rsa.pem");
    writeFileSync(rsaPath, rsa.privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    expect(() => loadAttestationKey({ path: rsaPath })).toThrow(CapsuleError);
  });

  it("error messages never include key material", () => {
    const dir = tempDir();
    const path = join(dir, "bad.pem");
    writeFileSync(path, "not a pem SECRETKEYMATERIAL");
    try {
      loadAttestationKey({ path });
      expect.fail("should throw");
    } catch (error) {
      expect(error).toBeInstanceOf(CapsuleError);
      expect((error as Error).message).not.toContain("SECRETKEYMATERIAL");
    }
  });
});

describe("file storage helpers", () => {
  it("stores capsules content-addressed, atomically, and reads them back verified", async () => {
    const dir = tempDir();
    const doc = createCapsule(recordedDraft(), { signer }).document;
    const bytes = await exportCapsule(doc);
    const stored = storeCapsuleDocument(doc, bytes, { dataDir: dir });
    expect(stored.filePath).toBe(join(dir, "capsules", `${doc.integrity.contentHash.slice(7)}.rcap.json.gz`));
    expect(existsSync(stored.filePath)).toBe(true);
    expect(readdirSync(join(dir, "capsules")).some((name) => name.endsWith(".tmp"))).toBe(false);

    const read = await readCapsuleFile(doc.integrity.contentHash, { dataDir: dir, trustedAttestationKeys: [signer.publicKeyRawBase64] });
    expect(read.verification.valid).toBe(true);
    expect(read.document.integrity.contentHash).toBe(doc.integrity.contentHash);
    const json = readCapsuleJson(doc.integrity.contentHash, { dataDir: dir });
    expect(json.document.notes.title).toBe(doc.notes.title);
    expect(listCapsuleFiles({ dataDir: dir }).map((entry) => entry.key)).toEqual([doc.integrity.contentHash.slice(7)]);
    expect(writeCapsuleFile(doc.integrity.contentHash, bytes, { dataDir: dir }).fileSha256).toBe(stored.fileSha256);

    // A different file under the same key is refused.
    const otherDoc = createCapsule(recordedDraft({ notes: { ...recordedDraft().notes, title: "Other" } }), { signer }).document;
    const otherBytes = await exportCapsule(otherDoc);
    expect(() => writeCapsuleFile(doc.integrity.contentHash, otherBytes, { dataDir: dir })).toThrow(CapsuleError);

    expect(deleteCapsuleFile(doc.integrity.contentHash, { dataDir: dir })).toBe(true);
    expect(deleteCapsuleFile(doc.integrity.contentHash, { dataDir: dir })).toBe(false);
    expect(() => capsuleFilePath("../escape", { dataDir: dir })).toThrow(CapsuleError);
    expect(() => capsuleFilePath("sha256:" + "../".repeat(10), { dataDir: dir })).toThrow(CapsuleError);
    await expect(readCapsuleFile(doc.integrity.contentHash, { dataDir: dir })).rejects.toBeInstanceOf(CapsuleError);
  });

  it("readCapsuleJson caps gzip expansion of a stored file (planted gzip bomb)", () => {
    const dir = tempDir();
    const key = "ab".repeat(32);
    const bomb = gzipSync(Buffer.alloc(MAX_EXPANDED_BYTES + 1024), { level: 9 });
    expect(bomb.length).toBeLessThan(MAX_COMPRESSED_BYTES);
    const path = capsuleFilePath(key, { dataDir: dir });
    mkdirSync(join(dir, "capsules"), { recursive: true });
    writeFileSync(path, bomb);
    // Stopped inside gunzip by maxOutputLength, not after the whole expansion is already in memory.
    expect(() => readCapsuleJson(key, { dataDir: dir })).toThrow(CapsuleSizeLimitError);
    expect(() => readCapsuleJson(key, { dataDir: dir })).toThrow(/Stored capsule expanded size exceeds/);
  });

  it("refuses to store a document whose declared hash does not match its content", async () => {
    const dir = tempDir();
    const doc = createCapsule(recordedDraft(), { signer }).document;
    const mutated: CapsuleDocument = JSON.parse(JSON.stringify(doc)) as CapsuleDocument;
    mutated.notes.title = "changed after signing";
    await expect(exportCapsule(mutated)).rejects.toBeInstanceOf(CapsuleError);
    expect(() => storeCapsuleDocument(mutated, Buffer.from([0x1f, 0x8b]), { dataDir: dir })).toThrow(CapsuleError);
  });

  it("exports only canonical JSON with public signature material", async () => {
    const signedAtDoc = createCapsule(recordedDraft(), { signer, signedAt: "2026-12-17T09:00:00.000Z" }).document;
    const bytes = await exportCapsule(signedAtDoc);
    const text = gunzipSync(bytes).toString("utf8");
    expect(text).toBe(canonicalize(signedAtDoc));
    expect(text).not.toContain("PRIVATE KEY");
    expect(text).not.toContain("privateKey");
  });
});
