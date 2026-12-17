# Task 05 — Anvil fork replay and receipt comparison (recorded output)

**Date:** 2026-12-17. **Status: PASS** for the replay engine and the known-good transaction.
**Important honest result:** the Task 03 reverted vault transaction replays locally as a **reverted**
transaction (status `0x0`, zero logs), but its local `gasUsed` is **21,455** while the ME receipt reports
**1,000,000**. The comparison is therefore **DIVERGENT** with an explicit `gas-used-mismatch` reason and an
`ethermint-failed-tx-gas-accounting` divergence source. It is **not** reported as MATCH.

## Commands (Windows Command Prompt)

```bat
set PATH=%USERPROFILE%\.foundry\bin;%PATH%
node scripts\live-fork-check.mjs
```

Equivalent direct command:

```bat
set "CHAINREPLAY_RUN_FORK_TESTS=1" && pnpm exec vitest run packages/core/src/replay/fork-replay.live.test.ts --reporter=verbose
```

The live check is opt-in (`CHAINREPLAY_RUN_FORK_TESTS=1`, refused when `CHAINREPLAY_OFFLINE=1`) and is skipped
by `pnpm test`, so the default and offline suites never touch the network or spawn Anvil.

## Actual output (2026-12-17, copied from the run)

```
LIVE FORK CHECK — known-good
  txHash           0x429340bae453b8a2ec8374b446785ba675f183ff676ff45dc78b88b73fdf6e30
  comparison       MATCH
  tier             C
  elapsedMs        9536
  anvil            anvil/v1.7.1 host 127.0.0.1 port 51638 stopped true
  forkRpc          118.175.0.249:8545 (ep_8cf6a6292787b55e)
  args             --host 127.0.0.1 --port 51638 --chain-id 400 --hardfork london --fork-url http://118.175.0.249:8545 --fork-transaction-hash 0x429340bae453b8a2ec8374b446785ba675f183ff676ff45dc78b88b73fdf6e30 --no-mining --silent --retries 3 --compute-units-per-second 50
  chainStatus      success  chainGasUsed 40683  chainLogs 1
  localStatus      success  localGasUsed 40683  localLogs 1
  env              tsSet true requested 1796575192 applied 1796575192 coinbaseSet true baseFeeSet true balanceToppedUp false

LIVE FORK CHECK — reverted vault tx
  txHash           0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34
  comparison       DIVERGENT
  tier             C
  elapsedMs        8094
  anvil            anvil/v1.7.1 host 127.0.0.1 port 51712 stopped true
  forkRpc          118.175.0.249:8545 (ep_8cf6a6292787b55e)
  args             --host 127.0.0.1 --port 51712 --chain-id 400 --hardfork london --fork-url http://118.175.0.249:8545 --fork-transaction-hash 0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34 --no-mining --silent --retries 3 --compute-units-per-second 50
  chainStatus      reverted  chainGasUsed 1000000  chainLogs 0
  localStatus      reverted  localGasUsed 21455  localLogs 0
  env              tsSet true requested 1797428117 applied 1797428117 coinbaseSet true baseFeeSet true balanceToppedUp false
  reason[mismatch] gas-used-mismatch: Local gasUsed 21455 differs from on-chain gasUsed 1000000 (delta -978545)
  reason[environment] ethermint-failed-tx-gas-accounting: Both receipts are reverted, but the on-chain receipt reports a higher gasUsed than local London execution (observed Ethermint failed-tx gas accounting).
  divergenceSource[environment] ethermint-failed-tx-gas-accounting: Both receipts are reverted, but the on-chain receipt reports a higher gasUsed than local London execution (observed Ethermint failed-tx gas accounting).

 Test Files  1 passed (1)
      Tests  2 passed (2)
```

## What each result means

| Transaction | On-chain (tier A) | Local Anvil fork (tier C) | Comparison |
|---|---|---|---|
| `0x4293…6e30` (known-good) | `success`, gasUsed **40,683**, 1 log | `success`, gasUsed **40,683**, 1 log (address, topics, data equal) | **MATCH** |
| `0x6460…2f34` (`VaultV2Fixed.withdraw(0)`, Task 03 revert) | `reverted`, gasUsed **1,000,000**, 0 logs, tx gas limit 2,000,000 | `reverted`, gasUsed **21,455**, 0 logs | **DIVERGENT** (`gas-used-mismatch` only; status and logs equal) |

Both runs set the original block environment on the local block: timestamp (exact, verified by reading the
mined block back), coinbase (`anvil_setCoinbase`) and base fee (`anvil_setNextBlockBaseFeePerGas`). The sender
balance was **not** topped up in either run: the forked pre-state already covered gas + value and nonce.

## Known divergence sources (recorded, not hidden)

1. **Ethermint failed-tx gas accounting.** A reverted ME/Ethermint receipt reports `gasUsed` 1,000,000
   (half of the 2,000,000 gas limit) for `withdraw(0)`, which reverts immediately with `ZeroAmount()`. London
   execution on Anvil charges only the gas actually executed (21,455). Status (`0x0`) and logs (none) match;
   exact `gasUsed` cannot match until the chain's failed-tx accounting is understood or changed. The engine
   reports `DIVERGENT` with the reason and does not compensate by patching local gas.
2. **Block environment.** Anvil `evm_setNextBlockTimestamp` rejects a timestamp lower than the parent block's
   timestamp. If a transaction's block timestamp were ever earlier than the fork parent, the engine surfaces
   `timestamp-adjusted` instead of hiding it; in both live runs the original timestamp applied exactly.
