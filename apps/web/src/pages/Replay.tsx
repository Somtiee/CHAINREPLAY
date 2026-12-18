/** Replay Studio: fork replay (tier C) with comparison, reasons, receipts and environment. */

import { useState, type FormEvent, type ReactNode } from "react";
import { api, normalizeHashInput, type ReplayResponse } from "../api.js";
import { useAsync } from "../hooks.js";
import { navigate } from "../router.js";
import { AppShell } from "../shell.js";
import { Badge, CodeBlock, EmptyState, ErrorBox, Hash, Icon, jsonPretty, Loading, RecordedBadge, StatusBadge, TierBadge, formatTimestamp } from "../ui.js";

function ReplayView({ result }: { result: ReplayResponse }): ReactNode {
  const chainReceipt = result.chainTx?.receipt ?? null;
  const local = result.localReceipt;
  return (
    <div className="stack">
      <div className="verdict-banner">
        <div>
          <div className="small muted">Comparison</div>
          <div className="verdict-label" style={{ color: result.comparison === "MATCH" ? "var(--success)" : result.comparison === "DIVERGENT" ? "var(--warning)" : "var(--danger)" }}>
            {result.comparison}
          </div>
        </div>
        <div className="row">
          <TierBadge tier="C" />
          <RecordedBadge recorded={result.evidence.recorded} />
          <Badge>mode {result.mode}</Badge>
        </div>
        <div className="grow" />
        <div className="small muted">elapsed {result.elapsedMs} ms · compared {formatTimestamp(result.evidence.comparedAt)}</div>
      </div>

      {result.reasons.length > 0 && (
        <div className="card">
          <div className="card-head">
            <div className="card-title">
              <Icon name="info" /> Reasons
            </div>
          </div>
          <div className="stack-sm">
            {result.reasons.map((reason, index) => (
              <div key={index} className="case-row">
                <div className="row">
                  <Badge tone={reason.kind === "mismatch" ? "warning" : reason.kind === "environment" ? "info" : "danger"}>{reason.kind}</Badge>
                  <span className="mono small text-2">{reason.code}</span>
                </div>
                <div className="small text-2">{reason.message}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {result.divergenceSources.length > 0 && (
        <div className="card">
          <div className="card-head">
            <div className="card-title">Divergence sources (recorded, not hidden)</div>
          </div>
          <div className="stack-sm">
            {result.divergenceSources.map((source, index) => (
              <div key={index} className="small text-2">
                <span className="mono">{source.code}</span> — {source.message}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid-2">
        <div className="card">
          <div className="card-head">
            <div className="card-title">
              <TierBadge tier="A" label="Tier A · on-chain receipt" />
            </div>
          </div>
          {chainReceipt === null ? (
            <EmptyState title="No on-chain receipt">The tier-A receipt was not available for comparison.</EmptyState>
          ) : (
            <dl className="kv">
              <dt>Status</dt>
              <dd><StatusBadge status={chainReceipt.status} /></dd>
              <dt>gasUsed</dt>
              <dd className="mono">{chainReceipt.gasUsed}</dd>
              <dt>Logs</dt>
              <dd>{chainReceipt.logs.length}</dd>
              <dt>Block</dt>
              <dd>{result.chainTx?.block?.number ?? "—"} {result.chainTx?.block?.hash != null && <Hash value={result.chainTx.block.hash} prefix={10} suffix={6} label="block hash" />}</dd>
              <dt>Source</dt>
              <dd className="small text-2">
                {result.chainTx?.source.recorded === true ? `RECORDED ${result.chainTx.source.recordedAt ?? ""}` : "LIVE"} · {result.chainTx?.source.endpoints.map((e) => `${e.transport}://${e.host} (${e.fingerprint})`).join(", ")}
              </dd>
            </dl>
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <div className="card-title">
              <TierBadge tier="C" label="Tier C · local fork receipt" />
            </div>
          </div>
          {local === null ? (
            <EmptyState title="No local receipt">The local Anvil fork did not produce a receipt.</EmptyState>
          ) : (
            <>
              <dl className="kv">
                <dt>Status</dt>
                <dd><StatusBadge status={local.status} /></dd>
                <dt>gasUsed</dt>
                <dd className="mono">{local.gasUsed}</dd>
                <dt>Logs</dt>
                <dd>{local.logs.length}</dd>
                <dt>effectiveGasPrice</dt>
                <dd className="mono">{local.effectiveGasPrice ?? "—"}</dd>
                <dt>Local tx</dt>
                <dd><Hash value={local.txHash} prefix={10} suffix={6} label="local tx hash" /></dd>
              </dl>
              {local.logs.length > 0 && (
                <div className="stack-sm mt-12">
                  {local.logs.map((log, index) => (
                    <div key={index} className="case-row">
                      <div className="row">
                        <Badge>LOG #{log.logIndex ?? index}</Badge>
                        <Hash value={log.address} prefix={10} suffix={6} label="log address" />
                      </div>
                      <CodeBlock title="topics" code={log.topics.join("\n")} wrap />
                      <CodeBlock title="data" code={log.data} wrap />
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-head">
            <div className="card-title">
              <Icon name="replay" /> Anvil fork (loopback only)
            </div>
          </div>
          {result.anvil === null ? (
            <EmptyState title="No Anvil metadata">Anvil did not start for this replay.</EmptyState>
          ) : (
            <dl className="kv">
              <dt>Version</dt>
              <dd>{result.anvil.version ?? "unknown"}</dd>
              <dt>Binding</dt>
              <dd className="mono">{result.anvil.host}:{result.anvil.port}</dd>
              <dt>Fork source</dt>
              <dd className="small text-2">{result.anvil.forkRpcHost} ({result.anvil.forkRpcFingerprint}) · head {result.anvil.forkHeadBlock ?? "—"}</dd>
              <dt>Stopped</dt>
              <dd>{result.anvil.stopped ? "yes" : "no"}</dd>
              <dt>Args</dt>
              <dd><CodeBlock title="anvil argv" code={result.anvil.args.join(" ")} wrap /></dd>
            </dl>
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <div className="card-title">
              <Icon name="info" /> Block environment applied
            </div>
          </div>
          {result.environment === null ? (
            <EmptyState title="No environment report" />
          ) : (
            <dl className="kv">
              <dt>Timestamp</dt>
              <dd className="mono">{result.environment.localBlockTimestamp ?? "—"} <span className="small muted">(requested {result.environment.requestedTimestamp ?? "—"})</span></dd>
              <dt>Coinbase</dt>
              <dd>{result.environment.requestedCoinbase === null ? "—" : <Hash value={result.environment.localBlockMiner} prefix={10} suffix={6} label="local coinbase" />}</dd>
              <dt>Base fee</dt>
              <dd className="mono">{result.environment.localBlockBaseFee ?? "—"} <span className="small muted">(requested {result.environment.requestedBaseFee ?? "—"})</span></dd>
              <dt>Balance top-up</dt>
              <dd>{result.environment.balanceToppedUp ? <Badge tone="warning">yes — recorded divergence source</Badge> : "none"}</dd>
            </dl>
          )}
          <div className="notice small mt-12">Tier C: local reproduction on forked state. Never presented as tier A.</div>
        </div>
      </div>

      <details className="card">
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>Raw replay JSON</summary>
        <div className="mt-12">
          <CodeBlock title="replay result" code={jsonPretty(result)} maxHeight={420} />
        </div>
      </details>
    </div>
  );
}

export function ReplayPage({ param }: { param?: string }): ReactNode {
  const [input, setInput] = useState(param ?? "");
  const [submitted, setSubmitted] = useState<string | null>(param !== undefined ? normalizeHashInput(param) : null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const replay = useAsync<ReplayResponse | null>(async () => {
    if (submitted === null) return null;
    return api.replay(submitted);
  }, [submitted]);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const hash = normalizeHashInput(input);
    if (hash === null) {
      setValidationError("Enter a transaction hash: 0x followed by 64 hex characters.");
      return;
    }
    setValidationError(null);
    setSubmitted(hash);
    navigate(`/replay/${hash}`);
  };

  return (
    <AppShell path={submitted === null ? "/replay" : `/replay/${submitted}`} title="Replay Studio">
      <div className="page-header">
        <div>
          <h1>Replay Studio</h1>
          <p className="lede">
            Fork ME testnet at the transaction on a loopback Anvil, re-execute it with the original block environment, and compare status, exact
            gasUsed and logs against the on-chain receipt.
          </p>
        </div>
        <TierBadge tier="C" />
      </div>

      <form className="card" onSubmit={submit} noValidate>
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
            spellCheck={false}
            autoComplete="off"
          />
          <button type="submit" className="btn btn-primary" disabled={replay.loading}>
            <Icon name="replay" size={14} /> {replay.loading ? "Replaying…" : "Replay on fork"}
          </button>
        </div>
        {validationError !== null ? <p className="hint error mt-8" role="alert">{validationError}</p> : null}
        <div className="row mt-12">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              const h = "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f";
              setInput(h);
              setSubmitted(h);
              navigate(`/replay/${h}`);
            }}
          >
            Known-good tx (expect MATCH)
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              const h = "0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34";
              setInput(h);
              setSubmitted(h);
              navigate(`/replay/${h}`);
            }}
          >
            Reverted vault tx (expect DIVERGENT on gasUsed)
          </button>
        </div>
      </form>

      {submitted === null ? (
        <EmptyState title="Replay a transaction on a local fork">
          Paste a hash above. CHAINREPLAY reads tier-A data from ME, starts Anvil bound to 127.0.0.1 on a random port with
          <span className="mono"> --hardfork london</span>, impersonates the sender, replays the transaction and compares the receipts. Nothing is
          signed or sent to ME.
        </EmptyState>
      ) : replay.loading ? (
        <div className="card">
          <Loading label="Starting Anvil fork and replaying… (a live fork can take 10–20s)" />
        </div>
      ) : replay.error !== null ? (
        <ErrorBox title="Replay failed" message={replay.error} onRetry={replay.reload} />
      ) : replay.data !== null ? (
        <ReplayView result={replay.data} />
      ) : null}
      <div className="row small muted">
        <span>Tip:</span>
        <span>Anvil is resolved from ANVIL_BIN, then %USERPROFILE%\.foundry\bin\anvil.exe, then PATH.</span>
        <span>·</span>
        <span>Fork RPC is read-only and throttled ≤ 4 rps.</span>
      </div>
    </AppShell>
  );
}
