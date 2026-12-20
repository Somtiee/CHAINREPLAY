# CHAINREPLAY · HARBOR 2026 demo video script

**Video:** `submission/CHAINREPLAY_HARBOR_DEMO.mp4` · **4 min 19.5 s** (259.5 s) · 1920 × 1080 · 30 fps · H.264 + AAC
**Narration:** English (Windows offline voice "Microsoft David"). **Subtitles:** English, burned in, and as `submission/CHAINREPLAY_SUBTITLES.srt`.
**Team:** VINDIAMOND · **Team leader ME ID:** 2611291382035 · **Track:** Developer Tools and Infrastructure

## How the footage was made

- Everything on screen is the real application: the live deployment **https://chainreplay.onrender.com** (release commit `3e563320aa50935b40e7f303504c9b407d74a482`), connected to ME testnet chain 400, recorded on 2026-12-20.
- A script drove a browser like a user (real clicks, real typing; a visible cursor marks each click) and recorded the rendered frames. Nothing was mocked, and no result was edited.
- Waits for live network calls (inspect, trace, replay, capsule creation, ReleaseGuard runs) are shortened in the edit. The video says so on screen, with the real duration, for example "live request · 7.3 s real time, shortened".
- Terminal segments show the actual output of the CLI commands, run locally from the repository at the release commit. Exit codes are the real exit codes.
- The three title cards in the opening show real ME responses captured the same day (`eth_getTransactionReceipt` and `debug_traceTransaction` for `0x6460…2f34`).
- Evidence labels on screen: **LIVE ME NETWORK DATA** (scenes 2 and 6), **LOCAL RE-EXECUTION · TIER C** (scene 3), **PORTABLE EVIDENCE** (scene 4), **LOCAL SIMULATION · TIER D** (scene 5).
- No wallet, key, seed phrase or personal data appears. No transaction is sent.
- Pipeline (all local, no paid services): `submission/tools/record.mjs` → `tts.ps1` → `compose.mjs` (WebCodecs H.264/AAC, own MP4 muxer) → `make-script.mjs`.

## Timed script

