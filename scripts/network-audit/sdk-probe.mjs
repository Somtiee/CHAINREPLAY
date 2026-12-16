// CHAINREPLAY — exercises the official MetaEarth JS SDK against the live testnet (read-only).
//
// The SDK is NOT on npm (`meta-earth-js-sdk` returns 404 "Unpublished on 2026-02-12").
// Build it from source first (see scripts\network-audit\README.md), then:
//
//   set ME_SDK_DIST=C:\path\to\meta-earth-js-sdk\dist\index.js
//   node scripts\network-audit\sdk-probe.mjs
//
// Only query methods are called. No wallet is created, nothing is signed or broadcast.

import { pathToFileURL } from 'node:url'
import { existsSync } from 'node:fs'
import { CONFIG, Recorder, rpc, http, clip } from './lib.mjs'

const rec = new Recorder('sdk-probe')
const dist = process.env.ME_SDK_DIST
if (!dist || !existsSync(dist)) {
  rec.add('sdk-load', 'NOT YET VERIFIED', 'ME_SDK_DIST not set or missing — build the SDK from source first', { dist })
  rec.save(); process.exit(0)
}

const t0 = Date.now()
let mod
try { mod = await import(pathToFileURL(dist).href) } catch (e) {
  rec.add('sdk-load', 'UNAVAILABLE', `import failed: ${e.message}`, { stack: String(e.stack).slice(0, 600) })
  rec.save(); process.exit(1)
}
const { MetaEarthSDK } = mod
rec.add('sdk-load', 'LIVE VERIFIED', `imported SDK ESM bundle in ${Date.now() - t0} ms; exports: ${Object.keys(mod).length}`, { exports: Object.keys(mod).slice(0, 40) })

const sdk = new MetaEarthSDK({ config: { network: 'testnet', timeout: CONFIG.timeoutMs } })
// Before initialize(): every service method must refuse.
try { await sdk.wallet.getNetworkStatus(); rec.add('ensureInitialized', 'PARTIALLY VERIFIED', 'call before initialize() did NOT throw', null) } catch (e) {
  rec.add('ensureInitialized', 'LIVE VERIFIED', `call before initialize() throws: "${e.message}"`, null)
}
await sdk.initialize()
rec.add('initialize', 'LIVE VERIFIED', `version ${sdk.getVersion()}, env ${sdk.getEnvironment()}, network ${sdk.getCurrentNetwork()}`, sdk.getConfig())

async function attempt(id, fn, summarize, onError) {
  const s = Date.now()
  try {
    const out = await fn()
    rec.add(id, 'LIVE VERIFIED', `${summarize(out)} (${Date.now() - s} ms)`, out)
    return out
  } catch (e) {
    const status = e?.response?.status ?? e?.status
    const [cls, msg] = onError?.(e) ?? ['UNAVAILABLE', `threw ${status ?? ''} ${e?.message ?? e}`.trim()]
    rec.add(id, cls, msg, { message: String(e?.shortMessage ?? e?.message).slice(0, 300), status, code: e?.code, revert: e?.revert, data: clip(e?.response?.data ?? e?.data, 300) })
    return undefined
  }
}

// --- network status (Tendermint RPC /status via SDK's hard-coded http://118.175.0.249:26657)
await attempt('sdk.wallet.getNetworkStatus()', () => sdk.wallet.getNetworkStatus('hub'),
  (o) => { const r = o?.result ?? o; return `network ${r?.node_info?.network}, height ${r?.sync_info?.latest_block_height}, catching_up ${r?.sync_info?.catching_up}` })
await attempt('sdk.wallet.getNodeVersion()', () => sdk.wallet.getNodeVersion('hub'),
  (o) => `abci ${JSON.stringify(clip(o?.result?.response ?? o, 80))}`)

// --- find a real Hub tx (Cosmos hash) and a real EVM tx (Ethereum hash) via the index
const idx = await http(`${CONFIG.hubRest}/cosmos/tx/v1beta1/txs?events=${encodeURIComponent("message.action='/ethermint.evm.v1.MsgEthereumTx'")}&order_by=ORDER_BY_DESC&page=1&limit=1`)
const hubTx = idx.json?.tx_responses?.[0]
const ethHash = hubTx?.events?.find((e) => e.type === 'ethereum_tx')?.attributes?.find((a) => a.key === 'ethereumTxHash')?.value

