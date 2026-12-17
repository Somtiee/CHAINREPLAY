# Task 06 — Offline replay spike result (binary: PROVEN / NOT PROVEN)

**Date:** 2026-12-17. **Verdict: PROVEN** — a transaction can be replayed on a **non-forked** local Anvil seeded only from
tier-B `prestateTracer` output, with no `--fork-url` and no external networking during the replay stage.

This is tier **C** evidence (`stateSource: "B:prestateTracer"`), never tier A. The state was captured from ME testnet on
2026-12-17 (one throttled prestateTracer per target, cached in `data/cache/` for reuse). Nothing was signed or broadcast.

## Commands (Windows Command Prompt)

```bat
set PATH=%USERPROFILE%\.foundry\bin;%PATH%
node scripts\offline-replay-spike.mjs
```

Equivalent direct command:

```bat
set "CHAINREPLAY_RUN_SPIKE_TESTS=1" && pnpm exec vitest run packages/core/src/replay/offline-seed.live.test.ts --reporter=verbose
```

Opt-in only (`CHAINREPLAY_RUN_SPIKE_TESTS=1`, refused when `CHAINREPLAY_OFFLINE=1`). Skipped by `pnpm test`. Each target
fetches one read-only tier-A tx/receipt/block plus one tier-B TraceTx (`prestateTracer`); the disk cache under `data/cache/`
avoids re-fetching on later runs.

## Ancillary activation

Anvil 1.7.1 non-forked argv used by the seed supervisor:

```
anvil --host 127.0.0.1 --port <random> --chain-id 400 --hardfork london --no-mining --silent --accounts 0
      --number <txBlock-1> --timestamp <txTimestamp-1> --block-base-fee-per-gas <chainBaseFee> --gas-limit <chainGasLimit>
```

There is **no** `--fork-url` (and fork-only flags `--retries`/`--compute-units-per-second`, which Anvil 1.7.1 rejects
when there is no fork URL). `anvil_nodeInfo.forkConfig.forkUrl` was read back as `null` after every start, and the argv
was asserted to contain no `--fork-url` / `--fork-transaction-hash` / `--fork-block-number`.

## Results (2026-12-17, actual output from the run)

| Target | On-chain status / gasUsed / logs | Local status / gasUsed / logs | Comparison | Seeded accounts / slots | Env fields applied |
|---|---|---|---|---|---|
| `0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f` (known-good, block 5,705,856, has predecessor) | success / 70,379 / 1 | success / 70,379 / 1 | **MATCH** | 3 / 8 | coinbase, baseFeePerGas, gasLimit, timestamp, blockNumber, impersonate |
| `0x429340bae453b8a2ec8374b446785ba675f183ff676ff45dc78b88b73fdf6e30` (known-good, block 5,705,870) | success / 40,683 / 1 | success / 40,683 / 1 | **MATCH** | 3 / 2 | same |
| `0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34` (Task 03 reverted vault tx, block 5,879,289) | reverted / 1,000,000 / 0 | reverted / 21,455 / 0 | **DIVERGENT** (`gas-used-mismatch`, `ethermint-failed-tx-gas-accounting`) | 2 / 0 | same |
| `0x57a8196d…9b2f` **with zero network channels** (RECORDED tier-A fixture + RECORDED prestateTracer response; recorded fixture has 8 slots) | success / 70,379 / 1 | success / 70,379 / 1 | **MATCH** (RECORDED) | 3 / 8 | same |

Environment read-back after mining (all four runs): block number = original block number, timestamp = original block
timestamp (e.g. `1796575123` for 0x57a8; `1796575192` for 0x4293; `1797428117` for 0x6460), coinbase = original block
miner, base fee = 7, gas limit = `0xffffffff` (4294967295). No balance top-up was needed in any run (`balanceToppedUp false`).

Anvil metadata in every run: `anvil/v1.7.1`, host `127.0.0.1`, random port, `forkUrlPassed false`, `nodeForkUrl null`, `stopped true`.
After all runs: `Get-Process anvil` returned `0` processes and `Temporary\chainreplay-anvil-*` dirs numbered `0`.

## Divergence findings (recorded, not hidden)

1. **`prestate-nonce-adjusted` (observed on every target).** Ethermint's `prestateTracer` reports the sender account
   nonce **one lower than the transaction nonce**: 0x57a8 → prestate 15745 vs tx 15746; 0x4293 → 12181 vs 12182;
   0x6460 → 5 vs 6. Seeding the prestate verbatim leaves the transaction pending (observed `receipt null`, empty block).
   The seed supervisor therefore sets the sender nonce to `tx.nonce` after seeding and records
   `prestate-nonce-adjusted` as an explicit `environment` divergence source in `reasons` and `divergenceSources`.
   This is the only change made to the tracer's values.
2. **Ethermint failed-tx gas accounting (0x6460, same as Task 05).** Local London execution charges the executed gas
   (21,455) for the immediate `ZeroAmount()` revert; the on-chain reverted receipt reports `gasUsed` 1,000,000.
   Status (`reverted`) and logs (0) match; exact gasUsed does not. Reported as DIVERGENT, not MATCH.
3. **Partial prestate risk.** `prestateTracer` returns only touched accounts/slots. All four runs touched only the
   seeded accounts (sender, target contract, one system/precompile-style account `0x…01`), so the partial prestate was
   sufficient here. For transactions touching unlisted contracts/slots, or Ethermint precompiles/Cosmos modules not
   present in Anvil, the replay will diverge; the comparison will surface it (`DIVERGENT`) rather than hide it.
4. **Network boundary.** The replay stage itself uses no network: tier-A data and the tier-B prestate are captured
   first, Anvil is started with no fork URL, and an opt-in test monkey-patches `globalThis.fetch` to throw for any
   non-`127.0.0.1` URL during the replay — `externalAttempts` was `[]` on the recorded-fixture run. **The prestate must
   still be fetched from ME once (TraceTx via the raw-IP `:26657` endpoint) or supplied from a ReplayCapsule before the
   replay can be truly offline.** A capsule that embeds the prestate makes the replay fully network-free; without one,
   the "offline" claim only covers the execution stage, not the prestate acquisition.

## Verdict

**PROVEN** for the tested targets: same status, exact gasUsed and logs (for non-reverted txs) on a non-forked Anvil with
no remote RPC during execution. The reverted vault tx reproduces status and logs but is truthfully DIVERGENT on gasUsed
(Ethermint failed-tx accounting, already recorded in Task 05).

Consequences for later tasks:

- Task 07 capsules: embed the prestate map (`state.prestate`, `source: "B:prestateTracer"`). The prestate must be treated
  as untrusted input and validated with `validatePrestate` (limits: 2,000 accounts, 10,000 slots, 256 KB code).
- Task 10 UI/API: tier-C offline replay results must carry `stateSource: "B:prestateTracer"` and display recorded
  `prestate-nonce-adjusted` as an environment divergence source. "Offline" means no network once the capsule/prestate
  is in hand; say so in copy.
- No documentation claimed "offline" replay worked before this task; the phrase "offline replay from capsule" stays
  accurate for capsule replay, and the non-capsule path is "offline execution from fetched prestate".
- Known quirks any consumer must inherit: (a) tracer sender nonce is one lower than tx nonce; (b) reverted ME txs
  report a higher on-chain gasUsed than London execution; (c) Anvil 1.7.1 has no `anvil_setNextBlockNumber` — the block
  number is placed with the genesis `--number` flag and the mined block is `genesis + 1`.
