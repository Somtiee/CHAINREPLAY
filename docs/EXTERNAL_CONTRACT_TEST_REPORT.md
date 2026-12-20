# External contract test report

Date: 2026-12-20. Network: ME testnet, chain ID 400. CHAINREPLAY build: commit `a524ddb` (no product code changed during this test).

**Purpose:** show whether CHAINREPLAY works on ME contracts that other people wrote and deployed. The contracts and their sources are listed in [ECOSYSTEM_CONTRACT_CATALOG.md](ECOSYSTEM_CONTRACT_CATALOG.md). Screenshots and reproduction steps are in [VIDEO_EVIDENCE_INDEX.md](VIDEO_EVIDENCE_INDEX.md). All evidence files are under `artifacts/external-contract-tests/`.

**What we did not do:**
- We sent no transaction, connected no wallet and called no state-changing function.
- We did not contact any builder, and none of them endorses CHAINREPLAY.
- The local API (`127.0.0.1:8797`) and Anvil ran only on loopback.

**Live network use:**
- About 175 read-only RPC requests: 155 counted by `tools/verify.mjs`, the rest by the deployment-block bisection.
- The app's own live reads for the 10 inspections, traces and fork replays.
- None was blocked; no HTTP 403 was seen.

## Evidence tiers used

| Tier | Meaning in CHAINREPLAY | Used here |
|---|---|---|
| A | Receipt and transaction from the live EVM RPC | every inspection |
| B | Node trace (`TraceTx` via ME node RPC) and prestate | every call tree; capsule prestate |
| C | Local Anvil replay: fork of live state, or offline from a capsule's prestate | every replay |
| D | ReleaseGuard static and scenario analysis | Succession r5 → r5b; SDK artifact |

**What a replay result means:**
- A **MATCH** means the local re-execution produced the same status, gasUsed and logs as the chain.
- A **DIVERGENT** result is reported as it came out; it is never relabelled.
- A replay is a re-execution against reconstructed state. It is not a copy of the historical execution trace.

## 1. Counts

| Item | Count |
|---|---|
| Verified external contracts (code present on chain 400, read-only) | **23** |
| … HARBOR (OriginProof 1, Ajo Circle 1, Meta Pay 6) | **8** |
| … earlier ecosystem, self-described BEACON (Succession Registrar) | **7** |
| … independent, unattributed | **8** |
| External transactions verified by receipt (all status 1) | **32** |
| Successful inspections in the web app (tier A), external | **9 of 9** (plus 1 internal control) |
| Successful CLI inspections with the builders' ABI | **3 of 3** |
| Successful read-only view calls (`eth_call`) | **57 of 57** |
| Node traces (tier B) | **9 of 9** external, 1 of 1 control |
| Local fork replays (tier C) | **9 of 9 completed**: 4 MATCH, 5 DIVERGENT (gas only); control 1 MATCH |
| Capsules created, signed and verified | **3 of 3** |
| Offline capsule replays (no network) | **3 of 3 completed**: 2 MATCH, 1 DIVERGENT (gas only, same as fork) |
| Capsule import checks | **3 of 3 as expected**: valid accepted; tampered rejected (422); decompression bomb rejected (413) |
| Bytecode provenance (compile source, compare to chain) | **2 of 2**: r5 exact match; r5b match apart from the metadata hash |
| ReleaseGuard on external contracts | **1 applicable run** (r5 → r5b: FAIL on ABI policy, as expected); **1 format failure** (SDK artifact rejected) |
| ReleaseGuard internal controls | 2 of 2 as expected (V1 → V2Broken FAIL, V1 → V2Fixed PASS) |

## 2. Compatibility matrix

Status words: PASS, PARTIAL, FAIL, UNAVAILABLE, NOT APPLICABLE (N/A), NOT TESTED.

