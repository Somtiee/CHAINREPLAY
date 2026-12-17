/**
 * `chainreplay network health [--json] [--recorded]`
 *
 * Small read-only status/capability panel: chain ID, rpc_modules, CometBFT
 * /status (network, latest height), TraceTx reachability and per-endpoint
 * request health counters. Makes at most a handful of throttled read-only
 * calls through the endpoint pool; never polls in a loop.
 */

import { parseArgs } from "../args.js";
import { createLiveAdapter } from "../context.js";
import { CliError } from "../errors.js";
import { printJson, type CliIO } from "../io.js";

export const NETWORK_USAGE = `Usage: chainreplay network health [--json]

Read-only ME testnet status: chain ID, rpc_modules, Hub /status (network,
latest block height), TraceTx reachability and endpoint health counters.
No writes, no loops, no polling.

Options:
  --json      Machine-readable JSON output
  -h, --help  Show this help`;

export async function runNetworkCommand(argv: readonly string[], io: CliIO): Promise<number> {
  if (argv[0] === undefined) {
    io.stdout(NETWORK_USAGE);
    return 2;
  }
  if (argv[0] === "--help" || argv[0] === "-h") {
    io.stdout(NETWORK_USAGE);
    return 0;
  }
  if (argv[0] !== "health") throw new CliError(2, `Unknown network subcommand '${argv[0]}'. Use 'network health'.`);
  const parsed = parseArgs(argv.slice(1), { boolean: ["json"] }, "network health");
  if (parsed.help) {
    io.stdout(NETWORK_USAGE);
    return 0;
  }
  const json = parsed.booleans.has("json");
  const adapter = createLiveAdapter(io);
  const checks: Record<string, unknown> = {};
  try {
    checks["chainId"] = await adapter.evm.getChainId();
  } catch (error) {
    checks["chainId"] = { error: error instanceof Error ? error.message.slice(0, 200) : "error" };
  }
  try {
    checks["rpcModules"] = Object.keys(await adapter.evm.rpcModules());
  } catch (error) {
    checks["rpcModules"] = { error: error instanceof Error ? error.message.slice(0, 200) : "error" };
  }
  try {
    const status = await adapter.hubRpc.status();
    checks["hub"] = {
      network: status.data.node_info.network,
      version: status.data.node_info.version ?? null,
      latestBlockHeight: status.data.sync_info.latest_block_height,
      latestBlockTime: status.data.sync_info.latest_block_time,
      catchingUp: status.data.sync_info.catching_up,
      recorded: status.source.recorded
    };
  } catch (error) {
    checks["hub"] = { error: error instanceof Error ? error.message.slice(0, 200) : "error" };
  }
  try {
    const probe = await adapter.trace.reachabilityProbe();
    checks["traceTx"] = { reachable: probe.reachable, note: probe.note, abciCode: probe.abciCode };
  } catch (error) {
    checks["traceTx"] = { reachable: false, note: error instanceof Error ? error.message.slice(0, 200) : "error" };
  }
  const health = adapter.health().map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    transport: entry.transport,
    requests: entry.requests,
    successes: entry.successes,
    failures: entry.failures,
    lastStatusCode: entry.lastStatusCode,
    lastError: entry.lastError
  }));
  if (json) {
    printJson(io, { ok: true, chainId: 400, checks, endpoints: health });
    return 0;
  }
  io.stdout(`ME testnet network health (read-only)`);
  io.stdout(`  chainId: ${String(checks["chainId"])}`);
  const modules = checks["rpcModules"];
  io.stdout(`  rpc_modules: ${Array.isArray(modules) ? modules.join(", ") : JSON.stringify(modules)}`);
  const hub = checks["hub"] as Record<string, unknown>;
  if (typeof hub["error"] === "string") io.stdout(`  hub: unavailable (${hub["error"]})`);
  else io.stdout(`  hub: ${String(hub["network"])}  height ${String(hub["latestBlockHeight"])}  catchingUp ${String(hub["catchingUp"])}  node ${String(hub["version"] ?? "?")}`);
  const trace = checks["traceTx"] as Record<string, unknown>;
  io.stdout(`  traceTx: ${trace["reachable"] === true ? "reachable" : "unreachable"} — ${String(trace["note"])}`);
  io.stdout("  endpoints:");
  for (const entry of health) {
    io.stdout(`    - ${entry.id} (${entry.transport}): requests ${entry.requests}, ok ${entry.successes}, failed ${entry.failures}${entry.lastStatusCode === null ? "" : `, last HTTP ${entry.lastStatusCode}`}`);
  }
  return 0;
}
