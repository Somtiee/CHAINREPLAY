# HARBOR 2026: requirements and compliance plan

Source: https://www.mec.me/en-US/hackathon/harbor, read 2026-12-06. Quotes are kept short. Re-check the live page before submitting because it may change.

## 1. Status as of 2026-12-06

| Item | Official value | Status today |
|---|---|---|
| Event period | 2026-11-16 to 2027-01-05 | Running |
| Registration opened | 2026-11-16 02:00 UTC | — |
| Technical training (workshop) | 2026-11-23 | Past. Ask for the recording |
| **Registration deadline** | **2026-11-29 15:59 UTC**. The FAQ separately says registration *details* could be edited until 2026-11-27 15:59 UTC | **CLOSED.** Team confirmed registered, with ME ID advanced certification for all members (2026-12-06) |
| **Submission deadline** | **2026-12-21 15:59 UTC**. Work "can be updated until" the same time | 15 days left on 2026-12-06 |
| Work review | 2026-12-24. Judging uses "the version submitted by the deadline" | — |
| Results / Demo Day | 2027-01-15 06:00–08:30 UTC | Attending is not required to be judged |
| Submission method | Organiser email to the team (seen 2026-12-16): upload **one English project summary PDF** and **one demo video** to the team's Google Drive folder, signed in with the account named in that email | **Known.** Confirm folder access early |

## 2. Eligibility

- Team of **2–5 members**. **Every member** must complete **ME ID advanced certification**.
- The captain registers with a Google account and must keep the edit link.
- **One entry per team.**
- Allowed project types: apps, games, plugins, **tools**, Rollapps, "provided at least one core functional feature runs on ME Network".
- Existing projects are allowed, but "evaluation will be based solely on the new outcomes from this event", shown through commit records. This repository was empty on 2026-12-06, so **all CHAINREPLAY work is new.**
- Open source is not required. A private repository must grant reviewers access and include run instructions and the final commit.
- All materials must be in **English** and use the **team name and team leader's ME ID** from registration.

## 3. Track

**Developer Tools and Infrastructure.** The official scope lists "development and deployment tools; Rollapp Build and Register; on-chain data query, analysis, and visualization." CHAINREPLAY's transaction investigation, replay, release assurance and observability fit the first and third items directly. All four tracks are ranked together.

## 4. Submission checklist

**S1, S2, S4, S5 and S6 all go into the single summary PDF.** S3 is the second uploaded file. The PDF needs four sections: team details, project overview, code and how to try it, ME Network evidence.


| # | Required item | CHAINREPLAY deliverable | Owner / when |
|---|---|---|---|
| S1 | **Project description:** target users, problems solved, core features, **ME access methods** | `docs/SUBMISSION.md`, generated from ARCHITECTURE and the capability matrix. Must list every ME interface used: EVM JSON-RPC, Hub REST/RPC, Ethermint TraceTx over ABCI, official JS SDK, on-chain CapsuleRegistry | Dec 18 |
| S2 | **Code repository:** link, **final commit**, execution instructions | Public GitHub repo, tagged `harbor-2026-final`, README with Windows cmd and Linux setup | Dec 20 |
| S3 | **Demo video:** 3–5 min, English narration or subtitles, core features and workflow | Script follows INSPECT → UNDERSTAND → REPRODUCE → FIX → TEST → VERIFY → RELEASE on a real ME testnet tx | Record Dec 19 |
| S4 | **Experience mode:** online entry **or** local instructions | Both: hosted web app plus `pnpm dev` / Docker instructions | Dec 19 |
| S5 | **Run records:** contract, transaction or call records **on ME Network** | CapsuleRegistry and ReleaseGuard attestation contract deployed on ME testnet (chain 400), anchor txs, explorer links, and a list of ME txs inspected and replayed | **Deploy by Dec 9** to lower risk |
| S6 | Team name and leader ME ID on all materials | Team **VINDIAMOND**, leader ME ID **2611291382035**. Must match the registration exactly, including capitalisation | Every deliverable |

## 5. Judging criteria → engineering deliverables

| Criterion (weight) | What the judges look for | CHAINREPLAY deliverables | Acceptance criteria |
|---|---|---|---|
| **Technical Implementation (30)** | Feature completeness, code quality, system stability | Strict-TypeScript monorepo. Tested adapters, replay engine, capsule library and regression engine. CI on Windows and Linux. Graceful handling of a rate-limited or unavailable upstream | ≥80% line coverage on `core`, `capsule`, `replay` and `releaseguard`. All demo flows pass end-to-end against live testnet **and** against recorded fixtures. No unhandled promise rejections. Every RPC failure shows a typed error in the UI |
| **ME Application (25)** | Depth of integration with ME capabilities | (1) EVM JSON-RPC inspection. (2) **Ethermint TraceTx over ABCI**: real historical traces that public JSON-RPC does not expose. (3) Hub REST: Cosmos↔EVM hash correlation, Hub tx view, EVM and fee-market params. (4) Official **meta-earth-js-sdk** for status, Cosmos tx lookup and EVM contract info. (5) **On-chain CapsuleRegistry and ReleaseGuard attestations** on ME EVM. (6) ME-specific checks such as London-only EVM (PUSH0) and legacy chain-ID receipts | Every ME call is wrapped in `packages/me-adapter` with tests. ≥10 run records on ME testnet. The submission lists each ME interface with an evidence link |
| **Product Value (20)** | Solves a real need, can be shipped | ME testnet has no public tracer endpoint, so devs can't see *why* a tx failed. CHAINREPLAY gives traces, a reproducible local replay, shareable capsules and regression gates | Works on arbitrary real ME txs, not only our fixtures. CLI usable in CI |
| **Innovation (15)** | Uniqueness of concept or solution | **ReplayCapsules**: portable, content-addressed, signed debugging packages that replay offline from embedded pre-state and are anchored on-chain. **ReleaseGuard**: replays historical production traffic against a candidate version and records a signed verdict on-chain | Anyone can verify a capsule offline (hash, signature, deterministic replay) and against the chain (anchor) |
| **User Experience (10)** | Seamless interaction, easy onboarding | Paste a tx hash and see the answer within 3 s for inspection and 30 s for replay. Evidence-tier badges. No wallet needed to inspect. A wallet is needed only to anchor | First-time user reaches a decoded failure explanation in ≤3 clicks. Lighthouse accessibility ≥90 |

## 6. Compliance risks

| Risk | Impact | Mitigation |
|---|---|---|
| Registration or certification lapses | Disqualification | Resolved: the team confirmed both on 2026-12-06. Keep the captain's edit link safe |
| Wrong Google account or no upload access to the Drive folder | Missed deadline | Sign in with the account named in the email and confirm access before Dec 20 |
| Public HTTPS endpoints throttle or block our hosted app | Demo failure in front of judges | Endpoint failover, response caching, recorded fixture mode clearly labelled "recorded", and a pre-recorded video |
| Organizers change or close the raw-IP endpoint TraceTx relies on | Loss of tier-B traces | Fall back automatically to tier C (local fork replay), which needs only standard `eth_*` |
| Judges cannot run locally on Windows | Lower UX and Tech score | Test setup on Windows; Docker as an alternative |
