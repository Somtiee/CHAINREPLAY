# Task 08 — ReleaseGuard implementation notes

**Date:** 2026-12-17. **Code:** `packages/core/src/releaseguard/`. **Status: PASS.**

## API

- `runReleaseGuard(input)` → `ReleaseGuardResult` (`verdict`, `verdictCode`, `exitCode`, `checks[]`, `diff[]`,
  `replayCases[]`, `warnings[]`, `failures[]`, `reportHash`, `signature`, `report`).
- `parseArtifact(input, nameHint?)` — strict untrusted artifact validation.
- `decodeBytecode(hex)` / `checkMeCompatibility(candidate, policy)` / `checkEvmVersion(version)`.
- `diffAbis(baselineAbi, candidateAbi, policy)`.
- `buildVaultScenarioCorpus()`, `buildCapsuleCase(document)`, `loadCapsuleDocuments(...)`, `buildCorpus(...)`.
- `runDifferentialCorpus(cases, baselineCode, candidateCode, policy, options)`.
- `computeReportHash(report)`, `signReport(report, {signer})`, `verifyReport(report, options)`,
  `exportReport(report)`, `importReport(bytes, options)`.
- `buildAttestCalldata(reportOrResult, releaseId, {attestor?})` — viem-encoded
  `ReleaseAttestor.attest(bytes32 codeHash, bytes32 reportHash, uint8 verdict, bytes32 releaseId)`
  (selector `0xd039fa03`), default attestor `0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa` (chain 400,
  `docs/RUN_RECORDS.md`). Never signs or broadcasts.
- `composeVerdict(checks, diff, replayCases)`, `resolvePolicy(input)`.

## Design decisions

### ME compatibility (check 1)

- Opcode-aware decoder ported from `scripts/verify-no-push0.mjs`: `PUSH1..PUSH32` consume their
  immediate bytes, so `0x5f` inside push data is never reported. Executable `PUSH0` (0x5f) and the
  post-London opcodes `BLOBHASH` (0x49), `BLOBBASEFEE` (0x4a), `TLOAD` (0x5c), `TSTORE` (0x5d),
  `MCOPY` (0x5e) are reported with `{stream: deployedBytecode|bytecode, opcode, name, offset, eip}`.
  Truncated PUSH immediates are flagged.
- `evmVersion` is read only from artifact `metadata.settings.evmVersion` (or `rawMetadata` JSON string)
  when present. It is never inferred from bytecode. Ordering: `paris` or lower (homestead..paris) is
  compatible; `shanghai`/`cancun`/`prague`/`osaka` is incompatible. Missing/unrecognised is `unknown`
  and the opcode scan decides.
- Evidence tier: `static-analysis`.

### ABI diff (check 2)

- Entries are normalized by canonical signature (name + input types, tuple components expanded).
- Reported: `removed`, `added`, `output-changed`, `mutability-changed`, `event-indexed-changed`,
  `event-anonymous-changed`, `constructor-changed`, `selector-collision` (within one ABI, or an added
  entry reusing the selector/topic of a removed one).
- An address baseline has no ABI; the check is recorded as skipped (PASS with `skipped: true`).

### Differential replay (check 3) — tier D

- One non-forked Anvil on 127.0.0.1 (random port, `--chain-id 400 --hardfork london --no-mining
  --silent --accounts 0`, genesis block 100, timestamp 1,800,000,000, base fee 7, gas limit 2,000,000),
  reused via the Task 05/06 supervisor (argv array, minimal env, timeout, kill, temp cleanup).
  No `--fork-url`; `anvil_nodeInfo.forkConfig.forkUrl` read back and recorded.
- For each corpus case, a fresh `evm_snapshot`; **baseline code** is installed with
  `anvil_setCode` at the scenario address, steps are executed (`eth_call` for return/revert data, then
  `eth_sendTransaction` + `evm_mine` + receipt), the snapshot is reverted, and the **candidate code**
  runs on identical state. Only one Anvil process per run; all cases repeat on the same node.
- Scenario corpus (built from `contracts/test/VaultDifferential.t.sol` and `docs/RUN_RECORDS.md`):
  1. `scenario:partial-withdraw` — deposit 1 ether, withdraw 0.4 ether; expectation `preserve`
     (VaultV1 succeeds; regression = revert -> FAIL).
  2. `scenario:full-withdraw` — deposit 1 ether, withdraw 1 ether; expectation `fix`
     (VaultV1 reverts; a fix must make it succeed; unchanged revert = `BUG_NOT_FIXED` -> FAIL).
  3. `scenario:zero-withdraw` — deposit 1 ether, withdraw(0); expectation `expect revert ZeroAmount()`
     (`0x1f2a2005`).
  Sender `0x…a11c` funded 10 ether and impersonated. State is entirely local and synthetic.
- Capsule corpus: documents supplied directly or loaded from the Task 07 capsule store
  (`data/capsules/`), filtered by tag (or target contract). Capsules are strictly parsed; invalid
  ones are skipped with a warning and never executed. Each capsule's prestate is validated with
  `validatePrestate` and seeded; the variant code is then installed with `anvil_setCode` at the tx
  target; the sender nonce is set to `tx.nonce` when the tracer nonce differs (recorded on the case).
  Expectation: a capsule marked as a bug/failing capsule that must succeed is `fix`; anything else
  is `preserve`.
