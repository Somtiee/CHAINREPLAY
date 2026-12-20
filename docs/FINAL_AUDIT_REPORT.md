# CHAINREPLAY — Final pre-submission audit report

**Audit date:** 2026-12-20 (about 07:30–09:00 UTC). **Deadline:** 2026-12-21 15:59 UTC.
**Audited commit:** `d49ff22` on `main`. The working tree was clean before the audit and source files are unchanged.
**Mode:** audit only. Nothing was deployed, signed, broadcast, installed, upgraded, pushed or committed.
Companion files: [`FINAL_AUDIT_SCORECARD.md`](FINAL_AUDIT_SCORECARD.md), [`FINAL_REMEDIATION_PLAN.md`](FINAL_REMEDIATION_PLAN.md).
Screenshots and measurements: `artifacts/final-audit/ui/` (24 PNGs plus `measurements.json`).

> **Audit side effects (disclosed).** Running the app and checks wrote only to gitignored paths:
> `apps/*/dist`, `contracts/out`, `contracts/cache`, and runtime files under `data/`. Those runtime files are 1 new
> capsule ("audit capsule", `sha256:21f00632…9385`), about 3 new ReleaseGuard reports, and trace/replay cache entries.
> Audit helper scripts live outside the repo in the session scratchpad.

---

## 1. Executive summary

**Status: PARTIALLY READY.**

The engine is real and works. The submission package is not ready.

- **What works.** In this audit's own runs I watched these work, live:
  - live tier-A inspection of ME testnet transactions;
  - live tier-B node traces (Ethermint `TraceTx`);
  - live Anvil fork replay, with MATCH at exact gas 70,379;
  - ReplayCapsule create → download → verify → offline replay (MATCH, no fork URL);
  - rejection of tampered and gzip-bomb capsules;
  - ReleaseGuard FAIL/PASS verdicts with signed reports;
  - the CLI, with correct exit codes.

  All 245 TypeScript tests and all 32 Foundry tests pass. All three deployed contracts match their compiled bytecode byte for byte, and none contains PUSH0.
- **What is missing for submission.**
  - The ME story stops halfway. `CapsuleRegistry` and `ReleaseAttestor` are deployed but **have never been called**. The deployer nonce is still 7, so the "VERIFY" and "RELEASE" steps of the demo story have no on-chain record.
  - There is **no root README**, **no GitHub remote or push**, **no final tag**, **no project PDF** and **no demo video**.
  - Task 11 (security pass, README, 20+ tx match rate) and Task 12 (freeze, push, PDF, video, upload) were never started.
- **UI verdict: IMPROVE, not REBUILD.** The UI is functional and wired to the real backend; every screen calls the real API. But it reads like an engineer's internal console, not a polished product. It has one serious layout bug (the Console collapses at 1024–1280 px), a CSP console error on every page, internal jargon ("Task 06 spike") in user-facing copy, and no plain-language "why did this fail" summary.
- **Framer.** No Framer template, component or asset was used anywhere. Framer appears only as a reference URL in a prompt.

---

## 2. Actual project state

| Area | Implementation found | Evidence |
|---|---|---|
| Monorepo | pnpm 10.30.1 workspace, strict TS 5.9.3, Node 25.3.0 locally (`engines >=22`) | `package.json`, `tsconfig.base.json` |
| Core | `packages/core` with `me-adapter`, `decoder`, `replay`, `capsule`, `releaseguard` (matches approved §6 scope) | `packages/core/src/**` |
| API | Fastify 5.12.10 + zod 4.6.7; 20 routes under `/v1`; serves the built SPA; binds `127.0.0.1:8787` | `apps/api/src/routes.ts`, `server.ts` |
| Web | React 19.3.1 + Vite 8.4.4; Tailwind 4 only as a plugin; hand-written CSS tokens (1,517 lines); no UI kit; custom history router | `apps/web/src/**` |
| CLI | `chainreplay` bundled with rolldown: `inspect`, `replay`, `capsule create/verify/replay`, `guard`, `network health` | `apps/cli/src/**` |
| Contracts | 5 contracts, Solidity 0.8.24, `evm_version = "paris"`, optimizer 200, no CBOR metadata | `contracts/foundry.toml` |
| Storage | Files under `data/`, named by SHA-256. No database | `apps/api/src/services.ts`, `capsule/storage.ts` |
| Replay | Anvil child process: loopback only, argv array, no shell, random port, timeout, taskkill cleanup | `packages/core/src/replay/anvil.ts` |
| Official ME SDK | **Not used in the product.** Only `scripts/network-audit/sdk-probe.mjs` | grep finds no SDK import in `packages/` or `apps/` |
| Deployment | Local only. No hosted demo. No git remote, no tags | `git remote -v` is empty; `git tag` is empty |
| Root README | **Missing** | `find` shows READMEs only in `apps/api`, `apps/cli`, `contracts`, `scripts/network-audit` |

