# CHAINREPLAY final submission checklist

**Deadline:** 2026-12-21 15:59 UTC.
**Submission:** two files (summary PDF and demo video) uploaded to the team's Google Drive folder. The folder link and account are in the organisers' email; they are deliberately not in this repository.

**Status markers:**
- **[x]** done and verified;
- **[ ]** still to do;
- **[owner]** needs the owner's own action or approval.

## A. Code and repository

- [x] All intended source changes are committed on `main`. Code is frozen at `7a5b8fe`; later commits change documentation and evidence only.
- [x] Full regression passed on 2026-12-20: 267 passed, 8 skipped, 0 failed; Foundry 32/32; builds; browser checks ([FINAL_TEST_RESULTS.md](FINAL_TEST_RESULTS.md)).
- [x] A fresh clone builds, tests and starts in Windows Command Prompt by following the README.
- [x] `.env.example` contains no secrets; `.secrets/` and `.env` are gitignored and were never committed.
- [x] Local annotated tag `harbor-2026-final` on the release commit.
- [x] GitHub repository: https://github.com/Somtiee/CHAINREPLAY (given by the owner).
- [x] Owner gave permission to push; `main` and `harbor-2026-final` pushed. Commands used:

  ```bat
  git remote add origin <repository-url>
  git push -u origin main
  git push origin harbor-2026-final
  ```
- [ ] **[owner]** If the repository is private, grant the reviewers access.
- [x] After the push, the remote tag was checked against `git rev-parse harbor-2026-final^{commit}`.
- [x] Deployed on Render from `render.yaml`: **https://chainreplay.onrender.com**. All main features checked on the hosted URL ([DEPLOYMENT.md](DEPLOYMENT.md)). The URL is in the README.
- [ ] Put the live demo URL in the PDF.

## B. ME network evidence (for the PDF)

- [x] Contracts on chain 400, byte-verified on 2026-12-20:
  - `CapsuleRegistry` `0x9085f251f2818af189d99F00891563B43aBaa388`;
  - `ReleaseAttestor` `0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa`;
  - `VaultV2Fixed` `0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc`.
- [x] Anchor tx `0x30fe2dc2b6b82daa04db315c9f837427bfa121388391b2737b1457bcda0cb0e8` (block 5,946,563, success).
- [x] Attest tx `0x870ca7b8566002a56af889a21d3bb41c7fa35e9ef135f40f423ca14441a76373` (block 5,946,592, success).
- [x] Deliberate revert tx `0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34`.
- [x] Explorer base `https://www.explorer-testnet.me/` (`/tx/<hash>`, `/address/<addr>`); all six links return HTTP 200.
- [x] Network identity: ME testnet, EVM chain ID 400, Hub `mechain_400-1`. Testnet only; no mainnet use.

## C. Summary PDF (not produced yet; stopped by instruction)

- [ ] Team name **VINDIAMOND** and team leader ME ID **2611291382035**, spelled exactly.
- [ ] Overview: who it is for, the problem, the main features, how it uses ME (README §1–§6).
- [ ] Repository link, **final commit hash**, run instructions (README §9), and the live demo https://chainreplay.onrender.com (note the free-tier wake-up of about a minute).
- [ ] ME evidence from section B, with explorer links.
- [ ] Known limitations from README §15, stated plainly.
- [ ] Use only claims backed by [FINAL_RELEASE_REPORT.md](FINAL_RELEASE_REPORT.md). Do **not** claim:
  - a gas profiler, contract playground, separate simulation engine, accounts or a hosted demo;
  - SDK runtime integration;
  - that on-chain records prove authorship.
- [ ] Screenshots from `artifacts/final-ui/` (final build), not `docs/screenshots/` (pre-redesign).

## D. Demo video, 3–5 minutes (not produced yet; stopped by instruction)

- [ ] English narration or subtitles.
- [ ] Story (CONTINUE_HERE §8):
  1. inspect the failed vault tx;
  2. decoded reason and node call tree;
  3. local replay;
  4. capsule create, verify and tampered-reject;
  5. on-chain anchor;
  6. ReleaseGuard FAIL, then PASS;
  7. the attestation on chain.
- [ ] Say which panels are LIVE, LOCAL (Anvil), RECORDED or DEMO (local vault fixtures).
- [ ] Do not show any wallet secret. Do not send a transaction on camera without the owner's decision.
- [ ] Scenarios and screenshots to reuse: [VIDEO_EVIDENCE_INDEX.md](VIDEO_EVIDENCE_INDEX.md).

## E. Upload

- [ ] **[owner]** Sign in to Drive with the account named in the organisers' email.
- [ ] **[owner]** Upload the PDF and the video. Open both from the Drive folder to confirm they play and render.
- [ ] Leave at least 4 hours of buffer before 2026-12-21 15:59 UTC.

## F. Hard stop (in force)

- No new features.
- No contract redeployment.
- No wallet signing or transaction broadcast by the agent.
- No mainnet.
- No publication without the owner's approval.
- No redesign after the UI gate.
