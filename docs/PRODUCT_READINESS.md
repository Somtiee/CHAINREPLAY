# CHAINREPLAY product readiness record

**As of 2026-12-20 (Final Execution 01).** Deadline: 2026-12-21 15:59 UTC.
Overall: **PARTIALLY READY.** The code runs from a fresh clone. The capsule anchor (TX 1) is on ME and verified; the PASS attestation (TX 2) is prepared but not sent. The UI polish and the submission package are still open.

## Verified in this session (commands actually run)

| Check | Where | Result |
|---|---|---|
| Fresh clone (`git clone`, nothing prebuilt) | temp folder, **cmd.exe** | `pnpm install --frozen-lockfile` OK (133 packages) → `pnpm build` OK (forge build, key generated, CLI/API/web) → `pnpm typecheck` 0 → `pnpm test` **245 passed, 8 skipped** → `pnpm contracts:check` **32 passed**, no PUSH0 (22 streams), self-test 7/7 → `pnpm start` serves the UI and API; ReleaseGuard FAIL/PASS, recorded inspect and capsule create/verify work |
| Main repo gate | cmd.exe | Same results; `pnpm build` OK; `pnpm start` → all 7 UI routes and the API routes return 200 |
| CLI | cmd.exe | `guard` exit **2** (VaultV2Broken FAIL) / **0** (VaultV2Fixed PASS); evidence capsule `verify` VALID; offline `replay` tier C DIVERGENT (gas, documented); `inspect --recorded --abi` decodes `ZeroAmount()`; `network health` chain 400 |
| ME read-only | `cast` against chain 400 | chain 400; deployer nonce 7; registries not yet used; live `VaultV2Fixed` code keccak = report `codeHash` |

**The 8 skipped tests** (by design, opt-in):
- live TraceTx ×1 (`CHAINREPLAY_LIVE=1`);
- live fork replay ×2 (`CHAINREPLAY_RUN_FORK_TESTS=1`);
- offline-replay spike ×4 (`CHAINREPLAY_RUN_SPIKE_TESTS=1`, one of them recorded-fixture only);
- the "Anvil not installed" branch ×1, which cannot run where Anvil exists.

## Fixed in Final Execution 01

| Audit finding | Fix |
|---|---|
| No root README | `README.md`: 15 sections; Windows cmd commands; honest trust model and limitations |
| `pnpm dev` failed without prebuilt files | `pnpm start` / `pnpm dev` run `scripts/build-all.mjs --if-missing` first |
| API silently needed `forge build` output | `pnpm build` runs `forge build` first and gives a clear Foundry hint on failure |
| Screenshot script imported from an unrelated project | Removed; optional tool via `CHAINREPLAY_PLAYWRIGHT_CORE` |
| *(new, found by the fresh-clone test)* `forge fmt --check` failed on a Windows clone (CRLF checkout) | `.gitattributes` keeps LF (`*.bat` stays CRLF); no committed blob contains CRLF, so no content change |
| Unclear port-conflict failure | `pnpm start` explains `EADDRINUSE` and `API_PORT` |

## Pending (manual or owner actions)

1. ~~TX 1 `CapsuleRegistry.anchor`~~ **done**: `0x30fe2dc2…b0e8`, block 5,946,563, verified. **TX 2** `ReleaseAttestor.attest` is prepared in [`ONCHAIN_EVIDENCE.md`](ONCHAIN_EVIDENCE.md) and needs the owner's explicit approval and a Rabby signature.
2. After each tx: read-only receipt and state verification, then fill `RUN_RECORDS.md` §12.
3. UI fixes (WS2 in `FINAL_REMEDIATION_PLAN.md`): Console collapse at 1024–1280 px, failure banner on Inspect, CSP inline-script error, jargon/number formatting, leftover demo data. **Not started.**
4. Submission package (WS4): freeze, tag `harbor-2026-final`, GitHub push, PDF with the final commit hash, 3–5 min English video, Drive upload. **Not started; owner actions.**

## Known limitations (unchanged; also in README §15)

- Exact replay MATCH proven on 2 non-reverted txs; reverted txs are DIVERGENT on gas (Ethermint accounting).
- No 20+ tx match-rate sample.
- No official SDK runtime use.
- Tier B depends on a raw-IP HTTP endpoint.
- Local only, loopback server without auth.
- Per-install signing key.
- ReleaseGuard corpus is vault-specific.

**Not done from Task 11:**
- formal `THREAT_MODEL.md` pass;
- 20+ tx match rate;
- SDK integration.
