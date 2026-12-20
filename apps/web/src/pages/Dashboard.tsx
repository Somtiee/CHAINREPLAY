/** Console home: transaction lookup, workflow, live on-chain evidence, ME status, recent capsules and ReleaseGuard runs. */

import { useState, type FormEvent, type ReactNode } from "react";
import { api, normalizeHashInput, type AnchorStateResponse } from "../api.js";
import { CONTRACTS, EXAMPLES, ONCHAIN_RECORDS } from "../facts.js";
import { useAsync } from "../hooks.js";
import { Link, navigate } from "../router.js";
import { AppShell, PageHeader, useNetworkHealth } from "../shell.js";
import { Badge, EmptyState, ErrorBox, Hash, Icon, Loading, Pill, TierBadge, explorerUrl, fmtInt, formatTimestamp, shortHash } from "../ui.js";

const FLOW = [
  { n: "01", to: "/inspect", icon: "search", title: "Inspect", body: "Decode the tx and its revert", tier: "A" as const },
  { n: "02", to: "/inspect", icon: "layers", title: "Trace", body: "Call tree via TraceTx", tier: "B" as const },
  { n: "03", to: "/replay", icon: "replay", title: "Replay", body: "Reproduce on a local fork", tier: "C" as const },
  { n: "04", to: "/capsules", icon: "box", title: "Capsule", body: "Package signed evidence", tier: "C" as const },
  { n: "05", to: "/guard", icon: "shield", title: "Guard", body: "Gate the fix, attest on ME", tier: "D" as const }
];

/** One live read per session for each verified record; the registry state is final once written. */
const recordCache = new Map<string, Promise<AnchorStateResponse>>();
function readRecord(kind: "capsule" | "attestation", bytes32: string): Promise<AnchorStateResponse> {
  const key = `${kind}:${bytes32}`;
  let p = recordCache.get(key);
  if (p === undefined) {
    p = api.anchorState(kind, bytes32);
    p.catch(() => recordCache.delete(key));
    recordCache.set(key, p);
  }
  return p;
}

function RecordRow({ record }: { record: (typeof ONCHAIN_RECORDS)[keyof typeof ONCHAIN_RECORDS] }): ReactNode {
  const state = useAsync(() => readRecord(record.kind, record.bytes32), [record.bytes32]);
  const live = state.data?.present === true;
  return (
    <div className="record">
      <span className={`record-icon${live ? "" : " pending"}`}>
        <Icon name={record.kind === "capsule" ? "anchor" : "shield"} size={17} />
      </span>
      <div className="record-body">
        <span className="record-title">{record.label}</span>
        <span className="record-sub">
          {record.detail} · block {fmtInt(record.block)} ·{" "}
          <a href={explorerUrl("tx", record.tx)} target="_blank" rel="noopener noreferrer" className="ext-link" aria-label={`Transaction ${record.tx} on the ME explorer (opens in a new tab)`}>
            {shortHash(record.tx, 8, 4)} <Icon name="external" size={12} />
          </a>
        </span>
      </div>
      <div>
        {state.loading ? (
          <span className="badge">checking…</span>
        ) : state.error !== null ? (
          <Badge tone="warning" title={state.error}>
            recorded · live check failed
          </Badge>
        ) : live ? (
          <Badge tone="success" title={`Read live at block ${state.data?.checkedAtBlock ?? "?"}`}>
            on-chain · block {fmtInt(state.data?.checkedAtBlock ?? null)}
          </Badge>
        ) : (
          <Badge tone="danger">not found on-chain</Badge>
        )}
      </div>
    </div>
  );
}

