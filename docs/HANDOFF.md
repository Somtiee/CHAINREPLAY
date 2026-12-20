# CHAINREPLAY handoff

## Latest: Final Execution 03, QA, security review and release freeze (2026-12-20)

**Scope:** verification, one security fix, docs, and a local release tag. No new features, no redeployment, no signing, no broadcast, nothing pushed.

- **Reports:**
  - [FINAL_RELEASE_REPORT.md](FINAL_RELEASE_REPORT.md): verdicts, evidence, judging map, open issues;
  - [FINAL_TEST_RESULTS.md](FINAL_TEST_RESULTS.md);
  - [SECURITY_SUMMARY.md](SECURITY_SUMMARY.md);
  - [FINAL_SUBMISSION_CHECKLIST.md](FINAL_SUBMISSION_CHECKLIST.md).
- **Regression:** 267 passed, 8 skipped, 0 failed (baseline 245 / 8); Foundry 32/32; Paris, no PUSH0; builds; UI check 117 + 13/13 with live MATCH, DIVERGENT, FAIL and PASS; `pnpm audit` clean; fresh clone works in `cmd.exe`.
- **Fixed:** the stored-capsule gunzip output cap (P2-6), with a test. `.env.example` now lists only real variables.
- **Code frozen at `7a5b8fe`.** Release commit tagged `harbor-2026-final` locally.
- **Next, owner actions:**
  1. give the GitHub repository URL and permission to push;
  2. record the video;
  3. write the PDF with the final commit hash;
  4. upload both.

---

## Earlier: fixes I-1, I-2, I-4 from the external test (2026-12-20)

**Scope:** product fixes for three issues from the external test, at the owner's request. Nothing deployed or sent; no wallet connected. Not pushed.

- **I-1, web Inspect decoding:**
  - The Decoded tab has an ABI panel (paste or `.json` file). It posts to the new `POST /v1/tx/:hash/inspect`; the ABI is used for that request only and not stored.
  - Built-in standard signatures (ERC-20/721/1155, WETH9, Ownable, EIP-6093) decode known selectors and events when no ABI is known. They are always labelled "standard X", never presented as the contract's own ABI.
  - Code: `packages/core/src/decoder/standard-abis.ts` and `decode.ts`.
- **I-2, contract creation:** creation txs decode as `{kind:"creation", initCodeBytes, contractAddress}` (web, API and CLI), never as a selector.
- **I-4, creation-only artifacts:**
  - ReleaseGuard accepts the ME SDK artifact format (`abi` + creation `bytecode`). It derives the runtime code by running the constructor on a local non-forked Anvil with `--candidate-args` / `--baseline-args`.
  - The report records `creationCodeHash` and a warning that the code was derived, not read from a deployment.
  - Constructor arguments are never guessed.
  - Code: `packages/core/src/releaseguard/creation.ts`.
- **Checks:** `pnpm typecheck` exit 0; `pnpm test` 266 passed, 8 skipped; `pnpm contracts:check` and `pnpm build` passed; `ui-check` 117 checks and 5 interactions, 0 failures (run with screenshots off).
- **Live re-check:** [EXTERNAL_CONTRACT_TEST_REPORT.md](EXTERNAL_CONTRACT_TEST_REPORT.md) section 7; evidence in `artifacts/external-contract-tests/fixes/`.
- **Still open:** I-3 (web ReleaseGuard upload), I-5 (skipped replay shown as PASS), I-6, I-7.

---

## Earlier: external ecosystem compatibility test (2026-12-20)

**Scope:** testing and evidence only. No product code changed, nothing was deployed or sent, and no wallet was connected.

- **Docs:**
  - [EXTERNAL_CONTRACT_TEST_REPORT.md](EXTERNAL_CONTRACT_TEST_REPORT.md): counts, compatibility matrix, issues I-1 to I-10.
  - [ECOSYSTEM_CONTRACT_CATALOG.md](ECOSYSTEM_CONTRACT_CATALOG.md): sources, addresses, txs.
  - [VIDEO_EVIDENCE_INDEX.md](VIDEO_EVIDENCE_INDEX.md): screenshot map and three video scenarios.
- **Evidence:** `artifacts/external-contract-tests/` (README inside).
- **Headline:** CHAINREPLAY inspected, traced and replayed 9 third-party transactions from 4 projects plus unattributed contracts. It reached 4 fork MATCHes and 2 offline capsule MATCHes. Every DIVERGENT result differs only in gas, by refund-sized amounts.
- **Fix candidates found** (not fixed, owner to decide):
  - web Inspect has no ABI input and no standard ERC-20 decoding (I-1);
  - contract creation shown as a selector (I-2);
  - web ReleaseGuard has no artifact upload (I-3);
  - SDK artifact format rejected (I-4);
  - skipped replay shown as PASS (I-5);
  - refund-gas divergence source (I-6);
  - vault-only ReleaseGuard scenarios (I-7).
