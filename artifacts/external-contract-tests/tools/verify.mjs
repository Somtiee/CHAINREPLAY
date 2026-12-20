// Read-only verification of public ME testnet contracts and transactions for the external compatibility sprint.
// Only eth_chainId, eth_blockNumber, eth_getCode, eth_getTransactionByHash, eth_getTransactionReceipt,
// eth_getBlockByNumber, eth_getLogs (narrow, filtered) and eth_call on source-confirmed view functions.
// Throttled (one request per 350 ms), cached on disk, aborts on HTTP 403. Never signs or sends anything.
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const require = createRequire("D:/CHAINREPLAY/packages/core/package.json");
const { encodeFunctionData, decodeFunctionResult, parseAbi, keccak256 } = require("viem");

const RPC = "https://beta-hub-8545.explorer-testnet.me";
const HERE = process.env.CR_VERIFY_WORKDIR || "./.verify-work"; // cache + saved code (not committed)
const CACHE = join(HERE, "rpc-cache");
mkdirSync(CACHE, { recursive: true });
const plan = JSON.parse(readFileSync(process.argv[2], "utf8"));
const outPath = process.argv[3];

let live = 0, cached = 0, last = 0;
async function rpc(method, params) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  const key = createHash("sha256").update(body).digest("hex");
  const file = join(CACHE, key + ".json");
  const volatile = method === "eth_blockNumber";
  if (!volatile && existsSync(file)) { cached++; return JSON.parse(readFileSync(file, "utf8")); }
  const wait = last + 350 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
  live++;
  const res = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(20000) });
  if (res.status === 403) throw new Error("HTTP 403 from the RPC proxy: stopping to avoid a block");
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${method}`);
  const json = await res.json();
  if (!volatile && json.error === undefined) writeFileSync(file, JSON.stringify(json));
  return json;
}

const pushes0 = (code) => {
  // walk opcodes, skipping PUSH data, and look for PUSH0 (0x5f)
  const b = Buffer.from(code.slice(2), "hex");
  let n = 0;
  for (let i = 0; i < b.length; i++) {
    const op = b[i];
    if (op === 0x5f) n++;
    if (op >= 0x60 && op <= 0x7f) i += op - 0x5f;
  }
  return n;
};

const out = { rpc: RPC, startedAt: new Date().toISOString(), chainId: null, head: null, contracts: [], transactions: [], logs: [] };
out.chainId = parseInt((await rpc("eth_chainId", [])).result, 16);
out.head = parseInt((await rpc("eth_blockNumber", [])).result, 16);

for (const c of plan.contracts ?? []) {
  const r = { ...c, code: null, views: [] };
  const code = (await rpc("eth_getCode", [c.address, "latest"])).result;
  r.code = code === "0x" || code === undefined ? { present: false } : { present: true, bytes: (code.length - 2) / 2, keccak256: keccak256(code), push0Opcodes: pushes0(code) };
  if (c.saveCode && r.code.present) writeFileSync(join(HERE, "code-" + c.address.toLowerCase() + ".hex"), code);
  for (const v of c.views ?? []) {
    const abi = parseAbi([v.sig]);
    const fn = abi[0].name;
    const data = encodeFunctionData({ abi, functionName: fn, args: v.args ?? [] });
    const res = await rpc("eth_call", [{ to: c.address, data, gas: "0x1e8480" }, "latest"]);
    if (res.error) { r.views.push({ call: v.sig, args: v.args ?? [], ok: false, error: res.error.message }); continue; }
    try {
      const value = decodeFunctionResult({ abi, functionName: fn, data: res.result });
      r.views.push({ call: v.sig, args: v.args ?? [], ok: true, value: typeof value === "bigint" ? value.toString() : value });
    } catch (e) { r.views.push({ call: v.sig, args: v.args ?? [], ok: false, error: "decode: " + e.message.slice(0, 120) }); }
  }
  out.contracts.push(r);
  console.log(`${c.group} ${c.name} ${c.address} code=${r.code.present ? r.code.bytes + "B push0=" + r.code.push0Opcodes : "NONE"} views=${r.views.map((v) => (v.ok ? JSON.stringify(v.value) : "ERR")).join(",")}`);
}

for (const t of plan.transactions ?? []) {
  const tx = (await rpc("eth_getTransactionByHash", [t.hash])).result;
  const rc = (await rpc("eth_getTransactionReceipt", [t.hash])).result;
  const r = { ...t, found: tx !== null && tx !== undefined, receipt: rc !== null && rc !== undefined };
  if (r.found) Object.assign(r, { from: tx.from, to: tx.to, block: parseInt(tx.blockNumber, 16), selector: tx.input.slice(0, 10), inputBytes: (tx.input.length - 2) / 2 });
  if (r.receipt) Object.assign(r, { status: parseInt(rc.status, 16), gasUsed: parseInt(rc.gasUsed, 16), logs: rc.logs.length, contractAddress: rc.contractAddress });
  out.transactions.push(r);
  console.log(`tx ${t.group} ${t.label} ${t.hash.slice(0, 10)} found=${r.found} status=${r.status} gas=${r.gasUsed} to=${r.to} created=${r.contractAddress ?? ""}`);
}

for (const q of plan.logs ?? []) {
  const res = await rpc("eth_getLogs", [{ address: q.address, topics: q.topics, fromBlock: "0x" + q.from.toString(16), toBlock: "0x" + q.to.toString(16) }]);
  if (res.error) { out.logs.push({ ...q, ok: false, error: res.error.message }); console.log(`logs ${q.label} ERR ${res.error.message}`); continue; }
  const logs = res.result;
  const summary = logs.slice(0, q.keep ?? 25).map((l) => ({ address: l.address, block: parseInt(l.blockNumber, 16), tx: l.transactionHash, topics: l.topics.length, topic0: l.topics[0], t1: l.topics[1], t2: l.topics[2], t3: l.topics[3], data: l.data.slice(0, 66) }));
  const byAddress = {};
  for (const l of logs) byAddress[l.address] = (byAddress[l.address] ?? 0) + 1;
  out.logs.push({ ...q, ok: true, count: logs.length, byAddress, sample: summary });
  console.log(`logs ${q.label} ${q.from}-${q.to} count=${logs.length} addresses=${Object.keys(byAddress).length}`);
}

out.requests = { live, cached };
out.finishedAt = new Date().toISOString();
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(`done: ${live} live requests, ${cached} from cache`);
