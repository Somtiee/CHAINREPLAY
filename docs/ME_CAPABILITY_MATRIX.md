# ME Network capability matrix

Audit date: **2026-12-06**, about 16:15–17:50 UTC. Testnet head about block **5,705,6xx–5,705,9xx**.
Evidence: `scripts/network-audit/results/*.json`, produced by the scripts in `scripts/network-audit/`. `*.https.json` files hold the runs through the documented HTTPS proxy before it began answering 403. The un-suffixed files are the later runs against the SDK's raw-IP endpoints. Re-run with `node scripts\network-audit\run-all.mjs`.

## Classification legend

| Label | Meaning |
|---|---|
| **DOCUMENTED** | Stated in official docs or SDK source. Not exercised live by us |
| **LIVE VERIFIED** | Exercised against the live ME testnet with a read-only probe. Result recorded |
| **PARTIALLY VERIFIED** | Reachable, but only part of the behaviour is proven, or proven only with caveats |
| **UNAVAILABLE** | Exercised live and the capability is absent or rejected |
| **NOT YET VERIFIED** | Not yet tested, or the test could not complete |

Evidence tiers, used throughout CHAINREPLAY and never interchangeable:

- **A.** Historical record: tx, receipt, logs and blocks as stored by the chain.
- **B.** Historical execution trace produced by the node.
- **C.** Local reproduction: recorded inputs re-executed on forked historical state.
- **D.** Fresh simulation with modified inputs or code.

---

## 1. Network identity and topology

| Capability | Status | Evidence |
|---|---|---|
| Hub chain-id `mechain_400-1` | **LIVE VERIFIED** | CometBFT `/status` → `network: mechain_400-1` on both the documented HTTPS host and the SDK raw-IP host |
| EVM chain ID | **LIVE VERIFIED: 400 (`0x190`)** | `eth_chainId` and `net_version` = 400 on `https://beta-hub-8545.explorer-testnet.me` and `http://118.175.0.249:8545`. This is a different identifier from the Hub string |
| EVM and Hub share one block stream | **LIVE VERIFIED** | `eth_blockNumber` = CometBFT height (Δ 0–1 because of probe timing). EVM blocks *are* Hub blocks (Ethermint) |
| Node software | **LIVE VERIFIED** | `me-hub/med v2.0.18-8-g11ff9c02`, app_version 7. cosmos-sdk v0.47.13, CometBFT v0.37.5, **evmos/ethermint v0.22.0**, **go-ethereum v1.10.26**, wasmd v0.43.0 |
| Public core repo matches the deployed chain | **UNAVAILABLE** | `openmetaearth/meta-earth` HEAD is dated 2025-06-07: cosmos-sdk 0.47.4 and wasmd 0.41, **no ethermint**, and `replace` directives point at local `../` paths, so it cannot be built as published. The deployed v2.0.18 source is not public |
| Archive history | **LIVE VERIFIED** | `earliest_block_height: 1` (genesis 2026-01-26T13:41:43Z). `/block?height=1` OK. EVM state queries succeed at height 2 |
| Finality | **DOCUMENTED** | CometBFT gives instant finality, so a committed block is final. CHAINREPLAY can cache any block-keyed data permanently |
| Rollup layer (SDK `rollup` endpoints) | **PARTIALLY VERIFIED** | `http://118.175.0.249:46657/status` → network `mecheckin_401-1`. REST :3317 answers 200. No further probing |
| Mainnet EVM | **NOT YET VERIFIED** | The SDK ships no mainnet `evmRpcUrl`. Docs give mainnet chain-id `me-chain`. Out of scope: no real-money operations |

## 2. Endpoints

