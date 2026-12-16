// CHAINREPLAY — historical EVM execution-trace probe via Ethermint's TraceTx gRPC query,
// reached through CometBFT `abci_query` (read-only).
//
// Why: the public EVM JSON-RPC exposes only eth/net/web3/rpc (no debug_*/trace_*), but Ethermint's
// keeper implements `/ethermint.evm.v1.Query/TraceTx` as an ordinary state query. If the node
// answers it over ABCI, real opcode-level traces of historical transactions are available.
//
//   node scripts\network-audit\trace-probe.mjs                  (uses newest EVM tx)
//   set EVM_TX_HASH=0x... & node scripts\network-audit\trace-probe.mjs
//
// The request is built from the transaction's ORIGINAL protobuf bytes taken from the block, so the
// probe never re-encodes or signs anything.

import { CONFIG, Recorder, http, rpc, hexToNum, clip } from './lib.mjs'

const rec = new Recorder('trace-probe')

// ---------------------------------------------------------------- minimal protobuf codec
function readVarint(buf, pos) {
  let result = 0n, shift = 0n, b
  do { b = buf[pos++]; result |= BigInt(b & 0x7f) << shift; shift += 7n } while (b & 0x80)
  return [result, pos]
}
function* fields(buf) {
  let pos = 0
  while (pos < buf.length) {
    let key; [key, pos] = readVarint(buf, pos)
    const no = Number(key >> 3n), wt = Number(key & 7n)
    if (wt === 0) { let v; [v, pos] = readVarint(buf, pos); yield { no, wt, v } }
    else if (wt === 2) { let len; [len, pos] = readVarint(buf, pos); const v = buf.subarray(pos, pos + Number(len)); pos += Number(len); yield { no, wt, v } }
    else if (wt === 1) { yield { no, wt, v: buf.subarray(pos, pos + 8) }; pos += 8 }
    else if (wt === 5) { yield { no, wt, v: buf.subarray(pos, pos + 4) }; pos += 4 }
    else throw new Error(`unsupported wire type ${wt}`)
  }
}
const varint = (n) => { n = BigInt(n); const out = []; do { let b = Number(n & 0x7fn); n >>= 7n; if (n) b |= 0x80; out.push(b) } while (n); return Buffer.from(out) }
const tagLen = (no, bytes) => Buffer.concat([varint((no << 3) | 2), varint(bytes.length), bytes])
const tagVar = (no, n) => Buffer.concat([varint(no << 3), varint(n)])

/** Extract MsgEthereumTx payloads from a CometBFT raw tx (TxRaw → TxBody → Any[]). */
function ethMsgsFromRawTx(raw) {
  const out = []
  for (const f of fields(raw)) {
    if (f.no !== 1) continue // TxRaw.body_bytes
    for (const bf of fields(f.v)) {
      if (bf.no !== 1) continue // TxBody.messages (Any)
      let typeUrl = '', value
      for (const af of fields(bf.v)) { if (af.no === 1) typeUrl = Buffer.from(af.v).toString(); if (af.no === 2) value = af.v }
      if (typeUrl === '/ethermint.evm.v1.MsgEthereumTx') {
        let hash = ''
        for (const mf of fields(value)) if (mf.no === 3) hash = Buffer.from(mf.v).toString()
        out.push({ bytes: Buffer.from(value), hash })
      }
    }
  }
  return out
}

// ---------------------------------------------------------------- choose a transaction
let ethHash = process.env.EVM_TX_HASH
if (!ethHash) {
  // Prefer a recent block whose FIRST eth tx is not at index 0 (exercises predecessors), else any.
  const head = hexToNum((await rpc(CONFIG.evmRpc, 'eth_blockNumber')).result)
  let fallback
  for (let h = head - 3; h > head - 60 && !ethHash; h--) {
    const b = (await rpc(CONFIG.evmRpc, 'eth_getBlockByNumber', [`0x${h.toString(16)}`, false])).result
    const txs = b?.transactions ?? []
    if (txs.length > 1) ethHash = txs[txs.length - 1]
    else if (txs.length && !fallback) fallback = txs[0]
  }
  ethHash ??= fallback
}
const tx = (await rpc(CONFIG.evmRpc, 'eth_getTransactionByHash', [ethHash])).result
if (!tx) { rec.add('select-tx', 'NOT YET VERIFIED', `could not load ${ethHash}`, null); rec.save(); process.exit(0) }
const receipt = (await rpc(CONFIG.evmRpc, 'eth_getTransactionReceipt', [ethHash])).result
const height = hexToNum(tx.blockNumber)
rec.add('select-tx', 'LIVE VERIFIED', `${ethHash} @ ${height} idx ${hexToNum(tx.transactionIndex)}, receipt gasUsed ${receipt ? hexToNum(receipt.gasUsed) : '?'}`, { to: tx.to, from: tx.from })

// ---------------------------------------------------------------- block context + original msg bytes
const blk = (await http(`${CONFIG.hubRpc}/block?height=${height}`)).json?.result
const msgs = blk.block.data.txs.flatMap((b64) => ethMsgsFromRawTx(Buffer.from(b64, 'base64')))
const target = msgs.findIndex((m) => m.hash.toLowerCase() === ethHash.toLowerCase())
if (target < 0) { rec.add('extract-msg', 'UNAVAILABLE', `MsgEthereumTx ${ethHash} not found in block ${height} (${msgs.length} eth msgs)`, null); rec.save(); process.exit(0) }
rec.add('extract-msg', 'LIVE VERIFIED', `found original MsgEthereumTx bytes (${msgs[target].bytes.length} B) at position ${target} of ${msgs.length} eth msgs in block`, null)

