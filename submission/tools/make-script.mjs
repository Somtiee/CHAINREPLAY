#!/usr/bin/env node
// Writes submission/CHAINREPLAY_DEMO_SCRIPT.md from the same timeline that produced the video and the .srt,
// so the times in the script are the times in the video.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");
const TL = JSON.parse(readFileSync(join(HERE, "work", "timeline.json"), "utf8"));
const N = JSON.parse(readFileSync(join(HERE, "narration.json"), "utf8"));
const runs = JSON.parse(readFileSync(join(HERE, "work", "runs.json"), "utf8"));

const SCREEN = {
  "s1.a": "Title card with the real `eth_getTransactionReceipt` response for `0x6460…2f34` from ME testnet: `status 0x0`, empty logs, no reason.",
  "s1.b": "Title card with the real ME response to `debug_traceTransaction`: error `-32601` \"does not exist/is not available\".",
  "s1.c": "Title card: bug reports cannot be reproduced; one fix breaks another path.",
  "s1.d": "The live landing page at chainreplay.onrender.com.",
  "s2.a": "Click **Open the console**. Zoom on the ME testnet card: connected, chain 400, latest block, TraceTx reachable.",
  "s2.b": "Click **ME Network** in the sidebar. Live probe completes; zoom on the health card (chain 400, Hub `mechain_400-1`, block height, TraceTx reachable).",
  "s2.c": "Click **Inspect**; type the full hash `0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34`.",
  "s2.d": "Click **Inspect**. The live lookup is shortened on screen (real time shown). Zoom on the revert banner: `ZeroAmount()`, explanation, how to fix, source line, approximation note.",
  "s2.e": "Zoom on the status chip and the **Tier A** / **LIVE** badges.",
  "s2.f": "Open the **Call tree** tab, click **Fetch call tree**. Zoom on **Tier B · node TraceTx**, LIVE, source `118.175.0.249:26657`.",
  "s3.a": "Click **Replay Studio**. Zoom on \"What the replay applies\" (fork at parent block, original environment, London rules, loopback only).",
  "s3.b": "Type `0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f`, click **Replay**. The fork replay runs on the server's Anvil (shortened on screen, real time shown).",
  "s3.c": "Zoom on **MATCH** and the comparison table: status success/success, gasUsed 70,379/70,379, logs 1/1.",
  "s3.d": "Type `0x6460…2f34`, click **Replay**. Zoom on **DIVERGENT**, gasUsed 1,000,000 vs 21,455, and the reasons `gas-used-mismatch` and `ethermint-failed-tx-gas-accounting`.",
  "s3.e": "Zoom on the column headers **On-chain · Tier A** and **Local replay · Tier C**.",
  "s4.a": "Click **ReplayCapsules**, then **New capsule**; type the transaction hash, title and tags.",
  "s4.b": "Click **Create capsule**. Zoom on **Created · signed · Ed25519** and the content hash. Click **Download** (a real `.rcap.json.gz` file is saved).",
  "s4.c": "Click **Import & verify** and choose the downloaded file. Zoom on the integrity checks: content hash verified, signature valid.",
  "s4.d": "Open the capsule, click **Replay offline**. Zoom on **MATCH**, Tier C · offline Anvil, gasUsed 70,379, and the reported nonce adjustment.",
  "s4.e": `Import a copy with one character changed (${runs.tamper ?? "one character in the capsule"}). Zoom on the rejection: the recomputed SHA-256 does not match.`,
  "s4.f": "Import an 8 KB gzip file that expands to 8 MB. Zoom on the rejection by the decompression-bomb guard.",
  "s4.g": "Terminal (actual local CLI output): `capsule verify` on both files prints `HASH_MISMATCH` and `SIZE_LIMIT`; `echo %ERRORLEVEL%` prints 1.",
  "s5.a": "Click **ReleaseGuard**. Zoom on **Compare builds**.",
  "s5.b": "Click the **Broken fix** preset (VaultV1 → VaultV2Broken). Zoom on the build cards (793 bytes, evm paris, 9 ABI entries).",
  "s5.c": "Click **Run ReleaseGuard**. Zoom on **FAIL** (exit 2, Tier D, signed) and the differential replay table: partial-withdraw REGRESSED (success 107,365 → revert 90,929), full-withdraw FIXED, zero-withdraw PRESERVED.",
  "s5.d": "Click **Correct fix**, run again. Zoom on **PASS** (exit 0) and the table: PRESERVED, FIXED, PRESERVED.",
  "s5.e": "Terminal (actual local CLI output): `guard` VaultV1 → VaultV2Broken prints the FAIL report; `echo %ERRORLEVEL%` prints 2.",
  "s6.a": "Click **ME Network**; zoom on \"Contracts deployed on chain 400\" (CapsuleRegistry, ReleaseAttestor, VaultV2Fixed).",
  "s6.b": "Click **Console**; zoom on **On-chain evidence**: ReplayCapsule anchored (block 5,946,563, `0x30fe…b0e8`) and ReleaseGuard PASS attested (block 5,946,592, `0x870c…6373`), read live.",
  "s6.c": "Title card: what an on-chain record proves, and what it does not.",
  "s6.d": "End card: live demo URL, GitHub repository, network, team VINDIAMOND."
};
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const esc = (s) => s.replace(/\|/g, "\\|");
const total = TL.total;
let md = `# CHAINREPLAY · HARBOR 2026 demo video script

**Video:** \`submission/CHAINREPLAY_HARBOR_DEMO.mp4\` · **${Math.floor(total / 60)} min ${(total % 60).toFixed(1)} s** (${total.toFixed(1)} s) · 1920 × 1080 · 30 fps · H.264 + AAC
**Narration:** English (Windows offline voice "Microsoft David"). **Subtitles:** English, burned in, and as \`submission/CHAINREPLAY_SUBTITLES.srt\`.
**Team:** VINDIAMOND · **Team leader ME ID:** 2611291382035 · **Track:** Developer Tools and Infrastructure

## How the footage was made

- Everything on screen is the real application: the live deployment **https://chainreplay.onrender.com** (release commit \`3e563320aa50935b40e7f303504c9b407d74a482\`), connected to ME testnet chain 400, recorded on ${runs.recordedAt ? runs.recordedAt.slice(0, 10) : "2026-12-20"}.
- A script drove a browser like a user (real clicks, real typing; a visible cursor marks each click) and recorded the rendered frames. Nothing was mocked, and no result was edited.
- Waits for live network calls (inspect, trace, replay, capsule creation, ReleaseGuard runs) are shortened in the edit. The video says so on screen, with the real duration, for example "live request · 7.3 s real time, shortened".
- Terminal segments show the actual output of the CLI commands, run locally from the repository at the release commit. Exit codes are the real exit codes.
- The three title cards in the opening show real ME responses captured the same day (\`eth_getTransactionReceipt\` and \`debug_traceTransaction\` for \`0x6460…2f34\`).
- Evidence labels on screen: **LIVE ME NETWORK DATA** (scenes 2 and 6), **LOCAL RE-EXECUTION · TIER C** (scene 3), **PORTABLE EVIDENCE** (scene 4), **LOCAL SIMULATION · TIER D** (scene 5).
- No wallet, key, seed phrase or personal data appears. No transaction is sent.
- Pipeline (all local, no paid services): \`submission/tools/record.mjs\` → \`tts.ps1\` → \`compose.mjs\` (WebCodecs H.264/AAC, own MP4 muxer) → \`make-script.mjs\`.

## Timed script

| Time | Scene | On screen | Voice-over |
|---|---|---|---|
`;
let lastScene = null;
for (const l of TL.lines) {
  const scene = N.scenes.find((s) => s.id === l.scene);
  const sceneLabel = l.scene !== lastScene ? `**${scene.id.slice(1)} · ${scene.title}**${scene.label ? `<br>_${scene.label}_` : ""}` : "";
  lastScene = l.scene;
  md += `| ${mmss(l.start)}–${mmss(l.start + l.slot)} | ${sceneLabel} | ${esc(SCREEN[l.m] ?? "")} | ${esc(l.sub)} |\n`;
}
md += `
## Scene timing

| Scene | Start | Length |
|---|---|---|
${TL.chapters.map((c, i) => { const end = i + 1 < TL.chapters.length ? TL.chapters[i + 1].start : total; return `| ${c.n}. ${c.title} | ${mmss(c.start)} | ${(end - c.start).toFixed(0)} s |`; }).join("\n")}

## Spoken narration (exact text sent to the voice)

${TL.lines.map((l) => `- **${mmss(l.start)}** ${l.say}`).join("\n")}

## Claims checked against the footage

| Claim in the video | Where it is shown |
|---|---|
| Revert reason \`ZeroAmount()\` for \`0x6460…2f34\` | Inspect page, tier A, LIVE |
| Call tree is tier B from the ME node | Call tree tab, "Tier B · node TraceTx", source \`118.175.0.249:26657\` |
| MATCH with gasUsed 70,379 | Replay Studio comparison table for \`0x57a8…9b2f\` |
| DIVERGENT gas 1,000,000 vs 21,455 with named Ethermint cause | Replay Studio for \`0x6460…2f34\` |
| Capsule hash verified, signature valid, offline MATCH | ReplayCapsules import and offline replay |
| One-character edit rejected; 8 KB → 8 MB file rejected | ReplayCapsules import errors; CLI \`HASH_MISMATCH\` / \`SIZE_LIMIT\`, exit 1 |
| ReleaseGuard FAIL (exit 2) and PASS (exit 0) | ReleaseGuard page; CLI exit code 2 |
| Capsule anchored and PASS attested on chain 400 | Console "On-chain evidence", read live |
| Live bytecode matches the build | Re-checked 2026-12-20 (\`docs/FINAL_RELEASE_REPORT.md\`); stated, not shown as a separate screen |

**Not claimed in the video:** mainnet support, a historical trace from replay, authorship or truth from on-chain records, accounts, a gas profiler, runtime use of the ME SDK, or behavioural ReleaseGuard scenarios beyond the vault fixtures.
`;
writeFileSync(join(REPO, "submission", "CHAINREPLAY_DEMO_SCRIPT.md"), md, "utf8");
console.log("wrote submission/CHAINREPLAY_DEMO_SCRIPT.md");
