// CHAINREPLAY — ME testnet EVM JSON-RPC capability probe (read-only).
//
//   node scripts\network-audit\evm-probe.mjs
//
// Optional env: ME_EVM_RPC_URL, ME_SDK_EVM_RPC_URL, ME_EVM_CHAIN_ID,
//               EVM_TX_HASH (pin a sample transaction), EVM_SCAN_BLOCKS (default 150)

import { CONFIG, Recorder, rpc, http, hexToNum, numToHex, clip } from './lib.mjs'

const rec = new Recorder('evm-probe')
const U = CONFIG.evmRpc
const SCAN_BLOCKS = Number(process.env.EVM_SCAN_BLOCKS || 150)

// ---------------------------------------------------------------- 1. identity
for (const [label, url] of [['configured', U], ['sdk-default-http', CONFIG.sdkEvmRpc]]) {
  const r = await rpc(url, 'eth_chainId')
  if (r.ok) {
    const id = hexToNum(r.result)
    rec.add(`eth_chainId[${label}]`, id === CONFIG.expectedEvmChainId ? 'LIVE VERIFIED' : 'PARTIALLY VERIFIED',
      `${url} → ${r.result} (= ${id}); expected ${CONFIG.expectedEvmChainId}; Hub chain-id is the different string ${CONFIG.hubChainId}`, r)
  } else rec.add(`eth_chainId[${label}]`, 'UNAVAILABLE', `${url} unreachable or error`, r)
}
for (const m of ['net_version', 'web3_clientVersion', 'rpc_modules', 'eth_syncing', 'eth_gasPrice', 'eth_maxPriorityFeePerGas']) {
  const r = await rpc(U, m)
  rec.add(m, r.ok ? 'LIVE VERIFIED' : 'UNAVAILABLE', r.ok ? `→ ${JSON.stringify(clip(r.result, 120))}` : `error ${r.error?.code ?? ''} ${r.error?.message ?? ''}`, r)
}

// ---------------------------------------------------------------- 2. head + Hub alignment
const bn = await rpc(U, 'eth_blockNumber')
if (!bn.ok) {
  rec.add('eth_blockNumber', 'UNAVAILABLE', 'cannot read head; aborting remaining EVM probes', bn)
  rec.save(); process.exit(1)
}
const head = hexToNum(bn.result)
const hub = await http(`${CONFIG.hubRpc}/status`)
const hubHeight = Number(hub.json?.result?.sync_info?.latest_block_height)
rec.add('eth_blockNumber', 'LIVE VERIFIED', `EVM head ${head}; Hub head ${hubHeight} (Δ ${hubHeight - head}) — EVM blocks are Hub (CometBFT) blocks`, { evmHead: head, hubHeight })

const fh = await rpc(U, 'eth_feeHistory', [numToHex(5), 'latest', [25, 75]])
rec.add('eth_feeHistory', fh.ok ? 'LIVE VERIFIED' : 'UNAVAILABLE', fh.ok ? `baseFee[0]=${fh.result?.baseFeePerGas?.[0]}` : fh.error?.message, fh)

// ---------------------------------------------------------------- 3. find sample txs
let samples = []
if (process.env.EVM_TX_HASH) {
  const t = await rpc(U, 'eth_getTransactionByHash', [process.env.EVM_TX_HASH])
  if (t.ok && t.result) samples.push(t.result)
}
const scanned = { blocks: 0, txs: 0 }
for (let start = head - 1; samples.length < 400 && start > head - 1 - SCAN_BLOCKS; start -= 10) {
  const batch = await Promise.all(Array.from({ length: 10 }, (_, i) => rpc(U, 'eth_getBlockByNumber', [numToHex(start - i), true])))
  for (const b of batch) {
    if (!b.ok || !b.result) continue
    scanned.blocks++
    for (const tx of b.result.transactions || []) { samples.push(tx); scanned.txs++ }
  }
}
const contractCalls = samples.filter((t) => t.to && t.input && t.input !== '0x')
const creations = samples.filter((t) => !t.to)
const plainTransfers = samples.filter((t) => t.to && (!t.input || t.input === '0x'))
rec.add('eth_getBlockByNumber(full)', scanned.blocks ? 'LIVE VERIFIED' : 'UNAVAILABLE',
  `scanned ${scanned.blocks} recent blocks: ${samples.length} EVM txs (${contractCalls.length} contract calls, ${creations.length} creations, ${plainTransfers.length} value transfers)`,
  { scanned, selectors: [...new Set(contractCalls.map((t) => t.input.slice(0, 10)))].slice(0, 20), toAddresses: [...new Set(contractCalls.map((t) => t.to))].slice(0, 10) })

