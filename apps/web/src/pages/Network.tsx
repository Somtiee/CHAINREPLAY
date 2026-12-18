/** Network status: health, capabilities, endpoint counters. */

import type { ReactNode } from "react";
import { api } from "../api.js";
import { useAsync } from "../hooks.js";
import { AppShell } from "../shell.js";
import { Badge, ErrorBox, Loading, TierBadge, formatTimestamp } from "../ui.js";

export function NetworkPage(): ReactNode {
  const health = useAsync(() => api.networkHealth(), []);
  const data = health.data;
  const checks = data?.checks;
  return (
    <AppShell path="/network" title="Network">
      <div className="page-header">
        <div>
          <h1>Network status</h1>
          <p className="lede">Read-only health and capability check of the configured MetaEarth endpoints. A handful of throttled requests; no polling loops and no writes.</p>
        </div>
        <TierBadge tier="A" label="live read-only probe" />
      </div>

      <section className="card">
        <div className="card-head">
          <div className="card-title">MetaEarth testnet</div>
          <button type="button" className="btn btn-sm" onClick={health.reload} disabled={health.loading}>
            {health.loading ? "Checking…" : "Re-check"}
          </button>
        </div>
        {health.loading ? (
          <Loading label="Probing ME endpoints (EVM, Hub, TraceTx)…" />
        ) : health.error !== null ? (
          <ErrorBox message={health.error} onRetry={health.reload} />
        ) : data !== undefined && data !== null ? (
          <div className="stack">
            <div className="status-grid">
              <div className="status-cell">
                <div className="k">EVM chain ID</div>
                <div className="v mono">{checks?.chainId === 400 ? "400 (0x190)" : String(checks?.chainId ?? "unreachable")}</div>
              </div>
              <div className="status-cell">
                <div className="k">Hub chain</div>
                <div className="v mono">{checks?.hub?.network ?? "unavailable"}</div>
              </div>
              <div className="status-cell">
                <div className="k">Latest block</div>
                <div className="v mono">{checks?.hub?.latestBlockHeight ?? "—"}</div>
              </div>
              <div className="status-cell">
                <div className="k">Hub node</div>
                <div className="v">{checks?.hub?.version ?? "—"}</div>
              </div>
              <div className="status-cell">
                <div className="k">rpc_modules</div>
                <div className="v mono small">{checks?.rpcModules?.join(", ") || "—"}</div>
              </div>
              <div className="status-cell">
                <div className="k">TraceTx (raw-IP ABCI)</div>
                <div className="v">
                  {checks?.traceTx?.reachable === true ? <Badge tone="success">reachable</Badge> : <Badge tone="danger">unavailable</Badge>}
                </div>
              </div>
            </div>
            {checks?.traceTx !== undefined && <div className="small text-2">TraceTx note: {checks.traceTx.note}</div>}
            {checks?.hub != null && <div className="small text-2">Hub block time: {checks.hub.latestBlockTime} · catching up: {String(checks.hub.catchingUp)}</div>}
            <div className="small muted">checked {formatTimestamp(data.checkedAt)}</div>
          </div>
        ) : null}
      </section>

      <section className="card">
        <div className="card-head">
          <div className="card-title">Endpoint health counters</div>
          <span className="small muted">per-host budget ≤ 4 rps · burst 8 · circuit breaker</span>
        </div>
        {data !== undefined && data !== null && data.endpoints.length > 0 ? (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Endpoint</th>
                  <th>Kind</th>
                  <th>Transport</th>
                  <th>Requests</th>
                  <th>OK</th>
                  <th>Failed</th>
                  <th>Last HTTP</th>
                </tr>
              </thead>
              <tbody>
                {data.endpoints.map((endpoint) => (
                  <tr key={endpoint.id}>
                    <td data-label="Endpoint" className="mono small">{endpoint.id}</td>
                    <td data-label="Kind">{endpoint.kind}</td>
                    <td data-label="Transport">{endpoint.transport}</td>
                    <td data-label="Requests" className="mono">{endpoint.requests}</td>
                    <td data-label="OK" className="mono">{endpoint.successes}</td>
                    <td data-label="Failed" className="mono">{endpoint.failures}</td>
                    <td data-label="Last HTTP" className="mono">{endpoint.lastStatusCode ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Loading label="No requests recorded yet." />
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <div className="card-title">Known ME testnet behaviours (from the audit)</div>
        </div>
        <ul className="text-2 small stack-sm" style={{ margin: 0, paddingLeft: 18 }}>
          <li>The chain is London-level: PUSH0 is rejected even though chain_config claims Shanghai/Cancun. Every replay forces <span className="mono">--hardfork london</span>.</li>
          <li>No <span className="mono">debug_*</span> or <span className="mono">trace_*</span> JSON-RPC methods. Tier B traces come only from Ethermint TraceTx over the raw-IP ABCI endpoint.</li>
          <li><span className="mono">eth_call</span> state overrides are silently ignored; what-if runs happen on local Anvil only.</li>
          <li>The HTTPS proxy rate-limits; the adapter throttles to ≤ 4 rps and caches finalised data under <span className="mono">data/cache</span>.</li>
          <li>A small set of legacy chain-100 transactions have no retrievable receipt; the UI flags them instead of fabricating one.</li>
        </ul>
      </section>
    </AppShell>
  );
}
