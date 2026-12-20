# CHAINREPLAY — Final audit scorecard (HARBOR 2026)

Audit date 2026-12-20, commit `d49ff22`. Weights from the official HARBOR page. Scores are this auditor's evidence-based estimate of the **current** state. They are not a prediction of judging outcomes. Evidence: [`FINAL_AUDIT_REPORT.md`](FINAL_AUDIT_REPORT.md).

| Criterion | Weight | Current estimate (0–10) | Weighted (of 100) | After WS1–WS4 (estimate) |
|---|---|---|---|---|
| Technical implementation | 30 | 8 | 24 | 8.5 |
| ME application | 25 | 5.5 | 13.75 | 7 |
| Product value | 20 | 6.5 | 13 | 7 |
| Innovation | 15 | 7.5 | 11.25 | 7.5 |
| User experience | 10 | 5 | 5 | 6.5–7 |
| **Total** | 100 | — | **≈ 67** | **≈ 74–75** |

These numbers are auditor judgement, not measurements. Today a judge cannot run the project without a README, and cannot see it without a video. Until WS1 and WS4 land, the real experienced score is lower than the table.

---

## 1. Technical implementation (30)

- **What judges can experience:** a local app plus CLI that inspects live ME transactions, fetches node traces, replays on Anvil with exact-gas comparison, builds and verifies signed capsules, replays them offline, and gates a release with differential replay.
- **Evidence:**
  - 245/253 tests pass (8 opt-in skips); 32/32 Foundry tests pass; typecheck and builds clean; `pnpm audit` clean;
  - live MATCH at 70,379 gas; tamper and gzip-bomb rejection; FAIL/PASS verdicts with exit codes 2/0;
  - strict zod validation, loopback-only Anvil, CSP.
- **Incomplete:**
  - no root README, so fresh-clone run-ability is unproven;
  - no lint;
  - replay match rate measured on only 2 MATCH transactions (Task 11's 20+ target not run);
  - layout bug and CSP console error;
  - `scripts/screenshots.mjs` depends on another project's `node_modules`.
- **Would materially improve:** a README verified by a fresh clone; a 20-tx match-rate table, even partial, with honest DIVERGENT counts.

## 2. ME application (25)

- **What judges can experience:**
  - live `eth_*` reads and Hub REST correlation (Cosmos hash ↔ Ethereum hash);
  - Ethermint `TraceTx` through CometBFT `abci_query`, a genuinely ME-specific capability with a hand-ported protobuf encoder;
  - ME-specific traps handled: PUSH0 rejection, Ethermint failed-tx gas accounting, ignored state overrides, legacy receipt bug;
  - 3 deployed contracts with byte-exact verification.
- **Evidence:** `RUN_RECORDS.md` (3 deploys, 4 vault txs including 1 revert), re-verified read-only today.
- **Incomplete:**
  - **`CapsuleRegistry` and `ReleaseAttestor` have never been called** (deployer nonce 7);
  - the official JS SDK is not integrated;
  - tier B relies on a raw-IP HTTP endpoint;
  - `VaultV1`/`VaultV2Broken` not on ME, so the headline FAIL/PASS demo is local-only (tier D, honestly labelled).
- **Would materially improve:**
  - one owner-signed `anchor` of a real capsule hash and one `attest` of a real ReleaseGuard report on chain 400;
  - both shown in the UI with `isAnchored`/`isAttested` = true and explorer links;
  - recording both in `RUN_RECORDS.md`.

## 3. Product value (20)

- **What judges can experience:** a coherent debugging loop for ME EVM developers: why did my tx fail → reproduce it → share a verifiable package → gate the fix.
- **Evidence:** working end-to-end flows on real ME transactions.
- **Incomplete:**
  - no plain-language failure explanation;
  - ReleaseGuard's behavioural corpus is hand-written for the vault fixtures, so arbitrary user contracts get only static checks unless capsules exist;
  - local-only (no hosted demo).
- **Would materially improve:** a failure-summary banner on Inspect; demo narration that shows a developer's real workflow; a clear "use it on your contract" section in the README.

## 4. Innovation (15)

- **Differentiation that is real:**
  - evidence tiers A/B/C/D enforced in the data model and the UI;
  - offline replay seeded from the ME node's own `prestateTracer` (proven);
  - content-addressed, JCS-canonical, signed ReplayCapsules with an on-chain anchor contract;
  - ReleaseGuard combining ME opcode compatibility, ABI diff and differential replay into a signed, attestable verdict.
- **Weakness:** the anchoring and attestation layer, the part that ties innovation to ME, has never been exercised on-chain.

## 5. User experience (10)

- **What judges can experience:**
  - a clean, consistent dark console;
  - honest LIVE/RECORDED and tier badges;
  - a strong ReleaseGuard corpus view and a Replay Studio side-by-side view.
- **Problems:**
  - Console collapse at 1024–1280 px;
  - revert reason hidden in a tab;
  - jargon ("Task 06 spike"), raw numbers, leftover test rows;
  - plain landing page;
  - duplicate desktop hamburger;
  - CSP console error;
  - Replay overflow at 320 px.
- **Verdict:** IMPROVE (targeted), not REBUILD.

---

## Claims to remove or qualify

| Claim / wording | Where | Action |
|---|---|---|
| "Task 06 spike", "Task 06 verdict: PROVEN" | `Landing.tsx:146`, `Dashboard.tsx:295` | Replace with "Offline replay verified on 2 ME transactions" |
| "signed by CHAINREPLAY" | Capsule and ReleaseGuard UI/CLI | Qualify: "signed by this instance's key (`ed25519:…`)" |
| Anchor `author` = capsule author | Any copy implying authorship | State "first anchoring account" |
| "0 horizontal overflow" 320–1440 | `docs/TASK10_WEB_API.md`, progress log | Qualify after the fixes, or correct |
| Any statement that capsules or verdicts are "anchored on ME" | PDF/video | Only if WS3 transactions actually exist |
| "Replay" of reverted txs as a match | — | Keep the current honest DIVERGENT wording |
| Supporting modules from the brief that do not exist: gas profiler, Contract Playground, Simulation Engine as a separate module, Error Intelligence | PDF/video | Do not claim. They were dropped in the approved §6 scope |