// receipts (find a reverted one if possible)
let receipts = new Map()
for (let i = 0; i < Math.min(contractCalls.length, 120); i += 12) {
  const chunk = contractCalls.slice(i, i + 12)
  const rs = await Promise.all(chunk.map((t) => rpc(U, 'eth_getTransactionReceipt', [t.hash])))
  rs.forEach((r, j) => r.ok && r.result && receipts.set(chunk[j].hash, r.result))
}
const reverted = contractCalls.filter((t) => receipts.get(t.hash)?.status === '0x0')
const succeeded = contractCalls.filter((t) => receipts.get(t.hash)?.status === '0x1')
rec.add('eth_getTransactionReceipt', receipts.size ? 'LIVE VERIFIED' : 'UNAVAILABLE',
  `fetched ${receipts.size} receipts: ${succeeded.length} success, ${reverted.length} reverted`, { sampleReceipt: receipts.values().next().value })

const br = await rpc(U, 'eth_getBlockReceipts', [numToHex(head - 2)])
rec.add('eth_getBlockReceipts', br.ok ? 'LIVE VERIFIED' : 'UNAVAILABLE', br.ok ? `returned ${br.result?.length} receipts` : `${br.error?.code} ${br.error?.message}`, br)

const sample = succeeded.find((t) => (receipts.get(t.hash)?.logs?.length ?? 0) > 0) || succeeded[0] || contractCalls[0] || samples[0]
if (!sample) {
  rec.add('sample-tx', 'NOT YET VERIFIED', 'no EVM transactions found in scan window; set EVM_TX_HASH', null)
  rec.save(); process.exit(0)
}
const sampleBlock = hexToNum(sample.blockNumber)

// ---------------------------------------------------------------- 4. historical inspection (category A)
const tx = await rpc(U, 'eth_getTransactionByHash', [sample.hash])
rec.add('eth_getTransactionByHash', tx.ok && tx.result ? 'LIVE VERIFIED' : 'UNAVAILABLE', `sample ${sample.hash} @ block ${sampleBlock} idx ${hexToNum(sample.transactionIndex)} type ${sample.type}`, tx)
const rc = receipts.get(sample.hash) || (await rpc(U, 'eth_getTransactionReceipt', [sample.hash])).result
rec.add('receipt(sample)', rc ? 'LIVE VERIFIED' : 'UNAVAILABLE', rc ? `status ${rc.status}, gasUsed ${hexToNum(rc.gasUsed)}, logs ${rc.logs?.length}` : 'no receipt', rc)

const logsBlock = await rpc(U, 'eth_getLogs', [{ fromBlock: numToHex(sampleBlock), toBlock: numToHex(sampleBlock) }])
rec.add('eth_getLogs(single block)', logsBlock.ok ? 'LIVE VERIFIED' : 'UNAVAILABLE', logsBlock.ok ? `${logsBlock.result.length} logs in block ${sampleBlock}` : logsBlock.error?.message, { count: logsBlock.result?.length, first: logsBlock.result?.[0], error: logsBlock.error })
for (const span of [1000, 10000, 100000]) {
  const r = await rpc(U, 'eth_getLogs', [{ fromBlock: numToHex(head - span), toBlock: numToHex(head), address: sample.to }])
  rec.add(`eth_getLogs(range ${span}, address filter)`, r.ok ? 'LIVE VERIFIED' : 'PARTIALLY VERIFIED', r.ok ? `${r.result.length} logs in ${r.ms} ms` : `rejected (server limit): ${r.error?.message}`, { ms: r.ms, count: r.result?.length, error: r.error })
}

// ---------------------------------------------------------------- 5. tracing (category B)
for (const [m, params] of [
  ['debug_traceTransaction', [sample.hash, {}]],
  ['debug_traceTransaction', [sample.hash, { tracer: 'callTracer' }]],
  ['debug_traceCall', [{ to: sample.to, data: sample.input }, numToHex(sampleBlock - 1), {}]],
  ['debug_traceBlockByNumber', [numToHex(sampleBlock), {}]],
  ['trace_transaction', [sample.hash]],
  ['trace_replayTransaction', [sample.hash, ['trace']]],
  ['trace_call', [{ to: sample.to, data: sample.input }, ['trace'], 'latest']],
  ['txpool_status', []],
]) {
  const r = await rpc(U, m, params)
  rec.add(`${m}${params[1]?.tracer ? '(callTracer)' : ''}`, r.ok ? 'LIVE VERIFIED' : 'UNAVAILABLE', r.ok ? 'trace returned' : `${r.error?.code ?? ''} ${r.error?.message ?? r.error?.detail ?? ''}`, r)
}