export function DashboardPage(): ReactNode {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const health = useNetworkHealth();
  const capsules = useAsync(() => api.capsules(), []);
  const runs = useAsync(() => api.guardRuns(), []);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const hash = normalizeHashInput(value);
    if (hash === null) {
      setError("Enter a transaction hash: 0x followed by 64 hexadecimal characters.");
      return;
    }
    setError(null);
    navigate(`/inspect/${hash}`);
  };

  const checks = health.data?.checks;
  const capsuleList = capsules.data?.capsules ?? [];
  const runList = runs.data?.runs ?? [];

  return (
    <AppShell path="/app" title="Console">
      <PageHeader
        eyebrow="Console"
        title="Investigate a transaction"
        lede="Paste a MetaEarth transaction hash to see why it failed, replay it on a local fork, package the evidence, and gate the fix before release."
      />

      <section className="lookup" aria-labelledby="lookup-title">
        <h2 id="lookup-title" className="sr-only">
          Inspect a transaction
        </h2>
        <form onSubmit={submit} noValidate>
          <label htmlFor="tx-hash" className="label-mono" style={{ display: "block", marginBottom: 10 }}>
            Transaction hash · ME testnet chain 400
          </label>
          <div className="lookup-input">
            <Icon name="search" size={18} />
            <input
              id="tx-hash"
              placeholder="0x… 64 hexadecimal characters"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              aria-invalid={error !== null}
              aria-describedby={error === null ? "tx-hash-hint" : "tx-hash-error"}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
            />
            <button type="submit" className="btn btn-primary">
              Inspect
              <Icon name="arrow-right" size={14} />
            </button>
          </div>
          {error !== null ? (
            <p id="tx-hash-error" className="hint error mt-8" role="alert">
              {error}
            </p>
          ) : (
            <p id="tx-hash-hint" className="hint mt-8">
              Read-only. CHAINREPLAY never signs or broadcasts anything.
            </p>
          )}
        </form>
        <div className="mt-16">
          <div className="label-mono" style={{ marginBottom: 10 }}>
            Try a recorded example · works offline
          </div>
          <div className="example-list">
            <Link to={`/inspect/${EXAMPLES.reverted.hash}?recorded=1`} className="example">
              <span className="ex-icon danger">
                <Icon name="x-circle" size={17} />
              </span>
              <span className="ex-body">
                <span className="ex-title">{EXAMPLES.reverted.title}</span>
                <span className="ex-sub">
                  {EXAMPLES.reverted.call} → ZeroAmount() · {shortHash(EXAMPLES.reverted.hash, 8, 4)}
                </span>
              </span>
            </Link>
            <Link to={`/inspect/${EXAMPLES.knownGood.hash}?recorded=1`} className="example">
              <span className="ex-icon success">
                <Icon name="check-circle" size={17} />
              </span>
              <span className="ex-body">
                <span className="ex-title">{EXAMPLES.knownGood.title}</span>
                <span className="ex-sub">
                  replays as exact MATCH · {shortHash(EXAMPLES.knownGood.hash, 8, 4)}
                </span>
              </span>
            </Link>
          </div>
        </div>
      </section>

      <nav className="flow" aria-label="Investigation workflow">
        {FLOW.map((step) => (
          <Link key={step.n} to={step.to} className="flow-step">
            <span className="row-between">
              <span className="n">{step.n}</span>
              <TierBadge tier={step.tier} />
            </span>
            <strong>
              <Icon name={step.icon} size={16} />
              {step.title}
            </strong>
            <p>{step.body}</p>
          </Link>
        ))}
      </nav>

      <div className="split">
        <section className="card" aria-labelledby="records-title">
          <div className="card-head">
            <h2 id="records-title" className="card-title">
              <Icon name="anchor" /> On-chain evidence
            </h2>
            <span className="card-sub">Read live from chain 400</span>
          </div>
          <RecordRow record={ONCHAIN_RECORDS.anchor} />
          <RecordRow record={ONCHAIN_RECORDS.attest} />
          <p className="xsmall muted mt-12">
            A record proves a sender committed a hash at a block. It does not prove authorship, truth or security.
          </p>
        </section>

        <section className="card" aria-labelledby="network-title">
          <div className="card-head">
            <h2 id="network-title" className="card-title">
              <Icon name="globe" /> ME testnet
            </h2>
            {health.loading ? (
              <span className="badge">checking…</span>
            ) : health.error !== null ? (
              <Pill tone="danger">Unreachable</Pill>
            ) : checks?.chainId === 400 && checks.hub != null ? (
              <Pill tone="success" icon="check-circle">
                Connected
              </Pill>
            ) : (
              <Pill tone="warning">Degraded</Pill>
            )}
          </div>
          {health.loading ? (
            <Loading label="Checking ME endpoints…" />
          ) : health.error !== null ? (
            <ErrorBox message={health.error} onRetry={health.reload} />
          ) : (
            <dl className="kv compact">
              <div>
                <dt>EVM chain</dt>
                <dd className="mono">{checks?.chainId ?? "—"}</dd>
              </div>
              <div>
                <dt>Latest block</dt>
                <dd className="num">{checks?.hub != null ? fmtInt(checks.hub.latestBlockHeight) : "unavailable"}</dd>
              </div>
              <div>
                <dt>TraceTx</dt>
                <dd>{checks?.traceTx?.reachable === true ? <Badge tone="success">reachable</Badge> : <Badge tone="warning">unavailable</Badge>}</dd>
              </div>
              <div>
                <dt>CapsuleRegistry</dt>
                <dd>
                  <Hash value={CONTRACTS.capsuleRegistry} prefix={8} suffix={4} label="CapsuleRegistry address" explorer="address" />
                </dd>
              </div>
              <div>
                <dt>ReleaseAttestor</dt>
                <dd>
                  <Hash value={CONTRACTS.releaseAttestor} prefix={8} suffix={4} label="ReleaseAttestor address" explorer="address" />
                </dd>
              </div>
            </dl>
          )}
        </section>
      </div>

      <div className="grid-2">
        <section className="card card-flush" aria-labelledby="capsules-title">
          <div className="card-head">
            <h2 id="capsules-title" className="card-title">
              <Icon name="box" /> ReplayCapsules
            </h2>
            <Link to="/capsules" className="ext-link">
              Open library <Icon name="arrow-right" size={13} />
            </Link>
          </div>
          {capsules.loading ? (
            <div className="card-body">
              <Loading />
            </div>
          ) : capsules.error !== null ? (
            <div className="card-body">
              <ErrorBox message={capsules.error} onRetry={capsules.reload} />
            </div>
          ) : capsuleList.length === 0 ? (
            <div className="card-body">
              <EmptyState title="No capsules yet" icon="box">
                Create one from any transaction on the ReplayCapsules page.
              </EmptyState>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data stackable">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Content hash</th>
                  </tr>
                </thead>
                <tbody>
                  {capsuleList
                    .slice(-5)
                    .reverse()
                    .map((capsule) => (
                      <tr key={capsule.contentHash}>
                        <td className="wrap" data-label="Title">
                          {capsule.title}
                        </td>
                        <td data-label="Content hash">
                          <Hash value={capsule.contentHash} prefix={14} suffix={4} label="capsule content hash" />
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card card-flush" aria-labelledby="runs-title">
          <div className="card-head">
            <h2 id="runs-title" className="card-title">
              <Icon name="shield" /> ReleaseGuard runs
            </h2>
            <Link to="/guard" className="ext-link">
              Run ReleaseGuard <Icon name="arrow-right" size={13} />
            </Link>
          </div>
          {runs.loading ? (
            <div className="card-body">
              <Loading />
            </div>
          ) : runs.error !== null ? (
            <div className="card-body">
              <ErrorBox message={runs.error} onRetry={runs.reload} />
            </div>
          ) : runList.length === 0 ? (
            <div className="card-body">
              <EmptyState title="No runs yet" icon="shield">
                Compare a baseline and a candidate build on the ReleaseGuard page.
              </EmptyState>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data stackable">
                <thead>
                  <tr>
                    <th>Verdict</th>
                    <th>Candidate</th>
                    <th>Generated</th>
                  </tr>
                </thead>
                <tbody>
                  {runList
                    .slice()
                    .sort((a, b) => (b.generatedAt ?? "").localeCompare(a.generatedAt ?? ""))
                    .slice(0, 5)
                    .map((run) => (
                      <tr key={run.id}>
                        <td data-label="Verdict">
                          <Badge tone={run.verdict === "PASS" ? "success" : run.verdict === "FAIL" ? "danger" : "warning"}>{run.verdict}</Badge>
                        </td>
                        <td data-label="Candidate" className="mono small">
                          {run.candidateName}
                        </td>
                        <td data-label="Generated" className="small muted">
                          {formatTimestamp(run.generatedAt)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
