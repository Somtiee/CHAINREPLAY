# X post: CHAINREPLAY launch (draft for @0xVincentee)

## Thread version (standard account, 280 characters per tweet)

12 tweets. Each was checked with X’s counting rules (emoji count 2, links count 23); the longest is 275. Post tweet 1 with the video, then reply to it with each next tweet in order.

**Images:** in `submission/x-images/`, made from the same live recording as the video (X allows up to 4 per tweet). `network.jpg` is a spare.

**Video limit:** a standard account uploads at most 2 min 20 s. The full demo (4 min 19.5 s) will not attach without Premium.

### 1/12 (attach the video here)

**Images:** the demo video (see the video note above)

INTRODUCING CHAINREPLAY 🔁🧵

A transaction fails on @_MetaEarth_ and the receipt says one thing: status 0x0. No reason. No trace.

So @XdiamondOgodin1 and I built a toolkit to debug it, replay it, prove it and stop it shipping again.

Built for HARBOR 2026 🚢👇

### 2/12

**Images:** `submission/x-images/card-s1a.jpg` (real receipt: status 0x0, no reason) · `submission/x-images/card-s1b.jpg` (real debug_traceTransaction error -32601)

THE PROBLEM???

ME has no debug or trace RPC, and eth_call quietly ignores state overrides. So when something breaks, you guess.

A user reports a bug, nobody can reproduce it. You push a fix, and it quietly breaks another path that used to work.

### 3/12

**Images:** `submission/x-images/landing.jpg` (the live app)

CHAINREPLAY is a debugging, reproducible-evidence and release-assurance toolkit for smart contracts on the ME EVM.

Inspect. Replay. Resolve. Ship with confidence.

Built by team VINDIAMOND for the Developer Tools & Infrastructure track.

HOW IT WORKS 🤷

### 4/12

**Images:** `submission/x-images/inspect-revert.jpg` (ZeroAmount() explained, Tier A LIVE) · `submission/x-images/call-tree.jpg` (call tree, Tier B from the ME node)

✅ INSPECT: paste any ME tx hash and get the revert reason in plain English.

Our withdraw(0) tx comes back as ZeroAmount(), with how to fix it and the source line.

✅ CALL TREE: the full internal call tree, straight from the ME node's TraceTx endpoint.

### 5/12

**Images:** `submission/x-images/replay-match.jpg` (MATCH, gasUsed 70,379 on both sides)

✅ REPLAY STUDIO: forks ME state at the parent block on a local Anvil, re-runs the tx as the original sender and compares it with the on-chain receipt.

Our good tx: MATCH, gasUsed 70,379 on both sides.

### 6/12

**Images:** `submission/x-images/replay-divergent.jpg` (DIVERGENT 1,000,000 vs 21,455 and the named cause)

✅ HONEST DIVERGENCE: when a replay doesn't match, it says why instead of pretending.

Our reverted tx: 1,000,000 gas on-chain vs 21,455 locally, and CHAINREPLAY names the cause: Ethermint's failed-tx gas accounting.

### 7/12

**Images:** `submission/x-images/capsule-valid.jpg` (content hash verified, signature valid) · `submission/x-images/capsule-offline.jpg` (offline replay MATCH) · `submission/x-images/capsule-tampered.jpg` (one-character edit rejected) · `submission/x-images/cli-capsule.jpg` (CLI: HASH_MISMATCH and SIZE_LIMIT, exit 1)

✅ REPLAYCAPSULES: package a failure as one signed, tamper-evident file (SHA-256 + Ed25519).

Anyone can verify it and replay it offline, no network needed.

Change one character: rejected. Send a decompression bomb: refused.

### 8/12

**Images:** `submission/x-images/guard-fail.jpg` (VaultV1 to VaultV2Broken: FAIL, exit 2) · `submission/x-images/guard-pass.jpg` (VaultV1 to VaultV2Fixed: PASS) · `submission/x-images/cli-guard.jpg` (CLI exit code 2)

✅ RELEASEGUARD: before you ship V2, it checks ME compatibility (no PUSH0), diffs the ABI and replays the same scenarios on old and new code.

A "fix" that breaks partial withdrawals: FAIL, exit code 2, blocked in CI.
The correct fix: PASS, gas shown per scenario.

### 9/12

**Images:** `submission/x-images/onchain.jpg` (capsule anchored and PASS attested, read live) · `submission/x-images/contracts.jpg` (contracts deployed on chain 400)

ON ME NETWORK ⛓️

Two of our contracts are live on ME testnet (chain 400):
- CapsuleRegistry: capsule hash anchored at block 5,946,563
- ReleaseAttestor: ReleaseGuard PASS attested at block 5,946,592

Live bytecode is byte-identical to our build.

### 10/12

