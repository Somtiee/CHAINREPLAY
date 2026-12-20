# CHAINREPLAY final test results

**Run date:** 2026-12-20, between 14:00 and 14:35 UTC.
**Machine:** Windows 11, Node 25.3.0, pnpm 10.30.1, Foundry 1.7.1 (`forge`, `anvil`).
**Code tested:** commit `7a5b8fe`. The release commit after it changes documentation and evidence files only.

Raw logs are in `artifacts/final-release/`. Every number below comes from a command that was run. Skipped tests are counted as skipped, never as passed.

## 1. Regression against the previous baseline

The previous baseline was 245 passed and 8 skipped (Vitest), plus 32 Foundry tests.

| Check | Command | Result | Baseline |
|---|---|---|---|
| Offline install | `pnpm install --frozen-lockfile --offline` | exit 0, lockfile up to date | — |
| TypeScript | `pnpm typecheck` | exit 0 (core, api, cli, web) | exit 0 |
| Vitest (all suites) | `pnpm test` | **267 passed, 8 skipped, 0 failed** (275) | 245 / 8 / 0 |
| Contract formatting | `forge fmt --check` (in `pnpm contracts:check`) | pass | pass |
| Foundry build | `forge build` | pass, solc 0.8.24, `evm_version = "paris"` | pass |
| Foundry tests | `forge test -vvv` | **32 passed, 0 failed, 0 skipped** (6 suites) | 32 |
| PUSH0 / Paris check | `node scripts\verify-no-push0.mjs` | no executable `PUSH0` in 22 bytecode streams; decoder self-test 7/7 | same |
| Production builds | `pnpm build` | exit 0: contracts, signing key, CLI bundle, API bundle, web (Vite) | exit 0 |
| Browser tests | `node scripts\ui-check.mjs` with `UI_CHECK_LIVE=1` | **117 route/width/theme checks, 13 interaction checks, 0 failures**, 0 console or CSP errors | 117 / 13 |
| Dependency audit | `pnpm audit --prod` and `pnpm audit` | no known vulnerabilities | clean |

**Regressions found:** none.

**Why there are 22 more Vitest tests (245 → 267):**

| Area | New tests |
|---|---|
| Standard-signature decoding (I-1) | 8 |
| Creation-only artifacts (I-4) | 8 |
| Real-Anvil runtime derivation (I-4) | 1 |
| Inspect: standard fallback and contract creation (I-1, I-2) | 2 |
| API `POST /v1/tx/:hash/inspect` | 1 |
| CLI `--candidate-args` | 1 |
| Stored-capsule gzip bomb cap (security fix this run) | 1 |

### Vitest by area (267 passed, 8 skipped)

| Area | Files | Passed | Skipped |
|---|---|---|---|
| API | `apps/api/src/api.test.ts` | 15 | 0 |
| CLI | `apps/cli/src/cli.test.ts` | 24 | 0 |
| Capsule integrity (JCS, hash, signature, limits, storage) | `capsule/*.test.ts` | 44 | 0 |
| Decoder | `decoder/*.test.ts` | 21 | 0 |
| ME adapter (RPC, Hub, TraceTx, cache, validation, inspect) | `me-adapter/*.test.ts` | 70 | 1 |
| Replay (fork, offline seed, capsule replay) | `replay/*.test.ts` | 47 | 6 |
| ReleaseGuard (static, creation, Anvil) | `releaseguard/*.test.ts` | 45 | 1 |
| Core index | `index.test.ts` | 1 | 0 |

**The 8 skipped tests and why:**
- **Opt-in live-network tests (7):**
  - 1 live TraceTx (`CHAINREPLAY_LIVE=1`);
  - 2 live fork replays (`CHAINREPLAY_RUN_FORK_TESTS=1`);
  - 4 live offline-replay spikes (`CHAINREPLAY_RUN_SPIKE_TESTS=1`).
  - They are off by default so tests do not load the rate-limited ME RPC. Sections 2 and 3 exercise the same paths live.
- **Anvil-missing branch (1):** it runs only when Anvil is *not* installed. Here Anvil is installed, so the real-Anvil ReleaseGuard suite ran instead (6 passed).

## 2. Fresh clone (README procedure, Windows Command Prompt)

**Setup:** commit `7a5b8fe` was cloned into an empty scratch folder and the README §7 steps were run in `cmd.exe`.

| Step | Result |
|---|---|
| `git clone`, `pnpm install --frozen-lockfile` | exit 0 |
| `pnpm build` | exit 0. It created `contracts\out` and `.secrets\capsule-ed25519.pem`, neither of which is in git |
| `pnpm typecheck` / `pnpm test` / `pnpm contracts:check` | exit 0 / 267 passed, 8 skipped / exit 0 |
| `pnpm start` (`API_PORT=8798`) | `/healthz` ok; web console served; recorded inspect gives tier A `withdraw(uint256)` → `ZeroAmount`; ReleaseGuard VaultV1 → VaultV2Broken FAIL |

**Result:** the app does not depend on build outputs that are missing from a clean clone.

## 3. End-to-end acceptance (2026-12-20, about 14:18–14:35 UTC)