// ---------------------------------------------------------------- 6. historical state depth
const target = sample.to || rc?.contractAddress
const depths = [0, 1, 100, 1000, 10000, 100000, 1000000, head - 2]
const depthResults = []
for (const d of depths) {
  const h = Math.max(1, head - d)
  const [bal, code, nonce] = await Promise.all([
    rpc(U, 'eth_getBalance', [sample.from, numToHex(h)]),
    rpc(U, 'eth_getCode', [target, numToHex(h)]),
    rpc(U, 'eth_getTransactionCount', [sample.from, numToHex(h)]),
  ])
  depthResults.push({ depth: d, height: h, balanceOk: bal.ok, balance: bal.result, codeOk: code.ok, codeLen: code.result ? (code.result.length - 2) / 2 : null, nonceOk: nonce.ok, nonce: nonce.result, err: bal.error?.message || code.error?.message })
}
const deepest = depthResults.filter((x) => x.balanceOk && x.codeOk).at(-1)
rec.add('historical-state-depth', deepest ? (deepest.depth >= 100000 ? 'LIVE VERIFIED' : 'PARTIALLY VERIFIED') : 'UNAVAILABLE',
  `state queries succeeded back to depth ${deepest?.depth} (height ${deepest?.height}); codeLen there ${deepest?.codeLen}`, depthResults)

const slot0 = await rpc(U, 'eth_getStorageAt', [target, '0x0', numToHex(sampleBlock - 1)])
rec.add('eth_getStorageAt(historical)', slot0.ok ? 'LIVE VERIFIED' : 'UNAVAILABLE', slot0.ok ? `slot0@${sampleBlock - 1} = ${slot0.result}` : slot0.error?.message, slot0)
const proof = await rpc(U, 'eth_getProof', [target, ['0x0'], numToHex(sampleBlock - 1)])
rec.add('eth_getProof(historical)', proof.ok ? 'LIVE VERIFIED' : 'UNAVAILABLE', proof.ok ? `proof nodes: account ${proof.result?.accountProof?.length}, storageHash ${proof.result?.storageHash}` : `${proof.error?.code} ${proof.error?.message}`, proof)

// ---------------------------------------------------------------- 7. re-execution against parent state (category C, approximate)
const callObj = { from: sample.from, to: sample.to, data: sample.input, value: sample.value, gas: sample.gas }
async function reexec(t, label) {
  const parent = hexToNum(t.blockNumber) - 1
  const r = await rpc(U, 'eth_call', [{ from: t.from, to: t.to, data: t.input, value: t.value, gas: t.gas }, numToHex(parent)])
  const status = receipts.get(t.hash)?.status
  const consistent = status === undefined ? null : (status === '0x1' && r.ok) || (status === '0x0' && !r.ok)
  rec.add(`eth_call re-exec @ parent [${label}]`, r.ok || r.error?.code === 3 || r.error?.data ? 'LIVE VERIFIED' : 'PARTIALLY VERIFIED',
    `${t.hash.slice(0, 12)}… block ${parent + 1} idx ${hexToNum(t.transactionIndex)}; on-chain status ${status}; eth_call ${r.ok ? 'succeeded' : `reverted/error (${r.error?.message})`} → outcome ${consistent === null ? 'NOT COMPARABLE (no receipt)' : consistent ? 'CONSISTENT' : 'DIVERGENT'} with receipt (parent-state approximation, intra-block ordering ignored)`,
    { request: clip(callObj, 120), response: r })
  return { consistent, r }
}
await reexec(sample, 'success sample')
for (const t of reverted.slice(0, 2)) await reexec(t, 'reverted sample')

const est = await rpc(U, 'eth_estimateGas', [callObj, numToHex(sampleBlock - 1)])
const estLatest = await rpc(U, 'eth_estimateGas', [callObj])
rec.add('eth_estimateGas', est.ok || estLatest.ok ? 'LIVE VERIFIED' : 'UNAVAILABLE',
  `@parent: ${est.ok ? hexToNum(est.result) : est.error?.message}; @latest: ${estLatest.ok ? hexToNum(estLatest.result) : estLatest.error?.message}; receipt gasUsed ${rc ? hexToNum(rc.gasUsed) : '?'} (estimate ≠ replay)`, { est, estLatest })