| Endpoint | Status | Notes |
|---|---|---|
| Hub RPC `https://beta-hub-26657.explorer-testnet.me` | **LIVE VERIFIED**, then **403** | Worked, then returned HTTP 403 (openresty) to the audit machine after about 1k requests across hosts. The block lasted over an hour and had lifted by the next check (`eth_chainId` 200 on the EVM host) |
| Hub REST `https://beta-hub-1317.explorer-testnet.me` | **LIVE VERIFIED**, then **403** | Same proxy and the same block |
| Hub gRPC `https://beta-da-9090.explorer-testnet.me:9090` | **UNAVAILABLE** | DNS `ENOTFOUND` |
| **EVM HTTPS `https://beta-hub-8545.explorer-testnet.me`** | **LIVE VERIFIED**, then **403** | **Not in me-docs.** Found by following the host naming pattern. The only HTTPS EVM endpoint found, which browsers need on HTTPS pages |
| SDK defaults `http://118.175.0.249:{8545,26657,1317}` | **LIVE VERIFIED** | Plain HTTP on a raw IP, hard-coded in SDK `src/config/define.ts`. **Not blocked** when the HTTPS proxy was. Server-side only, because browsers block mixed content |
| Explorer `https://www.explorer-testnet.me` | **PARTIALLY VERIFIED** | Linked in the docs. Returned 403 to the audit machine during the block |
| Faucet `https://www.mec.me/en-US/faucet` | **LIVE VERIFIED** | Linked from `node.md`. Claim succeeded on 2026-12-16, see §6 |
| Proxy restriction on ABCI TraceTx | **LIVE VERIFIED** | `abci_query path="/ethermint.evm.v1.Query/TraceTx"` → **HTTP 403** through the HTTPS proxy and **200** through `118.175.0.249:26657`. This is a deliberate path filter, separate from the rate-limit block |

## 3. EVM JSON-RPC surface

| Method | Status | Evidence / limits |
|---|---|---|
| `rpc_modules` | **LIVE VERIFIED** | `{eth, net, rpc, web3}` only |
| `eth_chainId`, `net_version`, `web3_clientVersion`, `eth_syncing` | **LIVE VERIFIED** | Client string `Version dev () … go1.24.11` |
| `eth_blockNumber`, `eth_getBlockByNumber(full)`, `eth_getBlockByHash` | **LIVE VERIFIED** | |
| `eth_gasPrice`, `eth_feeHistory`, `eth_maxPriorityFeePerGas` | **LIVE VERIFIED** | Base fee 7 (wei-units of `umec`), priority fee 0 |
| `eth_getTransactionByHash` | **LIVE VERIFIED** | ⚠ For pre-migration legacy txs the response shows `chainId: 0x190` while the signature's `v` encodes **chain 100**. The field is misleading |
| `eth_getTransactionReceipt` | **LIVE VERIFIED** (current txs) / **UNAVAILABLE** (legacy) | 42 txs (blocks **940,387–945,202**, 2026-03-25) signed with chain ID 100 fail with `invalid chain id for signer`. Receipts work from block **5,195,657** (2026-11-07) onwards. There were no EVM txs in between |
| `eth_getBlockReceipts` | **UNAVAILABLE** | -32601 |
| `eth_getLogs` | **LIVE VERIFIED**, with limits | Max block span **10,000** ("maximum [from, to] blocks distance: 10000"). Max **10,000 results** ("query returned more than 10000 results"). 1k-block range ≈ 0.7–2.2 s |
| `eth_call` (latest) | **LIVE VERIFIED** | Revert reasons returned (`execution reverted: round time`, `overfill`, `unknown function`) |
| `eth_call` at a **historical block** | **LIVE VERIFIED** | Executed at parent block for recent txs and at **depth ≈4.76M blocks** (block 940,407) |
| `eth_call` state override (3rd param) | **UNAVAILABLE** | The parameter is accepted but **ignored**: a code override that should return 42 returned `0x`. Server-side what-if needs a local fork (tier D) |
| `eth_estimateGas` | **LIVE VERIFIED** | Historical blockTag works. Parent-state estimate 589,788 vs receipt gasUsed 587,587. An estimate is **not** a replay |
| `eth_createAccessList` | **UNAVAILABLE** | -32601 |
| `eth_getBalance` / `eth_getCode` / `eth_getTransactionCount` / `eth_getStorageAt` at historical heights | **LIVE VERIFIED** | Depths 0, 1, 100, 1k, 10k, 100k, 1M and down to height 2 all answered |
| `eth_getProof` (historical) | **LIVE VERIFIED** | Returns an account proof. Ethermint proofs are IAVL-based and are not Ethereum MPT-verifiable |
| `debug_traceTransaction` (struct and callTracer), `debug_traceCall`, `debug_traceBlockByNumber` | **UNAVAILABLE** | -32601 "does not exist/is not available" |
| `trace_transaction`, `trace_replayTransaction`, `trace_call` | **UNAVAILABLE** | -32601 |
| `txpool_status` | **UNAVAILABLE** | -32601 |
| `eth_sendRawTransaction` | **NOT YET VERIFIED** | Deliberately not called in Phase 01 (no broadcasting) |

