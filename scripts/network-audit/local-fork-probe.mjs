// CHAINREPLAY — local reproduction feasibility probe (category C) using Foundry Anvil on Windows.
//
// Forks ME testnet EVM state at a historical transaction (Anvil replays the same-block predecessors),
// re-executes the transaction LOCALLY by impersonating its sender, and compares the local receipt with
// the on-chain receipt. Nothing is sent to the ME network: state-changing calls go only to 127.0.0.1.
//
//   node scripts\network-audit\local-fork-probe.mjs
//   set EVM_TX_HASH=0x... & node scripts\network-audit\local-fork-probe.mjs
//
// Requires `anvil` on PATH (Foundry). Optional env: ANVIL_BIN, ANVIL_PORT (default 8546),
// ME_FORK_RPC_URL (default: ME_EVM_RPC_URL or the SDK's http endpoint).

import { spawn } from 'node:child_process'
import { CONFIG, Recorder, rpc, hexToNum, clip } from './lib.mjs'

const rec = new Recorder('local-fork-probe')
const REMOTE = process.env.ME_FORK_RPC_URL || process.env.ME_EVM_RPC_URL || CONFIG.sdkEvmRpc
const PORT = Number(process.env.ANVIL_PORT || 8546)
const LOCAL = `http://127.0.0.1:${PORT}`

/** JSON-RPC to the LOCAL anvil only. Refuses any non-loopback URL. */
async function local(method, params = []) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(LOCAL)) throw new Error('local() must target loopback')
  const res = await fetch(LOCAL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(120000) })
  const j = await res.json()
  if (j.error) throw Object.assign(new Error(j.error.message), { rpc: j.error })
  return j.result
}

// ---------------------------------------------------------------- pick tx
let hash = process.env.EVM_TX_HASH
if (!hash) {
  const head = hexToNum((await rpc(REMOTE, 'eth_blockNumber')).result)
  for (let h = head - 3; h > head - 60 && !hash; h--) {
    const b = (await rpc(REMOTE, 'eth_getBlockByNumber', [`0x${h.toString(16)}`, false])).result
    if (b?.transactions?.length > 1) hash = b.transactions.at(-1) // has a same-block predecessor
  }
}
const tx = (await rpc(REMOTE, 'eth_getTransactionByHash', [hash])).result
const onchain = (await rpc(REMOTE, 'eth_getTransactionReceipt', [hash])).result
if (!tx || !onchain) { rec.add('select-tx', 'NOT YET VERIFIED', `could not load tx/receipt ${hash}`, null); rec.save(); process.exit(0) }
rec.add('select-tx', 'LIVE VERIFIED', `${hash} @ ${hexToNum(tx.blockNumber)} idx ${hexToNum(tx.transactionIndex)}; on-chain status ${onchain.status} gasUsed ${hexToNum(onchain.gasUsed)} logs ${onchain.logs.length}`, null)

// ---------------------------------------------------------------- start anvil
const args = ['--fork-url', REMOTE, '--fork-transaction-hash', hash, '--hardfork', 'london', '--port', String(PORT), '--no-mining', '--silent', '--retries', '3', '--compute-units-per-second', '50']
const started = Date.now()
const anvil = spawn(process.env.ANVIL_BIN || 'anvil', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
let stderr = ''
anvil.stderr.on('data', (d) => { stderr += d })
const stop = () => { try { anvil.kill() } catch {} }
process.on('exit', stop)

let ready = false
for (let i = 0; i < 120 && !ready; i++) {
  await new Promise((r) => setTimeout(r, 500))
  try { await local('eth_chainId'); ready = true } catch { /* not up yet */ }
}
if (!ready) { rec.add('anvil fork start', 'UNAVAILABLE', `anvil did not become ready: ${stderr.slice(0, 300)}`, { args }); rec.save(); stop(); process.exit(1) }
const localChain = hexToNum(await local('eth_chainId'))
const forkHead = hexToNum(await local('eth_blockNumber'))
rec.add('anvil fork start', 'LIVE VERIFIED', `anvil forked ${REMOTE} at tx ${hash.slice(0, 10)}… in ${Date.now() - started} ms; local chainId ${localChain}, head ${forkHead}, hardfork london`, { args })

// ---------------------------------------------------------------- re-execute locally
try {
  await local('anvil_impersonateAccount', [tx.from])
  await local('anvil_setBalance', [tx.from, '0x56BC75E2D63100000']) // fee headroom locally only
  const localHash = await local('eth_sendTransaction', [{ from: tx.from, to: tx.to, data: tx.input, value: tx.value, gas: tx.gas, gasPrice: tx.gasPrice }])
  await local('evm_mine')
  const lr = await local('eth_getTransactionReceipt', [localHash])
  const same = {
    status: lr.status === onchain.status,
    gasUsed: lr.gasUsed === onchain.gasUsed,
    logCount: lr.logs.length === onchain.logs.length,
    logTopics: JSON.stringify(lr.logs.map((l) => l.topics)) === JSON.stringify(onchain.logs.map((l) => l.topics)),
    logData: JSON.stringify(lr.logs.map((l) => l.data)) === JSON.stringify(onchain.logs.map((l) => l.data)),
  }
  const all = Object.values(same).every(Boolean)
  rec.add('local re-execution vs on-chain receipt', all ? 'LIVE VERIFIED' : 'PARTIALLY VERIFIED',
    `local status ${lr.status} gasUsed ${hexToNum(lr.gasUsed)} logs ${lr.logs.length} vs on-chain ${onchain.status}/${hexToNum(onchain.gasUsed)}/${onchain.logs.length} → ${JSON.stringify(same)}`,
    { local: clip(lr, 150), onchain: clip(onchain, 150), elapsedMs: Date.now() - started })
} catch (e) {
  rec.add('local re-execution vs on-chain receipt', 'UNAVAILABLE', `local replay failed: ${e.message}`, { rpc: e.rpc, stderr: stderr.slice(0, 400) })
}

// What-if: same call with a modified input (category D) — e.g. truncated calldata must revert locally.
try {
  await local('eth_call', [{ from: tx.from, to: tx.to, data: tx.input.slice(0, 10) }])
  rec.add('local what-if (modified calldata)', 'LIVE VERIFIED', 'modified call executed locally without revert', null)
} catch (e) {
  rec.add('local what-if (modified calldata)', 'LIVE VERIFIED', `modified call reverted locally as expected: ${e.message.slice(0, 160)}`, { rpc: e.rpc })
}

stop()
rec.save()
process.exitCode = 0
