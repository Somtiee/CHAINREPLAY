# CHAINREPLAY final release report (Final Execution 03)

**Date:** 2026-12-20.
**Team:** VINDIAMOND. **Team leader ME ID:** 2611291382035.
**Event:** MetaEarth HARBOR 2026, Developer Tools and Infrastructure.
**Network:** ME testnet, EVM chain ID **400** (`0x190`), Hub `mechain_400-1`. Testnet only.

## Release identity

| Item | Value |
|---|---|
| Branch | `main` |
| Last code commit (frozen) | `7a5b8fe` fix(capsule): cap gunzip expansion when reading stored capsules; release docs |
| Release commit | The commit that adds this report. Its hash is given in the hand-off message and by `git rev-parse harbor-2026-final` (a document cannot contain its own commit hash) |
| Release tag | `harbor-2026-final` (annotated, local) |
| Git remote | **None configured.** Nothing has been pushed. The repository URL must come from the owner |

The code was frozen after the full regression passed. Changes after `7a5b8fe` are documentation and evidence files only.

## Verdict by category

| Category | Verdict | Notes |
|---|---|---|
| 1. Full regression | **PASS** | typecheck; 267 passed / 8 skipped / 0 failed (baseline 245 / 8); Foundry 32/32; `fmt`, Paris, no PUSH0; builds; browser 117 + 13/13; audit clean. [FINAL_TEST_RESULTS.md](FINAL_TEST_RESULTS.md) §1 |
| 2. End-to-end acceptance | **PASS**, one partial | Journeys 1–11 pass with live ME data where they apply. In-app wallet connect is tested only with a mock provider (PARTIAL); the recorded on-chain writes were signed in Rabby through Foundry's browser wallet. [FINAL_TEST_RESULTS.md](FINAL_TEST_RESULTS.md) §3 |
| 3. Security audit | **PASS** with accepted residual risks | One gzip-cap gap fixed with a regression test; `.env.example` corrected. No inbound API auth or rate limit (loopback by design). [SECURITY_SUMMARY.md](SECURITY_SUMMARY.md) |
| 4. Deployment and documentation | **PASS** | A fresh clone builds, tests and starts in `cmd.exe` by following the README; README commands re-run; known limitations documented (README §15) |
| 5. Git release freeze | **PASS locally; publication BLOCKED** | Committed and tagged locally. Pushing needs the owner's repository URL and explicit permission |
| 6. Final evidence | **PASS** | These four documents; addresses, tx hashes and explorer links re-checked today |
| 7. Judging readiness | **Mapped**, not scored | Section 4 below |
| 8. Hard stop | **Observed** | No new features, no redeployment, no signing, no broadcast, no mainnet, no publication |

**Not produced (by instruction):** the demo video and the summary PDF.

## 1. What changed in this execution

- **Fixed** (`7a5b8fe`): `readCapsuleJson` now caps gunzip output like `importCapsule` does (audit item P2-6), with a regression test.
- **Corrected:** `.env.example` lists only real, non-secret variables.
- **README:**
  - test count;
  - documented features that shipped in `8ca9ee0` (Decoded-tab ABI input, standard signatures, contract-creation display, creation-only artifacts);
  - a runnable capsule command (it used a shortened hash);
  - known limitations: RPC dependence, trace availability, off-chain simulation, registry authorship, and open issues I-3 and I-5.
- **Regenerated** the UI-check screenshots in `artifacts/final-ui/` and `apps/web/public/shots/` on the final build.
- **Added** these four documents and the raw logs in `artifacts/final-release/`.

**Earlier in the same day:**
- `8ca9ee0` fixed external-test issues I-1, I-2 and I-4.
- `9344a09` added the external compatibility evidence pack.
- `a524ddb` and `27a6f4b` were UI work.

## 2. ME network evidence (verified read-only today)

| What | Value | Explorer |
|---|---|---|
| `CapsuleRegistry` | `0x9085f251f2818af189d99F00891563B43aBaa388` | https://www.explorer-testnet.me/address/0x9085f251f2818af189d99F00891563B43aBaa388 |
| `ReleaseAttestor` | `0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa` | https://www.explorer-testnet.me/address/0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa |
| `VaultV2Fixed` | `0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc` | https://www.explorer-testnet.me/address/0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc |
| Deliberate revert `withdraw(0)` → `ZeroAmount()` | `0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34`, block 5,879,289 | https://www.explorer-testnet.me/tx/0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34 |
| Capsule anchor `anchor(0xa8ea…a46b, 1, 0)` | `0x30fe2dc2b6b82daa04db315c9f837427bfa121388391b2737b1457bcda0cb0e8`, block 5,946,563 | https://www.explorer-testnet.me/tx/0x30fe2dc2b6b82daa04db315c9f837427bfa121388391b2737b1457bcda0cb0e8 |
| ReleaseGuard PASS attestation | `0x870ca7b8566002a56af889a21d3bb41c7fa35e9ef135f40f423ca14441a76373`, block 5,946,592 | https://www.explorer-testnet.me/tx/0x870ca7b8566002a56af889a21d3bb41c7fa35e9ef135f40f423ca14441a76373 |

**What was checked:**
- **Contracts:** all three are byte-identical to `contracts/out`, with no executable PUSH0.
- **Registry records:** `isAnchored` and `isAttested` are both true.
- **Attested code:** the attested `codeHash` equals the keccak256 of the live `VaultV2Fixed` code.
- **Explorer links:** they return HTTP 200 (single-page app; route resolves).
- **Full records:** [RUN_RECORDS.md](RUN_RECORDS.md) §12 and [ONCHAIN_EVIDENCE.md](ONCHAIN_EVIDENCE.md).