**Setup:** local server on `127.0.0.1:8797`, built from the final code.

| # | Journey | State | Result | Evidence |
|---|---|---|---|---|
| 1 | Open CHAINREPLAY | LOCAL | **PASS.** every route renders at 320–1920 px in dark and light themes without horizontal overflow (117 checks) | `ui-check-live.txt` |
| 2 | Connect to ME | LIVE | **PASS.** `/v1/network/health`: chain 400, Hub `mechain_400-1` height 5,950,175, not catching up; TraceTx handler reachable | `e2e-acceptance-api.txt` |
| 2b | Connect a wallet | MOCK | **PARTIAL.** The wallet button was tested only against a mock EIP-1193 provider: connect, wrong network, switch to 400, disconnect. It was not tried with a real Rabby in the app. The two recorded on-chain txs were signed in Rabby through Foundry's browser wallet | `ui-check-live.txt` |
| 3 | Inspect a real ME tx | LIVE | **PASS.** `0x6460…2f34`: tier A, status reverted, block 5,879,289, `withdraw(uint256)`, revert `ZeroAmount` (approximate, parent-block `eth_call`) | `e2e-acceptance-api.txt` |
| 4 | Execution diagnostics | LIVE | **PASS.** Call tree for `0x57a8…9b2f`: tier B from the node's `TraceTx` (`http://118.175.0.249:26657`), no fallback | `e2e-acceptance-api.txt` |
| 5 | Reproduce locally | LOCAL (forked from LIVE) | **PASS.** Fork replay `0x4293…6e30` → MATCH in 6.7 s; web Replay Studio MATCH (`0x57a8…9b2f`) and DIVERGENT (`0x6460…2f34`, gas only) | `e2e-acceptance-api.txt`, `ui-check-live.txt` |
| 6 | Create and export a capsule | LIVE capture | **PASS.** Capsule of `0x57a8…9b2f`: `sha256:c8a4…dbab`, signed, 7,802 B, downloaded as `.rcap.json.gz` | `e2e-acceptance-api.txt` |
| 7 | Verify the original | LOCAL | **PASS.** API: hash valid, Ed25519 signature valid. CLI `capsule verify`: exit 0. Offline replay from the capsule → MATCH, tier C | `e2e-acceptance-api.txt` |
| 8 | Reject a tampered capsule | LOCAL | **PASS.** One byte flipped in the gzip stream → 400 `INVALID_CONTAINER`. One character changed in the content and re-gzipped → CLI `HASH_MISMATCH`, exit 1 | `e2e-acceptance-api.txt` |
| 9–10 | ReleaseGuard FAIL and PASS | LOCAL (tier D) | **PASS.** VaultV1 → VaultV2Broken **FAIL** (CLI exit 2, API verdict FAIL); VaultV1 → VaultV2Fixed **PASS** (exit 0); web page shows both at 1440 and 320 px | `ui-check-live.txt` |
| 11 | ME registry and attestation | LIVE (read-only) | **PASS.** `isAnchored(0xa8ea…a46b)` = true on `CapsuleRegistry`; `isAttested(0x913f…5724)` = true on `ReleaseAttestor` (block 5,950,178). Both txs re-read: status `0x1`, blocks 5,946,563 and 5,946,592 | `e2e-acceptance-api.txt`, §4 |

**State labels:**
- **LIVE:** read from the ME testnet during this run.
- **LOCAL:** computed on this machine (Anvil, hashing).
- **DEMO:** the bundled vault fixtures. VaultV1 and VaultV2Broken exist only locally.
- **MOCK:** test double.

The web app labels recorded fixtures **RECORDED** and shows an evidence tier on every panel.

**Side effect:** the capsule made in journey 6 was moved out of `data/capsules/` into `data/_archive-2026-12-20/capsules-final-qa/` (gitignored).

## 4. On-chain facts re-checked (read-only, 2026-12-20 14:32 UTC)

| Item | Check | Result |
|---|---|---|
| `eth_chainId` | ME EVM RPC | 400 |
| `CapsuleRegistry` `0x9085f251f2818af189d99F00891563B43aBaa388` | `eth_getCode` vs `contracts/out` | identical, 879 B |
| `ReleaseAttestor` `0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa` | same | identical, 1,132 B |
| `VaultV2Fixed` `0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc` | same | identical, 794 B; keccak `0xf2cf10e8…` = attested `codeHash` |
| Anchor tx `0x30fe2dc2b6b82daa04db315c9f837427bfa121388391b2737b1457bcda0cb0e8` | receipt | status `0x1`, block 5,946,563, gasUsed 93,817 |
| Attest tx `0x870ca7b8566002a56af889a21d3bb41c7fa35e9ef135f40f423ca14441a76373` | receipt | status `0x1`, block 5,946,592, gasUsed 161,581 |
| Explorer links (3 addresses, the anchor and attest txs, and the vault revert tx) | HTTP GET | all 200. The explorer is a single-page app, so this shows the route resolves, not that the page rendered its content |

**Live request volume this run:** a few dozen read-only ME RPC requests (ui-check counted 33 live reads; about 20 more for the API journeys and re-checks), plus the state Anvil fetched for two fork replays. No HTTP 403 was seen.