| Field | OriginProof (HARBOR) | Ajo Circle (HARBOR) | Meta Pay (HARBOR) | Succession Registrar (BEACON, self-described) | Independent set | AgentProof (HARBOR) | HARBOR CosmWasm projects | SDK example | Internal control |
|---|---|---|---|---|---|---|---|---|---|
| Identified (source + address) | PASS | PASS | PASS (addresses; txs found by us) | PASS | PARTIAL (address only, no source) | UNAVAILABLE (no addresses) | PASS | PASS (artifact only) | PASS |
| Network (chain 400) | PASS | PASS | PASS | PASS | PASS | NOT TESTED | N/A (CosmWasm) | N/A (not deployed) | PASS |
| Bytecode present, no PUSH0 | PASS | PASS | PASS | PASS | PASS | NOT TESTED | N/A | PASS (paris, artifact) | PASS |
| Inspection (tier A, web) | PASS (s6) | PASS (s2, s3) | PASS (s4, s5) | PASS (s1, s9) | PASS (s7, s8) | NOT TESTED | N/A | N/A | PASS (c1) |
| ABI usable | PASS (built from source) | PASS (built from source) | PASS (WMEC) | PASS (built from source) | N/A (no ABI) | NOT TESTED | N/A | PASS | PASS |
| View calls | PASS 2/2 | PASS 1/1 | PASS 19/19 | PASS 15/15 | PASS 20/20 (standard ERC-20 metadata) | NOT TESTED | N/A | N/A | NOT TESTED |
| Decoding | N/A (creation tx) | CLI PASS; web PARTIAL (I-1) | CLI PASS; web PARTIAL (I-1) | CLI PASS; web PARTIAL (I-1) | web PARTIAL (no ABI; I-1) | NOT TESTED | N/A | N/A | PASS (built-in ABI) |
| Node trace (tier B) | PASS (CREATE) | PASS (s2 1 frame; s3 CALL + value CALL) | PASS (s4 1 frame; s5 CREATE) | PASS (s1 CALL + STATICCALL; s9 5 frames) | PASS (s7 14 frames; s8 CALL + CREATE) | NOT TESTED | N/A | N/A | PASS |
| Local replay (tier C, fork) | PASS: MATCH | PARTIAL: DIVERGENT ×2 (gas only; I-6) | PASS: MATCH ×2 | PARTIAL: s9 MATCH, s1 DIVERGENT (gas only; I-6) | PARTIAL: DIVERGENT ×2 (gas only; I-6) | NOT TESTED | N/A | N/A | PASS: MATCH |
| Capsule create + sign | NOT TESTED | NOT TESTED | PASS (s4) | PASS (s1, s9) | NOT TESTED | NOT TESTED | N/A | N/A | PASS (earlier, `a8ea…a46b`) |
| Capsule verify + offline replay | NOT TESTED | NOT TESTED | PASS: VALID, offline MATCH | PASS: VALID; s9 offline MATCH, s1 offline DIVERGENT (= fork); tampered and bomb rejected | NOT TESTED | NOT TESTED | N/A | N/A | PASS |
| ReleaseGuard applicable | N/A (one version, no baseline) | N/A (one version) | N/A (one version) | PASS (r5 → r5b, static only; scenario replay N/A, I-7) | N/A (no source) | N/A | N/A | FAIL (artifact format; I-4) | PASS (both controls) |
| Errors | I-2 (creation shown as selector) | I-1, I-6 | I-1, I-2, I-6 | I-1, I-5, I-6, I-7 | I-1, I-6 | I-9 | none | I-4 | none |

**How the view-call counts add up:**
- Meta Pay 19: Gateway 3 plus 4 for each of 4 tokens.
- Succession 15: dUSD 4, dART 7 (including `supportsInterface` and `ownerOf(1..4)`), DEMO-C 4.
- OriginProof 2 + Ajo Circle 1 + Meta Pay 19 + Succession 15 + independent 20 = 57.
- The independent set is 5 tokens × 4 reads.
- The total of **57** is counted from `rpc-verification-1.json` and `rpc-verification-3.json` (57 ok, 0 failed). The per-project split is our arithmetic over those files.

## 3. Results per scenario

All runs used the local CHAINREPLAY server at `http://127.0.0.1:8797`, driven by headless Edge (`tools/capture-flow.mjs`) between 11:02 and 11:22 UTC. The replay JSON is in `api/<id>-replay.json`, and a summary is in `replay-summary.json`.

