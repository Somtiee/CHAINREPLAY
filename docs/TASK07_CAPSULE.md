# Task 07 — ReplayCapsule v1 implementation notes

**Date:** 2026-12-17. **Code:** `packages/core/src/capsule/`. **Status: PASS.**

## Content hash

- `contentHash = "sha256:" + lowercase hex(SHA-256(UTF-8(JCS(capsule without "integrity"))))`.
- JCS is RFC 8785: recursive UTF-16 code-unit key sort, no whitespace, ECMAScript string escaping,
  ECMAScript/V8 number serialization (NaN/Infinity and lone surrogates rejected). Golden vectors from
  RFC 8785 §3.2.2/§3.2.3 and Appendix B are in `jcs.test.ts`.
- On-chain mapping: `CapsuleRegistry.anchor(bytes32 contentHash, …)` takes the 32 raw digest bytes.
  `contentHashToBytes32("sha256:<hex>")` returns `0x<hex>`; `bytes32ToContentHash` is the inverse.
  The `sha256:` prefix is off-chain text only.
- `integrity.contentHash` is never trusted on import: it is recomputed from the body and compared.

## Signatures

- Signed message for **both** algorithms: the 71 ASCII bytes of the `sha256:<hex>` string (no extra prefix).
- Ed25519 (server attestation): RFC 8032 raw signature over those bytes, entry
  `{alg:"ed25519", keyId, publicKey: base64(32 raw bytes), sig: base64(64 bytes), signedAt?}`.
  `keyId = "ed25519:" + first 16 hex chars of SHA-256(raw 32-byte public key)`.
  Verification checks keyId/publicKey consistency before `crypto.verify`. Multiple signatures
  (key rotation) are supported; re-signing with the same keyId replaces that entry.
- Key storage: PKCS#8 PEM Ed25519 key at `CAPSULE_SIGNING_KEY_PATH` (default
  `.secrets/capsule-ed25519.pem`; `.secrets/` and `.env*` are git-ignored). `loadAttestationKey`
  rejects non-Ed25519 keys (secp256k1/RSA), missing files and malformed PEM without echoing material.
  The key has no on-chain funds and is never a wallet key.
- EIP-191 (author, optional): `personal_sign` over the same `sha256:<hex>` string; verify-only with
  `viem.recoverMessageAddress`. The server never creates wallet signatures and stores no wallet keys.
- Verification labels (`verifyCapsule`): `hash valid`, `signed by CHAINREPLAY` (valid hash + Ed25519
  signed by a supplied trusted key/keyId), `signed by 0x…` (valid EIP-191 signer), `anchored at tx 0x…`
  (anchor object present; on-chain state is not checked in this task). A signature label is only
  emitted when the recomputed hash is valid.
- Errors are typed `CapsuleError` subclasses with codes `INVALID_SCHEMA`, `INVALID_CONTAINER`,
  `HASH_MISMATCH`, `SIGNATURE_INVALID`, `SIZE_LIMIT`, `REDACTION_BLOCK`, `KEY_ERROR`, `STORAGE_ERROR`
  and never contain capsule content or key material.

## Container and limits

- Export: one gzip-compressed JCS canonical JSON document `*.rcap.json.gz` (level 9, deterministic
  bytes for the same document). No archive entries, no paths, no extraction.
- Import limits (THREAT_MODEL T8, ARCHITECTURE §16): 20 MB compressed, 100 MB expanded,
  decompression ratio ≤ 1:20. `gunzipSync` runs with `maxOutputLength = 100 MB`; ratio is checked
  before JSON parsing.
- Strict zod schema at every object (`__proto__`/`constructor`/`prototype` keys rejected in the
  JSON tree); evidence items carry exactly one tier `A|B|C|D` with required `kind`, `source`, `data`
  (arbitrary JSON). Caps: 500 evidence items, 2,000 ABI entries, 200 ABI maps, 100 source files /
  2 MB sources, 32 signatures, 32 tags, 2,000 prestate accounts, 10,000 slots, 256 KB code, 8 MB
  raw `MsgEthereumTx`.
- Task 06 verdict (offline replay **PROVEN**) is reflected: `state.prestate` is embedded with
  `state.source` restricted to `"B:prestateTracer" | "C:anvil"`. Layout matches `validatePrestate`.
- `anchor` (optional) = `{chainId: 400, registry: 0x…, tx: 0x…}`; shape validated only.

## Redaction (T7)

Scanned free text: `notes.title`, `notes.description`, `notes.tags[]`, `evidence[].note`, and
`artifacts.sources[*]` (sources are excluded — set to `null` — by default in `previewExport` /
`createCapsule` unless `includeSources: true`). Chain-derived `evidence[].data`, tx input and
prestate are not scanned. Detectors:

| kind | reason | detection |
|---|---|---|
| private key | `pattern:private-key` | 64-hex run (optional `0x` prefix, not part of a longer hex run), excluding the capsule's own `subject` tx/block/cosmos hashes |
| mnemonic | `pattern:bip39-mnemonic` | whitespace-separated run of ≥12 BIP-39 English wordlist words (viem's wordlist) |
| API key | `pattern:api-key` | AWS `AKIA/ASIA`, GitHub `ghp_/gho_/ghu_/ghs_/ghr_`/`github_pat_`, Slack `xox?`, Stripe `sk_/rk_live|test_`, Google `AIza`, OpenAI `sk-`, GitLab `glpat-`, JWT `eyJ…`, and `api_key=`/`secret_key=`/`token=` assignments |
| email | `pattern:email` | address pattern |

- `redactCapsule(input, {allowlist})` returns `{body, redactions, findings, blocked}`; detected spans
  are replaced with `[REDACTED:<kind>]`; `redactions[]` records `{path, reason}` only — never the
  value. Findings are never silently dropped.
- `previewExport` returns the sanitized body that would be shared, the redaction log, `blocked`,
  `sourcesIncluded` and `sourcesRemoved`.
- `createCapsule` / `exportCapsule` throw `CapsuleRedactionBlockedError` when any non-allowlisted
  finding exists. An explicit `allowlist` entry `{path, reason}` keeps the text and records
  `allowlisted:<reason>`. `exportCapsule` also re-verifies hash/signatures by default.

## Storage

`data/capsules/<64-hex contentHash>.rcap.json.gz` (THREAT_MODEL §6, no database). Helpers:
`writeCapsuleFile`, `storeCapsuleDocument`, `readCapsuleBytes`, `readCapsuleFile`, `readCapsuleJson`,
`deleteCapsuleFile`, `listCapsuleFiles`. Keys are validated as `^[0-9a-f]{64}$` (no traversal);
writes use a temp file in the same directory + rename; existing differing files are refused; size
limits apply. `data/` is git-ignored.

## Verification commands (Windows cmd)

```bat
pnpm typecheck
pnpm test
set PATH=%USERPROFILE%\.foundry\bin;%PATH%
node scripts\contracts-check.mjs
```

Key tests: `packages/core/src/capsule/jcs.test.ts` (RFC 8785 golden vectors),
`packages/core/src/capsule/capsule.test.ts` (round trip, one-character/one-byte mutation fails,
signatures, EIP-191, schema strictness, size/ratio limits, redaction, preview, storage).