Removed features (accounts, SIWE, workspaces, API keys, GitHub Actions, DB) are correctly absent.

---

## 3. Task-by-task completion matrix

The approved plan has 12 tasks (`CONTINUE_HERE.md` §7). Git history has 24 commits: 9 on Dec 16, 13 on Dec 17 and 3 on Dec 19 (by commit date). The last feature commit is Task 10 (`e434b4a`). After it come `7460585` (docs) and `d49ff22` (dev/start aliases).

| Task | Intended deliverable | Actual implementation | Evidence (re-verified in this audit unless noted) | Status |
|---|---|---|---|---|
| 01 | git init, pnpm workspace, strict TS | Done | `afb7f79`, `f9834b3`. `pnpm install --frozen-lockfile --offline` exit 0, `pnpm typecheck` exit 0 | **COMPLETE AND VERIFIED** |
| 02 | 5 contracts, tests, Paris, no PUSH0 | Done | `832af81`. `node scripts/contracts-check.mjs` exit 0: fmt ok, build ok, **32/32 tests**, no PUSH0 in **22 streams**, decoder self-test **7/7** | **COMPLETE AND VERIFIED** |
| 03 | Owner deploys, good + failing vault txs | 3 of 5 contracts deployed. 4 vault txs, 1 reverted. VaultV1/V2Broken not authorized | Read-only RPC today: all 7 receipts match `RUN_RECORDS.md`. Live code equals artifacts (879/1,132/794 bytes, identical SHA-256). Deployer nonce **7**: no anchor or attest tx ever sent | **COMPLETE AND VERIFIED** (with the documented vault-fixture limitation) |
| 04 | me-adapter, TraceTx port, cache, throttle | Done | Tests pass. Live `GET /v1/tx/0x6460…/trace` returned **tier B LIVE** from `118.175.0.249:26657`, `output 0x1f2a2005` | **COMPLETE AND VERIFIED** |
| 05 | Fork replay + receipt comparison | Done | Live `POST /v1/replays 0x57a8…` → **MATCH** (gas 70,379, 7.2 s). Live `0x6460…` → **DIVERGENT** (21,455 vs 1,000,000, `ethermint-failed-tx-gas-accounting`) | **COMPLETE AND VERIFIED** |
| 06 | Offline replay from prestate | Done | Offline capsule replay today: **MATCH** gas 70,379, `mode offline-capsule`, `prestate-nonce-adjusted` recorded | **COMPLETE AND VERIFIED** (proven on 2 MATCH txs only) |
| 07 | Capsule schema, JCS, SHA-256, Ed25519, limits | Done | Create/download/verify valid. One-character tamper → `HASH_MISMATCH`. 150 MB gzip bomb (153 KB compressed) → `SIZE_LIMIT`. Non-gzip → `INVALID_CONTAINER` | **COMPLETE AND VERIFIED** |
| 08 | ReleaseGuard verdicts, signed report | Done | API: V1→V2Broken **FAIL** (code 2), V1→V2Fixed **PASS** (code 0), both Ed25519-signed | **COMPLETE AND VERIFIED** |
| 09 | CLI in Windows cmd | Done | `guard` exits **2** on FAIL and **0** on PASS. `capsule verify` exits 0 on the valid file and 1 on the tampered one. `inspect --recorded` works. Run from Git Bash, not cmd.exe | **COMPLETE AND VERIFIED** (cmd.exe itself not re-run) |
| 10 | API + web UI, full demo in browser, anchor via Rabby | Done, wired to real API | App ran; all 7 routes render; flows work (§5). Rabby send **never exercised**. UI defects in §6 | **IMPLEMENTED, PARTIALLY VERIFIED** (wallet path unverified; layout bugs) |
| 11 | Security pass, root README, 20+ tx match rate, SDK | **Not started** | No README. No match-rate run. SDK unused. No security-pass doc | **NOT IMPLEMENTED** |
| 12 | Freeze, tag, push, video, PDF, upload | **Not started** | No remote, no tag, no PDF, no video in repo | **NOT IMPLEMENTED** (owner actions required) |