| ID | Group | Transaction | What it is | Trace (B) | Fork replay (C) | Chain gas | Local gas | Δ | Logs chain/local |
|---|---|---|---|---|---|---|---|---|---|
| s1 | Succession | `0x491a46850450f7f0d7c03f0a1c1356b85d714e620fe5d48ab330b721ec27038c` | ERC-3643 `forcedTransfer` 9,000 DEMO-C | CALL token → STATICCALL IdentityRegistry `0xd223…` | DIVERGENT | 77,958 | 73,158 | −4,800 | 1 / 1 |
| s2 | Ajo Circle | `0xfee05b65bbbeb2edf294b1a4b2e0ce85e36fd3c4374f10c6ea4de943fe4c7009` | `contribute(0)` with 0.01 MEC | CALL (value) | DIVERGENT | 124,039 | 104,139 | −19,900 | 1 / 1 |
| s3 | Ajo Circle | `0xc7bd49ba33c3eacdeb307935ee7d1f9564a9fa6260c2c21f5ebd1652278b8dd4` | `payoutRound` (0.03 MEC out) | CALL → value CALL | DIVERGENT | 82,136 | 65,709 | −16,427 | 1 / 1 |
| s4 | Meta Pay | `0xffcbd769df7510d2be6a8cadac83ed2957863591fa641425fca089524da9f9b2` | WMEC `deposit()` 0.5 MEC | CALL (value) | **MATCH** | 68,951 | 68,951 | 0 | 2 / 2 |
| s5 | Meta Pay | `0xc03d68c04137e3219850a6a0c9619207107da14ffa7684ae80afb82fcd9cc493` | create MetaPaySwapRouter | CREATE `0x66b0…` | **MATCH** | 714,213 | 714,213 | 0 | 1 / 1 |
| s6 | OriginProof | `0xe162495961fc364b1f2ac00348cb3738201b5b6d38e26376c6b8cacd04f07706` | create OriginProof v3 | CREATE `0xbc6a…` | **MATCH** | 2,866,099 | 2,866,099 | 0 | 0 / 0 |
| s7 | Independent | `0x3fcec33a0de0da7820b72811abb3b9edacdd425a229240a81684508a5d588fb2` | two-token transfer via `0x2fec…` | 14 frames | DIVERGENT | 265,419 | 212,336 | −53,083 | 4 / 4 |
| s8 | Independent | `0x53acf6c2d0cbb6c22f499180d3aa94b39852dd4cae10efc5050ff32c468761e1` | factory creates token DSQ3KFUB | CALL → CREATE `0x30e3…` | DIVERGENT | 702,404 | 699,604 | −2,800 | 2 / 2 |
| s9 | Succession | `0x779c76f2bcf2b18e6111acf3f26002a5de02010f326ca7cc69ba45195673dfa4` | EstateVault `setupPlan` | CALL vault + 4 STATICCALLs (incl. module r5b and IdentityRegistry) | **MATCH** | 269,340 | 269,340 | 0 | 1 / 1 |
| c1 | Internal control | `0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f` | our VaultV2Fixed call | CALL + 3 ecrecover | **MATCH** | 70,379 | 70,379 | 0 | 1 / 1 |

**Inspection output (tier A):** every tx showed the following, and each matched the receipt:
- status, gas used and limit, block and timestamp;
- from/to and the Cosmos tx hash at the same height.

**Every DIVERGENT case:**
- Status (success) and log count are equal. Only gasUsed differs, and the local value is always lower.
- The differences fit two patterns:
  - **Exact SSTORE refund amounts:** −4,800 (one 4,800 refund), −19,900 (one 19,900 refund), −2,800.
  - **The EIP-3529 refund cap of gasUsed / 5:** s7 265,419 / 5 = 53,083.8 → 53,083; s3 82,136 / 5 = 16,427.2 → 16,427.
- **Hypothesis, not confirmed:** ME receipts report gasUsed before the storage refund is subtracted, while Anvil (london rules) subtracts it.
- The four MATCH txs are consistent with this: they are pure creations or a deposit with no storage-clearing writes, so they have no refund.
- This is recorded as issue I-6. The replay result was not adjusted.

### Decoding with the builders' ABIs (CLI)

`node apps\cli\dist\index.js inspect <tx> --abi <file> --abi-address <address>`. All exited 0. The output is in `cli/`.

