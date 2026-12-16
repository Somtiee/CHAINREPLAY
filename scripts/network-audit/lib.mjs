// CHAINREPLAY network-audit shared helpers.
// Zero dependencies. Requires Node.js >= 20 (global fetch, AbortSignal.timeout).
//
// SAFETY CONTRACT
//  - Read-only. Every JSON-RPC method must be on READ_ONLY_RPC_METHODS.
//  - No signing, no broadcasting, no wallet material. The probes never read
//    PRIVATE_KEY / MNEMONIC style variables and refuse to run if they are set
//    in the audit's own env namespace.
//  - Results are recorded verbatim (truncated); nothing is fabricated. A failed
//    probe is recorded as failed.

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const HERE = dirname(fileURLToPath(import.meta.url))
export const RESULTS_DIR = join(HERE, 'results')

/** Documented / discovered ME testnet endpoints. Override via env. */
export const CONFIG = {
  hubChainId: process.env.ME_HUB_CHAIN_ID || 'mechain_400-1',
  expectedEvmChainId: Number(process.env.ME_EVM_CHAIN_ID || 400),
  hubRpc: process.env.ME_HUB_RPC_URL || 'https://beta-hub-26657.explorer-testnet.me',
  hubRest: process.env.ME_HUB_REST_URL || 'https://beta-hub-1317.explorer-testnet.me',
  hubGrpc: process.env.ME_HUB_GRPC_URL || 'https://beta-da-9090.explorer-testnet.me:9090',
  // HTTPS EVM endpoint discovered during this audit (follows the explorer-testnet.me naming
  // pattern but is NOT listed in me-docs). The SDK's own default is plain HTTP on a raw IP.
  evmRpc: process.env.ME_EVM_RPC_URL || 'https://beta-hub-8545.explorer-testnet.me',
  sdkEvmRpc: process.env.ME_SDK_EVM_RPC_URL || 'http://118.175.0.249:8545',
  sdkHubRpc: process.env.ME_SDK_HUB_RPC_URL || 'http://118.175.0.249:26657',
  sdkHubRest: process.env.ME_SDK_HUB_REST_URL || 'http://118.175.0.249:1317',
  timeoutMs: Number(process.env.AUDIT_TIMEOUT_MS || 20000),
}

const FORBIDDEN_ENV = ['AUDIT_PRIVATE_KEY', 'AUDIT_MNEMONIC']
for (const k of FORBIDDEN_ENV) {
  if (process.env[k]) {
    console.error(`Refusing to run: ${k} is set. The network audit never uses wallet material.`)
    process.exit(2)
  }
}

/** Only these JSON-RPC methods may be sent. Anything that signs or broadcasts is absent by design. */
export const READ_ONLY_RPC_METHODS = new Set([
  'eth_chainId', 'net_version', 'web3_clientVersion', 'rpc_modules', 'eth_syncing',
  'eth_blockNumber', 'eth_gasPrice', 'eth_maxPriorityFeePerGas', 'eth_feeHistory',
  'eth_getBlockByNumber', 'eth_getBlockByHash', 'eth_getBlockReceipts',
  'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_getTransactionCount',
  'eth_getBalance', 'eth_getCode', 'eth_getStorageAt', 'eth_getProof',
  'eth_call', 'eth_estimateGas', 'eth_getLogs', 'eth_createAccessList',
  'debug_traceTransaction', 'debug_traceCall', 'debug_traceBlockByNumber',
  'trace_transaction', 'trace_replayTransaction', 'trace_call',
  'txpool_status',
])

/** Truncate long strings/arrays so evidence files stay readable. */
export function clip(value, max = 400) {
  if (value == null) return value
  if (typeof value === 'string') return value.length > max ? `${value.slice(0, max)}...(+${value.length - max} chars)` : value
  if (Array.isArray(value)) return value.length > 12 ? [...value.slice(0, 12).map((v) => clip(v, max)), `...(+${value.length - 12} items)`] : value.map((v) => clip(v, max))
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clip(v, max)]))
  return value
}

let rpcId = 0
/** Perform a JSON-RPC call. Never throws; returns { ok, result?, error?, ms }. */
export async function rpc(url, method, params = []) {
  if (!READ_ONLY_RPC_METHODS.has(method)) {
    throw new Error(`Method ${method} is not on the read-only allowlist`)
  }
  const started = Date.now()
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
      signal: AbortSignal.timeout(CONFIG.timeoutMs),
    })
    const text = await res.text()
    let body
    try { body = JSON.parse(text) } catch { return { ok: false, httpStatus: res.status, error: { message: `non-JSON response: ${clip(text, 200)}` }, ms: Date.now() - started } }
    if (body.error) return { ok: false, httpStatus: res.status, error: body.error, ms: Date.now() - started }
    return { ok: true, httpStatus: res.status, result: body.result, ms: Date.now() - started }
  } catch (e) {
    return { ok: false, error: { message: String(e?.cause?.code || e?.name || ''), detail: String(e?.message || e) }, ms: Date.now() - started }
  }
}

/** HTTP GET/POST returning parsed JSON when possible. Never throws. */
export async function http(url, { method = 'GET', body } = {}) {
  const started = Date.now()
  try {
    const res = await fetch(url, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(CONFIG.timeoutMs),
    })
    const text = await res.text()
    let json
    try { json = JSON.parse(text) } catch { /* not json */ }
    return { ok: res.ok, httpStatus: res.status, json, text: json ? undefined : clip(text, 300), ms: Date.now() - started }
  } catch (e) {
    return { ok: false, error: String(e?.cause?.code || e?.message || e), ms: Date.now() - started }
  }
}

/** Collects probe outcomes with an explicit classification. */
export class Recorder {
  constructor(name) {
    this.name = name
    this.startedAt = new Date().toISOString()
    this.probes = []
  }
  /**
   * @param {string} id short identifier
   * @param {'LIVE VERIFIED'|'PARTIALLY VERIFIED'|'UNAVAILABLE'|'NOT YET VERIFIED'} status
   * @param {string} summary one-line human summary
   * @param {unknown} evidence raw (clipped) evidence
   */
  add(id, status, summary, evidence) {
    this.probes.push({ id, status, summary, evidence: clip(evidence) })
    const tag = status.padEnd(18)
    console.log(`[${tag}] ${id} — ${summary}`)
  }
  save() {
    mkdirSync(RESULTS_DIR, { recursive: true })
    const file = join(RESULTS_DIR, `${this.name}.json`)
    writeFileSync(file, JSON.stringify({ suite: this.name, startedAt: this.startedAt, finishedAt: new Date().toISOString(), config: CONFIG, probes: this.probes }, null, 2))
    console.log(`\nSaved ${this.probes.length} probe results to ${file}`)
    return file
  }
}

export const hexToNum = (h) => (typeof h === 'string' ? Number(BigInt(h)) : NaN)
export const numToHex = (n) => `0x${BigInt(n).toString(16)}`
