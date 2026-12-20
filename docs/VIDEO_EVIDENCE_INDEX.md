# Video evidence index: external ME contracts

Date: 2026-12-20. This index maps every screenshot and evidence file from the external-contract test to the contract and transaction it shows, and gives three scenarios worth recording.

- **Results:** [EXTERNAL_CONTRACT_TEST_REPORT.md](EXTERNAL_CONTRACT_TEST_REPORT.md).
- **Contract sources:** [ECOSYSTEM_CONTRACT_CATALOG.md](ECOSYSTEM_CONTRACT_CATALOG.md).
- **File location:** all paths below are relative to `artifacts/external-contract-tests/`.

**Rules for using this material:**
- **Real captures only:** every screenshot is a real capture of the local CHAINREPLAY build (`a524ddb`) reading live ME testnet data. Captures were taken 2026-12-20 11:02–11:22 UTC by `tools/capture-flow.mjs` (headless Edge, full page).
- **No demo fixtures:** the "Recorded fixtures only" toggle visible on the pages was off in every capture.
- **Text copies:** each screenshot has a text copy of the page in `page-text/` with the same name, holding the URL and capture time.
- **On camera:**
  - say which group a contract belongs to (HARBOR, self-described BEACON, unattributed);
  - do not suggest the builders took part or endorse CHAINREPLAY;
  - say "replay" or "re-execution", never "historical trace", for tier C results.

## 1. Screenshot map

| File (`screens/…png`) | Group | Contract / tx | Shows | Result |
|---|---|---|---|---|
| `s1-1-inspect` | Succession (BEACON, self-described) | tx `0x491a46850450f7f0d7c03f0a1c1356b85d714e620fe5d48ab330b721ec27038c` → DEMO-C `0x7936…29aa` | tier A overview | success, 77,958 gas, Cosmos hash |
| `s1-2-calltree` | same | same | tier B trace | CALL token → STATICCALL IdentityRegistry `0xd223…e2cf` |
| `s1-3-replay` | same | same | fork replay | DIVERGENT 77,958 → 73,158 (−4,800, gas only) |
| `s1-4-capsule-created` | same | capsule `sha256:062aa03d…10562` | capsule created and signed | VALID |
| `s1-5-capsule-offline-replay` | same | same | offline replay, no network | DIVERGENT 73,158 (same as fork), 431 ms |
| `s2-1-inspect` / `-2-calltree` / `-3-replay` | Ajo Circle (HARBOR) | tx `0xfee05b65bbbeb2edf294b1a4b2e0ce85e36fd3c4374f10c6ea4de943fe4c7009` | `contribute` 0.01 MEC | DIVERGENT −19,900 |
| `s3-1…3` | Ajo Circle (HARBOR) | tx `0xc7bd49ba33c3eacdeb307935ee7d1f9564a9fa6260c2c21f5ebd1652278b8dd4` | `payoutRound`, value CALL 0.03 MEC | DIVERGENT −16,427 |
| `s4-1…3` | Meta Pay (HARBOR) | tx `0xffcbd769df7510d2be6a8cadac83ed2957863591fa641425fca089524da9f9b2` → WMEC | `deposit()` 0.5 MEC | **MATCH** 68,951 |
| `s4-4-capsule-created` / `s4-5-capsule-offline-replay` | Meta Pay | capsule `sha256:32a6a29b…70291` | capsule, offline replay | VALID, **MATCH** 68,951, 417 ms |
| `s5-1…3` | Meta Pay (HARBOR) | tx `0xc03d68c04137e3219850a6a0c9619207107da14ffa7684ae80afb82fcd9cc493` | router creation | **MATCH** 714,213 (`s5-1` shows issue I-2) |
| `s6-1…3` | OriginProof (HARBOR) | tx `0xe162495961fc364b1f2ac00348cb3738201b5b6d38e26376c6b8cacd04f07706` | OriginProof creation | **MATCH** 2,866,099 (`s6-1` shows issue I-2) |
| `s7-1…3` | independent | tx `0x3fcec33a0de0da7820b72811abb3b9edacdd425a229240a81684508a5d588fb2` → `0x2fec…c482` | 14-frame trace | DIVERGENT −53,083 (refund cap) |
| `s8-1…3` | independent | tx `0x53acf6c2d0cbb6c22f499180d3aa94b39852dd4cae10efc5050ff32c468761e1` → `0xad1d…e01e` | factory CALL → CREATE token | DIVERGENT −2,800 |
| `s9-1-inspect` / `-2-calltree` / `-3-replay` | Succession (BEACON, self-described) | tx `0x779c76f2bcf2b18e6111acf3f26002a5de02010f326ca7cc69ba45195673dfa4` → EstateVault `0x37ca…e4` | 5-frame trace across vault, module r5b, IdentityRegistry | **MATCH** 269,340 |
| `s9-4-capsule-created` / `s9-5-capsule-offline-replay` | same | capsule `sha256:76bbb376…50c93` | capsule (5 accounts / 14 slots), offline replay | VALID, **MATCH** 269,340, 470 ms |
| `v1-import-valid` | same | exported capsule re-imported | import & verify | VALID, Ed25519 signature valid |
| `v2-import-tampered` | same | one character changed (gasUsed 269340 → 269341) | import & verify | rejected: hash does not match (API 422 `HASH_MISMATCH`) |
| `v3-import-ratio-bomb` | test file (not a contract) | 30 MB of zeros, gzip 30.6 KB | import & verify | rejected: decompression-bomb guard (API 413 `SIZE_LIMIT`) |
| `c1-1…3` | **internal control** (ours, not external) | tx `0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f` | our VaultV2Fixed | **MATCH** 70,379 |
| `n1-me-network-identity` | network | chain 400 | ME Network page | Operational |
| `s1-failure`, `s4-failure`, `s9-failure` | — | — | **failed capture attempts**, not results: the first capsule-flow run waited for the offline-replay label in the wrong letter case (the page renders it in capitals) and timed out after the capsule was created (`capture-run-capsules.txt`) | superseded by `s*-4`/`s*-5` from `capture-run-capsules2.txt` |

