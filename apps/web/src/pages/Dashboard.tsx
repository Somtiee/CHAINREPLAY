/** Main developer console: tx lookup, ME status, quick actions, recent activity. */

import { useState, type FormEvent, type ReactNode } from "react";
import { api, normalizeHashInput } from "../api.js";
import { useAsync } from "../hooks.js";
import { AppShell, MeStatus } from "../shell.js";
import { navigate } from "../router.js";
import { Badge, ErrorBox, Hash, Icon, Loading, RecordedBadge, TierBadge } from "../ui.js";

const EXAMPLES = [
  { label: "Reverted vault tx (recorded)", hash: "0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34", note: "withdraw(0) → ZeroAmount()" },
  { label: "Known-good tx (recorded)", hash: "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f", note: "MATCH on fork and offline capsule" }
];

export function DashboardPage(): ReactNode {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const health = useAsync(() => api.networkHealth(), []);
  const meta = useAsync(() => api.meta(), []);
  const capsules = useAsync(() => api.capsules(), []);
  const runs = useAsync(() => api.guardRuns(), []);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const hash = normalizeHashInput(value);
    if (hash === null) {
      setError("Enter a transaction hash: 0x followed by 64 hex characters.");
      return;
    }
    setError(null);
    navigate(`/inspect/${hash}`);
  };

  const checks = health.data?.checks;
  return (
    <AppShell path="/app" title="Console">
      <section aria-labelledby="console-title">
        <div className="page-header">
          <div>
            <h1 id="console-title">Console</h1>
            <p className="lede">Inspect a MetaEarth transaction, replay it locally, package the evidence as a capsule, or run ReleaseGuard on a candidate build.</p>
          </div>
          <div className="row">
            <TierBadge tier="A" label="A · record" />
            <TierBadge tier="B" label="B · trace" />
            <TierBadge tier="C" label="C · replay" />
            <TierBadge tier="D" label="D · what-if" />
          </div>
        </div>
      </section>

      <section className="card card-elevated" aria-labelledby="lookup-title">
        <h2 id="lookup-title" className="mb-8" style={{ fontSize: "1.05rem" }}>
          Inspect a transaction
        </h2>
        <form onSubmit={submit} noValidate>
          <div className="form-row">
            <label className="sr-only" htmlFor="tx-hash">
              Transaction hash
            </label>
            <input
              id="tx-hash"
              className="input"
              placeholder="0x… transaction hash (64 hex characters)"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              aria-invalid={error !== null}
              aria-describedby={error === null ? "tx-hash-hint" : "tx-hash-error"}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
            />
            <button type="submit" className="btn btn-primary" style={{ minHeight: 42 }}>
              <Icon name="search" size={15} />
              Inspect
            </button>
          </div>
          {error !== null ? (
            <p id="tx-hash-error" className="hint error mt-8" role="alert">
              {error}
            </p>
          ) : (
            <p id="tx-hash-hint" className="hint mt-8">
              Reads only from configured ME endpoints. Nothing is signed or broadcast.
            </p>
          )}
        </form>
        <div className="divider mt-16" />
        <div className="stack-sm mt-12">
          <span className="small muted">Recorded examples you can try right now (labelled RECORDED):</span>
          <div className="stack-sm">
            {EXAMPLES.map((example) => (
              <div key={example.hash} className="row-between" style={{ gap: 10 }}>
                <div className="row" style={{ minWidth: 0 }}>
                  <Badge tone="warning">RECORDED</Badge>
                  <span className="small text-2">{example.label}</span>
                  <span className="small muted">· {example.note}</span>
                </div>
                <div className="row">
                  <Hash value={example.hash} prefix={10} suffix={6} label="example hash" />
                  <button type="button" className="btn btn-sm" onClick={() => navigate(`/inspect/${example.hash}`)}>
                    Inspect
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="grid-3" aria-label="Status and quick actions">
        <div className="card">
          <div className="card-head">
            <div className="card-title">
              <Icon name="pulse" /> ME Network
            </div>
            <Badge tone={health.error !== null ? "danger" : checks?.chainId === 400 && checks.hub != null ? "success" : "warning"}>
              {health.error !== null ? "unreachable" : checks?.chainId === 400 ? "connected" : "degraded"}
            </Badge>
          </div>
          {health.loading ? (
            <Loading label="Checking ME endpoints…" />
          ) : health.error !== null ? (
            <ErrorBox message={health.error} onRetry={health.reload} />
          ) : (
            <dl className="kv">
              <dt>EVM chain ID</dt>
              <dd className="mono">{health.data?.checks.chainId ?? "—"}</dd>
              <dt>Hub</dt>
              <dd className="small">
                {health.data?.checks.hub != null ? `${health.data.checks.hub.network} · height ${health.data.checks.hub.latestBlockHeight}` : "unavailable"}
              </dd>
              <dt>TraceTx</dt>
              <dd className="small">{health.data?.checks.traceTx?.reachable === true ? "reachable" : "unavailable"}</dd>
            </dl>
          )}
          <div className="mt-12">
            <MeStatus />
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="card-title">
              <Icon name="replay" /> Quick actions
            </div>
          </div>
          <div className="stack-sm">
            <button type="button" className="btn" onClick={() => navigate("/inspect")}>
              <Icon name="search" size={14} /> Inspect by hash
            </button>
            <button type="button" className="btn" onClick={() => navigate("/replay")}>
              <Icon name="replay" size={14} /> Fork replay
            </button>
            <button type="button" className="btn" onClick={() => navigate("/capsules")}>
              <Icon name="box" size={14} /> ReplayCapsules
            </button>
            <button type="button" className="btn" onClick={() => navigate("/guard")}>
              <Icon name="shield" size={14} /> ReleaseGuard
            </button>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="card-title">
              <Icon name="info" /> Deployed contracts
            </div>
            <Badge tone="accent">chain 400</Badge>
          </div>
          {meta.loading ? (
            <Loading label="Loading metadata…" />
          ) : meta.error !== null ? (
            <ErrorBox message={meta.error} onRetry={meta.reload} />
          ) : (
            <dl className="kv">
              <dt>CapsuleRegistry</dt>
              <dd>
                <Hash value={meta.data?.contractAddresses.capsuleRegistry} prefix={8} suffix={6} label="CapsuleRegistry address" />
              </dd>
              <dt>ReleaseAttestor</dt>
              <dd>
                <Hash value={meta.data?.contractAddresses.releaseAttestor} prefix={8} suffix={6} label="ReleaseAttestor address" />
              </dd>
              <dt>VaultV2Fixed</dt>
              <dd>
                <Hash value={meta.data?.contractAddresses.vaultV2Fixed} prefix={8} suffix={6} label="VaultV2Fixed address" />
              </dd>
            </dl>
          )}
        </div>
      </section>

      <section className="grid-2" aria-label="Recent activity">
        <div className="card">
          <div className="card-head">
            <div className="card-title">
              <Icon name="box" /> Stored capsules
            </div>
            <span className="small muted">{capsules.data?.capsules.length ?? 0} file(s) under data/capsules</span>
          </div>
          {capsules.loading ? (
            <Loading />
          ) : capsules.error !== null ? (
            <ErrorBox message={capsules.error} onRetry={capsules.reload} />
          ) : (capsules.data?.capsules.length ?? 0) === 0 ? (
            <div className="empty">
              <strong>No capsules stored yet</strong>
              Open ReplayCapsules to create one from a transaction, or upload a *.rcap.json.gz to verify.
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Content hash</th>
                    <th>Tx</th>
                  </tr>
                </thead>
                <tbody>
                  {capsules.data?.capsules.slice(-6).reverse().map((capsule) => (
                    <tr key={capsule.contentHash}>
                      <td className="wrap" data-label="Title">
                        {capsule.title}
                      </td>
                      <td data-label="Content hash">
                        <Hash value={capsule.contentHash} prefix={12} suffix={6} label="capsule content hash" />
                      </td>
                      <td data-label="Tx">
                        <Hash value={capsule.txHash} prefix={8} suffix={6} label="tx hash" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div className="card-title">
              <Icon name="shield" /> ReleaseGuard runs
            </div>
            <span className="small muted">{runs.data?.runs.length ?? 0} stored</span>
          </div>
          {runs.loading ? (
            <Loading />
          ) : runs.error !== null ? (
            <ErrorBox message={runs.error} onRetry={runs.reload} />
          ) : (runs.data?.runs.length ?? 0) === 0 ? (
            <div className="empty">
              <strong>No ReleaseGuard runs yet</strong>
              Compare VaultV1 with VaultV2Broken or VaultV2Fixed on the ReleaseGuard page.
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Verdict</th>
                    <th>Candidate</th>
                    <th>Report hash</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.data?.runs.slice(-6).reverse().map((run) => (
                    <tr key={run.id}>
                      <td data-label="Verdict">
                        <Badge tone={run.verdict === "PASS" ? "success" : run.verdict === "FAIL" ? "danger" : "warning"}>{run.verdict}</Badge>
                      </td>
                      <td data-label="Candidate">{run.candidateName}</td>
                      <td data-label="Report hash">
                        <Hash value={`sha256:${run.id}`} prefix={12} suffix={6} label="report hash" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      <section className="card" aria-label="Honest notes">
        <div className="row-between">
          <div className="card-title">
            <Icon name="info" /> What is live and what is demonstrated
          </div>
          <RecordedBadge recorded={false} />
        </div>
        <ul className="text-2 small stack-sm mt-8" style={{ margin: 0, paddingLeft: 18 }}>
          <li>Inspection and replay use live read-only ME endpoints; when the network rate-limits, recorded fixtures are labelled RECORDED.</li>
          <li>Offline capsule replay runs on a local non-forked Anvil (Task 06 verdict: PROVEN for the tested targets).</li>
          <li>ReleaseGuard differential replay is tier D: deterministic seeded local state, candidate code installed with anvil_setCode.</li>
          <li>Anchor and attestation actions only prepare calldata; the transaction is sent from your own wallet.</li>
        </ul>
      </section>
    </AppShell>
  );
}
