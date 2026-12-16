// CHAINREPLAY — ME Hub (CometBFT / Cosmos SDK / Ethermint / CosmWasm) capability probe (read-only).
//
//   node scripts\network-audit\hub-probe.mjs
//
// Optional env: ME_HUB_RPC_URL, ME_HUB_REST_URL, ME_HUB_GRPC_URL, ME_SDK_HUB_RPC_URL, ME_SDK_HUB_REST_URL

import http2 from 'node:http2'
import { CONFIG, Recorder, http } from './lib.mjs'

const rec = new Recorder('hub-probe')
const RPC = CONFIG.hubRpc
const REST = CONFIG.hubRest
const OK = 'LIVE VERIFIED'

function add(id, r, summarize, failStatus = 'UNAVAILABLE') {
  if (r.ok) rec.add(id, OK, summarize(r.json ?? r.text), r.json ?? r.text)
  else rec.add(id, failStatus, `HTTP ${r.httpStatus ?? '-'} ${r.error ?? r.json?.message ?? r.json?.error?.message ?? r.text ?? ''}`.slice(0, 220), r)
}

// ---------------------------------------------------------------- CometBFT RPC
for (const [label, base] of [['documented-https', RPC], ['sdk-default-http', CONFIG.sdkHubRpc]]) {
  const r = await http(`${base}/status`)
  add(`rpc /status [${label}]`, r, (j) => {
    const s = j.result
    return `network ${s.node_info.network} (expected ${CONFIG.hubChainId}), cometbft ${s.node_info.version}, height ${s.sync_info.latest_block_height}, earliest ${s.sync_info.earliest_block_height}, tx_index ${s.node_info.other.tx_index}`
  })
}
add('rpc /abci_info', await http(`${RPC}/abci_info`), (j) => `app ${j.result.response.data} ${j.result.response.version}, app_version ${j.result.response.app_version}`)
add('rpc /health', await http(`${RPC}/health`), () => 'healthy')
add('rpc /block?height=1 (archive)', await http(`${RPC}/block?height=1`), (j) => `genesis block time ${j.result.block.header.time}, chain ${j.result.block.header.chain_id}`)
add('rpc /net_info', await http(`${RPC}/net_info`), (j) => `${j.result.n_peers} peers`, 'PARTIALLY VERIFIED')

// ---------------------------------------------------------------- Cosmos REST
add('rest node_info', await http(`${REST}/cosmos/base/tendermint/v1beta1/node_info`), (j) => {
  const v = j.application_version
  const deps = Object.fromEntries((v.build_deps || []).filter((d) => /cosmos-sdk$|ethermint|go-ethereum|wasmd|cometbft$/.test(d.path)).map((d) => [d.path, d.version]))
  return `${v.name}/${v.app_name} ${v.version} commit ${v.git_commit.slice(0, 10)}; ${JSON.stringify(deps)}`
})
add('rest blocks/latest', await http(`${REST}/cosmos/base/tendermint/v1beta1/blocks/latest`), (j) => `height ${j.block.header.height}, txs ${j.block.data.txs.length}`)

const evmIdx = await http(`${REST}/cosmos/tx/v1beta1/txs?events=${encodeURIComponent("message.action='/ethermint.evm.v1.MsgEthereumTx'")}&order_by=ORDER_BY_DESC&page=1&limit=1`)
add('rest tx search (MsgEthereumTx)', evmIdx, (j) => `total ${j.total}; newest height ${j.tx_responses?.[0]?.height}; NOTE pagination.limit ignored → use page/limit`)
const anyIdx = await http(`${REST}/cosmos/tx/v1beta1/txs?events=${encodeURIComponent("message.action='/cosmos.bank.v1beta1.MsgSend'")}&order_by=ORDER_BY_DESC&page=1&limit=1`)
add('rest tx search (MsgSend)', anyIdx, (j) => `total ${j.total}; newest height ${j.tx_responses?.[0]?.height}`)

const hubTx = evmIdx.json?.tx_responses?.[0]
if (hubTx) {
  add('rest txs/{hash} (SDK getTransaction path)', await http(`${REST}/cosmos/tx/v1beta1/txs/${hubTx.txhash}`), (j) =>
    `code ${j.tx_response.code}, gas ${j.tx_response.gas_used}/${j.tx_response.gas_wanted}, events ${j.tx_response.events.length}, msg ${j.tx.body.messages[0]['@type']}`)
  add('rpc /tx?hash= (CometBFT)', await http(`${RPC}/tx?hash=0x${hubTx.txhash}`), (j) => `height ${j.result.height}, index ${j.result.index}`)
}