**Other evidence used on screen:**

| Evidence | File |
|---|---|
| CLI decode with the builders' ABIs | `cli/inspect-s1-forcedTransfer-with-abi.txt`, `cli/inspect-s2-ajo-contribute-with-abi.txt`, `cli/inspect-s4-metapay-wmec-with-abi.txt` |
| CLI capsule verify, valid and tampered | `cli/capsule-verify-valid-and-tampered.txt` |
| Bytecode provenance (source → chain) | `releaseguard/bytecode-provenance.json` |
| ReleaseGuard r5 → r5b | `releaseguard/guard-succession-r5-to-r5b.txt`, report `releaseguard/succession-r5-to-r5b.rguard.json.gz` |
| SDK artifact format failure | `releaseguard/guard-sdk-erc20-compat.txt` |
| Internal ReleaseGuard controls | `releaseguard/internal-control-VaultV1-to-VaultV2Broken.txt`, `…-VaultV2Fixed.txt` |
| Read-only RPC records | `rpc-verification-1.json` … `rpc-verification-5.json` |
| Replay JSON | `api/<id>-replay.json`, `replay-summary.json` |
| Capsule files | `capsules/*.rcap.json.gz`, `capsules/api-verify-recheck.txt` |

## 2. The three strongest scenarios

Commands are for Windows Command Prompt, from the repo root, after `pnpm build` and `pnpm start`. `pnpm start` serves on `http://127.0.0.1:8787/`; the captures used port 8797.

### A. A third-party security-token transfer, traced across contracts