3. **Sender balance.** The balance is only topped up when the forked pre-state is below `gas × maxFee + value`.
   If a top-up happens it is recorded as `balance-topped-up` in `reasons` and `divergenceSources`.
4. **Fork granularity.** `--fork-transaction-hash <tx>` in Anvil 1.7.1 forks at the **parent block** (local
   head = tx block − 1), not at intra-block state after the transaction. For same-block predecessors this
   relies on the predecessor being included in the fork state; the known-good tx is index 1 of block 5,705,870
   and still matched exactly. Replays of a transaction that depends on an earlier same-block transaction that
   Anvil did not include could diverge. Recorded as `fork-at-parent-block` risk in the type; not observed.
5. **Ethermint precompiles / Cosmos-side effects.** Not observed on these two transactions (both only touch the
   EVM vault or a system contract). They remain potential divergence sources as noted in `ARCHITECTURE.md` §6.

## Implementation summary

- `packages/core/src/replay/types.ts` — `ReplayMode` (`fork` implemented; `offline`/`what-if` reserved),
  `ReplayComparison` (`MATCH | DIVERGENT | NOT_COMPARABLE`), `DivergenceReason`, `ReplayResult` with tier-A
  `chainTx`, `localReceipt`, `anvil` metadata, `environment` report and `evidence` carrying `tier: "C"`.
- `packages/core/src/replay/comparison.ts` — pure comparison: status, exact gasUsed (with delta), logs
  (count, address, topics in order, data; first mismatch reported). Reverts are normal outcomes.
- `packages/core/src/replay/loopback.ts` — the `^http://127\.0\.0\.1:\d+$` guard, applied to every local
  request and to the client constructor.
- `packages/core/src/replay/anvil.ts` — random free loopback port, argv array (no shell), `--host 127.0.0.1`,
  `--chain-id 400 --hardfork london --fork-url … --fork-transaction-hash … --no-mining --silent --retries 3
  --compute-units-per-second 50` (plus optional `--cache-path`), minimal environment (no `ME_*`, tokens or
  keys; HOME/USERPROFILE redirected to the temp dir), stderr capture capped at 16 KB, bounded readiness wait,
  `stop()` kills and removes the temp dir (unique per run), Windows `windowsHide` and `taskkill /T /F` tree
  kill, `exit` hook that kills active children.
- `packages/core/src/replay/rpc.ts` — loopback-only local JSON-RPC client; the only place
  `eth_sendTransaction`/`anvil_*`/`evm_*` can be sent. The ME adapter remains read-only and separate.
- `packages/core/src/replay/fork-replay.ts` — `replayForkTransaction(hash, opts)`: tier-A fetch via the
  injected `EvmRpcSource` (the me-adapter `EvmRpcClient`), `NOT_COMPARABLE` for missing tx/receipt/block,
  legacy chain-100 receipt, unsupported tx type, fork failure or timeout; fork RPC prefers the raw-IP HTTP EVM
  endpoint; sets timestamp/coinbase/base fee; impersonates sender; tops up only when short and records it;
  sends the original tx fields (`from`, `to`, `nonce`, `gas`, `value`, `input`, type-specific legacy /
  EIP-2930 `gasPrice` + `accessList` / EIP-1559 `maxFeePerGas` + `maxPriorityFeePerGas` + `accessList`);
  mines; compares; enforces wall-clock timeout (default 60 s) with Anvil killed on timeout; caps concurrent
  replays with `ReplaySemaphore` (default 2, `CHAINREPLAY_FORK_MAX_CONCURRENCY`).
- `packages/core/src/replay/replay.test.ts` — 28 offline tests (comparison match/status/gas/log/not-comparable,
  revert handling, loopback guard, argv builder, minimal env, fake-process cleanup, mocked-Anvil MATCH/top-up/
  DIVERGENT/reverted/legacy fixture/fork-failed/timeout/semaphore). Mocked-Anvil tests use tier-A shapes
  derived from the recorded fixtures and never open a socket or spawn Anvil.
- `packages/core/src/replay/fork-replay.live.test.ts` + `scripts/live-fork-check.mjs` — opt-in live check.
- Exports: `packages/core/src/replay/index.ts`, re-exported from `packages/core/src/index.ts` and
  `@chainreplay/core/replay`.

## Offline checks

```
pnpm typecheck                       exit 0
pnpm test                            12 passed | 2 skipped (14 files); 108 passed | 3 skipped (111 tests)
CHAINREPLAY_OFFLINE=1 pnpm test      same: 12 passed | 2 skipped; 108 passed | 3 skipped
node scripts\contracts-check.mjs     exit 0 (32 Forge tests, no PUSH0 in 22 streams, decoder self-test 7/7)
```

## Orphan-process check

After the live runs: `Get-Process anvil` in PowerShell returned `0` processes, and
`Temporary\chainreplay-anvil-*` temp directories numbered `0`. Anvil metadata in every result reports
`stopped: true`.

## Limitations

- Fork replay covers legacy, EIP-2930 and EIP-1559 transactions. EIP-4844 blobs and EIP-7702 set-code
  transactions return `NOT_COMPARABLE` (`unsupported-tx-type`) rather than guessing.
- No offline-from-capsule mode (Task 06), no call trace capture, no what-if modifications yet.
- `--fork-transaction-hash` semantics are pinned to Anvil 1.7.1 (parent-block state as observed).
- Live checks require Foundry on PATH (`set PATH=%USERPROFILE%\.foundry\bin;%PATH%`) if the default install
  path is not found; `ANVIL_BIN` overrides the binary.
- Live check results in this document are from the run shown; re-running may produce different ports and
  timings. Any network failure is reported as `NOT_COMPARABLE` (`fork-failed`), never as MATCH.