**About the "12 prompts" history.** The repository records 10 executed build tasks plus Phase 01 research and the prompt-pack generation. That accounts for the user's count of about 12. There is no evidence of a separate UI phase after Task 10. The "frontend/UI phase" *is* Task 10 (`e434b4a`, one commit). It **is** integrated with the backend: every page calls `/v1/*` through the typed client in `apps/web/src/api.ts`.

**Inconsistencies found**
- `CONTINUE_HERE.md` §0 says Task 11 is next. `EXECUTION_INDEX.md` agrees. Both are accurate.
- Task 10's report claims "0 horizontal overflow" at 320–1440. That was true for the pages and states it captured. This audit found overflow on Replay Studio at 320 px once a result is shown, and a severe column collapse at 1024–1280 px, a width band it never captured.
- `scripts/screenshots.mjs` loads `playwright-core` from an unrelated project (`D:/LOOPTERNITY/node_modules`). It is not reproducible from this repo.
- `pnpm dev` and `pnpm start` both point to `scripts/web-start.mjs`, which needs prebuilt `dist/`. On a fresh clone `pnpm dev` fails with "Run: pnpm api:build".

---

## 4. Build and test results (commands actually run)

All commands ran from `D:\CHAINREPLAY` in Git Bash with `CHAINREPLAY_OFFLINE=1` and Foundry on PATH. The full log is in the session scratchpad (`checks.log`).

| Command | Exit | Result |
|---|---|---|
| `pnpm install --frozen-lockfile --offline` | 0 | Lockfile consistent; nothing changed |
| `pnpm typecheck` | 0 | All 4 packages; 52 s |
| `pnpm test` | 0 | **Test Files 20 passed, 3 skipped (23). Tests 245 passed, 8 skipped (253).** 31 s |
| `pnpm cli:build` | 0 | `apps/cli/dist/index.js` |
| `pnpm api:build` | 0 | `apps/api/dist/server.js` |
| `pnpm web:build` | 0 | JS 328.18 kB (93.28 kB gzip), CSS 21.29 kB |
| `node scripts/contracts-check.mjs` | 0 | fmt ok; Solc 0.8.24 build ok; **32 passed, 0 failed** (including 2 fuzz tests × 256 runs and 2 differential tests); `verify-no-push0`: **22 streams, PASS**; decoder self-test **7/7** |
| `pnpm audit --prod` | 0 | "No known vulnerabilities found" |
| Lint | — | **NOT CONFIGURED.** No ESLint/Biome in the repo |
| `cast disassemble` cross-check | — | **NOT RE-RUN.** The opcode-aware script and the live-code hash equality were used instead |

The 8 skipped tests are opt-in live tests (`*.live.test.ts`, live trace) and one Anvil-unavailable branch. That is by design.

---

## 5. Running application results

Started with `API_PORT=8797 node scripts/web-start.mjs`. Port 8787 was already held by another local node process (PID 580) that this audit did not start or touch. Server output on that clash is a raw pino JSON line (`EADDRINUSE`).

Browser evidence came from two sources: the Claude built-in browser pane (interactive), and a headless Chromium (playwright-core 1.62.1) script for screenshots and measurements. API behaviour was also checked with curl against the same endpoints the UI calls.