| Time | Scene | On screen | Voice-over |
|---|---|---|---|
| 0:00–0:07 | **1 · The problem** | Title card with the real `eth_getTransactionReceipt` response for `0x6460…2f34` from ME testnet: `status 0x0`, empty logs, no reason. | Blockchain transactions fail. On MetaEarth, the receipt says status 0x0, and nothing about why. |
| 0:07–0:14 |  | Title card with the real ME response to `debug_traceTransaction`: error `-32601` "does not exist/is not available". | ME has no debug or trace RPC, and eth_call silently ignores state overrides. |
| 0:14–0:20 |  | Title card: bug reports cannot be reproduced; one fix breaks another path. | Bug reports can't be reproduced or checked, and one fix can quietly break another path. |
| 0:20–0:28 |  | The live landing page at chainreplay.onrender.com. | CHAINREPLAY: inspect, replay, resolve, and ship with confidence. |
| 0:28–0:34 | **2 · Live ME Network inspection**<br>_LIVE ME NETWORK DATA_ | Click **Open the console**. Zoom on the ME testnet card: connected, chain 400, latest block, TraceTx reachable. | This is the live deployment at chainreplay.onrender.com, connected to MetaEarth testnet, EVM chain 400. |
| 0:34–0:40 |  | Click **ME Network** in the sidebar. Live probe completes; zoom on the health card (chain 400, Hub `mechain_400-1`, block height, TraceTx reachable). | The network page probes the RPC, the Hub, and the node's TraceTx endpoint in real time. |
| 0:40–0:46 |  | Click **Inspect**; type the full hash `0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34`. | We paste a real transaction from our run records: a withdraw(0) we sent to our vault on ME. |
| 0:46–1:00 |  | Click **Inspect**. The live lookup is shortened on screen (real time shown). Zoom on the revert banner: `ZeroAmount()`, explanation, how to fix, source line, approximation note. | Result: withdraw(uint256) reverted with ZeroAmount(), explained in plain language, with the fix and the source line. The reason is recovered by re-running the call at the parent block, and labelled as an approximation. |
| 1:00–1:05 |  | Zoom on the status chip and the **Tier A** / **LIVE** badges. | Tier A, LIVE: the historical record, read from the ME network. |
| 1:05–1:15 |  | Open the **Call tree** tab, click **Fetch call tree**. Zoom on **Tier B · node TraceTx**, LIVE, source `118.175.0.249:26657`. | The call tree comes from the MetaEarth node itself, through Ethermint TraceTx: tier B, with no debug RPC needed. |
| 1:15–1:22 | **3 · Replay Studio**<br>_LOCAL RE-EXECUTION · TIER C · forked from live ME state_ | Click **Replay Studio**. Zoom on "What the replay applies" (fork at parent block, original environment, London rules, loopback only). | Replay Studio forks ME state at the transaction's parent block on a local Anvil node, with the original block environment. |
| 1:22–1:30 |  | Type `0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f`, click **Replay**. The fork replay runs on the server's Anvil (shortened on screen, real time shown). | It re-executes the transaction as the original sender, then compares the result with the on-chain receipt. |
| 1:30–1:40 |  | Zoom on **MATCH** and the comparison table: status success/success, gasUsed 70,379/70,379, logs 1/1. | This successful transaction gives MATCH: same status, same logs, and exactly the same gas used, 70,379. |
| 1:40–1:55 |  | Type `0x6460…2f34`, click **Replay**. Zoom on **DIVERGENT**, gasUsed 1,000,000 vs 21,455, and the reasons `gas-used-mismatch` and `ethermint-failed-tx-gas-accounting`. | Our reverted transaction is DIVERGENT on gas: ME charged 1,000,000, local execution used 21,455. CHAINREPLAY names the cause, Ethermint's failed-transaction gas accounting, instead of calling it a match. |
| 1:55–2:05 |  | Zoom on the column headers **On-chain · Tier A** and **Local replay · Tier C**. | On-chain values are tier A. The replay is tier C: a fresh local re-execution, never presented as the historical trace. |
| 2:05–2:13 | **4 · ReplayCapsules**<br>_PORTABLE EVIDENCE · signed capsule, offline tier C replay_ | Click **ReplayCapsules**, then **New capsule**; type the transaction hash, title and tags. | To share an investigation, we package the transaction as a ReplayCapsule. |
| 2:13–2:24 |  | Click **Create capsule**. Zoom on **Created · signed · Ed25519** and the content hash. Click **Download** (a real `.rcap.json.gz` file is saved). | One file: transaction, receipt, block context and the node's prestate, hashed with SHA-256 over canonical JSON and signed with Ed25519. We download it. |
| 2:24–2:30 |  | Click **Import & verify** and choose the downloaded file. Zoom on the integrity checks: content hash verified, signature valid. | Importing the original file: content hash verified, signature valid. |
| 2:30–2:39 |  | Open the capsule, click **Replay offline**. Zoom on **MATCH**, Tier C · offline Anvil, gasUsed 70,379, and the reported nonce adjustment. | With the prestate inside, it replays offline, with no network: MATCH, gas 70,379. A nonce adjustment is reported openly. |
| 2:39–2:47 |  | Import a copy with one character changed (title HARBOR demo -> HARBOR dem0). Zoom on the rejection: the recomputed SHA-256 does not match. | Now one character inside the capsule is changed: the import is rejected because the recomputed hash no longer matches. |
| 2:47–2:52 |  | Import an 8 KB gzip file that expands to 8 MB. Zoom on the rejection by the decompression-bomb guard. | An 8 KB file that expands to 8 MB is refused by the decompression-bomb guard before it is processed. |
| 2:52–2:59 |  | Terminal (actual local CLI output): `capsule verify` on both files prints `HASH_MISMATCH` and `SIZE_LIMIT`; `echo %ERRORLEVEL%` prints 1. | The CLI gives the same verdicts: HASH_MISMATCH and SIZE_LIMIT, exit code 1. |
| 2:59–3:04 | **5 · ReleaseGuard**<br>_LOCAL SIMULATION · TIER D · vault fixtures on local Anvil_ | Click **ReleaseGuard**. Zoom on **Compare builds**. | ReleaseGuard checks a candidate build against the released one before it ships. |
| 3:04–3:14 |  | Click the **Broken fix** preset (VaultV1 → VaultV2Broken). Zoom on the build cards (793 bytes, evm paris, 9 ABI entries). | It checks ME compatibility, such as PUSH0, diffs the ABI, and replays the same scenarios on both versions with identical state. |
| 3:14–3:24 |  | Click **Run ReleaseGuard**. Zoom on **FAIL** (exit 2, Tier D, signed) and the differential replay table: partial-withdraw REGRESSED (success 107,365 → revert 90,929), full-withdraw FIXED, zero-withdraw PRESERVED. | VaultV1 → broken fix: FAIL. Partial withdrawal regressed from success to revert; gas is shown for each side. |
| 3:24–3:32 |  | Click **Correct fix**, run again. Zoom on **PASS** (exit 0) and the table: PRESERVED, FIXED, PRESERVED. | VaultV1 → correct fix: PASS. The full-withdraw bug is fixed and every other scenario is preserved. |
| 3:32–3:43 |  | Terminal (actual local CLI output): `guard` VaultV1 → VaultV2Broken prints the FAIL report; `echo %ERRORLEVEL%` prints 2. | The vault versions are local test fixtures (tier D). The verdict is signed, and the CLI exits with code 2 on FAIL, so it can block a release script. |
| 3:43–3:52 | **6 · ME Network evidence**<br>_LIVE ME NETWORK DATA · chain 400 contract reads_ | Click **ME Network**; zoom on "Contracts deployed on chain 400" (CapsuleRegistry, ReleaseAttestor, VaultV2Fixed). | CapsuleRegistry and ReleaseAttestor are deployed on ME chain 400; their live bytecode matches our build byte for byte. |
| 3:52–4:01 |  | Click **Console**; zoom on **On-chain evidence**: ReplayCapsule anchored (block 5,946,563, `0x30fe…b0e8`) and ReleaseGuard PASS attested (block 5,946,592, `0x870c…6373`), read live. | The failed transaction's capsule is anchored on ME, and the ReleaseGuard PASS report is attested. Both are read live from chain 400. |
| 4:01–4:09 |  | Title card: what an on-chain record proves, and what it does not. | A record proves which address submitted which hash, at which block. Not who authored the data, and not that it is true. |
| 4:09–4:18 |  | End card: live demo URL, GitHub repository, network, team VINDIAMOND. | CHAINREPLAY: debugging, reproducible evidence and safer releases for MetaEarth developers. Team VINDIAMOND. |