**Third-party ME contracts:** [EXTERNAL_CONTRACT_TEST_REPORT.md](EXTERNAL_CONTRACT_TEST_REPORT.md) covers 23 external contracts on chain 400 that were verified read-only and run through the tool.

## 3. Screenshots and the final version

**Current screenshots:**
- `artifacts/final-ui/` (all 28 images rewritten in this run; 25 differ from the previous commit, 3 came out byte-identical) was regenerated by `scripts/ui-check.mjs` on the final build during this run.
- `apps/web/public/shots/` (3 images, shown on the landing page) was regenerated at the same time.
- `artifacts/external-contract-tests/screens/fix-*.png` show I-1 and I-2 on the build from `8ca9ee0`. The UI code is unchanged since then.

**Older screenshots:** `docs/screenshots/` is from Task 10 (2026-12-19), before the UI redesign. It is kept as history and does **not** show the final UI; use `artifacts/final-ui/` for the PDF and video.

## 4. Judging readiness: evidence by criterion

These are not scores. This report makes no prediction about the outcome.

### Technical implementation (30%)

**Evidence:**
- strict TypeScript monorepo; 267 Vitest tests and 32 Foundry tests;
- fresh clone works in `cmd.exe`;
- the ME adapter has a hand-ported Ethermint `TraceTx` protobuf client;
- Anvil fork replay with exact-gas comparison;
- offline replay from the node's prestate;
- RFC 8785 + SHA-256 + Ed25519 capsules with import limits;
- ReleaseGuard with an opcode scan, ABI diff and differential replay;
- a real-Anvil test proves byte-exact runtime derivation;
- security headers and strict validation.

**Weaknesses:**
- no linter;
- the replay match rate is not measured on a large sample (6 MATCH, 5 gas-only DIVERGENT, plus reverted txs DIVERGENT by design);
- no inbound API auth (local tool).

### ME application (25%)

**Evidence:**
- uses ME-specific node capabilities: `TraceTx` through `abci_query`, Cosmos ↔ Ethereum hash correlation;
- handles ME traps: PUSH0 rejection, ignored `eth_call` overrides, Ethermint failed-tx gas accounting, the `eth_getLogs` cap, proxy throttling;
- 3 deployed contracts, byte-verified;
- 1 real anchor and 1 real attestation on chain 400;
- tested on 23 third-party ME contracts.

**Weaknesses:**
- tier B depends on a raw-IP, plain-HTTP endpoint the organisers have not committed to;
- the official ME JS SDK is not integrated at runtime (not on npm; Cosmos-only helpers);
- VaultV1 and VaultV2Broken are local only, so the FAIL/PASS demo is tier D.

### Product value (20%)

**Evidence:**
- one loop for ME developers: inspect → trace → replay → capsule → gate the fix → record on chain;
- works on other teams' contracts with their ABI or standard signatures;
- ReleaseGuard accepts the ME SDK's own artifact format;
- CLI exit codes gate scripts.

**Weaknesses:**
- ReleaseGuard's behavioural scenarios exist only for the vault fixtures; other contracts get static checks and capsule cases (I-7);
- no hosted demo, so judges run it locally;
- the web ReleaseGuard page has no artifact upload (I-3).

### Innovation (15%)

**Evidence:**
- evidence tiers A/B/C/D enforced in the data model and the UI;
- offline replay seeded from the ME node's own `prestateTracer`;
- content-addressed, signed ReplayCapsules with an on-chain anchor;
- a signed ReleaseGuard verdict attestable on ME.

**Weakness:** the on-chain records prove submission, not authorship or truth. This is stated in the product and docs.

### User experience (10%)

**Evidence:**
- responsive console with no horizontal overflow (320–1920 px, both themes);
- keyboard tabs and an accessible mobile drawer;
- 0 console or CSP errors;
- failure banner with the decoded error (plain-language explanations exist only for the vault's three errors);
- explorer links;
- LIVE / RECORDED / tier badges.

**Weaknesses:**
- the in-app wallet flow is tested only against a mock provider;
- a skipped replay still reads PASS (I-5);
- stored replay results are not marked as cached (P2-5).

## 5. Open issues carried into the submission

| ID | Issue | Where documented |
|---|---|---|
| I-3 | Web ReleaseGuard has no artifact upload (CLI and API do) | EXTERNAL_CONTRACT_TEST_REPORT.md |
| I-5 | A skipped differential replay shows the check as PASS | same; README §15 |
| I-6 | Gas-only DIVERGENT on refund-earning txs (hypothesis: ME does not deduct SSTORE refunds) | same |
| I-7 | ReleaseGuard behavioural scenarios are vault-only | same; README §15 |
| P2-5 | Stored or cached results are not labelled as cached | FINAL_REMEDIATION_PLAN.md |
| P2-8 | No large-sample replay match rate | README §15 |
| P2-9 | Official ME JS SDK not used at runtime | README §5 |
| P2-10 | No linter | SECURITY_SUMMARY.md |

## 6. Publication (owner action required)

Nothing has been pushed. The repository URL must come from the owner. Steps, in Windows Command Prompt, once the owner has created an empty GitHub repository and approved the push:

```bat
git remote add origin <repository-url>
git push -u origin main
git push origin harbor-2026-final
```

**Then:**
- put the release commit hash (`git rev-parse harbor-2026-final^{commit}`) and the repository link in the PDF;
- if the repository is private, grant the reviewers access;
- the owner does these steps, or explicitly authorises each one.