- **Local data:** the three test capsules were moved to `data/_archive-2026-12-20/capsules-external-tests/`. `data/replays/` and `data/traces/` keep cached results for the tested txs (gitignored).

---

## Earlier: Final Execution 02, UI redesign (2026-12-20)

**Start with [CONTINUE_HERE.md](CONTINUE_HERE.md)** for project state and rules. Full UI results are in [FINAL_UI_REPORT.md](FINAL_UI_REPORT.md).

- **Scope:** `apps/web` only. Backend, contracts, replay engine and network architecture are unchanged. The CLI change is help text only.
- **Design system:** `apps/web/src/styles.css`, with dark (default) and light themes. Components are in `ui.tsx`, the shell in `shell.tsx`, and verified facts (contracts, on-chain records, error explanations, explorer base) in `facts.ts`. Edit `facts.ts` when a new on-chain record is made; set `REPO_URL` there once the repository is public.
- **Pages:**
  - new landing page (`/`), console (`/app`), Inspect, Replay Studio, ReplayCapsules, ReleaseGuard and ME Network;
  - new **CLI & API** page (`/developers`);
  - `?recorded=1` on `/inspect/<hash>` forces recorded fixtures.
- **CSP:** the theme bootstrap is now `apps/web/public/theme-init.js`. The CSP stays `script-src 'self'`; do not add inline scripts.
- **Local data:** demo capsules and test ReleaseGuard runs were moved to `data/_archive-2026-12-20/` (gitignored). `data/capsules/` holds the real evidence capsule `sha256:a8ea…a46b`.
- **UI test:** `node scripts\ui-check.mjs` (no npm dependencies; drives installed Edge or Chrome over CDP).
  - It checks 9 routes × 9 widths × 2 themes for overflow, console/CSP errors and tap targets, and writes screenshots to `artifacts/final-ui/`.
  - `UI_CHECK_LIVE=1` adds live replay and ReleaseGuard states.
  - It also refreshes `apps/web/public/shots/`, which the landing page uses; rebuild afterwards.
- **Last result:** 117/117 checks, 11/11 interactions, 0 errors. `pnpm test` 245 passed / 8 skipped; typecheck, build and contracts:check pass.
- **Not done:**
  - wallet signing in a real browser wallet for this pass;
  - an automated contrast measurement and a screen-reader pass;
  - Firefox and Safari;
  - push and submission.

---

## Historical: end of Phase 01

> **Start with [CONTINUE_HERE.md](CONTINUE_HERE.md).** It is newer and replaces the next actions and schedule below.

**Date:** 2026-12-06. **Phase:** 01, principal architecture and ME reconnaissance. **Next gate:** team review of ARCHITECTURE and ME_CAPABILITY_MATRIX before any application code.

## 1. State of the repository

| Path | Purpose |
|---|---|
| `docs/HARBOR_REQUIREMENTS.md` | Rules, deadlines, submission checklist, judging criteria mapped to deliverables |
| `docs/ME_CAPABILITY_MATRIX.md` | Every ME capability classified with live evidence |
| `docs/ARCHITECTURE.md` | System design |
| `docs/THREAT_MODEL.md` | Initial threat model |
| `docs/BUILD_ROADMAP.md` | MUST / SHOULD / STRETCH and the day-by-day plan to Dec 20 |
| `docs/ADR/0001-architecture-decisions.md` | Decisions D1–D12 |
| `scripts/network-audit/*.mjs` | Read-only probes (no dependencies) and `run-all.mjs` |
| `scripts/network-audit/results/*.json` | Evidence from the 2026-12-06 run (`evm-probe.https.json` = HTTPS run before the block; `trace-probe.deep.json` = 510k-block-old tx) |
| `.env.example` | Endpoint configuration. No secrets |

No application code exists yet, by design. The repository is not a git repo yet. Run `git init` at the start of P1, because HARBOR judges the commit history.

## 2. The 10 facts that shape everything