| Tx | Decoded call | Decoded event |
|---|---|---|
| s1 `0x491a…038c` | `forcedTransfer(from 0xDf36aC44…A99E, to 0xA47Da2E2…1363, amount 9000)` | `Transfer(…, 9000)` (matches the README's description of a 9,000-share forced transfer) |
| s2 `0xfee0…c009` | `contribute(circleId 0)` | `Contributed(circleId 0, member 0xF0eb…, round 1, amount 0.01 MEC)` |
| s4 `0xffcb…f9b2` | `deposit()` | `Transfer` and `Deposit` of 0.5e18 |

### Capsules

| Capsule | Content hash | Size | Prestate | Offline replay | Time |
|---|---|---|---|---|---|
| Succession EstateVault `setupPlan` (s9) | `sha256:76bbb376e5b8211e23e07796ded619071644db43648a33cf3e219fa0cda50c93` | 28.2 KB | 5 accounts / 14 slots | **MATCH** 269,340 | 470–524 ms |
| Meta Pay WMEC `deposit` (s4) | `sha256:32a6a29b53655dd1c025bf72ed31d63bd33f83aaabb1c85d8ac5a3c7fad70291` | 3.2 KB | 2 accounts / 2 slots | **MATCH** 68,951 | 417 ms |
| Succession `forcedTransfer` (s1) | `sha256:062aa03dae8d3151824afa3e4978997413696e6b063ab6fe4d30973582710562` | 7.5 KB | 3 accounts / 12 slots | DIVERGENT 73,158 (same as fork) | 431 ms |

**How they were made:**
- Each capsule was created in the web app from a live tier-B prestate, signed with the local Ed25519 key `ed25519:b3bcf29a5c0b6a00`, and showed VALID.
- Offline replay ran on non-forked Anvil seeded only from the capsule; the page shows "OFFLINE REPLAY · NO NETWORK".
- The exported files are in `capsules/`. The anchor feature was not used: nothing was written on chain.

**Import checks** (web UI; re-checked on the API in `capsules/api-verify-recheck.txt`):

| File | Change | Result |
|---|---|---|
| `succession-estatevault-setupPlan.rcap.json.gz` | none | VALID (HTTP 200, hash and Ed25519 signature valid) |
| `TAMPERED-succession-estatevault-setupPlan.rcap.json.gz` | one character: gasUsed `269340` → `269341` | rejected, HTTP 422 `HASH_MISMATCH` |
| `RATIO-BOMB-30MB-zeros.rcap.json.gz` | 30.6 KB gzip of 30 MB of zeros | rejected, HTTP 413 `SIZE_LIMIT` (1:20 decompression ratio) |

The CLI agrees: `capsule verify` gives `verdict: VALID` (exit 0) for the original and `HASH_MISMATCH` (exit 1) for the tampered copy (`cli/capsule-verify-valid-and-tampered.txt`).

### ReleaseGuard

**Bytecode provenance** (`releaseguard/bytecode-provenance.json`):
- We compiled Succession Registrar at tag `testnet-r5` (`2afdfab`) with the repo's own Foundry config. It reproduces the runtime code at `0x2c76341dc1c347605226ef7a5d4c4c7f7d8ce694` byte for byte (21,780 B; 14 immutable references zeroed on both sides; metadata included).
- Tag `testnet-r5b` (`4f4f6d1`) matches `0x56b08e67346ccd4383a6e5cd89ed7e57ee34a47b` (22,229 B) apart from the CBOR metadata hash. The source tree at the tag probably differs slightly in non-code content from what was deployed.
- This shows the artifacts used below are the deployed code, not just similar code.

**r5 → r5b:**
- Command: `node apps\cli\dist\index.js guard --baseline releaseguard\SuccessionModule-testnet-r5.artifact.json --candidate releaseguard\SuccessionModule-testnet-r5b.artifact.json --no-replay --allow-no-replay`.
- Verdict: **FAIL**, exit 2. reportHash `sha256:69764f8900904010ccd117a7a97f83e536fb19fad7e52fe004dcc9cf6362d09f`, signed `ed25519:b3bcf29a5c0b6a00`. Report: `releaseguard/succession-r5-to-r5b.rguard.json.gz`.
- **me-compatibility:** PASS (no PUSH0 or other opcodes ME rejects).
- **abi-diff:** FAIL.
  - `getCase(uint256)` gained three return fields `(address,address,bool)`.
  - Added `requestCancel(uint256)`, `event CancelRequested(uint256,address)` and `error CancelNotRequested()`.
  - These are the cancellation changes that the README describes for r5b.
- **differential-replay:** skipped (`--no-replay`) because the scenario corpus is vault-specific (I-7). The CLI still prints it as `PASS [D]` (I-5).
- **What the FAIL means:** it is a policy verdict that a changed return type breaks existing callers. It says nothing about whether their contract is correct.

**Other runs:**
- **SDK `ERC20Token.artifact.json`:** `guard` stops with `INVALID_ARTIFACT: Artifact is missing deployedBytecode` (exit 1). It was not compared with anything (I-4).
- **Internal controls:** VaultV1 → VaultV2Broken **FAIL** (exit 2); VaultV1 → VaultV2Fixed **PASS** (exit 0). These are unchanged from earlier tasks.
- **Rule followed:** we did not compare unrelated contracts (for example Ajo vs Meta Pay) to force a ReleaseGuard result.

## 4. Issues

None of these were fixed during the test itself. Afterwards, at the owner's request, **I-1, I-2 and I-4 were fixed**; see section 7 for what changed and the re-check evidence. I-3 and I-5 to I-10 are still open.

### I-1 Web Inspect cannot decode third-party contracts

**Status: FIXED** after the test (section 7).

- **Module:** `apps/web` Inspect; `apps/api` inspect route (built-in ABI registry).
- **Contract / network:** any external contract, chain 400. Example: s4 Meta Pay WMEC `0xffcb…f9b2`.
- **Reproduce:**
  1. `pnpm start`.
  2. Open `http://127.0.0.1:8787/inspect/0xffcbd769df7510d2be6a8cadac83ed2957863591fa641425fca089524da9f9b2` (this test used port 8797).
  3. Look at FUNCTION and the Logs tab.
- **Expected:**
  - A way to supply the contract's ABI, as the CLI's `--abi` does.
  - At least the standard ERC-20/721 `Transfer`/`Approval` events decoded.
- **Actual:**
  - FUNCTION shows `0xd0e30db0 selector not in ABI`.
  - Logs show "UNKNOWN LOG", even for the standard `Transfer` event.
  - The registry holds only VaultV2Fixed.
- **Evidence:** `screens/s4-1-inspect.png`, `page-text/s4-1-inspect.txt`; compare with `cli/inspect-s4-metapay-wmec-with-abi.txt`.
- **Severity:** Medium (the main web flow loses meaning on external contracts; the CLI works).
- **Recommended fix:**
  - An ABI upload or paste field on Inspect, passed to the existing decoder.
  - A built-in set of standard event and function signatures (ERC-20, ERC-721, ERC-1155, WETH).

### I-2 Contract-creation transactions show init code as a function selector

**Status: FIXED** after the test (section 7).

- **Module:** `apps/web` Inspect overview.
- **Contract / network:** s5 `0xc03d…c493` (Meta Pay router creation) and s6 `0xe162…7706` (OriginProof creation), chain 400.
- **Reproduce:** open `/inspect/0xe162495961fc364b1f2ac00348cb3738201b5b6d38e26376c6b8cacd04f07706`.
- **Expected:** FUNCTION reads "Contract creation" with the created address, which the receipt gives as `contractAddress`.
- **Actual:**
  - FUNCTION shows `0x60806040 selector not in ABI` (`0x60803461` for s5): the first 4 bytes of init code.
  - The details panel does say "To: contract creation".
- **Evidence:** `screens/s6-1-inspect.png`, `page-text/s6-1-inspect.txt`, `screens/s5-1-inspect.png`.
- **Severity:** Low–Medium (misleading label).
- **Recommended fix:** when `to` is null, show "Contract creation" and the created address instead of a selector.

### I-3 Web ReleaseGuard cannot take an uploaded artifact

- **Module:** `apps/web` ReleaseGuard page.
- **Contract / network:** Succession Registrar r5 / r5b artifacts (local files).
- **Reproduce:** open `/releaseguard` and try to choose a baseline or candidate other than the three built-in vault artifacts.
- **Expected:** upload of a baseline and a candidate artifact. The API already accepts an `artifact` body.
- **Actual:** only a dropdown of VaultV1 / VaultV2Broken / VaultV2Fixed, so the external comparison had to run in the CLI.
- **Evidence:** `releaseguard/guard-succession-r5-to-r5b.txt` (CLI); the web page offers no upload (checked during this test; no separate screenshot).
- **Severity:** Medium.
- **Recommended fix:** add file inputs that post the artifact JSON to the existing endpoint, behind the same schema and size caps.

### I-4 ReleaseGuard rejects the official ME SDK artifact format

**Status: FIXED** after the test (section 7).

- **Module:** `packages/core/src/releaseguard` artifact schema.
- **Contract / network:** `examples/react-demo/src/evm/ERC20Token.artifact.json` (official SDK; not deployed).
- **Reproduce:** `node apps\cli\dist\index.js guard --baseline artifacts\external-contract-tests\releaseguard\sdk-react-demo-ERC20Token.artifact.json --candidate artifacts\external-contract-tests\releaseguard\sdk-react-demo-ERC20Token.artifact.json --no-replay --allow-no-replay`.
- **Expected:** accepted, or a clear note on which field to add.
- **Actual:** `error: ReleaseGuard failed (INVALID_ARTIFACT): Artifact is missing deployedBytecode`, exit 1. The SDK artifact carries `abi` and creation `bytecode` only.
- **Evidence:** `releaseguard/guard-sdk-erc20-compat.txt`.
- **Severity:** Medium (the format that ME's own SDK teaches cannot be used).
- **Recommended fix:**
  - Accept creation-bytecode-only artifacts. Derive runtime code by running the constructor on local Anvil, or with `--baseline-address` read it from chain.
  - Say this in the error message.

### I-5 A skipped differential replay is reported as PASS

- **Module:** ReleaseGuard report and CLI output.
- **Contract / network:** Succession r5 → r5b run.
- **Reproduce:** the command in I-4 with the Succession artifacts.
- **Expected:** `differential-replay: SKIPPED`.
- **Actual:**
  - The CLI prints `differential-replay: PASS [D]` with an empty "replay cases" list.
  - The JSON report has `status: PASS` with `skipped: true`.
- **Evidence:** `releaseguard/guard-succession-r5-to-r5b.txt`.
- **Severity:** Low (the overall verdict is not affected here, but a reader could think a replay ran).
- **Recommended fix:** a distinct SKIPPED status in the report schema and in the CLI and web output.

### I-6 Consistent gas DIVERGENT on transactions that earn storage refunds

- **Module:** `packages/core` replay comparison (fork and offline).
- **Contract / network:** s1, s2, s3, s7 and s8 (Succession, Ajo Circle, independent), chain 400.
- **Reproduce:** open `/replay/<tx>` for any of them and run the fork replay; or run `node apps\cli\dist\index.js replay <tx>`.
- **Expected:** MATCH when status and logs match and the chain's gas accounting is modelled.
- **Actual:**
  - DIVERGENT with local gas lower by exactly an SSTORE refund amount, or by the EIP-3529 cap (gasUsed / 5).
  - Status and logs are equal.
  - Creation and deposit txs without refunds MATCH.
- **Evidence:** `replay-summary.json`, `api/s1-replay.json` … `api/s8-replay.json`, `screens/s*-3-replay.png`.
- **Severity:** Informational to Medium. The verdict is honest, but every refunding tx on ME will show DIVERGENT.
- **Recommended fix:**
  - Confirm the hypothesis that ME (Ethermint) gasUsed does not subtract refunds, using a node trace of refund counters.
  - If confirmed, add a named divergence source (as already exists for `ethermint-failed-tx-gas-accounting`), shown next to the verdict.
  - Do not turn these into MATCH.

### I-7 ReleaseGuard behavioural scenarios exist only for the vault

- **Module:** `packages/core/src/releaseguard/corpus.ts` (`buildVaultScenarioCorpus`).
- **Contract / network:** any non-vault contract (Succession r5 → r5b here).
- **Expected:** a generic scenario source, such as recorded external txs or capsules replayed against both versions.
- **Actual:** differential replay is vault-specific, so for third-party upgrades only the static checks (ME compatibility, ABI diff) apply.
- **Evidence:** `releaseguard/guard-succession-r5-to-r5b.txt`.
- **Severity:** Medium for the claim "test any upgrade"; the static checks still work.
- **Recommended fix:** build the corpus from capsules tagged with the target address, which the capsule store already supports for the vault.

### I-8 Builder discovery on X needs a signed-in account

- **Module:** research process, not product.
- **Actual:** X search redirected to login. We used no account → UNAVAILABLE.
- **Severity:** Informational.

### I-9 AgentProof has no published deployment

- **Actual:** the README lists no addresses and no tx hashes. Nothing was guessed → UNAVAILABLE.
- **Severity:** Informational.

### I-10 Official ME docs do not state the EVM chain ID

- **Actual:** the network-details page does not give chain ID 400. It was confirmed only by `eth_chainId`.
- **Severity:** Informational (it affects wallet setup for other builders).

### Our own tooling note (not a product issue)

Our PUSH0 byte scan flagged MetaPayGateway at offset 6,746. That byte is inside the CBOR metadata, which starts at 6,733. The product's ME compatibility check decodes opcodes and is not affected; the false positive came from the ad hoc scan in `tools/verify.mjs`.

## 5. Not tested, and why

- **OriginProof, Ajo Circle and independent contracts:** no capsules. Capsules were made for the three strongest cases only, to keep live tier-B prestate requests low.
- **Anchoring capsules on chain:** not done. It would be a transaction and was out of scope.
- **Ajo Circle's other 17 published txs:** receipt-verified only, not replayed. One contribute and one payout were replayed as representatives.
- **Meta Pay `pay`/swap flows:** none found on chain in the 10,000 blocks after deployment.
- **Firefox/Safari and real-wallet flows:** not part of this test.

## 6. Reproduce

All commands are in Windows Command Prompt, from the repo root.

```cmd
pnpm build
set API_PORT=8797
set API_HOST=127.0.0.1
node apps\api\dist\server.js
```

Then, in a second window:

```cmd
set CHAINREPLAY_WEB_URL=http://127.0.0.1:8797
node artifacts\external-contract-tests\tools\capture-flow.mjs artifacts\external-contract-tests\tools\flows-tx.json
node artifacts\external-contract-tests\tools\capture-flow.mjs artifacts\external-contract-tests\tools\flows-capsule2.json
node artifacts\external-contract-tests\tools\verify.mjs artifacts\external-contract-tests\tools\plans\plan1.json %TEMP%\rpc-verification-1.json
```

**Notes:**
- `verify.mjs` keeps its cache in `.verify-work\` (or `CR_VERIFY_WORKDIR`). It needs `viem` from `packages/core`, so run `pnpm install` first.
- Keep request volume low. The ME HTTPS proxy blocked this machine for over an hour after about 1,000 requests on an earlier day.
- **Side effect:** creating capsules in the web app stores them under `data/capsules/`. The three made here were moved to `data/_archive-2026-12-20/capsules-external-tests/` afterwards (gitignored).

## 7. Fixes after the test: I-1, I-2, I-4

Re-checked on 2026-12-20 against a fresh build on a loopback server (`127.0.0.1:8797`), reading the same transactions live (about 12 read-only requests for the API re-check, plus the screenshots below). Evidence is in `artifacts/external-contract-tests/fixes/` and `screens/fix-*.png`.

### I-1: ABI input and standard signatures

**What changed:**
- **Web Inspect, Decoded tab:** a "Decode with the contract's ABI" panel. Paste an ABI or a Foundry/Hardhat artifact, or choose a `.json` file (1 MB cap). It is posted to the new `POST /v1/tx/:hash/inspect`, used for that request only, and not stored. A "your ABI applied" badge shows which address it was bound to.
- **Built-in standard signatures:** ERC-20, ERC-721, ERC-1155, WETH9, Ownable (EIP-173) and the EIP-6093 token errors. They are tried only after a supplied or registered ABI. Every match carries a `standard` label, shown as a "standard X" badge in the web app and "(standard X signature, not the contract's own ABI)" in the CLI.
- **ERC-20 vs ERC-721 `Transfer`:** they share topic0 but differ in indexed layout. viem's strict topic decoding tells them apart, and a selector shared by both is labelled "ERC-20 or ERC-721" rather than guessed.

**Re-check:**

| Case | Before | After |
|---|---|---|
| s4 Meta Pay WMEC `0xffcb…f9b2` | `0xd0e30db0 selector not in ABI`; 2 UNKNOWN logs | `deposit()` [standard WETH9]; `Transfer` [standard ERC-20], `Deposit` [standard WETH9] |
| s1 Succession forcedTransfer `0x491a…038c` | 1 UNKNOWN log | calldata still unknown (`0x9fc1d0e7` is not standard); `Transfer` [standard ERC-20] |
| s7 `0x3fce…8fb2` | 4 UNKNOWN logs | 2 `Transfer` [standard ERC-20]; the 2 non-standard logs stay UNKNOWN |
| s2 Ajo Circle `0xfee0…c009` + builder's `AjoCircle.abi.json` | no way to supply the ABI on the web | `contribute(uint256)` circleId 0; `Contributed` (circleId 0, member `0xF0eb…19a5`, round 1, amount 0.01 MEC) |

**Evidence:** `fixes/api-recheck.txt`, `fixes/inspect-s*.json`, `screens/fix-I1-s4-decoded.png`, `screens/fix-I1-s4-decoded-390.png` (390 px, no horizontal overflow), `screens/fix-I1-s2-decoded-before.png`, `screens/fix-I1-s2-decoded-with-abi.png`.

**Limit:** a standard label means the selector or event matched a standard signature. It does not prove the contract implements that standard. Example: VaultV2Fixed's `withdraw(uint256)` matches WETH9's and is labelled so when no ABI is known; the API's registered VaultV2Fixed ABI wins for its address.

### I-2: contract creation

**What changed:** when `to` is null, decoded calldata is `{kind: "creation", initCodeBytes, contractAddress}` from the receipt. It is never treated as a selector.
- The web app shows FUNCTION "Contract creation" with the created address, and "The contract was created at …" in the banner.
- The CLI prints `contract creation (N bytes of init code) -> <address>`.
- The "No ABI supplied" notice is not raised for creations.

**Re-check:**

| Case | Before | After |
|---|---|---|
| s6 OriginProof `0xe162…7706` | `0x60806040 selector not in ABI` | creation, 13,121 B of init code → `0xbc6a84934ed39ab96259022ac80d18c4b3d143cc` |
| s5 Meta Pay router `0xc03d…c493` | `0x60803461 selector not in ABI` | creation, 3,119 B → `0x66b0f06a3960f31b0c6a7132917ff12cd6e37eb2`; its `OwnershipTransferred` log decodes as [standard Ownable (EIP-173)] |

**Evidence:** `fixes/inspect-s5.json`, `fixes/inspect-s6.json`, `fixes/cli-inspect-s6-creation.txt`, `screens/fix-I2-s6-overview.png`, `screens/fix-I2-s6-decoded.png`.

### I-4: artifacts with creation bytecode only

**What changed:**
- **Accepted format:** an artifact with `abi` and creation `bytecode` but no `deployedBytecode` (the ME SDK's format). Top-level `evmVersion` and `compilerVersion` are read too.
- **How the runtime code is derived:** ReleaseGuard runs the constructor with the arguments you pass. It uses a local, non-forked, loopback Anvil (chain 400, london, impersonated deployer, no key) and reads back `eth_getCode`.
- **Where the arguments come from:** CLI `--candidate-args` / `--baseline-args` (a JSON array, inline or as a file); API `candidateConstructorArgs` / `baselineConstructorArgs`.
- **What the report records:** `subject.candidate.creationCodeHash`, plus a warning that names the constructor signature and arguments and says the code "was not read from a deployment".
- **No guessing:** if the constructor has inputs and no arguments are given, the guard stops with an error that names the constructor signature and the three ways forward. A constructor without inputs needs no arguments.

**Re-check (CLI, offline, no network):**
- **Without arguments:** the guard stops with exit 1 and `INVALID_ARTIFACT: Artifact has creation bytecode but no deployedBytecode. ReleaseGuard can derive the runtime code by running the constructor (string name_, string symbol_, uint8 decimals_, uint256 initialSupply) on local Anvil: …`. Evidence: `fixes/guard-sdk-no-args.txt`.
- **With arguments:** baseline `["Demo Token","DEMO",18,"1000000000000000000000000"]`, candidate `["Other","OTH",6,"5"]` → **PASS**, exit 0.
  - Both runtime codes derive to code hash `0xb3a3…f385` (2,448 B). The token keeps name, symbol and supply in storage, so they do not change the runtime code.
  - `creationCodeHash` `0x8b39…289c`; two derivation warnings.
  - Evidence: `fixes/guard-sdk-with-args.txt`, `fixes/sdk-erc20-derived.rguard.json.gz`.
- **Tier:** this run used `--no-replay --allow-no-replay`, so it is static analysis of derived code (tier D). It is not a deployment check.

**Proof the derivation is exact:** the real-Anvil test strips VaultV2Fixed's `deployedBytecode`, derives it again from the creation code, and requires a byte-for-byte match with the compiler's output and the known code hash.

### Checks after the fixes

| Check | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 266 passed / 8 skipped (was 245 / 8) |
| New tests | standard-signature decoding (8); creation-only artifacts (8); real-Anvil runtime derivation (1); API `POST /v1/tx/:hash/inspect` (supplied ABI wins, not stored, invalid ABI → 400 `ABI_INVALID`); CLI `--candidate-args`; inspect with standard fallback and creation |
| `pnpm contracts:check` | exit 0 |
| `pnpm build` | exit 0 |
| `scripts/ui-check.mjs` (screenshots off, so committed shots are untouched) | 117 route/width/theme checks, 5 interaction checks, 0 failures (`fixes/ui-check-after-fixes.txt`) |
| Fix captures | 0 console errors |

