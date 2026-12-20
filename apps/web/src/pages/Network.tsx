/** ME Network: live read-only health, deployed contracts, endpoint counters, known network behaviour. */

import type { ReactNode } from "react";
import { api } from "../api.js";
import { CHAIN, CONTRACTS } from "../facts.js";
import { useAsync } from "../hooks.js";
import { AppShell, PageHeader } from "../shell.js";
import { Badge, ErrorBox, ExplorerLink, Hash, Icon, Loading, Pill, fmtInt, formatTimestamp } from "../ui.js";

export function NetworkPage(): ReactNode {
  const health = useAsync(() => api.networkHealth(), []);
  const data = health.data;
  const checks = data?.checks;
  const ok = checks?.chainId === 400 && checks.hub != null;

  return (
    <AppShell path="/network" title="ME Network">
      <PageHeader
        eyebrow="Reference · live read-only probe"
        title="ME Network"
        lede="Health and capabilities of the configured MetaEarth testnet endpoints. A few throttled reads on demand; no polling and no writes."
        actions={
          <button type="button" className="btn" onClick={health.reload} disabled={health.loading}>
            <Icon name="replay" size={14} /> {health.loading ? "Checking…" : "Re-check"}
          </button>
        }
      />

      <section className="card" aria-labelledby="health-title">
        <div className="card-head">
          <h2 id="health-title" className="card-title">
            <Icon name="globe" /> {CHAIN.name}
          </h2>
          {health.loading ? (
            <span className="badge">checking…</span>
          ) : health.error !== null ? (
            <Pill tone="danger">Unreachable</Pill>
          ) : ok ? (
            <Pill tone="success" icon="check-circle">
              Operational
            </Pill>
          ) : (
            <Pill tone="warning">Degraded</Pill>
          )}
        </div>
        {health.loading ? (
          <Loading label="Probing EVM RPC, Hub and TraceTx…" />
        ) : health.error !== null ? (
          <ErrorBox message={health.error} onRetry={health.reload} />
        ) : data !== null ? (
          <div className="stack">
            <div className="status-grid">
              <div className="status-cell">
                <span className="k">EVM chain ID</span>
                <span className="v mono">{checks?.chainId === 400 ? "400 (0x190)" : String(checks?.chainId ?? "unreachable")}</span>
              </div>
              <div className="status-cell">
                <span className="k">Hub chain</span>
                <span className="v mono">{checks?.hub?.network ?? "unavailable"}</span>
              </div>
              <div className="status-cell">
                <span className="k">Latest block</span>
                <span className="v num">{checks?.hub != null ? fmtInt(checks.hub.latestBlockHeight) : "—"}</span>
              </div>
              <div className="status-cell">
                <span className="k">Block time</span>
                <span className="v small">{formatTimestamp(checks?.hub?.latestBlockTime ?? null)}</span>
              </div>
              <div className="status-cell">
                <span className="k">TraceTx (ABCI)</span>
                <span className="v">{checks?.traceTx?.reachable === true ? <Badge tone="success">reachable</Badge> : <Badge tone="danger">unavailable</Badge>}</span>
              </div>
              <div className="status-cell">
                <span className="k">Hub node</span>
                <span className="v small">{checks?.hub?.version ?? "—"}</span>
              </div>
            </div>
            <div className="small text-2">
              <span className="muted">RPC modules:</span> <span className="mono">{checks?.rpcModules?.join(", ") || "—"}</span>
            </div>
            {checks?.traceTx !== undefined && <div className="xsmall muted break">Probe response: {checks.traceTx.note}</div>}
            <span className="xsmall muted">Checked {formatTimestamp(data.checkedAt)}</span>
          </div>
        ) : null}
      </section>

      <section className="card" aria-labelledby="contracts-title">
        <div className="card-head">
          <h2 id="contracts-title" className="card-title">
            <Icon name="file" /> Contracts deployed on chain 400
          </h2>
        </div>
        <dl className="kv">
          <div>
            <dt>CapsuleRegistry</dt>
            <dd>
              <Hash value={CONTRACTS.capsuleRegistry} prefix={12} suffix={6} label="CapsuleRegistry address" explorer="address" />
              <span className="small muted">anchors capsule content hashes</span>
            </dd>
          </div>
          <div>
            <dt>ReleaseAttestor</dt>
            <dd>
              <Hash value={CONTRACTS.releaseAttestor} prefix={12} suffix={6} label="ReleaseAttestor address" explorer="address" />
              <span className="small muted">records ReleaseGuard verdicts</span>
            </dd>
          </div>
          <div>
            <dt>VaultV2Fixed</dt>
            <dd>
              <Hash value={CONTRACTS.vaultV2Fixed} prefix={12} suffix={6} label="VaultV2Fixed address" explorer="address" />
              <span className="small muted">demo contract for the revert example</span>
            </dd>
          </div>
          <div>
            <dt>RPC</dt>
            <dd className="mono small break">{CHAIN.rpc}</dd>
          </div>
          <div>
            <dt>Explorer</dt>
            <dd>
              <ExplorerLink kind="address" id={CONTRACTS.capsuleRegistry}>
                www.explorer-testnet.me
              </ExplorerLink>
            </dd>
          </div>
        </dl>
      </section>

      <section className="card card-flush" aria-labelledby="endpoints-title">
        <div className="card-head">
          <h2 id="endpoints-title" className="card-title">
            <Icon name="pulse" /> Endpoint counters
          </h2>
          <span className="card-sub">≤ 4 requests/s per host · burst 8 · circuit breaker</span>
        </div>
        {data !== null && data !== undefined && data.endpoints.length > 0 ? (
          <div className="table-wrap">
            <table className="data stackable">
              <thead>
                <tr>
                  <th>Endpoint</th>
                  <th>Kind</th>
                  <th className="r">Requests</th>
                  <th className="r">OK</th>
                  <th className="r">Failed</th>
                  <th className="r">Last HTTP</th>
                </tr>
              </thead>
              <tbody>
                {data.endpoints.map((endpoint) => (
                  <tr key={endpoint.id}>
                    <td data-label="Endpoint" className="mono small">
                      {endpoint.id}
                    </td>
                    <td data-label="Kind" className="small">
                      {endpoint.kind} · {endpoint.transport}
                    </td>
                    <td data-label="Requests" className="r num">
                      {fmtInt(endpoint.requests)}
                    </td>
                    <td data-label="OK" className="r num">
                      {fmtInt(endpoint.successes)}
                    </td>
                    <td data-label="Failed" className="r num">
                      {fmtInt(endpoint.failures)}
                    </td>
                    <td data-label="Last HTTP" className="r num">
                      {endpoint.lastStatusCode ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="card-body small muted">No requests recorded yet in this server session.</div>
        )}
      </section>

      <section className="card" aria-labelledby="behaviour-title">
        <div className="card-head">
          <h2 id="behaviour-title" className="card-title">
            <Icon name="info" /> How ME testnet behaves
          </h2>
        </div>
        <ul className="feature-list small" style={{ margin: 0 }}>
          <li>
            <Icon name="info" size={14} />
            <span>London-level execution: PUSH0 is rejected even though the chain config advertises later forks. Replays force --hardfork london.</span>
          </li>
          <li>
            <Icon name="info" size={14} />
            <span>No debug_* or trace_* JSON-RPC. Node traces come only from Ethermint TraceTx over the ABCI endpoint.</span>
          </li>
          <li>
            <Icon name="info" size={14} />
            <span>eth_call state overrides are ignored, so what-if runs happen on a local Anvil only.</span>
          </li>
          <li>
            <Icon name="info" size={14} />
            <span>The HTTPS proxy rate-limits. The adapter throttles and caches finalised data locally.</span>
          </li>
          <li>
            <Icon name="info" size={14} />
            <span>Some legacy chain-100 transactions have no retrievable receipt. The UI flags them instead of inventing one.</span>
          </li>
        </ul>
      </section>
    </AppShell>
  );
}