- Comparison per case: status, emitted logs (address/topics/data), return/revert data (from `eth_call`)
  and gasUsed. Gas delta is only judged when both variants end in the same status; a revert-vs-success
  gas difference is not a gas regression. Verdicts:
  - `PRESERVED` (both same) or `FIXED` (baseline revert -> candidate success on a `fix` case): PASS;
  - `REGRESSED` (baseline success -> candidate revert on a preserve case): `policy.capsuleRegression` (FAIL);
  - `BUG_NOT_FIXED` (fix case still reverts): `policy.capsuleRegression` (FAIL);
  - `UNEXPECTED_CHANGE` (status/logs/return changed otherwise): `policy.replayUnexpectedChange` (FAIL);
  - `UNCHANGED` (fix case baseline succeeded already): WARN.
- Known limitation: the scenario uses deterministic seeded state, not ME historical state (VaultV1
  and VaultV2Broken were not deployed on ME). Capsules replay supplied prestate locally; on-chain
  forks (tier C) are not performed or claimed. Nothing here is tier A/B.

### Verdict policy (defaults; configurable)

| Policy key | Default |
|---|---|
| `compatibility` | FAIL |
| `abiRemoval`, `abiChange`, `outputChange`, `eventShapeChange`, `selectorCollision` | FAIL |
| `abiAddition`, `mutabilityChange` | WARN |
| `replayUnexpectedChange`, `capsuleRegression` | FAIL |
| `gasIncreaseWarnPercent` | 10 (null disables) |
| `gasIncreaseFailPercent` | null (disabled) |
| `requireReplay` | true (replay unavailable throws; false records WARN) |

Highest severity wins (`PASS < WARN < FAIL`). Codes match `ReleaseAttestor.sol`: PASS=0, WARN=1,
FAIL=2. `exitCodeForVerdict`: PASS/WARN → 0, FAIL → 2 (for Task 09 CLI non-zero on FAIL).

### Report

- Format `chainreplay.releaseguard/v1`. Body (everything except `integrity`): `format`, `generatedAt`
  (injectable for determinism), `verdict`, `verdictCode`, `exitCode`, `tools` (`chainreplay-releaseguard`
  `1.0.0`, Node version, Anvil version), `subject` (candidate name/codeHash/deployedBytecodeSha256/
  bytes/creationCodeHash/evmVersion/compilerVersion; baseline kind/name/codeHash/address/chainId),
  `policy`, `checks`, `diff`, `replayMode` (anvil metadata, `networkUsedForExecution: false`,
  `codeInstallMethod: "anvil_setCode"`), `replayCases` (gas as decimal strings, logs digest),
  `warnings`, `failures`, `evidenceTiers`.
- `codeHash` = keccak256 of the candidate runtime (`deployedBytecode`) bytes, `0x`-prefixed 32-byte hex —
  the same convention as `docs/RUN_RECORDS.md` and `ReleaseAttestor.attest(codeHash, …)`.
- `reportHash = "sha256:" + hex(SHA-256(UTF-8(RFC 8785 JCS(body))))` using Task 07's canonicaliser.
  The `ReleaseAttestor` calldata uses the 32 raw digest bytes (`0x` + hex).
- Signature: Ed25519 over the ASCII `reportHash` string, same key format/`keyId` as Task 07
  (`signContentHashEd25519`). Key from `.secrets/capsule-ed25519.pem` or `CAPSULE_SIGNING_KEY_PATH`
  (`loadAttestationKey`); never a wallet key. Unsigned if no signer is supplied.
- `exportReport` is deterministic gzip of the canonical document (`*.rguard.json.gz`); `importReport`
  enforces the same limits as capsules (20 MB compressed, 100 MB expanded, 1:20 ratio), recomputes
  the hash and verifies signatures.

### Security / T2

- Artifact documents are capped at 1 MB and parsed with JSON.parse + prototype-key/depth/node scan;
  ABI validated by `validateAbi` (2,000 entries, 1,024 params); runtime/creation bytecode capped at
  48 KB each; artifact names are sanitized for report labels. Typed `ReleaseGuardError` messages never
  include artifact contents or key material.
- Anvil only on 127.0.0.1; argv array; minimal env; timeout and process-tree kill; no wallet keys; no
  network call; nothing is signed with a wallet or broadcast.

## Tests

- `packages/core/src/releaseguard/releaseguard.test.ts` — 31 unit tests: RFC-ported PUSH0 decoder
  (including `0x5f` in PUSH data ignored, PUSH32 masking, post-London opcodes, truncated PUSH,
  evmVersion ordering), artifact caps/strictness, ABI diff categories/collisions/severity policy,
  corpus/expectations, verdict composition, report hash/sign/verify/export/import, attest calldata
  decode, address baseline, invalid capsule skipping.
- `packages/core/src/releaseguard/releaseguard.anvil.test.ts` — 5 integration tests with real seeded
  Anvil (skipped with a clear reason if Anvil is not installed): VaultV2Broken -> FAIL (partial
  withdraw regression), VaultV2Fixed -> PASS, VaultV1 vs VaultV1 -> FAIL (bug not fixed), Shanghai
  PUSH0-injected candidate -> FAIL with offsets, tagged capsule store regression (bug capsule FIXED,
  preserve capsule PRESERVED under VaultV2Fixed; REGRESSED under VaultV2Broken).
- Vault artifact fixtures: `contracts/out` when present (`forge build`), else the committed snapshot
  `packages/core/src/releaseguard/__fixtures__/vaults.json` (same sources/flags: solc 0.8.24,
  paris, optimizer 200, no metadata).

## Commands (Windows cmd)

```bat
pnpm typecheck
pnpm test
set PATH=%USERPROFILE%\.foundry\bin;%PATH%
node scripts\contracts-check.mjs
node scripts\releaseguard-demo.mjs
```