**Images:** `submission/x-images/card-s6c.jpg` (what an on-chain record proves, and what it doesn't)

Honest status: everything runs on ME testnet today.

An on-chain record proves this address submitted this hash at this block. Not who wrote it, and not that the contract is secure. The app says so next to every anchor.

CHAINREPLAY is read-only and never asks for your keys.

### 11/12

**Images:** `submission/x-images/card-end.jpg` (live app, GitHub, network, team)

Try it 👇

Live app: chainreplay.onrender.com (free instance, give it a minute to wake up)
Source: github.com/Somtiee/CHAINREPLAY

There's also a CLI and an API, so it drops straight into CI.

### 12/12

**Images:** no image (keeps the feedback question clean)

I'd love your honest feedback:

If you build on ME, what would you reach for first: inspect, replay or ReleaseGuard?

Would a signed ReplayCapsule make bug reports easier to act on?

CHAINREPLAY: Inspect. Replay. Resolve. Ship with confidence.

@_MetaEarth_ HARBOR 2026

---

## Single long post (needs X Premium)

Attach: `submission/CHAINREPLAY_HARBOR_DEMO.mp4` (4 min 19.5 s; uploads over 2 min 20 s need X Premium, which the ARCIVE walkthrough post already used).
Handles checked on X 2026-12-20: @_MetaEarth_ (Meta Earth, verified), @XdiamondOgodin1.
Every number below comes from our run records or today's recording.

---

INTRODUCING CHAINREPLAY 🔁🧵

A smart contract transaction fails on @_MetaEarth_ and the receipt tells you one thing: status 0x0. No reason. No trace. Nothing else.

THE PROBLEM???
ME has no debug or trace RPC, and eth_call quietly ignores state overrides. So when something breaks, you guess. A user reports a bug, nobody can reproduce it. You push a fix, and it quietly breaks another path that used to work. On ME today there's no proper way to answer "why did this fail?" or "is this release safe to ship?"

So my co-builder @XdiamondOgodin1 and I built CHAINREPLAY as team VINDIAMOND for the Meta Earth HARBOR 2026 Hackathon (Developer Tools & Infrastructure track).

CHAINREPLAY is a debugging, reproducible-evidence and release-assurance toolkit for smart contracts on the ME EVM.
Inspect. Replay. Resolve. Ship with confidence.

HOW IT WORKS 🤷
✅ INSPECT: paste any ME tx hash and get the revert reason in plain English. Our withdraw(0) tx comes back as ZeroAmount(), with how to fix it and the source line
✅ CALL TREE: the full internal call tree, straight from the ME node's TraceTx endpoint
✅ REPLAY STUDIO: forks ME state at the parent block on a local Anvil, re-runs the tx as the original sender and compares it to the on-chain receipt. Our good tx: MATCH, gasUsed 70,379 on both sides
✅ HONEST DIVERGENCE: when the replay doesn't match, it says why instead of pretending. Our reverted tx: 1,000,000 gas on-chain vs 21,455 locally, and CHAINREPLAY names the cause (Ethermint's failed-tx gas accounting)
✅ REPLAYCAPSULES: package a failure as one signed, tamper-evident file (SHA-256 + Ed25519). Anyone can verify it and replay it offline, with no network at all. Change one character and it's rejected. Send a decompression bomb and it's refused
✅ RELEASEGUARD: before you ship V2, it checks ME compatibility (no PUSH0), diffs the ABI and replays the same scenarios on old and new code. A "fix" that breaks partial withdrawals = FAIL, exit code 2, blocked in CI. The correct fix = PASS, with gas for every scenario

ON ME NETWORK ⛓️
Two of our own contracts live on ME testnet (chain 400):
- CapsuleRegistry: anchors a capsule's hash on-chain (anchored at block 5,946,563)
- ReleaseAttestor: records a ReleaseGuard verdict for a contract's code hash (PASS attested at block 5,946,592)
Live bytecode is byte-identical to our build. Every tx was signed in our own wallet. CHAINREPLAY itself is read-only and never asks for your keys.

Honest status: everything runs on ME testnet today. An on-chain record proves this address submitted this hash at this block. It doesn't prove who wrote it or that the contract is secure, and the app says so next to every anchor. Replay is a local re-execution, labelled tier C, never passed off as the on-chain record.

The demo video shows the live app end to end: inspect → call tree → replay MATCH and DIVERGENT → capsule create, verify, offline replay and tamper rejection → ReleaseGuard FAIL vs PASS → the records on ME.

Live app: chainreplay.onrender.com (free instance, give it a minute to wake up)
Source: github.com/Somtiee/CHAINREPLAY
Also a CLI and an API, so it fits straight into CI.

I'd love your honest feedback: If you build on ME, which would you reach for first: inspect, replay or ReleaseGuard? Would a signed ReplayCapsule make your bug reports easier to act on? What should ReleaseGuard check next?

CHAINREPLAY: Inspect. Replay. Resolve. Ship with confidence.

Built by VINDIAMOND (@0xVincentee x @XdiamondOgodin1) for @_MetaEarth_ HARBOR 2026 🚢

---

## Fact sources

| Claim | Source |
|---|---|
| status 0x0, no trace RPC, eth_call ignores overrides | `submission/tools/work/real/receipt.json`, `debug.json` (real ME responses, 2026-12-20); `docs/CONTINUE_HERE.md` network facts |
| ZeroAmount(), MATCH 70,379, DIVERGENT 1,000,000 vs 21,455 | hosted app, recorded 2026-12-20 (video scenes 2–3) |
| Tamper and decompression-bomb rejection, FAIL exit 2 / PASS | hosted app and CLI, recorded 2026-12-20 (video scenes 4–5) |
| Blocks 5,946,563 and 5,946,592; byte-identical bytecode | `docs/RUN_RECORDS.md`, `docs/FINAL_RELEASE_REPORT.md` |
| Team and track | `docs/CONTINUE_HERE.md` |

No hashtag is included: the HARBOR page and Meta Earth's recent posts didn't show an official one. Add it if the organisers announced one.