// simulate: SDK.simulateGas posts here. Prove reachability + validation behaviour only.
const sim = await http(`${REST}/cosmos/tx/v1beta1/simulate`, { method: 'POST', body: { tx_bytes: '' } })
rec.add('rest POST simulate (SDK simulateGas path)', sim.httpStatus === 400 ? 'PARTIALLY VERIFIED' : sim.ok ? OK : 'UNAVAILABLE',
  `HTTP ${sim.httpStatus}: ${sim.json?.message ?? sim.text ?? sim.error} — endpoint live; needs encoded Cosmos tx (no wallet used in audit)`, sim.json)

// ---------------------------------------------------------------- Ethermint modules via REST
const evmParams = await http(`${REST}/ethermint/evm/v1/params`)
add('rest ethermint evm params', evmParams, (j) => {
  const p = j.params
  return `evm_denom ${p.evm_denom}, enable_call ${p.enable_call}, enable_create ${p.enable_create}, allow_unprotected_txs ${p.allow_unprotected_txs}, chain_config.london_block ${p.chain_config?.london_block}`
})
add('rest ethermint feemarket params', await http(`${REST}/ethermint/feemarket/v1/params`), (j) => `no_base_fee ${j.params.no_base_fee}, base_fee ${j.params.base_fee}, min_gas_price ${j.params.min_gas_price}`)
// Ethermint exposes TraceTx/TraceBlock as gRPC queries (used internally by debug_*). Probe whether the
// gateway route exists. A 400/500 complaining about arguments means routed; 404/501 means absent.
const trace = await http(`${REST}/ethermint/evm/v1/trace_tx`)
rec.add('rest ethermint trace_tx route', trace.httpStatus === 404 || trace.httpStatus === 501 ? 'UNAVAILABLE' : 'NOT YET VERIFIED',
  `HTTP ${trace.httpStatus}: ${(trace.json?.message ?? trace.text ?? trace.error ?? '').toString().slice(0, 160)} — gateway reachability only; a real TraceTx needs a fully-formed MsgEthereumTx + predecessors`, trace.json ?? trace.text)

// ---------------------------------------------------------------- CosmWasm
add('rest cosmwasm codes', await http(`${REST}/cosmwasm/wasm/v1/code?pagination.limit=1&pagination.reverse=true`), (j) => `latest code_id ${j.code_infos?.[0]?.code_id}, total ${j.pagination?.total ?? '?'}`)

// ---------------------------------------------------------------- Rollup layer (SDK default endpoint)
const rollupRpc = process.env.ME_SDK_ROLLUP_RPC_URL || 'http://118.175.0.249:46657'
const ru = await http(`${rollupRpc}/status`)
rec.add('rollup rpc /status (SDK default)', ru.ok ? 'PARTIALLY VERIFIED' : 'UNAVAILABLE',
  ru.ok ? `network ${ru.json?.result?.node_info?.network}, height ${ru.json?.result?.sync_info?.latest_block_height} — reachability only` : `HTTP ${ru.httpStatus ?? '-'} ${ru.error ?? ''}`, ru.json?.result?.node_info ?? ru)

// ---------------------------------------------------------------- gRPC (reachability only)
await new Promise((resolve) => {
  const url = new URL(CONFIG.hubGrpc)
  const started = Date.now()
  const client = http2.connect(url.origin, { timeout: CONFIG.timeoutMs })
  const done = (status, summary, ev) => { rec.add('grpc endpoint (h2 handshake)', status, summary, ev); try { client.close() } catch {} resolve() }
  client.on('error', (e) => done('UNAVAILABLE', `${url.origin}: ${e.code ?? e.message}`, { ms: Date.now() - started }))
  client.on('connect', (_s, socket) => {
    const req = client.request({ ':method': 'POST', ':path': '/cosmos.base.tendermint.v1beta1.Service/GetNodeInfo', 'content-type': 'application/grpc', te: 'trailers' })
    let headers
    req.on('response', (h) => { headers = h })
    req.on('error', (e) => done('PARTIALLY VERIFIED', `TLS+h2 ok (alpn ${socket.alpnProtocol}); request error ${e.code}`, { ms: Date.now() - started }))
    req.on('end', () => done(headers?.['content-type']?.startsWith('application/grpc') ? OK : 'PARTIALLY VERIFIED',
      `TLS+h2 ok (alpn ${socket.alpnProtocol}); status ${headers?.[':status']} content-type ${headers?.['content-type']} grpc-status ${headers?.['grpc-status']}`, { headers, ms: Date.now() - started }))
    req.end(Buffer.from([0, 0, 0, 0, 0])) // empty GetNodeInfoRequest frame
    req.resume()
  })
  setTimeout(() => done('UNAVAILABLE', 'timeout', null), CONFIG.timeoutMs + 1000).unref()
})

rec.save()
process.exitCode = 0