## 4. Historical execution traces (tier B)

| Capability | Status | Evidence |
|---|---|---|
| **Ethermint `TraceTx` via CometBFT `abci_query`** | **LIVE VERIFIED** (raw-IP endpoint only) | `trace-probe.mjs` takes the tx's **original `MsgEthereumTx` protobuf bytes** from the block plus same-block predecessors and block context, and queries at `height-1`. Results: |
| — struct logger (opcodes) | **LIVE VERIFIED** | tx `0x57a8…9b2f` @5,705,856 idx 1 (with predecessor): gas **70,379 = receipt**, opcode steps returned |
| — `callTracer` | **LIVE VERIFIED** | Call tree, root CALL, 3 internal calls |
| — `prestateTracer` | **LIVE VERIFIED** | 3 accounts, 8 storage slots. This is the exact pre-state CHAINREPLAY needs for offline replay |
| — depth | **LIVE VERIFIED** | tx `0xdb5e…218e` @5,195,657 (≈510k blocks old, CREATE): gas **128,445 = receipt** |
| — legacy chain-100 txs | **NOT YET VERIFIED** | |
| — through the documented HTTPS RPC | **UNAVAILABLE** | HTTP 403 path filter |
| REST gateway `/ethermint/evm/v1/trace_tx` | **NOT YET VERIFIED** | Route exists (`400 msg is required`) but was not exercised. The `Any`-typed message can't be passed as GET parameters, so ABCI is used instead |

> **Caveat.** TraceTx through a raw-IP HTTP endpoint is undocumented and may be closed at any time. CHAINREPLAY must treat tier B as *opportunistic*: detect it at runtime and fall back to tier C.

## 5. Local reproduction (tier C) and simulation (tier D)

| Capability | Status | Evidence |
|---|---|---|
| Parent-state `eth_call` re-execution (remote) | **LIVE VERIFIED**, approximate | Outcome consistent with the receipt for sampled txs. Ignores intra-block ordering and block-env differences. Shown in the UI only as "approximate" |
| **Anvil fork at tx (`--fork-transaction-hash`, `--hardfork london`) on Windows** | **LIVE VERIFIED** | Anvil 1.7.1 forked chain 400 in ≈3.3 s and replayed the same-block predecessor. Local re-execution of tx `0x4293…6e30` matched on-chain **status, gasUsed (40,683), log count, topics and data** |
| Local what-if (modified calldata) | **LIVE VERIFIED** | Truncated calldata reverted locally. Nothing touched the network |
| Reverted-tx reproduction | **NOT YET VERIFIED** | No reverted txs appeared in ~300 sampled recent txs. Phase 02 deploys a fixture contract that reverts on purpose |
| Offline replay from embedded pre-state (no RPC) | **NOT YET VERIFIED** | Design only (seed Anvil from prestateTracer output). Phase 02 spike |

## 6. EVM execution semantics

