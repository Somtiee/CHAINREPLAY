# CHAINREPLAY · HARBOR 2026 submission checklist

Prepared 2026-12-20. Items marked **[owner]** need the team captain; nothing has been uploaded or submitted.

## Deadline and where to submit

- **Deadline: 2026-12-21 15:59 UTC** (HARBOR page: "Submission Deadline 2026/12/21 15:59 (UTC+0)"; the organisers' email gives the same time). Entries can be edited until then through the edit link received at submission.
- **How:** the organisers' email to the team asks for **two files** uploaded to the team's **Google Drive folder**: one project summary PDF in English and one 3–5 minute demo video. Source: that email, recorded in `docs/CONTINUE_HERE.md` §2. The folder link and the Google account it is shared with are in the email, not in this repository.
- The public HARBOR page says the submission portal "will be announced via community channels". Check the HARBOR Telegram/Discord/X before the deadline in case a form is also required.

## Files to upload

| File | Path | Checked |
|---|---|---|
| Demo video (3–5 min, English narration and subtitles) | `submission/CHAINREPLAY_HARBOR_DEMO.mp4` | see "Verification" |
| Project summary PDF (English) | `submission/CHAINREPLAY_HARBOR_PROJECT.pdf` | see "Verification" |
| Optional: subtitles file | `submission/CHAINREPLAY_SUBTITLES.srt` | same timings as the burned-in subtitles |

Supporting material (keep, not required for upload): `submission/CHAINREPLAY_DEMO_SCRIPT.md` (timed script), `submission/evidence/` (the capsule files used in the video), `submission/tools/` (how the video and PDF were produced).

## Required submission items (HARBOR "Submission Requirements")

| Requirement | Our answer | Status |
|---|---|---|
| Project description: target users, problems solved, core features, ME access methods | PDF sections 2–10; README §1–5 | ready |
| Code repository: link, final commit, execution instructions | https://github.com/Somtiee/CHAINREPLAY · release commit `3e563320aa50935b40e7f303504c9b407d74a482` (tag `harbor-2026-final`) · README §9, PDF §16 | ready |
| Private repository review access | Not needed: the repository is public | n/a |
| Demo video, 3–5 min, English narration or subtitles | `CHAINREPLAY_HARBOR_DEMO.mp4`, 4 min 20 s, both narration and subtitles | ready |
| Online experience or local execution instructions | Both: https://chainreplay.onrender.com and README §9 / PDF §16 | ready |
| Run records on ME Network | PDF §12; `docs/RUN_RECORDS.md`: 3 contracts, 4 vault calls, the deliberate revert, 1 anchor, 1 attestation on chain 400 | ready |
| All materials in English | Video, subtitles, PDF, README | ready |
| Team name and team leader ME ID matching registration | **VINDIAMOND**, **2611291382035** (from `docs/CONTINUE_HERE.md`; on the PDF cover, every PDF footer, and the video's end card shows the team name) | **[owner] confirm it matches the registration form exactly** |

## Key facts to paste into any form

- **Project:** CHAINREPLAY: Inspect. Replay. Resolve. Ship with confidence.
- **Track:** Developer Tools and Infrastructure
- **One-line description:** Debugging, reproducible evidence and release assurance for MetaEarth EVM contracts: explains failed transactions, replays them on a local fork, packages signed tamper-evident ReplayCapsules, and blocks regressing releases with ReleaseGuard.
- **Live demo:** https://chainreplay.onrender.com (free instance: allow about a minute for the first load after idle)
- **Launch post on X:** https://x.com/0xVincentee/status/2134704777695035723
- **Repository:** https://github.com/Somtiee/CHAINREPLAY
- **Final (release) commit:** `3e563320aa50935b40e7f303504c9b407d74a482`
- **Run locally (Windows cmd):** `git clone https://github.com/Somtiee/CHAINREPLAY.git chainreplay`, `cd chainreplay`, `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm start`, open http://127.0.0.1:8787/ (needs Node 22+, pnpm 10.30.1, Foundry 1.7.1)
- **ME records (chain 400):**
  - CapsuleRegistry `0x9085f251f2818af189d99F00891563B43aBaa388`
  - ReleaseAttestor `0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa`
  - VaultV2Fixed `0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc`
  - Deliberate revert `0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34`
  - Capsule anchor `0x30fe2dc2b6b82daa04db315c9f837427bfa121388391b2737b1457bcda0cb0e8`
  - ReleaseGuard PASS attestation `0x870ca7b8566002a56af889a21d3bb41c7fa35e9ef135f40f423ca14441a76373`

## Manual steps for the captain

1. **[owner]** Watch `CHAINREPLAY_HARBOR_DEMO.mp4` once, start to end, with sound.
2. **[owner]** Open `CHAINREPLAY_HARBOR_PROJECT.pdf` and confirm the team name and ME ID match the registration.
3. **[owner]** Sign in to Google Drive with the account named in the organisers' email, open the team folder from that email, and upload the PDF and the MP4. Then open both from Drive to confirm they play and display.
4. **[owner]** If a submission form is announced, use the facts above and save the edit link.
5. **[owner]** Before judging, open https://chainreplay.onrender.com once to wake it. If ME's proxy starts rate-limiting the shared Render IP, set `CHAINREPLAY_OFFLINE=1` in Render's Environment tab so the recorded examples keep working.
6. **[owner, optional]** Commit and push the `submission/` folder. `submission/tools/work/` (322 MB of recorded frames) is git-ignored and should stay out of the repository. Committing changes the latest commit hash; the PDF names the **release commit** `3e56332…` (the code that was tested and deployed), which stays correct. Do not move the `harbor-2026-final` tag.

## Verification (2026-12-20)

Filled in from the checks run on the final files; see the summary in the hand-off message.

| Check | Result |
|---|---|
| Video container and tracks | MP4 (ISO BMFF, moov before mdat), H.264 High 1920 × 1080 30 fps + AAC-LC 48 kHz stereo |
| Video duration | 4 min 19.5 s (between 3 and 5 min) |
| Video plays start to end in a browser decoder | yes (Edge: metadata read, full playback reached `ended`, no decode error) |
| Subtitles | 48 cues, English, burned in and as `.srt`, timed from the same timeline as the narration |
| PDF | 10 A4 pages, opens, text selectable, no content overflow, 10 screenshots from today's live recording |
| Claims | every number in the video and PDF traced to a run in this session or to `docs/RUN_RECORDS.md` / `docs/FINAL_TEST_RESULTS.md` |