if (hubTx) {
  await attempt('sdk.transaction.getTransaction(cosmosHash)', () => sdk.transaction.getTransaction(hubTx.txhash, 'hub'),
    (o) => `height ${o?.tx_response?.height}, code ${o?.tx_response?.code}, msg ${o?.tx?.body?.messages?.[0]?.['@type']}, gas ${o?.tx_response?.gas_used}/${o?.tx_response?.gas_wanted}`)
}
if (ethHash) {
  // Demonstrates the SDK method is Cosmos-only: an Ethereum hash is not resolvable through it.
  const s = Date.now()
  try {
    const o = await sdk.transaction.getTransaction(ethHash.replace(/^0x/, ''), 'hub')
    rec.add('sdk.transaction.getTransaction(ethHash)', 'PARTIALLY VERIFIED', `unexpectedly resolved an Ethereum hash (height ${o?.tx_response?.height})`, o)
  } catch (e) {
    rec.add('sdk.transaction.getTransaction(ethHash)', 'LIVE VERIFIED', `Ethereum tx hash NOT resolvable via Cosmos endpoint (${e?.response?.status ?? ''} ${e?.message}) — EVM lookups must use eth_getTransactionByHash (${Date.now() - s} ms)`, { ethHash, data: clip(e?.response?.data, 200) })
  }
}

// --- simulateGas: requires signed/unsigned Cosmos tx_bytes. Without wallet material we can only
// prove the endpoint is reachable and how it rejects input. This is NOT an EVM simulation.
await attempt('sdk.transaction.simulateGas(empty)', () => sdk.transaction.simulateGas({ tx_bytes: '' }),
  (o) => `gas_used ${o?.gas_info?.gas_used}`,
  (e) => ['PARTIALLY VERIFIED', `endpoint reachable, rejects input as expected (${e?.response?.status ?? ''} ${e?.message}); a real call needs encoded Cosmos tx_bytes (signer info) — Cosmos-level gas only, not an EVM replay`])

// --- EVM via SDK (ethers JsonRpcProvider on http://118.175.0.249:8545, chainId check 400)
let evmTarget
if (ethHash) {
  const t = await rpc(CONFIG.evmRpc, 'eth_getTransactionByHash', [ethHash])
  evmTarget = t.result?.to
}
if (evmTarget) {
  await attempt('sdk.contract.getEvmContractInfo()', () => sdk.contract.getEvmContractInfo(evmTarget),
    (o) => `chainId ${o.chainId}, isContract ${o.isContract}, codeBytes ${(o.bytecode.length - 2) / 2}, nonce ${o.transactionCount}`)
  // queryEvmContract needs an ABI. We have none for third-party contracts, so we try ERC-165 —
  // a revert is a valid, honest outcome and is recorded as such.
  const erc165 = [{ type: 'function', name: 'supportsInterface', stateMutability: 'view', inputs: [{ name: 'id', type: 'bytes4' }], outputs: [{ type: 'bool' }] }]
  await attempt('sdk.contract.queryEvmContract(latest)', () => sdk.contract.queryEvmContract({ contractAddress: evmTarget, abi: erc165, method: 'supportsInterface', args: ['0x01ffc9a7'] }),
    (o) => `supportsInterface(ERC165) → ${o}`,
    (e) => e?.code === 'CALL_EXCEPTION' ? ['LIVE VERIFIED', `method executed via eth_call; target reverted ${e.revert ? e.revert.signature + JSON.stringify(e.revert.args) : '(no revert data: ' + e.reason + ')'} — no ABI is published for this 3rd-party contract; revert reason decoded by ethers`] : undefined)
  await attempt('sdk.contract.queryEvmContract(blockTag historical)', () => sdk.contract.queryEvmContract({ contractAddress: evmTarget, abi: erc165, method: 'supportsInterface', args: ['0x01ffc9a7'], blockTag: Number(hubTx.height) - 1 }),
    (o) => `@${Number(hubTx.height) - 1} → ${o}`,
    (e) => e?.code === 'CALL_EXCEPTION' ? ['LIVE VERIFIED', `method executed via eth_call; target reverted ${e.revert ? e.revert.signature + JSON.stringify(e.revert.args) : '(no revert data: ' + e.reason + ')'} — no ABI is published for this 3rd-party contract; revert reason decoded by ethers`] : undefined)
}

// --- network switching (no network I/O needed to prove config swap)
sdk.setNetwork('mainnet')
rec.add('sdk.setNetwork(mainnet)', 'LIVE VERIFIED', `switched to ${sdk.getCurrentNetwork()} (mainnet config has NO evmRpcUrl/evmChainId in SDK)`, null)
try { await sdk.contract.getEvmContractInfo(evmTarget ?? '0x0000000000000000000000000000000000000000'); rec.add('mainnet EVM via SDK', 'PARTIALLY VERIFIED', 'mainnet EVM call did not throw', null) } catch (e) {
  rec.add('mainnet EVM via SDK', 'UNAVAILABLE', `as documented: ${e.message}`, null)
}
sdk.setNetwork('testnet')
sdk.destroy()
rec.save()
process.exitCode = 0