**Contract and source:**
- Succession Registrar (https://github.com/zuemen/succession-registrar; self-described BEACON entry).
- Tx: ERC-3643 `forcedTransfer` `0x491a46850450f7f0d7c03f0a1c1356b85d714e620fe5d48ab330b721ec27038c` on DEMO-C `0x793680f434797ae150f5aaa88072d80bc60129aa`.

**Why it is strong:**
- This is code we did not write.
- The node trace shows the token checking a separate identity contract (`0xd223cb128ab284aa66ffc308d23aa98e425ae2cf`), as the builder's README describes.
- The builder's ABI decodes the exact 9,000-share transfer the README describes.
- The replay is honest: DIVERGENT on gas only, with status and logs equal.

**Steps:**
1. Open `http://127.0.0.1:8787/inspect/0x491a46850450f7f0d7c03f0a1c1356b85d714e620fe5d48ab330b721ec27038c`. The Overview shows tier A LIVE, success, 77,958 gas and the Cosmos hash.
2. Open the Call tree tab: tier B, CALL → STATICCALL `0xd223…`.
3. In the terminal:
   ```cmd
   node apps\cli\dist\index.js inspect 0x491a46850450f7f0d7c03f0a1c1356b85d714e620fe5d48ab330b721ec27038c --abi artifacts\external-contract-tests\abis\Succession-SecurityToken-r5b.abi.json --abi-address 0x793680f434797ae150f5aaa88072d80bc60129aa
   ```
   It shows `forcedTransfer(from, to, amount 9000)`.
4. Click "Replay on local fork". The result is DIVERGENT 77,958 vs 73,158, status and logs equal.
5. **Say on camera:** the 4,800 difference equals one storage refund. Our hypothesis is that ME reports gas before refunds; it is not confirmed (issue I-6).

**Evidence:** `screens/s1-1-inspect.png`, `s1-2-calltree.png`, `s1-3-replay.png`, `cli/inspect-s1-forcedTransfer-with-abi.txt`.

### B. Estate vault: fork MATCH, portable capsule, offline MATCH, tamper rejected

**Contract and source:**
- Succession Registrar EstateVault `0x37cac322c2b83e0fc242413e9b54319420294ae4`.
- Tx `setupPlan` `0x779c76f2bcf2b18e6111acf3f26002a5de02010f326ca7cc69ba45195673dfa4`.

**Why it is strong:**
- The largest stateful third-party transaction: 5 accounts and 14 storage slots across vault, module and identity registry.
- It matches exactly on a fork and again with no network at all.
- Changing a single character in the file breaks verification.

**Steps:**
1. Open `/inspect/0x779c76f2bcf2b18e6111acf3f26002a5de02010f326ca7cc69ba45195673dfa4`, then the Call tree tab, which shows 5 frames.
2. Replay on local fork: **MATCH** 269,340.
3. Create capsule, which shows VALID. Then Replay offline: "OFFLINE REPLAY · NO NETWORK", **MATCH** 269,340.
4. On the ReplayCapsules page, Import & verify `artifacts\external-contract-tests\capsules\succession-estatevault-setupPlan.rcap.json.gz`. It shows VALID.
5. Import `artifacts\external-contract-tests\capsules\TAMPERED-succession-estatevault-setupPlan.rcap.json.gz`. It is rejected: "the recomputed SHA-256 does not match".
6. Same check from the terminal:
   ```cmd
   node apps\cli\dist\index.js capsule verify artifacts\external-contract-tests\capsules\TAMPERED-succession-estatevault-setupPlan.rcap.json.gz
   ```
   It prints `capsule verification failed (HASH_MISMATCH)` and exits 1; the untouched file prints `verdict: VALID` and exits 0 (run 2026-12-20, `cli/capsule-verify-valid-and-tampered.txt`).

**Evidence:** `screens/s9-1-inspect.png`, `s9-2-calltree.png`, `s9-3-replay.png`, `s9-4-capsule-created.png`, `s9-5-capsule-offline-replay.png`, `v1-import-valid.png`, `v2-import-tampered.png`.

**Alternative:** the same flow on a HARBOR project, using Meta Pay WMEC `deposit()` `0xffcbd769df7510d2be6a8cadac83ed2957863591fa641425fca089524da9f9b2`. It gives fork MATCH, offline MATCH and a CLI decode (`s4-*` screenshots and `cli/inspect-s4-metapay-wmec-with-abi.txt`).

### C. A real third-party upgrade, checked by ReleaseGuard

**Contract and source:**
- Succession Registrar SuccessionModule r5 `0x2c76341dc1c347605226ef7a5d4c4c7f7d8ce694` → r5b `0x56b08e67346ccd4383a6e5cd89ed7e57ee34a47b`.
- Git tags `testnet-r5` (`2afdfab`) and `testnet-r5b` (`4f4f6d1`).

**Why it is strong:**
- The compiled r5 source reproduces the deployed bytecode byte for byte, so the comparison is about the deployed code.
- ReleaseGuard then finds the r5b interface change, which matches the builder's own changelog.

**Steps:**
1. Show `releaseguard\bytecode-provenance.json`. r5 has `exactMatchAfterImmutables: true`; r5b has `matchIgnoringMetadata: true`.
2. Run:
   ```cmd
   node apps\cli\dist\index.js guard --baseline artifacts\external-contract-tests\releaseguard\SuccessionModule-testnet-r5.artifact.json --candidate artifacts\external-contract-tests\releaseguard\SuccessionModule-testnet-r5b.artifact.json --no-replay --allow-no-replay
   ```
   The result is **FAIL**, exit 2:
   - me-compatibility PASS;
   - abi-diff FAIL: the `getCase` return type changed;
   - `requestCancel`, `CancelRequested` and `CancelNotRequested` were added.
3. **Say on camera:**
   - FAIL is a compatibility policy verdict for existing callers, not a bug in their contract.
   - Behavioural replay was skipped because our scenario set is vault-only (I-7).
   - The CLI line `differential-replay: PASS [D]` means skipped (I-5).

**Evidence:** `releaseguard/bytecode-provenance.json`, `releaseguard/guard-succession-r5-to-r5b.txt`, `releaseguard/succession-r5-to-r5b.rguard.json.gz`. There is no web screenshot because the web ReleaseGuard page cannot load external artifacts (I-3).

## 3. Do not show as external evidence

- **`c1-*`:** our own VaultV2Fixed. Label it "internal control" if it is shown.
- **The SDK `ERC20Token` artifact:** never deployed. It is only a format test.
- **Built-in demo fixtures** (the "Example: revert / success" buttons) and anything under `artifacts/final-ui/`.
- **`s*-failure.png`:** failed capture attempts.
