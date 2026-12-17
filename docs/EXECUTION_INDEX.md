# CHAINREPLAY — execution index

Last updated: 2026-12-17. Authoritative plan: [`docs/CONTINUE_HERE.md`](CONTINUE_HERE.md) §7. Remaining prompts: [`docs/PROMPTS_REMAINING.md`](PROMPTS_REMAINING.md).

Status key: **PASS** = committed, checks run and shown; **PENDING** = not started; **BLOCKED** = waiting on owner/organiser action; **FAIL** = check failed and needs fixing.

| # | Task | Day | Depends on | Status | Evidence / commit | Prompt |
|---|---|---|---|---|---|---|
| 01 | `git init`, `.gitignore` check, initial docs/probes commit, pnpm workspace scaffold | Dec 16 | — | **PASS** | `pnpm install`, `pnpm typecheck`, `pnpm test` (1 test) pass; commits `afb7f79`, `f9834b3`, `10ab626` | — |
| 02 | Contracts with `forge test`: `CapsuleRegistry`, `ReleaseAttestor`, `VaultV1`, `VaultV2Broken`, `VaultV2Fixed`; `evm_version = "paris"`; no `PUSH0` | Dec 16 | 01 | **PASS** | `node scripts\contracts-check.mjs` passes: 32 Forge tests, no executable PUSH0 in 22 streams, decoder self-test 7/7; commits `832af81`, `fcb675c` | — |
| 03 | **Owner signs in Rabby:** deploy approved contracts, send good + failing vault txs; save `docs/RUN_RECORDS.md` | Dec 16 | 01, 02 | **PASS** | Deployed `CapsuleRegistry` `0x9085f251f2818af189d99F00891563B43aBaa388`, `ReleaseAttestor` `0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa`, `VaultV2Fixed` `0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc`; 4 vault txs, one reverted (`0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34`, status 0); live bytecode exact match and no PUSH0 for all three; owner declined `VaultV1`/`VaultV2Broken`. `node scripts\contracts-check.mjs` exit 0. See `docs/RUN_RECORDS.md`; commit `59d29fc` | `PROMPTS_REMAINING.md` §4 |
| 04 | `me-adapter`: EVM RPC, Hub REST/RPC, TraceTx port, failover, throttle, disk cache (+ tier-A inspection/decoder) | Dec 17 | 03 (fixtures/ABIs) | **PASS** | `pnpm typecheck` exit 0; `pnpm test` 80 passed / 1 skipped (81; also passes with `CHAINREPLAY_OFFLINE=1`); contracts check PASS (32 Forge tests, no PUSH0); live TraceTx `0x57a8…9b2f` gas **70,379** = receipt at H−1. See `docs/TASK04_LIVE_CHECK.md`; commit `29bbc57` | `PROMPTS_REMAINING.md` §5 |
| 05 | `replay`: Anvil fork replay and receipt comparison | Dec 17 | 03 (reverted tx), 04 | **PASS (with caveat)** | Fork replay + comparison implemented and tested offline (108 passed, 3 skipped; typecheck 0; contracts check PASS). Live: known-good `0x4293…6e30` **MATCH** (status, gasUsed 40,683, logs; timestamp/coinbase/base-fee set, no top-up). Reverted `0x6460…2f34` replays as `reverted` (0 logs) but on-chain gasUsed 1,000,000 vs local 21,455 → truthful **DIVERGENT** (`gas-used-mismatch` + `ethermint-failed-tx-gas-accounting`), not claimed as MATCH. See `docs/TASK05_FORK_REPLAY.md`; commit `8cf547d` | `PROMPTS_REMAINING.md` §6 |
| 06 | Offline replay spike from `prestateTracer` on non-forked Anvil | Dec 17 | 04, 03/05 | **PASS (PROVEN)** | `offline-seed.ts`: non-forked Anvil, no `--fork-url`, `nodeForkUrl null`, seeded from `prestateTracer`. Live: `0x57a8…9b2f` MATCH (70,379 gas, 1 log), `0x4293…6e30` MATCH (40,683 gas, 1 log), `0x6460…2f34` DIVERGENT (reverted; gas accounting), recorded-fixture run MATCH with zero external fetch. Quirk: tracer sender nonce one lower than tx nonce → recorded `prestate-nonce-adjusted`. `pnpm test` 124 passed / 7 skipped; typecheck 0; contracts check PASS. See `docs/OFFLINE_REPLAY_RESULT.md`; commit `1d85fce` | §7 |
| 07 | `capsule`: schema, RFC 8785 JCS, SHA-256 hash, Ed25519 signature, import limits, redaction | Dec 18 | 06 outcome, 05 | **PASS** | `packages/core/src/capsule/` (schema, jcs, hash, signatures, redaction, verify, capsule, storage). `pnpm typecheck` exit 0; `pnpm test` 167 passed / 7 skipped (174; 43 new); contracts check PASS. Round trip verifies; one-character/one-byte mutation changes `contentHash` and fails verification; gzip bombs, unknown fields, malformed base64, wrong signatures and prototype keys rejected. Format/redaction: `docs/TASK07_CAPSULE.md`; commit `feat(capsule): add ReplayCapsule schema, canonical hash, signatures and redaction` | §8 |
| 08 | `releaseguard`: checks, differential replay, verdict, signed report | Dec 18 | 07, 05, 06, 03 | **PENDING** | Done when `VaultV2Broken` gives FAIL and `VaultV2Fixed` gives PASS | §9 |
| 09 | CLI: `inspect`, `replay`, `capsule create/verify/replay`, `guard` | Dec 18 | 04–08 | **PENDING** | Done when all run in Windows cmd and `guard` exits non-zero on FAIL | §10 |
| 10 | API and web UI: full demo, tier badges, anchor through Rabby; premium responsive UI | Dec 18–19 | 03, 04–09 | **PENDING** | Done when the full demo runs in the browser; screenshots required | §11 |
| 11 | Security pass, README, 20+ live tx replay match rate, SDK integration if time | Dec 19 | 01–10 | **PENDING** | Done when a fresh clone works by following the README | §12 |
| 12 | Feature freeze, tag `harbor-2026-final`, push to GitHub, video, PDF, upload | Dec 19–20 | 01–11, owner actions | **PENDING** | Done when both files open correctly from the Drive folder | §13 |

## Next recommended action

**Task 07 is PASS.** ReplayCapsule v1 is implemented in `packages/core/src/capsule/`: strict schema,
RFC 8785 JCS canonicalisation, `sha256:<hex>` content hash over the body (everything except
`integrity`), Ed25519 attestation signatures over the contentHash string (key in `.secrets/`, never
a wallet key), verify-only EIP-191 author signatures, redaction pipeline that blocks export on
high-confidence secrets, deterministic gzip `*.rcap.json.gz` export/import with 20 MB compressed /
100 MB expanded / 1:20 ratio caps, and `data/capsules/<sha256>` storage helpers. See
`docs/TASK07_CAPSULE.md` for the exact format and limits.

**Next: Task 08** (`releaseguard` — checks, differential replay, verdict, signed report). It can
reuse `packages/core/src/capsule` hashing/JCS/signing/storage helpers. Do not start the build until
the Task 07 commit is reviewed.

## Owner-approval boundaries (never automated)

- Task 03: wallet signing and broadcasting (Rabby only; never keys/seed phrases).
- Task 12: GitHub push, demo video recording, Google Drive sign-in and upload.