const al = await rpc(U, 'eth_createAccessList', [callObj, numToHex(sampleBlock - 1)])
rec.add('eth_createAccessList', al.ok ? 'LIVE VERIFIED' : 'UNAVAILABLE', al.ok ? `${al.result?.accessList?.length} accounts touched (storage-key discovery for state fork)` : `${al.error?.code} ${al.error?.message}`, al)

// state overrides (3rd param) — needed for "what-if" simulation without a local fork
const ov = await rpc(U, 'eth_call', [{ from: sample.from, to: sample.to, data: sample.input }, 'latest', { [sample.from]: { balance: '0xffffffffffffffffffff' } }])
const ovParsed = ov.ok || ov.error?.code === 3 // code 3 = EVM revert => request (incl. 3rd param) was parsed and executed
rec.add('eth_call(stateOverride)', ovParsed ? 'PARTIALLY VERIFIED' : 'UNAVAILABLE', ovParsed ? `3rd param accepted (${ov.ok ? 'call succeeded' : 'call reverted in app logic: ' + ov.error?.message}); whether overrides are honoured is NOT yet proven` : `${ov.error?.code} ${ov.error?.message}`, ov)

// Decisive override test: give an empty address code that returns 42. If overrides are
// honoured the call returns 0x...2a; if silently ignored it returns 0x (no code).
const probeAddr = '0x00000000000000000000000000000000c0ffee01'
const ov2 = await rpc(U, 'eth_call', [{ to: probeAddr, data: '0x' }, 'latest', { [probeAddr]: { code: '0x602a60005260206000f3' } }])
const honoured = ov2.ok && typeof ov2.result === 'string' && BigInt(ov2.result === '0x' ? 0 : ov2.result) === 42n
rec.add('eth_call(stateOverride code)', honoured ? 'LIVE VERIFIED' : 'UNAVAILABLE',
  honoured ? 'code override honoured (returned 42) — server-side what-if simulation possible' : `override not honoured: ${ov2.ok ? `returned ${ov2.result}` : ov2.error?.message}`, ov2)

// ---------------------------------------------------------------- 8. deep historical re-execution
// EVM activity on this testnet is sparse before Dec 2026, so block scanning is unreliable.
// Use the Hub tx index (ethermint MsgEthereumTx events) to find the OLDEST EVM txs instead.
const idx = await http(`${CONFIG.hubRest}/cosmos/tx/v1beta1/txs?events=${encodeURIComponent("message.action='/ethermint.evm.v1.MsgEthereumTx'")}&order_by=ORDER_BY_ASC&page=1&limit=8`)
const oldest = (idx.json?.tx_responses || []).map((t) => ({
  cosmosHash: t.txhash, height: Number(t.height), timestamp: t.timestamp, cosmosCode: t.code,
  ethHash: t.events?.find((e) => e.type === 'ethereum_tx')?.attributes?.find((a) => a.key === 'ethereumTxHash')?.value,
  ethFailed: t.events?.some((e) => e.type === 'ethereum_tx' && e.attributes?.some((a) => a.key === 'ethereumTxFailed')),
}))
rec.add('hub-index → eth hash mapping', oldest.length ? 'LIVE VERIFIED' : 'UNAVAILABLE',
  `Hub REST tx search returns MsgEthereumTx with total=${idx.json?.total}; Cosmos txhash ≠ Ethereum txhash (mapping via ethereum_tx.ethereumTxHash event)`, oldest)
let deepDone = 0
for (const o of oldest) {
  if (!o.ethHash || deepDone >= 4) continue
  const t = await rpc(U, 'eth_getTransactionByHash', [o.ethHash])
  if (!t.ok || !t.result || !t.result.to) continue
  const r0 = await rpc(U, 'eth_getTransactionReceipt', [o.ethHash])
  if (r0.ok && r0.result) receipts.set(o.ethHash, r0.result)
  else {
    const v = t.result.type === '0x0' && t.result.v ? (Number(BigInt(t.result.v)) - 35) >> 1 : null
    rec.add(`receipt(legacy tx @${o.height})`, 'UNAVAILABLE',
      `eth_getTransactionReceipt failed: "${r0.error?.message}". Tx reports chainId ${t.result.chainId} but its legacy v=${t.result.v} encodes chainId ${v} → pre-migration tx; receipt (status/logs/gasUsed) not retrievable via EVM RPC`, { tx: t.result, receiptError: r0.error })
  }
  await reexec(t.result, `oldest EVM tx, depth ${head - o.height}${r0.result?.status === '0x0' ? ', REVERTED' : ''}`)
  deepDone++
}

rec.save()