| Fact | Status | Evidence |
|---|---|---|
| **`PUSH0` (0x5f) is invalid**, so execution is at London level | **LIVE VERIFIED** | `eth_call {data:"0x5f00"}` → `invalid opcode: PUSH0`. Control `0x600000` → OK |
| `chain_config` reports `shanghai_block: 0` and `cancun_block: 0` | **LIVE VERIFIED, misleading** | `/ethermint/evm/v1/params`. go-ethereum 1.10.26 does not implement Shanghai or Cancun, so these values have **no effect**. Contracts must compile with `evmVersion ≤ paris` |
| EVM params | **LIVE VERIFIED** | `evm_denom umec`, `enable_call` and `enable_create` true, `allow_unprotected_txs` **false** (EIP-155 required). Fee market: base fee 7, `no_base_fee` false |
| Block gas limit | **LIVE VERIFIED** | `0xffffffff` at block 1 |
| **Units** | **LIVE VERIFIED** | Bank denom metadata: `umec` exponent 0, `MEC` exponent **8**, so 1 MEC = 10^8 umec. The EVM balance of `0x…` equals the bank balance of the same 20 bytes as `me1…`, × 10^10. So **1 MEC = 10^18 EVM wei**. Observed fee: one sender's balance fell by 10^10 wei per nonce across 73 nonces, so **about 1 umec (10^-8 MEC) per tx**. That is more than gasUsed × gasPrice (about 2×10^-12 MEC), consistent with fees rounding up to the smallest bank unit |
| Faucet | **LIVE VERIFIED** (2026-12-16: 2 MEC received) | https://www.mec.me/en-US/faucet, "ME Network Testnet Faucet": **2 MEC per address per day** (resets 00:00 UTC). Asks for a wallet address, an email and a code. Accepts only `me1…` addresses; `0x…` fails with "ME Chain address format error" |
| Failed EVM txs consume the full gas limit in Cosmos events | **PARTIALLY VERIFIED** | Earliest txs show `txGasUsed` equal to round gas limits (5,000,000 and 20,000,000). Not confirmed as failures because their receipts are unavailable |

## 7. Hub (Cosmos) capabilities

| Capability | Status | Evidence |
|---|---|---|
| CometBFT `/status`, `/abci_info`, `/health`, `/block`, `/tx?hash=` | **LIVE VERIFIED** | `tx_index: on` |
| CometBFT `/net_info` | **PARTIALLY VERIFIED** | 404 at the HTTPS proxy (path filtered). Works on raw-IP `:26657` (3 peers) |
| CometBFT `abci_query` | **LIVE VERIFIED** | e.g. `/ethermint.evm.v1.Query/Params` |
| REST `node_info`, `blocks/latest` | **LIVE VERIFIED** | |
| REST tx search by events | **LIVE VERIFIED** | `message.action='/ethermint.evm.v1.MsgEthereumTx'` → total ≈37.2k (growing). `MsgSend` total 1,108. ⚠ `pagination.limit` is ignored. Use `page`/`limit`. `order_by` works |
| REST `GET /cosmos/tx/v1beta1/txs/{hash}` | **LIVE VERIFIED** | Cosmos hash only |
| **Cosmos hash ≠ Ethereum hash** | **LIVE VERIFIED** | Map them through event `ethereum_tx.ethereumTxHash`. CHAINREPLAY must correlate both |
| REST `POST /cosmos/tx/v1beta1/simulate` | **PARTIALLY VERIFIED** | Live. Rejects empty input with `400 empty txBytes is not allowed`. Needs encoded Cosmos tx bytes. **Cosmos gas only, not an EVM replay** |
| REST Ethermint EVM and fee-market params | **LIVE VERIFIED** | See §6 |
| CosmWasm `/cosmwasm/wasm/v1/code` | **LIVE VERIFIED** | Latest code_id 71 |

## 8. Official JavaScript SDK (`openmetaearth/meta-earth-js-sdk`, commit `a56f3e93`, 2026-09-14)

