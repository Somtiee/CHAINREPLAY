# Network audit scripts

Read-only probes that produce the evidence behind [`docs/ME_CAPABILITY_MATRIX.md`](../../docs/ME_CAPABILITY_MATRIX.md).

## Safety guarantees

- **No signing, no broadcasting, no wallet material.** `lib.mjs` only lets JSON-RPC methods on an explicit read-only allowlist through. The scripts never read private-key or mnemonic variables, and they refuse to start if `AUDIT_PRIVATE_KEY` or `AUDIT_MNEMONIC` is set.
- `local-fork-probe.mjs` sends state-changing calls (`eth_sendTransaction`, `anvil_*`) **only to a local Anvil on 127.0.0.1**. Its `local()` helper refuses any other host.
- Results are recorded exactly as received (long values are truncated). A failed probe is recorded as failed.
- The suites run one after another. **Be gentle:** the public `*.explorer-testnet.me` HTTPS proxy started returning HTTP 403 to the audit machine after roughly 1,000 requests.

## Requirements

- Node.js ≥ 20 (tested on 25.3.0). The scripts have no npm dependencies.
- Foundry `anvil` on PATH (tested on 1.7.1, Windows). Needed only for `local-fork-probe.mjs`.
- Optional: the official SDK built from source, for `sdk-probe.mjs`. See below.

## Run (Windows Command Prompt)

```bat
cd /d D:\CHAINREPLAY
node scripts\network-audit\run-all.mjs
```

Run one suite:

```bat
node scripts\network-audit\run-all.mjs evm-probe
```

Point the probes at the SDK's raw-IP endpoints, for example when the HTTPS proxy is blocking you:

```bat
set ME_EVM_RPC_URL=http://118.175.0.249:8545
set ME_HUB_RPC_URL=http://118.175.0.249:26657
set ME_HUB_REST_URL=http://118.175.0.249:1317
node scripts\network-audit\run-all.mjs
```

Pin a specific transaction for the EVM, trace and fork probes:

```bat
set EVM_TX_HASH=0x...
```

## Building the official SDK for `sdk-probe.mjs`

`meta-earth-js-sdk` is **not on npm**. The registry returns 404 "Unpublished on 2026-02-12". Build it from GitHub, outside this repository:

```bat
git clone --depth 1 https://github.com/openmetaearth/meta-earth-js-sdk.git C:\work\meta-earth-js-sdk
cd /d C:\work\meta-earth-js-sdk
set CI=true
npx -y pnpm@9 install --ignore-scripts --frozen-lockfile --shamefully-hoist
npx pnpm@9 exec vite build
cd /d D:\CHAINREPLAY
set ME_SDK_DIST=C:\work\meta-earth-js-sdk\dist\index.js
node scripts\network-audit\sdk-probe.mjs
```

`--shamefully-hoist` is required. Without it, the ESM bundle's bare imports (such as `es-object-atoms`) do not resolve under Node.

## Suites

| Script | What it establishes |
|---|---|
| `hub-probe.mjs` | CometBFT RPC, Cosmos REST, Ethermint EVM and fee-market params, CosmWasm, tx index, gRPC reachability |
| `evm-probe.mjs` | EVM JSON-RPC surface, tracing namespaces, `eth_getLogs` limits, historical state depth, parent-state `eth_call` re-execution, legacy-receipt failure |
| `trace-probe.mjs` | Historical opcode, call and prestate traces via Ethermint `TraceTx` over `abci_query` |
| `sdk-probe.mjs` | The official SDK's `getNetworkStatus`, `getTransaction`, `simulateGas`, `getEvmContractInfo`, `queryEvmContract` and `setNetwork` against the live testnet |
| `local-fork-probe.mjs` | Anvil fork at a historical tx, local re-execution compared with the on-chain receipt, and a what-if call |

Evidence is written to `scripts/network-audit/results/*.json`.