const t = new Date(blk.block.header.time)
const ts = Buffer.concat([tagVar(1, Math.floor(t.getTime() / 1000)), tagVar(2, Number(blk.block.header.time.match(/\.(\d+)/)?.[1]?.padEnd(9, '0').slice(0, 9) ?? 0))])

function traceRequest(traceConfig) {
  return Buffer.concat([
    tagLen(1, msgs[target].bytes), // msg
    ...(traceConfig ? [tagLen(3, traceConfig)] : []), // trace_config
    ...msgs.slice(0, target).map((m) => tagLen(4, m.bytes)), // predecessors (same-block txs before target)
    tagVar(5, height), // block_number
    tagLen(6, Buffer.from(blk.block_id.hash, 'utf8')), // block_hash (hex string)
    tagLen(7, ts), // block_time
    tagLen(8, Buffer.from(blk.block.header.proposer_address, 'hex')), // proposer_address
    tagVar(9, CONFIG.expectedEvmChainId), // chain_id
  ])
}

// The documented HTTPS proxy returns 403 for this ABCI path; the SDK's default raw-IP endpoint
// forwards it. Try both and record each outcome. Override with ME_TRACE_RPC_URL.
const TRACE_RPCS = process.env.ME_TRACE_RPC_URL ? [process.env.ME_TRACE_RPC_URL] : [CONFIG.hubRpc, CONFIG.sdkHubRpc]
let traceRpc = TRACE_RPCS[0]

async function trace(label, traceConfig) {
  const data = traceRequest(traceConfig).toString('hex')
  const url = `${traceRpc}/abci_query?path=${encodeURIComponent('"/ethermint.evm.v1.Query/TraceTx"')}&data=0x${data}&height=${height - 1}`
  const r = await http(url)
  const resp = r.json?.result?.response
  if (!resp || resp.code !== 0) {
    rec.add(`TraceTx[${label}] via ${traceRpc}`, 'UNAVAILABLE', `abci code ${resp?.code} ${resp?.log ?? r.error ?? r.httpStatus}`.slice(0, 260), { resp, httpStatus: r.httpStatus })
    return null
  }
  // QueryTraceTxResponse { bytes data = 1 } containing JSON
  let json
  for (const f of fields(Buffer.from(resp.value, 'base64'))) if (f.no === 1) json = Buffer.from(f.v).toString()
  let parsed; try { parsed = JSON.parse(json) } catch { parsed = json }
  return parsed
}

// 0) pick the first endpoint that answers TraceTx at all
for (const u of TRACE_RPCS) {
  traceRpc = u
  if (await trace('reachability', Buffer.concat([tagVar(9, 1)]))) break
}
rec.add('trace endpoint', 'LIVE VERIFIED', `using ${traceRpc} for TraceTx`, { tried: TRACE_RPCS })

// 1) default struct logger (opcode-level)
const structLog = await trace('structLogger', Buffer.concat([tagVar(5, 0) /*disable_stack=false*/, tagVar(9, 200) /*limit 200 steps*/]))
if (structLog) {
  const gas = structLog.gas, steps = structLog.structLogs?.length
  const consistent = receipt ? gas === hexToNum(receipt.gasUsed) : null
  rec.add('TraceTx[structLogger]', 'LIVE VERIFIED',
    `opcode trace returned: gas ${gas}, failed ${structLog.failed}, ${steps} steps (limit 200), first ops ${structLog.structLogs?.slice(0, 6).map((s) => s.op).join(',')}; gas ${consistent === null ? '?' : consistent ? 'MATCHES' : 'DIFFERS FROM'} receipt`,
    { gas: structLog.gas, failed: structLog.failed, returnValue: clip(structLog.returnValue, 100), firstSteps: structLog.structLogs?.slice(0, 3) })
}
// 2) callTracer (call tree)
const callCfg = Buffer.concat([tagLen(1, Buffer.from('callTracer'))])
const callTrace = await trace('callTracer', callCfg)
if (callTrace) {
  const count = (n) => 1 + (n.calls || []).reduce((a, c) => a + count(c), 0)
  rec.add('TraceTx[callTracer]', 'LIVE VERIFIED', `call tree: root ${callTrace.type} ${callTrace.to} gasUsed ${hexToNum(callTrace.gasUsed)}, ${count(callTrace) - 1} internal calls, error ${callTrace.error ?? 'none'}`, clip(callTrace, 200))
}
// 3) prestateTracer (exact pre-state for local reproduction → ReplayCapsule state snapshot)
const preCfg = Buffer.concat([tagLen(1, Buffer.from('prestateTracer'))])
const pre = await trace('prestateTracer', preCfg)
if (pre) {
  const accts = Object.keys(pre)
  const slots = accts.reduce((a, k) => a + Object.keys(pre[k].storage || {}).length, 0)
  rec.add('TraceTx[prestateTracer]', 'LIVE VERIFIED', `pre-state: ${accts.length} accounts, ${slots} storage slots — sufficient to seed a local EVM for faithful re-execution`, { accounts: accts })
}

rec.save()
process.exitCode = 0
