# CHAINREPLAY — Final remediation plan

Audit date 2026-12-20, commit `d49ff22`. Deadline **2026-12-21 15:59 UTC**, about 30 hours after this audit. Evidence: [`FINAL_AUDIT_REPORT.md`](FINAL_AUDIT_REPORT.md). Scope rule: no new features and no rebuild. Fix, document, demonstrate, submit.

## Problem register

| ID | Priority | Problem | Workstream |
|---|---|---|---|
| P0-1 | P0 | No root README / fresh-clone run instructions (Windows cmd) | WS1 |
| P0-2 | P0 | No GitHub remote/push, no final tag, final commit not recorded | WS4 |
| P0-3 | P0 | No project summary PDF | WS4 |
| P0-4 | P0 | No 3–5 min English demo video | WS4 |
| P1-1 | P1 | `CapsuleRegistry`/`ReleaseAttestor` never called on ME | WS3 |
| P1-2 | P1 | Console cards collapse to one character per line at 1024–1280 px | WS2 |
| P1-3 | P1 | Revert/failure reason not on the Inspect overview | WS2 |
| P1-4 | P1 | CSP blocks the inline theme script (console error on every page) | WS2 |
| P1-5 | P1 | Internal jargon in UI copy; leftover test data on the Console | WS2 |
| P1-6 | P1 | `pnpm dev` fails on a fresh clone (needs prebuilt dist); API silently needs `contracts/out` | WS1 |
| P1-7 | P1 | Landing page has no product story and a static panel not marked as an example | WS2 |
| P2-1 | P2 | Replay Studio overflows at 320 px | WS2 |
| P2-2 | P2 | Desktop hamburger duplicates the sidebar | WS2 |
| P2-3 | P2 | Unformatted gas / block / unix time / wei | WS2 |
| P2-4 | P2 | No explorer deep links in Inspect/Replay | WS2 |
| P2-5 | P2 | Cached results labelled LIVE | Defer |
| P2-6 | P2 | `storage.ts` gunzip without `maxOutputLength` | Defer (or a 1-line fix in WS1) |
| P2-7 | P2 | `scripts/screenshots.mjs` imports Playwright from another project | WS1 (document) |
| P2-8 | P2 | 20+ tx replay match rate not measured | Defer; state the honest count |
| P2-9 | P2 | Official ME JS SDK not integrated | Defer; state it plainly |
| P2-10 | P2 | No lint configured | Defer |

---

## WS1: Run-ability and technical docs (essential, S–M)

- **Files:** new `README.md` (root); `package.json` scripts; optionally `scripts/web-start.mjs`; `packages/core/src/capsule/storage.ts:148`; `docs/CONTINUE_HERE.md` progress log.
- **Changes:**
  1. Write the root README:
     - what it is;
     - prerequisites: Node ≥ 22, pnpm 10, Foundry 1.7.1 with `anvil` on PATH;
     - exact Windows cmd steps: `pnpm install` → `pnpm contracts:check` (or `cd contracts && forge build`) → `pnpm api:build && pnpm web:build` → `pnpm start` → open `http://127.0.0.1:8787`;
     - CLI examples using artifact **paths** (`--baseline contracts\out\VaultV1.sol\VaultV1.json`);
     - offline mode `set CHAINREPLAY_OFFLINE=1`;
     - deployed addresses plus explorer links;
     - evidence tiers;
     - honest limits;
     - team name and ME ID.
  2. Make `pnpm dev` build when dist is missing, or document `pnpm build:all`. Add a single `build` script.
  3. Give a clear message when `contracts/out` is missing, so the README covers it.
  4. Optional one-line `maxOutputLength` in `storage.ts`.
- **Depends on:** nothing.
- **Acceptance tests:**
  - `git clone` to a new folder, then follow the README verbatim in **cmd.exe**: app loads; recorded inspect works; ReleaseGuard FAIL/PASS works; `pnpm test` passes;
  - `pnpm typecheck` / `pnpm test` / `node scripts\contracts-check.mjs` still pass.
- **Cut:** lint setup, 20-tx match-rate run, SDK integration.

## WS2: Targeted UI fixes, not a rebuild (essential in part, M)