| Item | Status | Evidence (source, then live) |
|---|---|---|
| npm availability | **UNAVAILABLE** | `npm view meta-earth-js-sdk` → **404 "Unpublished on 2026-02-12"**. Must be built from source |
| Build | **LIVE VERIFIED** | `pnpm@9 install --frozen-lockfile --shamefully-hoist` then `vite build`. `tsc --noEmit` passes. Without hoisting, the Node ESM import fails (`es-object-atoms`, `has-symbols/shams`). Running TS source via tsx fails on `uint8arrays/to-string` exports |
| `new MetaEarthSDK({config})` + `initialize()` | **LIVE VERIFIED** | Methods throw before `initialize()`. Config: `network: 'testnet'\|'mainnet'`, `layer: 'hub'\|'rollup'`, `timeout`, `debug`, `evmRpcUrl`, `evmChainId`. **Hub and rollup URLs are hard-coded raw-IP HTTP and cannot be overridden** through `SDKConfig` |
| `setNetwork()` / `setConfig()` | **LIVE VERIFIED** | Switching to `mainnet` works. Mainnet EVM then throws "EVM RPC URL is not configured" (documented) |
| `sdk.wallet.getNetworkStatus(layer)` | **LIVE VERIFIED** | = CometBFT `GET /status`. Returned `mechain_400-1`, live height, `catching_up:false` |
| `sdk.wallet.getNodeVersion(layer)` | **LIVE VERIFIED** | = `GET /abci_info` |
| `sdk.transaction.getTransaction(hash, layer)` | **LIVE VERIFIED (Cosmos only)** | = REST `/cosmos/tx/v1beta1/txs/{hash}`. Works for Cosmos hashes, including the wrapper of an EVM tx. **An Ethereum tx hash → "tx not found".** Not an EVM inspection API |
| `sdk.transaction.simulateGas(params)` | **PARTIALLY VERIFIED** | = REST `POST /cosmos/tx/v1beta1/simulate` with `{tx, tx_bytes}`. Needs encoded Cosmos tx bytes (needs signer info). Ignores the `layer` argument and always uses the client's current layer. **Not EVM simulation** |
| `sdk.contract.getEvmContractInfo(addr)` | **LIVE VERIFIED** | ethers v6 `JsonRpcProvider` with a chain-id guard (400). Returned bytecode, balance and nonce. Info only, no ABI |
| `sdk.contract.queryEvmContract({abi, method, args, blockTag})` | **LIVE VERIFIED** | Runs `eth_call` and supports a **historical `blockTag`**. Tested contracts reverted on our guessed ABI (no ABI is published for third-party contracts) and ethers decoded the reverts |
| `deployEvmContract` / `executeEvmContract` | **DOCUMENTED** | Signs with an SDK-held private key (`sender` must be a wallet imported into the SDK). Does `staticCall` preflight, then `estimateGas` ×1.2. **Not used server-side by CHAINREPLAY** (custody risk). Not exercised (no broadcasting in Phase 01) |
| WASM: `queryContractSmart`, `getContractsByCodeId`, `storeCode`, `deployContract`, `executeContract` | **DOCUMENTED** | Present in source. Not exercised |
| Staking, governance, identity (ME ID) modules | **DOCUMENTED** | Present. Identity lookups (`getMeIdByAddress`) could enrich address labels (SHOULD) |
| License | **PARTIALLY VERIFIED** | `package.json` says MIT, but the repo has no LICENSE file |

## 9. Documentation accuracy issues

1. Hub endpoints and `mechain_400-1` are in `development-guides/for-developers.md`, **not** in `getting-started-for-developers/network-details.md`. That file only names the testnet "Meta Earth-testnet".
2. The EVM endpoint and chain ID 400 appear only in `developer-guide/js-sdk.md`, as `http://118.175.0.249:8545`. The HTTPS EVM host is undocumented.
3. `for-developers.md` describes the Hub as WASM-only, but the live node runs Ethermint EVM.
4. The documented gRPC host does not resolve.
5. The SDK README says `npm install meta-earth-js-sdk`, but the package is unpublished.

## 10. What this means for CHAINREPLAY

| CHAINREPLAY capability | Feasible? | Basis |
|---|---|---|
| Tx inspection (tier A) for txs since 2026-11-07 | **Yes** | §3 |
| Tx inspection for legacy chain-100 txs | **Partial** | Tx body only. No receipt. Flag "ME legacy chain-id receipt bug" |
| Historical traces (tier B) | **Yes, opportunistic** | §4. Raw-IP endpoint only. Detect at runtime |
| Faithful local reproduction (tier C) | **Yes** | §5. Anvil fork with predecessors, London hardfork |
| What-if simulation (tier D) | **Yes, locally only** | Remote state overrides are ignored |
| Server-side `debug_*` tracing | **No** | §3 |
| Large log scans | **Yes, chunked** | ≤10k blocks and ≤10k results per call |
| On-chain anchoring of capsules and attestations | **Expected yes** | Standard EVM deploy. Needs a funded testnet account and `evmVersion: paris` or lower. Not yet exercised |