| # | Module | Route / command | Action | Expected | Actual | Console / network errors | Result |
|---|---|---|---|---|---|---|---|
| 1 | Landing | `/` | Load | Product page | Renders; links to `/app` and `/inspect` | **CSP error** (inline theme script blocked) on every page | PASS (with defect) |
| 2 | Console | `/app` | Load | Status, lookup, contracts, history | Renders live health (chain 400, hub height, TraceTx reachable). **Cards collapse to one character per line at 1024 and 1200 px.** Lists show leftover "API demo recorded capsule" test entries | CSP error | **FAIL at 1024–1280 px**; PASS elsewhere |
| 3 | Network status | `/network`, `GET /v1/network/health` | Load | Live health | 200 in 2.6 s, chain 400, `mechain_400-1`, TraceTx reachable, endpoint stats | CSP error | PASS (LIVE) |
| 4 | Tx lookup | `/inspect/0x6460…2f34` | Inspect live | Tier A record | **LIVE** tier A: REVERTED, gasUsed 1,000,000, Cosmos hash correlated, evidence sources listed | CSP error | PASS (LIVE) |
| 5 | Tx details / decode | Decoded tab | Open | Calldata + revert | `withdraw(uint256) 0`, revert `ZeroAmount()` (approximate, labelled). **Only in a secondary tab, not in the overview** | — | PASS (UX defect) |
| 6 | Call tree | `GET /v1/tx/0x6460…/trace` | Fetch | Tier B | **Tier B LIVE** from raw-IP `:26657`, frame `CALL … error "execution reverted" output 0x1f2a2005`. Cached replies still say "LIVE" | — | PASS (LIVE) |
| 7 | Replay Studio | `/replay/0x57a8…`, `POST /v1/replays` | Replay | MATCH | **MATCH**, tier C, gas 70,379 both, timestamp/coinbase/base fee applied, no balance top-up. Reverted tx → **DIVERGENT** with reasons | **Horizontal overflow at 320 px** (scrollWidth 324) | PASS (minor overflow) |
| 8 | ReplayCapsules | `/capsules`, `/v1/capsules*` | Create, download, verify, tamper, replay | Valid; tamper fails; offline MATCH | Created signed capsule (7,750 B). Verify valid. Tamper → `HASH_MISMATCH`. Gzip bomb → `SIZE_LIMIT`. Offline replay **MATCH** | — | PASS |
| 9 | ReleaseGuard | `/guard` → preset broken → Run | Run | FAIL | **FAIL**, code 2, regression `partial-withdraw` success→revert; report signed; attestation dialog available. Fixed → **PASS** | — | PASS |
| 10 | Contract interaction | `POST /v1/anchors/prepare`, `GET /v1/anchors/state` | Prepare anchor; read state | Calldata; on-chain read | Correct `anchor(bytes32,uint8,bytes32)` calldata to `0x9085…a388` on chain 400; live `isAnchored` → `present:false` at block 5,946,019. **Wallet send: NOT TESTED** (no wallet in browser; signing is the owner's) | — | PASS (prepare/read); send NOT TESTED |
| 11 | CLI | `node apps/cli/dist/index.js …` | guard, capsule verify, inspect | Exit codes | guard broken **exit 2**, fixed **exit 0**, verify valid 0, tampered 1, `inspect --recorded` OK. Note: `inspect --recorded` without `--abi` does not decode, unlike the web UI | — | PASS |
| 12 | Links | Internal nav, `/v1/nope`, bad hash, traversal | Navigate / probe | Safe errors | Nav works. Unknown API → 404 JSON. Bad hash → 400 `INVALID_INPUT`. `/../../package.json` and the encoded form return the SPA index (no file leak). Bad percent-encoding → Fastify 400. **No explorer links** in Inspect/Replay (only one, in Capsules) | — | PASS (gap: explorer links) |

**Evidence classification used above**
- **LIVE ME NETWORK:** rows 3, 4, 6, 7 (fork source), 10 (read).
- **LOCAL SIMULATION:** rows 7 (Anvil execution), 8 (offline Anvil), 9 (tier D seeded Anvil).
- **LOCAL TEST DATA:** the stored capsules and guard runs listed on the Console.
- **STATIC DEMO DATA:** the landing-page "Example replay comparison" panel is hard-coded. Its values are true historical results, but the panel is only labelled as an example in an `aria-label`, not visibly.

---

## 6. UI/UX critique

**Framer verification**
1. Was an actual Framer template used? **No.**
2. Which template? **None.**
3. Inspiration only? Possibly. Task 10's prompt asked the model to *consult* Framer Marketplace, Linear, Vercel and Tenderly. Neither the code nor `TASK10_WEB_API.md` records which references were actually viewed.
4. Was any template content, component or asset incorporated? **None found.** The repo contains no Framer runtime, export, font or image. A search for `framer|devnex|sightline` matches only `docs/PROMPTS_REMAINING.md`.
5. License evidence? Not applicable.
6. Independently implemented: **everything**. Tokens in `styles.css`, components in `ui.tsx`, an original SVG logo in `shell.tsx`.

The Framer, Devnex, Sightline, Linear, Vercel, Tenderly and Postman reference pages were **not** opened in this audit. The design judgement below rests on the rendered app, not a side-by-side comparison.

**Overall assessment.** The UI is coherent and fairly restrained: dark graphite, one indigo accent, monospace hashes, tier badges, and consistent cards and radii. It does **not** look like a generic gradient AI landing page. But it reads as an **engineer's internal console**:

- **Copy** is written for the authors, not users: "Task 06 spike", "anvil_setCode", "ethermint-failed-tx-gas-accounting", "REVERT_PROBE_APPROXIMATE", "(unix)".
- **Information hierarchy is flat.** Every fact gets the same weight. The single most important debugging answer, *why did this fail*, is hidden in the second tab.
- **Numbers are unformatted** (`1000000`, `#5879289`, `1797428117 (unix)`).
- **The landing page** is a hero plus six equal text cards plus two text boxes. It has no product visuals beyond one static panel and no clear story, and is well below a Framer-grade developer-SaaS page.
- **Demo friction.** Presets say "(expect FAIL)" before the run, which makes the demo look staged. Leftover test rows ("API demo recorded capsule" × 3) clutter the Console.

**Strong points worth keeping:** tier badges and honest LIVE/RECORDED labels; the Replay Studio side-by-side receipts; the ReleaseGuard corpus cards (REGRESSED/FIXED/PRESERVED, a genuinely good screen); copy buttons; the focus-trapped dialog; the skip link.

**Verdict: IMPROVE.** No rebuild is needed or affordable before the deadline. Redesign these specific components: the Landing hero and story, the Console status cards, and the Inspect overview with a failure-summary banner.

**Top 10 UX problems (ranked by user impact and judging importance)**
1. **Console layout collapse at 1024–1280 px.** `.kv` uses a `minmax(120px,180px)` label column inside a 3-column card grid, so values get a column under 24 px and render one character per line. Typical laptop widths hit this. (`apps/web/src/styles.css` `.kv`, `.grid-3`; screenshots `console-1024.png`, `console-1200.png`.)
2. **No plain-language failure explanation.** The revert reason appears only in the "Decoded · ABI" tab. The Overview shows just "REVERTED 1000000". The core debugging promise ("understand smart contract failures") is not visible on first view.
3. **Landing page lacks product storytelling.** There is no inspect → replay → capsule → guard → anchor narrative and no screenshot. The static example panel is not visibly marked as an example.
4. **Internal jargon in user-facing copy** ("Task 06 spike/verdict" in `Landing.tsx:146` and `Dashboard.tsx:295`, raw divergence codes, tool flags).
5. **Raw, unformatted numbers and timestamps** (gas, block numbers, unix time, wei).
6. **CSP blocks the inline pre-paint theme script.** One console error on every page, and stored light-theme preferences flash. (`apps/web/index.html` vs `SECURITY_HEADERS` in `apps/api/src/server.ts`.)
7. **Leftover test data** on the Console ("API demo recorded capsule" × 3, 6–8 guard runs of identical scenarios).
8. **No explorer deep links** for tx, address or block in Inspect or Replay, so judges can't cross-check on `explorer-testnet.me` in one click.
9. **The hamburger button shows on desktop** next to the full sidebar (1200 and 1440 px), giving duplicate navigation.
10. **Presets labelled "(expect FAIL / expect MATCH)"** give away the result. They should be scenario names.

---

## 7. Mobile responsiveness findings

Measured with headless Chromium at 320, 375, 390, 430, 768, 1024, 1200 and 1440 px, on 7 pages, 56 renders in total (`artifacts/final-audit/ui/measurements.json`).

| Check | Result |
|---|---|
| Horizontal overflow | **1 of 56:** Replay Studio at 320 px with a result shown (scrollWidth 324). Every other render: none |
| Sidebar adaptation | Drawer below 961 px works (Esc, backdrop, focus). At ≥ 961 px the hamburger is still shown |
| Long hashes | Truncated with an ellipsis plus copy everywhere checked; raw log data wraps with `overflow-wrap:anywhere` (readable but dense) |
| Tables | Collapse to cards below 640 px; OK at 375 |
| Column collapse | **Console at 1024 and 1200 px: 3 values squeezed to <24 px** (deployed-contract addresses). The ME Network values (`mechain_400-1 · height …`, `reachable`) also wrap badly at the same widths (seen in screenshots) |
| Touch targets | 1–3 controls per page under 32 px (copy icons, `btn-sm`) |
| Forms | Tx input + button stack correctly on mobile; the input clips a long hash without wrapping (acceptable) |
| Typography | Readable; page descriptions are long paragraphs that push the primary action below the fold at 375 px |
| Not tested | Real touch devices, iOS Safari, Android Chrome, screen readers, the light theme across all widths |

---

## 8. Smart contract audit

| Item | Finding |
|---|---|
| Compiler | Solc 0.8.24, `evm_version = "paris"`, optimizer 200, `bytecode_hash = none`, `cbor_metadata = false`. **Verified** |
| Tests | **32/32 pass today.** 6 suites; fuzz `testFuzzAnchorAndRetrieve`, `testFuzzWithdrawUpToBalance` (256 runs each); differential tests across V1/V2Broken/V2Fixed |
| PUSH0 | Opcode-aware scan of 22 bytecode streams: none. Live code of all 3 deployed contracts is **byte-identical** to the fresh artifacts (same SHA-256), so live code has no PUSH0 either |
| `CapsuleRegistry` | Admin-less, idempotent first-writer-wins, rejects zero hash/kind, emits once. **Design note:** anyone can anchor any hash first, so `author` records who anchored first, not who created the capsule. The UI and PDF must not call it proof of authorship |
| `ReleaseAttestor` | Admin-less; anyone can attest any `codeHash` with any verdict; duplicates revert per `reportHash`. **Design note:** an attestation is only as trustworthy as its `attestor` address. Readers must filter by a trusted attestor. This is not documented in the UI |
| `VaultV2Fixed` | Checks-effects-interactions order is correct; zero amount rejected; `totalDeposits` kept in sync; low-level call checked. No issues found for a demo vault |
| `VaultV1`, `VaultV2Broken` | Intentionally buggy, clearly marked (`INTENTIONALLY VULNERABLE DEMO FIXTURE`). **Not deployed** (owner declined). Used only as local ReleaseGuard fixtures. Not exposed as production contracts |
| Deployed on ME (chain 400) | `CapsuleRegistry` `0x9085f251f2818af189d99F00891563B43aBaa388`, `ReleaseAttestor` `0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa`, `VaultV2Fixed` `0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc` |
| Usage on ME | **Registry and attestor: zero calls** from the deployer (nonce 7 = 3 deploys + 4 vault txs). Third-party calls not checked (would need `eth_getLogs` scans) |

**Verdict:** the contracts are ready as code. They are **not yet demonstrated** in use on ME.

---

## 9. ME Network evidence (read-only, verified 2026-12-20)

| Evidence | Value | Classification |
|---|---|---|
| `eth_chainId` | `0x190` (400) | LIVE ME NETWORK |
| Latest block at check | 5,945,974 (Hub later reported 5,946,0xx) | LIVE |
| Deployments | 3 creation receipts, status `0x1`, gas 243,176 / 297,873 / 224,690, blocks 5,879,080 / 5,879,133 / 5,879,156 | LIVE |
| Vault txs | deposit (67,163), withdraw ×2 (40,205 each), `withdraw(0)` revert (status `0x0`, gas 1,000,000, block 5,879,289) | LIVE |
| Deployer | `0xD4d3…7e60`, nonce **7**, balance 1.99999993 MEC (unchanged since Task 03) | LIVE |
| Node trace | TraceTx `callTracer` for `0x6460…2f34` via `http://118.175.0.249:26657` | LIVE (raw-IP HTTP endpoint) |
| Fork replay | Anvil forked from `118.175.0.249:8545` | LOCAL SIMULATION on LIVE state |
| Recorded fixtures | `0x6460…`, `0x57a8…` labelled RECORDED in UI and CLI | LOCAL TEST DATA |

**HARBOR requirement ("at least one core feature runs on ME Network"):** **met.**
- Live inspection and live node tracing read ME directly.
- Three contracts are deployed and verified.
- Seven transaction records exist.

**Weaknesses:**
- The two product contracts (registry, attestor) have **no usage records**.
- The official ME JS SDK is not integrated.
- Tier B depends on a raw-IP plain-HTTP endpoint the organisers have not confirmed will stay up.

---

## 10. ReplayCapsule functionality

| Capability | Result |
|---|---|
| Generation, metadata, serialization | Pass: `chainreplay.capsule/v1`, subject/environment/inputs/state, RFC 8785 JCS |
| Hash | `sha256:` over canonical content; recompute matches |
| Signature | Ed25519 with local key (`.secrets/capsule-ed25519.pem`, gitignored; keyId `ed25519:b3bcf29a5c0b6a00`) |
| Export / import | gzip download 7,750 B; re-upload verifies |
| Integrity | One-character edit → `HASH_MISMATCH` (API) and exit 1 (CLI) |
| Malformed / oversized | Non-gzip → `INVALID_CONTAINER`. 150 MB expansion bomb → `SIZE_LIMIT`. API upload cap 20 MB |
| Deterministic reproduction | Offline replay **MATCH** gas 70,379 with no fork URL; nonce quirk disclosed |
| Honest limits | Proven on 2 MATCH transactions; reverted tx is DIVERGENT on gas (Ethermint accounting). No 20+ tx match rate yet |
| Gap | `capsule/storage.ts:148` gunzips stored files without `maxOutputLength` (low risk: only files the server itself wrote) |
| Trust caveat | "signed by CHAINREPLAY" means signed by the **local server's** key. Any clone generates its own key, so the signature does not identify the team |

## 11. ReleaseGuard functionality

| Capability | Result |
|---|---|
| Version comparison | Baseline vs candidate artifacts (named fixtures, or an uploaded artifact ≤ 2 MB) |
| Regression replay | Tier D: seeded non-forked Anvil + `anvil_setCode`; 3-case corpus (partial, full, zero withdraw) |
| Verdicts | V1→V2Broken **FAIL** (REGRESSED partial-withdraw); V1→V2Fixed **PASS** (FIXED full, PRESERVED others) |
| Gas comparison | Per case, baseline vs candidate gas shown (e.g. 107,365 → 90,929) |
| ME compatibility | PUSH0 / post-London opcode scan + metadata evmVersion |
| Report | JCS hash + Ed25519 signature; gzip export via CLI |
| ReleaseAttestor | Calldata prepared; **never sent on ME** |
| Limit | The corpus is hand-written for the vault fixtures. A user's own contract gets only the ME-compat and ABI-diff checks, plus capsule-based cases where capsules exist |

Both features are **functioning workflows**, not mock screens.

---

## 12. Security findings

| ID | Severity | Finding | Location |
|---|---|---|---|
| S1 | Medium (UX + hygiene) | CSP `script-src 'self'` blocks the inline theme script, causing an error on every page. Fix with an external script or a hash; do not add `unsafe-inline` | `apps/web/index.html`, `apps/api/src/server.ts` |
| S2 | Low | Stored-capsule read uses `gunzipSync` without `maxOutputLength` | `packages/core/src/capsule/storage.ts:148` |
| S3 | Low | No auth or rate limit on `POST /v1/replays` and `/v1/releaseguard/runs` (Anvil spawns, timeouts up to 600 s). Safe only because the server binds 127.0.0.1. **Do not host publicly as-is** | `apps/api/src/routes.ts` |
| S4 | Info | Cached trace/replay results are still labelled "LIVE" when served from disk | `apps/api/src/services.ts` |
| S5 | Info | Capsule "signed by CHAINREPLAY" is a per-install key, not a team identity | `capsule/signatures.ts` |
| S6 | Info | Registry/attestor are permissionless (see §8): document the trust model | contracts |
| — | Pass | `.secrets/`, `.env`, `data/` gitignored; no secrets tracked (`git ls-files` checked); `pnpm audit` clean | — |
| — | Pass | Static file traversal (`/../`, `%2e%2e%2f`) does not leak files; zod validation on every route; bad input → 400 JSON | — |
| — | Pass | Anvil spawned with an argv array, loopback bind, timeout, process-tree kill; no orphan Anvil after the audit | `replay/anvil.ts` |
| — | Not done | Formal Task 11 pass against `THREAT_MODEL.md`: **NOT PERFORMED** by the project; this audit is not a substitute for it |

---

## 13. HARBOR judging assessment

See [`FINAL_AUDIT_SCORECARD.md`](FINAL_AUDIT_SCORECARD.md).

- **Technical implementation (30):** strong.
- **ME application (25):** moderate. Real reads and traces, but the product's own contracts are unused.
- **Product value (20):** moderate-strong.
- **Innovation (15):** strong. Tiered evidence, offline capsules from node prestate, differential release gating.
- **UX (10):** weak-moderate.

## 14. Submission readiness

Official HARBOR page, read 2026-12-20: deadline `2026/12/21 15:59 (UTC+0)`. It requires:
1. a description;
2. the repo, final commit and run instructions;
3. a 3–5 min English demo video;
4. an online or local experience;
5. ME run records.

All materials must be in English, with the team name and the leader's ME ID.

The organizer email, as preserved in `CONTINUE_HERE.md` §2, adds: upload **two files** (summary PDF + video) to the team's Google Drive folder.

| Requirement | Status |
|---|---|
| Project description / PDF (team VINDIAMOND, ME ID 2611291382035) | **MISSING** |
| Repository link + final commit | **MISSING:** no remote, no push, no tag |
| Run instructions | **MISSING:** no root README (only per-app READMEs) |
| Demo video 3–5 min, English | **MISSING** |
| Online experience or local instructions | Local only; instructions missing |
| ME run records | **PRESENT:** `docs/RUN_RECORDS.md` (3 contracts, 7 txs). Would be much stronger with one anchor tx and one attest tx |

**Ready to submit: NO.** The code is submittable; the package is not.

## 15. Top-priority blockers

1. **P0:** no root README with fresh-clone run steps (Windows cmd), including `forge build` (the API needs `contracts/out`), Anvil, and the build order.
2. **P0:** repo not pushed; no final commit or tag recorded.
3. **P0:** no project PDF; no demo video.
4. **P1 (high):** no on-chain `anchor` or `attest` transaction. The demo's VERIFY and RELEASE steps have no ME record. This needs the owner's explicit approval and a Rabby signature for 2 testnet txs (≈ 2 × 10⁻⁸ MEC in fees).
5. **P1:** Console layout collapse at 1024–1280 px; failure reason hidden from the Inspect overview; CSP console error; jargon and leftover test data.

## 16. Recommended final workstreams (summary)

Details, acceptance tests and cut lists are in [`FINAL_REMEDIATION_PLAN.md`](FINAL_REMEDIATION_PLAN.md).

1. **WS1: Run-ability and submission-grade docs** (README, fresh-clone check, `pnpm dev` fix, screenshot-script dependency). S–M. Essential.
2. **WS2: Targeted UI fixes, not a rebuild** (layout collapse, failure banner, CSP, copy, number formatting, explorer links, clean demo data, landing story). M. Essential in part.
3. **WS3: ME on-chain completion** (owner-signed anchor + attest on chain 400, recorded in `RUN_RECORDS.md` and shown in the UI). S. Strongly recommended; owner action.
4. **WS4: Submission package** (freeze, tag, push, PDF, 3–5 min video, Drive upload). M. Essential; mostly owner actions.