- **Files:** `apps/web/src/styles.css` (`.kv`, `.grid-3`, `.menu-btn`, replay overflow); `apps/web/index.html` (move the theme script to `public/theme-init.js`); `apps/web/src/pages/Inspect.tsx` (failure summary on Overview); `Dashboard.tsx`; `Landing.tsx`; `Replay.tsx`; `Guard.tsx` (preset labels); `ui.tsx` (number/time formatters, explorer link helper).
- **Changes, in priority order:**
  1. Fix the `.kv` collapse. Stack `.kv` inside narrow cards (container query, or switch `grid-3` to 1–2 columns below about 1320 px).
  2. Add an Inspect Overview "Outcome" banner: status, decoded revert (`ZeroAmount()`), one plain sentence ("withdraw was called with amount 0; the vault rejects zero withdrawals"), and buttons for Replay and Capsule.
  3. Externalize the theme script (keeps the strict CSP).
  4. Remove "Task 06" and other internal codes from copy. Turn divergence codes into readable text with the code as a secondary label.
  5. Format numbers (`1,000,000 gas`, block `5,879,289`, ISO/UTC time).
  6. Add explorer links for tx/address/block.
  7. Rename presets to scenario names (drop "expect FAIL").
  8. Hide the hamburger at ≥ 961 px; fix the 320 px replay overflow.
  9. Landing: a four-step story (Inspect → Replay → Capsule → Guard → Anchor) with one real screenshot each; label the hero panel "Example from ME testnet".
  10. Clean the demo dataset: delete leftover `data/` test capsules and reports *on the demo machine only* (gitignored), so the Console shows a small curated set.
- **Depends on:** WS3 if the UI should show real anchored/attested state.
- **Acceptance tests:**
  - re-run the audit measurement at 320/375/390/430/768/1024/1200/1440: 0 overflow, 0 squeezed values, 0 console errors;
  - Inspect overview shows `ZeroAmount()` for `0x6460…2f34` without switching tabs;
  - no "Task 0" string in `apps/web/src`;
  - `pnpm web:build` and `pnpm test` pass.
- **Cut:** a new design system, new pages, animations, a Framer-style marketing site, component libraries.

## WS3: ME on-chain completion (strongly recommended, S; needs owner approval for each tx)

- **Files:** `docs/RUN_RECORDS.md` (new section); optionally README / UI copy.
- **Changes:**
  1. Owner reviews and approves **two** chain-400 transactions in Rabby. No key ever reaches the agent.
     - `CapsuleRegistry.anchor(contentHash, 1, 0x0)` for one real capsule (the recorded known-good or reverted-vault capsule);
     - `ReleaseAttestor.attest(codeHash, reportHash, verdict, releaseId)` for the VaultV2Fixed **PASS** report.

     Use the existing UI dialog or `cast send --browser`.
  2. Verify read-only: receipts, `isAnchored`/`isAttested` = true, the events.
  3. Record hashes, blocks and gas.
- **Depends on:** a capsule and a report chosen and frozen (their hashes must be stable). Do this **after** any WS2 change that could alter the capsule/report content, or pick existing stored ones.
- **Acceptance tests:**
  - `GET /v1/anchors/state?kind=capsule&bytes32=…` → `present:true`;
  - the same for attestation;
  - deployer nonce 9;
  - explorer pages resolve.
- **Cut:** deploying `VaultV1`/`VaultV2Broken` (the owner declined; keep it that way unless the owner changes the decision explicitly).

## WS4: Submission package (essential, M; mostly owner actions)

- **Files:** `docs/SUBMISSION.md` (PDF source text), the PDF itself (outside the repo, or under `docs/` if wanted), the video (outside the repo).
- **Changes:**
  1. Feature freeze.
  2. Final commit, `git tag harbor-2026-final`, create the GitHub repo and push. Owner decides public or private; if private, grant reviewer access.
  3. Write the PDF in English:
     - team **VINDIAMOND**, ME ID **2611291382035**;
     - who it is for, the problem, features, ME integration;
     - repo URL, final commit hash, run instructions or README link;
     - ME evidence table from `RUN_RECORDS.md` plus WS3 txs.
  4. Record a 3–5 min English-narrated video following §8 of `CONTINUE_HERE.md`: inspect `0x6460…` → decoded `ZeroAmount()` → node call tree (tier B) → replay → capsule create/verify/offline MATCH → anchor (WS3) → ReleaseGuard FAIL then PASS → attest (WS3).
  5. Upload both files to the organisers' Drive folder with the account named in their email. Open both from Drive to confirm.
- **Depends on:** WS1 (README link), WS2 (what is on screen), WS3 (on-chain evidence).
- **Acceptance tests:**
  - a fresh clone of the pushed tag builds per README;
  - the PDF has the final commit hash matching `git rev-parse harbor-2026-final`;
  - the video is 3:00–5:00 with English narration/subtitles;
  - both files open from Drive before 2026-12-21 15:59 UTC.
- **Cut:** hosted online demo (local instructions are accepted), custom domain, marketing site.

---

## Suggested order and timing

1. WS1 README and WS3 owner transactions (in parallel; WS3 needs the owner's attention).
2. WS2 fixes 1–8 (≈ half a day). Landing (9) only if time remains.
3. WS4: freeze → tag → push → record video → PDF → upload, with at least 4 hours of buffer before 15:59 UTC on Dec 21.

**What to cut first if late:** landing redesign → explorer links / number formatting → screenshot-script fix → WS3 attest (keep anchor). Never cut: README, push + tag, PDF, video.
