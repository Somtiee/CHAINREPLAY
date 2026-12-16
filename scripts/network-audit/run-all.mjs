// CHAINREPLAY — run every network-audit suite sequentially and print a status summary.
//
//   node scripts\network-audit\run-all.mjs
//
// Suites run one after another (never in parallel) to stay gentle on shared testnet infrastructure:
// the public HTTPS proxy returned HTTP 403 to this machine after ~1k requests during the first audit.

import { spawnSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { HERE, RESULTS_DIR } from './lib.mjs'

const suites = ['hub-probe', 'evm-probe', 'trace-probe', 'sdk-probe', 'local-fork-probe']
const only = process.argv.slice(2)
const summary = []

for (const s of suites) {
  if (only.length && !only.includes(s)) continue
  console.log(`\n=== ${s} ===`)
  const r = spawnSync(process.execPath, [join(HERE, `${s}.mjs`)], { stdio: 'inherit', env: process.env })
  const file = join(RESULTS_DIR, `${s}.json`)
  if (!existsSync(file)) { summary.push({ suite: s, exit: r.status, counts: {} }); continue }
  const { probes } = JSON.parse(readFileSync(file, 'utf8'))
  const counts = probes.reduce((a, p) => ((a[p.status] = (a[p.status] || 0) + 1), a), {})
  summary.push({ suite: s, exit: r.status, counts })
}

console.log('\n=== SUMMARY ===')
for (const { suite, exit, counts } of summary) {
  console.log(`${suite.padEnd(18)} exit=${exit}  ${Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(' | ')}`)
}
