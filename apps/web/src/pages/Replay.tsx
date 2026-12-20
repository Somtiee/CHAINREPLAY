/** Replay Studio: fork replay (tier C) with original context, applied environment, and an on-chain vs local comparison. */

import { Fragment, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api, normalizeHashInput, type ReplayResponse } from "../api.js";
import { EXAMPLES } from "../facts.js";
import { useAsync } from "../hooks.js";
import { Link, navigate } from "../router.js";
import { AppShell, PageHeader } from "../shell.js";
import { Badge, CodeBlock, EmptyState, ErrorBox, ExplorerLink, Hash, Icon, Loading, Pill, RecordedBadge, TierBadge, fmtInt, formatTimestamp, formatUnix, jsonPretty, pctDelta, toNumber } from "../ui.js";

const VERDICT_COPY: Record<ReplayResponse["comparison"], { tone: "pass" | "warn" | "fail"; text: string }> = {
  MATCH: { tone: "pass", text: "The local replay reproduced the on-chain receipt: same status, same logs and exactly the same gasUsed." },
  DIVERGENT: { tone: "warn", text: "The replay ran, but at least one field differs from the on-chain receipt. The reasons below say which, and why." },
  NOT_COMPARABLE: { tone: "fail", text: "The two results could not be compared, usually because one side has no receipt. See the reasons below." }
};

function equalBadge(equal: boolean | null): ReactNode {
  if (equal === null) return <Badge>n/a</Badge>;
  return equal ? <Badge tone="success">equal</Badge> : <Badge tone="warning">differs</Badge>;
}