## Scene timing

| Scene | Start | Length |
|---|---|---|
| 1. The problem | 0:00 | 28 s |
| 2. Live ME Network inspection | 0:28 | 47 s |
| 3. Replay Studio | 1:15 | 50 s |
| 4. ReplayCapsules | 2:05 | 55 s |
| 5. ReleaseGuard | 2:59 | 44 s |
| 6. ME Network evidence | 3:43 | 36 s |

## Spoken narration (exact text sent to the voice)

- **0:00** Blockchain transactions fail. On MetaEarth, the receipt says status zero, and nothing about why.
- **0:07** M E has no debug or trace R P C, and what-if calls silently ignore state overrides.
- **0:14** Bug reports can't be reproduced or checked. And one fix can quietly break another code path.
- **0:20** Chain Replay fixes that. Inspect, replay, resolve, and ship with confidence.
- **0:28** This is the live deployment, connected to the MetaEarth testnet, E V M chain four hundred.
- **0:34** The network page probes the R P C, the Hub, and the node's trace endpoint, in real time.
- **0:40** We paste a real transaction from our run records: a withdraw of zero that we sent to our vault on M E.
- **0:46** The answer: withdraw reverted with the custom error Zero Amount, explained in plain language, with the fix and the source line. The reason is recovered by re-running the call at the parent block, and it is labelled as an approximation.
- **1:00** Tier A, live: the historical record, read from the M E network.
- **1:05** And the call tree comes from the MetaEarth node itself, through Ethermint's trace query. That's tier B, with no debug R P C needed.
- **1:15** Replay Studio forks M E state at the parent block, on a local Anvil node, with the original block environment.
- **1:22** It re-executes the transaction as the original sender, and compares the result with the on-chain receipt.
- **1:30** This successful transaction is a match: same status, same logs, and exactly the same gas, seventy thousand three hundred seventy nine.
- **1:40** Our reverted transaction is divergent on gas. M E charged one million, local execution used about twenty one thousand. Chain Replay names the cause, Ethermint's gas accounting for failed transactions, instead of calling it a match.
- **1:55** The on-chain column is tier A. The replay is tier C: a fresh local re-execution, never presented as the historical trace.
- **2:05** To share an investigation, we package the transaction as a Replay Capsule.
- **2:13** One file: the transaction, receipt, block context and the node's pre-state. It is hashed over canonical JSON, and signed. We download it.
- **2:24** Importing the original file: the content hash is verified, and the signature is valid.
- **2:30** Because the pre-state is inside, it replays offline, with no network at all, and matches again. A nonce adjustment is reported openly.
- **2:39** Now we change a single character inside the capsule. Rejected: the recomputed hash no longer matches.
- **2:47** And an eight kilobyte file that expands to eight megabytes is refused by the decompression bomb guard.
- **2:52** The command line gives the same verdicts, hash mismatch and size limit, with exit code one.
- **2:59** Release Guard checks a candidate build against the released one, before it ships.
- **3:04** It checks M E compatibility, such as push zero, compares the A B I, and replays the same scenarios on both versions, with identical state.
- **3:14** Vault version one, against a broken fix: fail. The partial withdrawal regressed from success to revert, with the gas shown for each side.
- **3:24** Against the correct fix: pass. The full withdrawal bug is fixed, and every other scenario is preserved.
- **3:32** These vault versions are local test fixtures, tier D. The verdict is signed, and the command line exits with code two on fail, so it can block a release script.
- **3:43** Our Capsule Registry and Release Attestor contracts are deployed on M E chain four hundred, and their live bytecode matches our build, byte for byte.
- **3:52** The failed transaction's capsule is anchored on M E, and the Release Guard pass report is attested. Both are read live from chain four hundred.
- **4:01** A record proves which address submitted which hash, at which block. Not who authored the data, and not that it is true.
- **4:09** Chain Replay. Debugging, reproducible evidence, and safer releases for MetaEarth developers. From team Vin Diamond.