1. EVM chain ID **400**. The Hub is **`mechain_400-1`**. They share one block stream.
2. **No `debug_*` or `trace_*`** on public JSON-RPC.
3. **TraceTx over `abci_query` works** (opcode, callTracer and prestate traces) on `http://118.175.0.249:26657`. It is **403-filtered** on the HTTPS proxy.
4. **Full archive** from block 1. Historical `eth_call` works.
5. **Anvil fork-at-tx (`--hardfork london`) reproduces txs exactly** on Windows.
6. **`PUSH0` is invalid.** Compile with `evmVersion: paris`.
7. State overrides are ignored. `eth_getLogs` ≤ 10k blocks and ≤ 10k results.
8. Legacy chain-ID-100 txs (March 2026) have **no retrievable receipts**.
9. Cosmos tx hash ≠ Ethereum tx hash. Correlate through `ethereum_tx.ethereumTxHash`.
10. The **SDK is unpublished on npm**. Build it from source with pnpm and hoisting. Its `getTransaction` and `simulateGas` are Cosmos-only.

## 3. Operational warning

During the audit, the `*.explorer-testnet.me` HTTPS proxy started returning **HTTP 403** to this machine, including the public explorer, after about 1k requests. It was still blocked about an hour later. The raw-IP endpoints kept working. During development:

- Prefer recorded fixtures and a local Anvil.
- Run the live audit sparingly (`run-all.mjs` makes about 600 requests).
- Never loop live probes in CI.

## 4. Unresolved blockers: need organiser or team input

| # | Blocker | Who | Severity |
|---|---|---|---|
| ~~B1~~ | **RESOLVED 2026-12-06:** the team confirmed it is registered and every member has ME ID advanced certification. Team name **VINDIAMOND**, team leader ME ID **2611291382035** | Team | Resolved |
| ~~B2~~ | **RESOLVED 2026-12-16:** organisers emailed the method. Upload one English project summary PDF and one 3–5 min demo video to the team's Google Drive folder. Details in `CONTINUE_HERE.md` §2 | Team | Resolved |
| B3 | Is `118.175.0.249` (plain HTTP) a sanctioned endpoint for hosted apps? Will ABCI `TraceTx` stay reachable through judging (to 2027-01-15)? Is there an HTTPS route that allows it? | Organisers (devsupport@mec.me / Discord) | High |
| B4 | HTTPS proxy rate limits: what are the limits, and can a hackathon project be allowlisted? | Organisers | High |
| ~~B5~~ | **RESOLVED 2026-12-16:** deployer wallet (Rabby) `0xD4d3E342902766344075D06c94391e61A9bB7e60` = `me16nf7xs5syanrgsr46pkfgwg7vx5mklnqdmh625` (same account) holds **2 MEC** on testnet, nonce 0. Read from both `eth_getBalance` (2×10^18 wei) and the Hub bank module (200,000,000 umec). The faucet gives 2 MEC/day and accepts only the `me1…` form. Observed fee is about 1 umec (10^-8 MEC) per tx, so this is far more than enough | Team | Resolved |
| ~~B12~~ | **RESOLVED 2026-12-16:** Telegram group owner: "Both OK, testnet is acceptable, at least one core feature must run on ME Network." | Organisers | Resolved |
| B6 | Intended EVM version: chain_config claims shanghai and cancun at 0, but `PUSH0` is rejected. Confirm London semantics are intended and stable | Organisers | Medium |
| B7 | Legacy chain-ID-100 receipts fail (`invalid chain id for signer`). Known bug? Will it be fixed? | Organisers | Low |
| B8 | SDK distribution: unpublished on npm since 2026-02-12 and has no LICENSE file (package.json says MIT). Confirm that vendoring a source build is acceptable | Organisers | Medium |
| B9 | The documented gRPC host `beta-da-9090.explorer-testnet.me` does not resolve | Organisers | Low (we don't need gRPC) |
| B10 | Will judges expect Hub-level (Cosmos/WASM) integration in addition to EVM? Our plan covers Hub data correlation and SDK usage, plus EVM contracts | Organisers (Workshop recording may answer) | Medium |
| B11 | Prize table looks wrong (third prize larger than second) | — | Informational |

## 5. Next actions (P1; planned for Dec 7–8, **not started as of 2026-12-16**, see BUILD_ROADMAP)

1. B1 and B5 are resolved. Send B3, B4, B6 and B8 to organisers.
2. `git init`. Scaffold the pnpm workspace per ARCHITECTURE §3. Set up CI.
3. Vendor the SDK build (ADR D4).
4. Port the TraceTx codec and EndpointPool into `packages/me-adapter` with tests.
5. Foundry `contracts/` with `evm_version = "paris"`. Deploy CapsuleRegistry, ReleaseAttestor and the Vault fixtures. Record tx hashes.

## 6. Reproduce the audit

```bat
cd /d D:\CHAINREPLAY
node scripts\network-audit\run-all.mjs
```

See `scripts/network-audit/README.md` for raw-IP overrides and the SDK build.
