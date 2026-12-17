# Task 04 live TraceTx check (recorded output)

**Date:** 2026-12-17. **Code commit:** `29bbc57` (`feat(core): add me-adapter and tier-A inspection with recorded fixtures`).
**Result: PASS.** One read-only live TraceTx of the known-good ME transaction returned gas **70,379**, matching the
receipt `gasUsed` **70,379**. Tier B trace data is produced by the ME node, not invented.

## Command

Windows Command Prompt, from `D:\CHAINREPLAY`:

```bat
node scripts\live-trace-check.mjs
```

Equivalent direct command:

```bat
set "CHAINREPLAY_LIVE=1" && pnpm exec vitest run packages/core/src/me-adapter/live-trace.test.ts --reporter=verbose
```

The live check is opt-in (`CHAINREPLAY_LIVE=1`). It is skipped by `pnpm test`, so CI and the offline suite never
touch the network. It uses a fresh temporary disk cache, so the trace cannot be served from a previous run.

## Actual output (2026-12-17, copied from the run)

```
stdout | packages/core/src/me-adapter/live-trace.test.ts > LIVE TraceTx acceptance check > traces the known-good hash and matches the receipt gas
LIVE TRACE CHECK
  txHash            0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f
  block             5705856
  queryHeight (H-1) 5705855
  traceGas          70379
  receipt gasUsed   70379
  tracer            structLogger
  source            http://118.175.0.249:26657

 ✓ packages/core/src/me-adapter/live-trace.test.ts > LIVE TraceTx acceptance check > traces the known-good hash and matches the receipt gas 3998ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
```

## What the check exercises

- `EvmRpcClient` over the configured EVM endpoint: chain ID 400 check, `eth_getTransactionReceipt`.
- `CometRpcClient`: `/block?height=5705856` (original `MsgEthereumTx` bytes and block context).
- `TraceTxClient`: protobuf request built from the block's original bytes, same-block predecessor included,
  queried at height **H − 1 = 5,705,855** on `"/ethermint.evm.v1.Query/TraceTx"`.
- Struct logger with a 200-step display limit; the tracer still reports total gas 70,379.

## Provenance and safety

- Read-only methods only. No signing, no broadcasting, no wallet material, no private key or mnemonic.
- Endpoint: `http://118.175.0.249:26657`, the raw-IP endpoint. The HTTPS proxy returns HTTP 403 for the ABCI
  TraceTx path (measured in the Phase 01 audit), so TraceTx is opportunistic and typed as unavailable if 403.
- Requests are throttled by the endpoint pool (default 4 requests/second, burst 8) and the test makes one trace.
- The offline unit suite was also run with `CHAINREPLAY_OFFLINE=1`; all chain-data tests use the recorded fixtures
  in `packages/core/src/me-adapter/__fixtures__/recorded.ts` and passed without network access.

## Limitations

- The raw-IP TraceTx endpoint is undocumented and may disappear. Callers must treat tier B as optional and fall
  back to local replay (Task 05), exactly as the architecture requires.
- The live check traces one transaction only. It is an acceptance check for Task 04, not a match-rate claim.