## Claims checked against the footage

| Claim in the video | Where it is shown |
|---|---|
| Revert reason `ZeroAmount()` for `0x6460…2f34` | Inspect page, tier A, LIVE |
| Call tree is tier B from the ME node | Call tree tab, "Tier B · node TraceTx", source `118.175.0.249:26657` |
| MATCH with gasUsed 70,379 | Replay Studio comparison table for `0x57a8…9b2f` |
| DIVERGENT gas 1,000,000 vs 21,455 with named Ethermint cause | Replay Studio for `0x6460…2f34` |
| Capsule hash verified, signature valid, offline MATCH | ReplayCapsules import and offline replay |
| One-character edit rejected; 8 KB → 8 MB file rejected | ReplayCapsules import errors; CLI `HASH_MISMATCH` / `SIZE_LIMIT`, exit 1 |
| ReleaseGuard FAIL (exit 2) and PASS (exit 0) | ReleaseGuard page; CLI exit code 2 |
| Capsule anchored and PASS attested on chain 400 | Console "On-chain evidence", read live |
| Live bytecode matches the build | Re-checked 2026-12-20 (`docs/FINAL_RELEASE_REPORT.md`); stated, not shown as a separate screen |

**Not claimed in the video:** mainnet support, a historical trace from replay, authorship or truth from on-chain records, accounts, a gas profiler, runtime use of the ME SDK, or behavioural ReleaseGuard scenarios beyond the vault fixtures.