function Comparison({ result }: { result: ReplayResponse }): ReactNode {
  const chain = result.chainTx?.receipt ?? null;
  const local = result.localReceipt;
  const chainGas = toNumber(chain?.gasUsed ?? null);
  const localGas = toNumber(local?.gasUsed ?? null);
  const statusChain = chain?.status ?? null;
  const statusLocal = local === null ? null : local.status === "success" || local.status === "0x1" ? "success" : local.status === "reverted" || local.status === "0x0" ? "reverted" : local.status;
  const rows: { k: string; a: ReactNode; b: ReactNode; eq: boolean | null }[] = [
    { k: "Status", a: statusChain ?? "—", b: statusLocal ?? "—", eq: statusChain === null || statusLocal === null ? null : statusChain === statusLocal },
    {
      k: "gasUsed",
      a: <span className="num">{fmtInt(chain?.gasUsed ?? null)}</span>,
      b: (
        <span className="num">
          {fmtInt(local?.gasUsed ?? null)}
          {chainGas !== null && localGas !== null && chainGas !== localGas && <span className="muted small"> ({pctDelta(chainGas, localGas)})</span>}
        </span>
      ),
      eq: chainGas === null || localGas === null ? null : chainGas === localGas
    },
    { k: "Logs", a: chain?.logs.length ?? "—", b: local?.logs.length ?? "—", eq: chain === null || local === null ? null : chain.logs.length === local.logs.length }
  ];
  return (
    <div className="compare" role="group" aria-label="On-chain receipt compared with local replay">
      <div className="h hk">
        Field
      </div>
      <div className="h">
        On-chain · tier A
      </div>
      <div className="h">
        Local replay · tier C
      </div>
      <div className="h hr">
        Result
      </div>
      {rows.map((row, index) => {
        const last = index === rows.length - 1 ? " last" : "";
        return (
          <Fragment key={row.k}>
            <div className={`k${last}`}>
              {row.k}
            </div>
            <div className={last.trim()}>
              {row.a}
            </div>
            <div className={last.trim()}>
              {row.b}
            </div>
            <div className={`res${last}`}>
              {equalBadge(row.eq)}
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

function ReplayResult({ result }: { result: ReplayResponse }): ReactNode {
  const copy = VERDICT_COPY[result.comparison];
  // A divergence source that repeats a reason (same code) adds nothing; show each explanation once.
  const reasonCodes = new Set(result.reasons.map((reason) => reason.code));
  const extraSources = result.divergenceSources.filter((source) => !reasonCodes.has(source.code));
  const tx = result.chainTx?.tx;
  const block = result.chainTx?.block ?? null;
  const env = result.environment;
  return (
    <div className="stack">
      <section className={`verdict-banner ${copy.tone}`} aria-live="polite">
        <div className="stack-sm" style={{ flex: "1 1 320px" }}>
          <span className="label-mono">Expected: identical receipt · Actual:</span>
          <span className="verdict-label">{result.comparison}</span>
          <span className="small text-2">{copy.text}</span>
        </div>
        <div className="stack-sm" style={{ alignItems: "flex-start" }}>
          <div className="row">
            <TierBadge tier="C" />
            <RecordedBadge recorded={result.evidence.recorded} />
          </div>
          <span className="xsmall muted">
            {fmtInt(result.elapsedMs)} ms · {formatTimestamp(result.evidence.comparedAt)}
          </span>
        </div>
      </section>

      <Comparison result={result} />

      {(result.reasons.length > 0 || extraSources.length > 0) && (
        <section className="card" aria-labelledby="reasons-title">
          <div className="card-head">
            <h3 id="reasons-title" className="card-title">
              <Icon name="info" /> Why
            </h3>
          </div>
          <div className="stack-sm">
            {result.reasons.map((reason, index) => (
              <div key={`r${index}`} className={`case-row ${reason.kind === "mismatch" ? "warn" : ""}`}>
                <div className="row">
                  <Badge tone={reason.kind === "mismatch" ? "warning" : reason.kind === "environment" ? "info" : "danger"}>{reason.kind}</Badge>
                  <span className="mono xsmall text-2">{reason.code}</span>
                </div>
                <div className="small text-2">{reason.message}</div>
              </div>
            ))}
            {extraSources.map((source, index) => (
              <div key={`d${index}`} className="case-row">
                <div className="row">
                  <Badge tone="info">known difference</Badge>
                  <span className="mono xsmall text-2">{source.code}</span>
                </div>
                <div className="small text-2">{source.message}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="grid-2">
        <section className="card" aria-labelledby="orig-title">
          <div className="card-head">
            <h3 id="orig-title" className="card-title">
              <Icon name="file" /> Original transaction
            </h3>
            <TierBadge tier="A" />
          </div>
          <dl className="kv">
            <div>
              <dt>Hash</dt>
              <dd>
                <Hash value={result.txHash} prefix={10} suffix={6} label="transaction hash" explorer="tx" />
              </dd>
            </div>
            {tx !== undefined && (
              <>
                <div>
                  <dt>From</dt>
                  <dd>
                    <Hash value={tx.from} prefix={8} suffix={4} label="sender" explorer="address" />
                  </dd>
                </div>
                <div>
                  <dt>To</dt>
                  <dd>{tx.to === null ? "contract creation" : <Hash value={tx.to} prefix={8} suffix={4} label="target" explorer="address" />}</dd>
                </div>
                <div>
                  <dt>Gas limit</dt>
                  <dd className="num">{fmtInt(tx.gas)}</dd>
                </div>
              </>
            )}
            <div>
              <dt>Block</dt>
              <dd>
                {block !== null ? (
                  <>
                    <ExplorerLink kind="block" id={block.number}>
                      #{fmtInt(block.number)}
                    </ExplorerLink>
                    <span className="small muted">{formatUnix(block.timestamp)}</span>
                  </>
                ) : (
                  "—"
                )}
              </dd>
            </div>
          </dl>
        </section>

        <section className="card" aria-labelledby="env-title">
          <div className="card-head">
            <h3 id="env-title" className="card-title">
              <Icon name="cpu" /> Replay environment
            </h3>
            <TierBadge tier="C" />
          </div>
          {env === null ? (
            <EmptyState title="No environment report" />
          ) : (
            <dl className="kv">
              <div>
                <dt>Timestamp</dt>
                <dd className="small">
                  {formatUnix(env.localBlockTimestamp)}
                  {env.requestedTimestamp !== null && <span className="muted">requested {formatUnix(env.requestedTimestamp)}</span>}
                </dd>
              </div>
              <div>
                <dt>Coinbase</dt>
                <dd>{env.localBlockMiner === null ? "—" : <Hash value={env.localBlockMiner} prefix={8} suffix={4} label="coinbase" />}</dd>
              </div>
              <div>
                <dt>Base fee</dt>
                <dd className="num small">
                  {env.localBlockBaseFee === null ? "—" : `${fmtInt(env.localBlockBaseFee)} wei`}
                  {env.requestedBaseFee !== null && <span className="muted">requested {fmtInt(env.requestedBaseFee)}</span>}
                </dd>
              </div>
              <div>
                <dt>Balance top-up</dt>
                <dd>{env.balanceToppedUp ? <Badge tone="warning">yes · recorded difference</Badge> : "none"}</dd>
              </div>
              {result.anvil !== null && (
                <div>
                  <dt>Engine</dt>
                  <dd className="small">
                    Anvil {result.anvil.version ?? ""} on {result.anvil.host} · fork head #{fmtInt(result.anvil.forkHeadBlock ?? null)} · {result.anvil.stopped ? "stopped" : "running"}
                  </dd>
                </div>
              )}
            </dl>
          )}
        </section>
      </div>

      <details className="card">
        <summary className="card-title" style={{ cursor: "pointer" }}>
          <Icon name="code" /> Raw replay result (JSON)
        </summary>
        <div className="mt-12">
          <CodeBlock title="replay result" code={jsonPretty(result)} maxHeight={420} />
        </div>
      </details>
    </div>
  );
}

export function ReplayPage({ param }: { param?: string }): ReactNode {
  const initial = param !== undefined ? normalizeHashInput(param) : null;
  const [input, setInput] = useState(param ?? "");
  const [submitted, setSubmitted] = useState<string | null>(initial);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    setSubmitted(param !== undefined ? normalizeHashInput(param) : null);
    setInput(param ?? "");
  }, [param]);

  const replay = useAsync<ReplayResponse | null>(async () => (submitted === null ? null : api.replay(submitted)), [submitted]);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const hash = normalizeHashInput(input);
    if (hash === null) {
      setValidationError("Enter a transaction hash: 0x followed by 64 hexadecimal characters.");
      return;
    }
    setValidationError(null);
    navigate(`/replay/${hash}`);
  };

  return (
    <AppShell path={submitted === null ? "/replay" : `/replay/${submitted}`} title="Replay Studio">
      <PageHeader
        eyebrow="Replay Studio · tier C"
        title="Replay Studio"
        lede="Fork ME at the transaction on a loopback Anvil, re-execute it as the original sender with the original block environment, and compare the result with the on-chain receipt."
      />

      <div className="split">
        <form className="card" onSubmit={submit} noValidate aria-labelledby="replay-form-title">
          <div className="card-head">
            <h2 id="replay-form-title" className="card-title">
              <Icon name="replay" /> Transaction to replay
            </h2>
          </div>
          <div className="stack-sm">
            <div className="form-row">
              <label className="sr-only" htmlFor="replay-hash">
                Transaction hash
              </label>
              <input
                id="replay-hash"
                className="input"
                placeholder="0x… transaction hash"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                aria-invalid={validationError !== null}
                aria-describedby={validationError !== null ? "replay-error" : undefined}
                spellCheck={false}
                autoComplete="off"
              />
              <button type="submit" className="btn btn-primary" disabled={replay.loading && submitted !== null}>
                <Icon name="play" size={13} /> {replay.loading && submitted !== null ? "Replaying…" : "Replay"}
              </button>
            </div>
            {validationError !== null && (
              <p id="replay-error" className="hint error" role="alert">
                {validationError}
              </p>
            )}
            <div className="row">
              <span className="xsmall muted">Examples:</span>
              <Link to={`/replay/${EXAMPLES.knownGood.hash}`} className="btn btn-sm">
                Success · expect MATCH
              </Link>
              <Link to={`/replay/${EXAMPLES.reverted.hash}`} className="btn btn-sm">
                Revert · expect DIVERGENT gas
              </Link>
            </div>
          </div>
        </form>

        <section className="card" aria-labelledby="inputs-title">
          <div className="card-head">
            <h2 id="inputs-title" className="card-title">
              <Icon name="cpu" /> What the replay applies
            </h2>
          </div>
          <ul className="feature-list small" style={{ margin: 0 }}>
            <li>
              <Icon name="check" size={14} />
              <span>State forked at the parent block from ME</span>
            </li>
            <li>
              <Icon name="check" size={14} />
              <span>Original timestamp, coinbase and base fee</span>
            </li>
            <li>
              <Icon name="check" size={14} />
              <span>Sender impersonated; London rules, so no PUSH0</span>
            </li>
            <li>
              <Icon name="check" size={14} />
              <span>Loopback only; nothing is signed or sent to ME</span>
            </li>
          </ul>
          <p className="xsmall muted mt-12">
            The environment comes from the original block and cannot be edited here. To run modified contract code on the same state, use{" "}
            <Link to="/guard">ReleaseGuard</Link> (tier D).
          </p>
        </section>
      </div>

      {submitted === null ? (
        <EmptyState title="Choose a transaction to replay" icon="replay">
          Paste a hash or pick an example. A live fork replay usually takes 10–20 seconds while Anvil starts and fetches state.
        </EmptyState>
      ) : replay.loading ? (
        <div className="card stack-sm" aria-busy="true">
          <Loading label="Starting a loopback Anvil fork and replaying… this usually takes 10–20 seconds." />
          <div className="skeleton" style={{ width: "45%" }} />
          <div className="skeleton" style={{ width: "80%" }} />
        </div>
      ) : replay.error !== null ? (
        <ErrorBox title="Replay failed" message={replay.error} onRetry={replay.reload} />
      ) : replay.data !== null ? (
        <ReplayResult result={replay.data} />
      ) : null}

      {submitted !== null && replay.data !== null && (
        <div className="row">
          <Pill tone="accent" icon="box">
            Next step
          </Pill>
          <Link to={`/capsules?tx=${submitted}`} className="ext-link">
            Package this transaction as a ReplayCapsule <Icon name="arrow-right" size={13} />
          </Link>
        </div>
      )}
    </AppShell>
  );
}
