/** Transaction inspection: failure-first overview (tier A), decoded data, call tree (tier B/C), receipt logs. */

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api, normalizeHashInput, type CallFrame, type DecodedLog, type DecodedRevert, type InspectResponse, type TierAInspection, type TraceResponse } from "../api.js";
import { ERROR_EXPLANATIONS, EXAMPLES } from "../facts.js";
import { useAsync } from "../hooks.js";
import { Link, navigate } from "../router.js";
import { AppShell, PageHeader } from "../shell.js";
import {
  Badge,
  Bar,
  CodeBlock,
  EmptyState,
  ErrorBox,
  ExplorerLink,
  Hash,
  Icon,
  Loading,
  Metric,
  Pill,
  RecordedBadge,
  TabPanel,
  Tabs,
  TierBadge,
  fmtInt,
  formatTimestamp,
  formatUnix,
  formatValue,
  jsonPretty,
  toNumber,
  weiToMec
} from "../ui.js";

// ----------------------------------------------------------- failure summary

function revertHeadline(revert: DecodedRevert): { error: string; detail: string | null } {
  switch (revert.kind) {
    case "custom":
      return {
        error: revert.signature,
        detail: revert.args.length > 0 ? revert.args.map((arg) => `${arg.name || "_"} = ${formatValue(arg.value)}`).join(", ") : null
      };
    case "error-string":
      return { error: `Error("${revert.message}")`, detail: null };
    case "panic":
      return { error: `Panic(0x${revert.code.toString(16).padStart(2, "0")})`, detail: revert.description };
    case "unknown":
      return { error: revert.selector === null ? "Unrecognised revert data" : `Unknown error ${revert.selector}`, detail: revert.reason };
    case "none":
      return { error: "No revert data", detail: revert.reason };
  }
}

function FailureBanner({ inspection }: { inspection: TierAInspection }): ReactNode {
  const decoded = inspection.decoded;
  const revert = decoded?.revert ?? null;
  if (revert === null) {
    return (
      <div className="fail-banner" role="region" aria-label="Failure reason">
        <span className="fb-icon">
          <Icon name="alert" size={18} strokeWidth={2.2} />
        </span>
        <span className="fb-title">The transaction reverted</span>
        <span className="fb-explain">
          {decoded === null
            ? "No ABI is registered for the target contract, so the revert data could not be decoded. The raw receipt is in the Logs tab."
            : "The node returned no revert data for this transaction, so the reason could not be recovered."}
        </span>
      </div>
    );
  }
  const head = revertHeadline(revert);
  const explanation = revert.kind === "custom" ? ERROR_EXPLANATIONS[revert.signature] : undefined;
  return (
    <div className="fail-banner" role="region" aria-label="Failure reason">
      <span className="fb-icon">
        <Icon name="alert" size={18} strokeWidth={2.2} />
      </span>
      <span className="fb-title">
        {revert.kind === "custom" ? "Reverted with a custom error" : revert.kind === "panic" ? "Reverted with a panic" : revert.kind === "error-string" ? "Reverted with a message" : "The transaction reverted"}
      </span>
      <span className="fb-error">
        {head.error}
        {head.detail !== null && revert.kind === "custom" && <span className="text-2"> · {head.detail}</span>}
      </span>
      {explanation !== undefined ? (
        <>
          <span className="fb-explain">{explanation.summary}</span>
          <span className="fb-explain">
            <strong>How to fix:</strong> {explanation.fix}
          </span>
          <span className="fb-source mono">{explanation.source}</span>
        </>
      ) : head.detail !== null && revert.kind !== "custom" ? (
        <span className="fb-explain">{head.detail}</span>
      ) : null}
      {decoded?.revertApproximate === true && (
        <span className="fb-source">Recovered by re-running the call against the parent block state (eth_call). This is an approximation, not a replay.</span>
      )}
    </div>
  );
}

function SuccessBanner({ inspection }: { inspection: TierAInspection }): ReactNode {
  const calldata = inspection.decoded?.calldata;
  const events = inspection.decoded?.events.length ?? inspection.receipt?.logs.length ?? 0;
  return (
    <div className="ok-banner" role="region" aria-label="Execution result">
      <span className="fb-icon">
        <Icon name="check" size={18} strokeWidth={2.4} />
      </span>
      <span className="fb-title">Executed successfully</span>
      <span className="fb-explain">
        {calldata?.kind === "function" ? (
          <>
            <span className="mono">{calldata.name}</span> completed and emitted {events} event{events === 1 ? "" : "s"}.
          </>
        ) : (
          <>The call completed and emitted {events} log{events === 1 ? "" : "s"}.</>
        )}
      </span>
    </div>
  );
}

// ----------------------------------------------------------- overview

function Overview({ inspection, onReplay, onCapsule }: { inspection: TierAInspection; onReplay: () => void; onCapsule: () => void }): ReactNode {
  const tx = inspection.tx;
  const receipt = inspection.receipt;
  const decoded = inspection.decoded;
  const gasUsed = toNumber(receipt?.gasUsed ?? null);
  const gasLimit = toNumber(tx.gas);
  const reverted = receipt?.status === "reverted";
  const fn = decoded?.calldata.kind === "function" ? decoded.calldata : null;

  return (
    <div className="stack">
      <section className="tx-hero" aria-labelledby="tx-title">
        <div className="tx-hero-top">
          <div className="tx-title">
            {receipt === null ? (
              <Pill tone="warning" icon="alert">
                Receipt unavailable
              </Pill>
            ) : reverted ? (
              <Pill tone="danger" icon="x-circle">
                Reverted
              </Pill>
            ) : (
              <Pill tone="success" icon="check-circle">
                Success
              </Pill>
            )}
            <h2 id="tx-title" className="sr-only">
              Transaction {tx.hash}
            </h2>
            <Hash value={tx.hash} prefix={12} suffix={8} label="transaction hash" explorer="tx" />
          </div>
          <div className="row">
            <TierBadge tier="A" />
            <RecordedBadge recorded={inspection.evidence.recorded} />
            {inspection.status === "partial" && <Badge tone="warning">partial record</Badge>}
          </div>
        </div>

        {receipt !== null && (reverted ? <FailureBanner inspection={inspection} /> : <SuccessBanner inspection={inspection} />)}

        {inspection.legacyReceiptBug !== null && (
          <div className="notice">
            <div className="row">
              <Badge tone="warning">{inspection.legacyReceiptBug.flag}</Badge>
              <span className="small">{inspection.legacyReceiptBug.rpcMessage}</span>
            </div>
            <p className="small mt-8">{inspection.legacyReceiptBug.explanation}</p>
          </div>
        )}

        <div className="metrics">
          <Metric k="Function" v={<span className="mono" style={{ fontSize: "0.9rem" }}>{fn !== null ? `${fn.name}(${fn.args.map((a) => formatValue(a.value)).join(", ")})` : decoded?.calldata.kind === "empty" ? "transfer" : (tx.input.slice(0, 10) || "—")}</span>} s={fn !== null ? fn.signature : decoded === null ? "ABI not registered" : "selector not in ABI"} />
          <Metric
            k="Gas used / limit"
            v={
              <>
                {fmtInt(receipt?.gasUsed ?? null)} <span className="muted small">/ {fmtInt(tx.gas)}</span>
              </>
            }
            s={gasUsed !== null && gasLimit !== null ? <Bar value={gasUsed} max={gasLimit} tone={reverted ? "danger" : "success"} /> : undefined}
          />
          <Metric k="Value" v={weiToMec(tx.value)} s={`nonce ${tx.nonce}`} />
          <Metric
            k="Block"
            v={tx.blockNumber === null ? "pending" : `#${fmtInt(tx.blockNumber)}`}
            s={inspection.block !== null ? formatUnix(inspection.block.timestamp) : undefined}
          />
        </div>

        <div className="row">
          <button type="button" className="btn btn-primary" onClick={onReplay}>
            <Icon name="replay" size={15} /> Replay on local fork
          </button>
          <button type="button" className="btn" onClick={onCapsule}>
            <Icon name="box" size={15} /> Create capsule
          </button>
          <ExplorerLink kind="tx" id={tx.hash}>
            View on ME explorer
          </ExplorerLink>
        </div>
      </section>

      <div className="grid-2">
        <section className="card" aria-labelledby="details-title">
          <div className="card-head">
            <h3 id="details-title" className="card-title">
              <Icon name="file" /> Transaction details
            </h3>
          </div>
          <dl className="kv">
            <div>
              <dt>From</dt>
              <dd>
                <Hash value={tx.from} prefix={10} suffix={6} label="sender address" explorer="address" />
              </dd>
            </div>
            <div>
              <dt>To</dt>
              <dd>{tx.to === null ? <Badge tone="accent">contract creation</Badge> : <Hash value={tx.to} prefix={10} suffix={6} label="target address" explorer="address" />}</dd>
            </div>
            <div>
              <dt>Block</dt>
              <dd>
                {tx.blockNumber === null ? (
                  "pending"
                ) : (
                  <>
                    <ExplorerLink kind="block" id={toNumber(tx.blockNumber) ?? tx.blockNumber}>
                      #{fmtInt(tx.blockNumber)}
                    </ExplorerLink>
                    <span className="muted small">index {tx.transactionIndex ?? "—"}</span>
                  </>
                )}
              </dd>
            </div>
            <div>
              <dt>Block hash</dt>
              <dd>
                <Hash value={tx.blockHash} prefix={10} suffix={6} label="block hash" />
              </dd>
            </div>
            <div>
              <dt>Type</dt>
              <dd className="mono small">{tx.type ?? "unknown"}</dd>
            </div>
            <div>
              <dt>Gas price</dt>
              <dd className="num">{receipt?.effectiveGasPrice !== undefined ? `${fmtInt(receipt.effectiveGasPrice)} wei` : tx.gasPrice != null ? `${fmtInt(tx.gasPrice)} wei` : "—"}</dd>
            </div>
            {inspection.cosmos !== null && (
              <div>
                <dt>Cosmos tx</dt>
                <dd>
                  {inspection.cosmos.status === "found" && inspection.cosmos.cosmosTxHash !== undefined ? (
                    <>
                      <Hash value={inspection.cosmos.cosmosTxHash} prefix={10} suffix={6} label="Cosmos tx hash" />
                      <span className="muted small">height {fmtInt(inspection.cosmos.height ?? null)}</span>
                    </>
                  ) : (
                    <span className="muted">{inspection.cosmos.status}</span>
                  )}
                </dd>
              </div>
            )}
          </dl>
        </section>

        <section className="card" aria-labelledby="events-title">
          <div className="card-head">
            <h3 id="events-title" className="card-title">
              <Icon name="pulse" /> Events
            </h3>
            <span className="card-sub">{decoded?.events.length ?? receipt?.logs.length ?? 0} emitted</span>
          </div>
          {decoded !== null ? (
            <EventList events={decoded.events} reverted={reverted} />
          ) : (receipt?.logs.length ?? 0) === 0 ? (
            <EmptyState title={reverted ? "No events: a reverted call emits none" : "No events"} icon="pulse" />
          ) : (
            <p className="small text-2">{receipt?.logs.length} raw log(s). No ABI is registered for this contract; see the Logs tab.</p>
          )}
        </section>
      </div>

      <details className="card">
        <summary className="card-title" style={{ cursor: "pointer" }}>
          <Icon name="fingerprint" /> Evidence sources
        </summary>
        <div className="stack-sm mt-12">
          {inspection.evidence.sources.map((source, index) => (
            <div key={index} className="small text-2 break">
              <span className="mono">{source.component}</span> · {source.recorded ? `recorded ${source.recordedAt ?? ""}` : "live"} ·{" "}
              {source.endpoints.map((e) => `${e.transport}://${e.host}`).join(", ")}
            </div>
          ))}
          <span className="small muted">Inspected {formatTimestamp(inspection.evidence.inspectedAt)}</span>
          {inspection.issues.map((issue, index) => (
            <div key={index} className="notice small">
              <span className="mono">{issue.code}</span> · {issue.message}
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

function EventList({ events, reverted }: { events: DecodedLog[]; reverted: boolean }): ReactNode {
  if (events.length === 0) return <EmptyState title={reverted ? "No events: a reverted call emits none" : "No events emitted"} icon="pulse" />;
  return (
    <div className="stack-sm">
      {events.map((event, index) => (
        <div key={index} className="case-row">
          {event.kind === "event" ? (
            <>
              <div className="row-between">
                <span className="mono small" style={{ fontWeight: 600 }}>
                  {event.eventName}
                </span>
                {event.logIndex !== null && <span className="xsmall muted">log {event.logIndex}</span>}
              </div>
              {event.args.length > 0 && (
                <dl className="kv compact">
                  {event.args.map((arg, i) => (
                    <div key={i}>
                      <dt className="mono">
                        {arg.name || `arg${i}`} <span className="faint">{arg.type}</span>
                      </dt>
                      <dd className="mono small">{arg.type === "address" ? <Hash value={String(arg.value)} prefix={8} suffix={4} label={arg.name} explorer="address" /> : formatValue(arg.value)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </>
          ) : (
            <>
              <div className="row">
                <Badge>UNKNOWN LOG</Badge>
                <span className="small muted">{event.reason}</span>
              </div>
              <div className="xsmall text-2 mono break">topic0 {event.topic0 ?? "n/a"}</div>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

// ----------------------------------------------------------- decoded tab

function DecodedTab({ inspection }: { inspection: TierAInspection }): ReactNode {
  const decoded = inspection.decoded;
  if (decoded === null) {
    return (
      <EmptyState title="Not decoded" icon="code">
        No ABI is registered for this transaction's target contract, so calldata, events and revert data were not decoded. CHAINREPLAY decodes only
        against a known ABI for that exact address and never guesses.
      </EmptyState>
    );
  }
  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <h3 className="card-title">
            <Icon name="code" /> Calldata
          </h3>
          {!decoded.abiRegisteredForAddress && <Badge tone="warning">ABI not registered for this address</Badge>}
        </div>
        {decoded.calldata.kind === "function" ? (
          <div className="stack-sm">
            <div className="row">
              <span className="mono" style={{ fontWeight: 600 }}>
                {decoded.calldata.signature}
              </span>
              <Badge>selector {decoded.calldata.selector}</Badge>
            </div>
            {decoded.calldata.args.length > 0 && (
              <dl className="kv">
                {decoded.calldata.args.map((arg, index) => (
                  <div key={index}>
                    <dt className="mono">
                      {arg.name || `arg${index}`} <span className="faint">{arg.type}</span>
                    </dt>
                    <dd className="mono">{formatValue(arg.value)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        ) : decoded.calldata.kind === "empty" ? (
          <EmptyState title="No calldata">This is a plain value transfer.</EmptyState>
        ) : (
          <EmptyState title={`Unknown selector ${decoded.calldata.selector ?? "n/a"}`}>{decoded.calldata.reason}</EmptyState>
        )}
      </section>
      <section className="card">
        <div className="card-head">
          <h3 className="card-title">
            <Icon name="alert" /> Revert data
          </h3>
          {decoded.revertSource !== null && <span className="card-sub">source: {decoded.revertSource}</span>}
        </div>
        {decoded.revert !== null ? (
          <CodeBlock title="decoded revert" code={jsonPretty(decoded.revert)} wrap />
        ) : inspection.receipt?.status === "reverted" ? (
          <EmptyState title="Revert reason not recovered">The receipt is reverted but no revert data was returned.</EmptyState>
        ) : (
          <EmptyState title="Did not revert">The receipt status is success.</EmptyState>
        )}
      </section>
      <section className="card">
        <div className="card-head">
          <h3 className="card-title">
            <Icon name="pulse" /> Events
          </h3>
        </div>
        <EventList events={decoded.events} reverted={inspection.receipt?.status === "reverted"} />
      </section>
    </div>
  );
}

// ----------------------------------------------------------- call tree

function FrameView({ frame, depth }: { frame: CallFrame; depth: number }): ReactNode {
  const calls = Array.isArray(frame.calls) ? frame.calls : [];
  const isError = frame.error !== undefined && frame.error !== "";
  return (
    <div className={`tree-node${depth === 0 ? " root" : ""}`}>
      <div className={`tree-line${isError ? " error" : ""}`}>
        <span className="tree-op">{frame.type ?? "CALL"}</span>
        {frame.to !== undefined && <span>{frame.to}</span>}
        {frame.value !== undefined && frame.value !== "0" && frame.value !== "0x0" && <span className="tree-meta">value {fmtInt(frame.value)}</span>}
        {frame.gasUsed !== undefined && <span className="tree-meta">gas {fmtInt(frame.gasUsed)}</span>}
        {frame.error !== undefined && <Badge tone="danger">{frame.error}</Badge>}
        {frame.revertReason !== undefined && <span className="tree-meta">{frame.revertReason}</span>}
      </div>
      {(frame.input !== undefined && frame.input !== "0x") || (frame.output !== undefined && frame.output !== "0x") ? (
        <details style={{ margin: "2px 0 6px 12px" }}>
          <summary className="small muted" style={{ cursor: "pointer" }}>
            input / output
          </summary>
          <div className="stack-sm mt-8">
            {frame.input !== undefined && frame.input !== "0x" && <CodeBlock title="input" code={frame.input} wrap />}
            {frame.output !== undefined && frame.output !== "0x" && <CodeBlock title="output" code={frame.output} wrap />}
          </div>
        </details>
      ) : null}
      {calls.map((child, index) => (
        <FrameView key={index} frame={child} depth={depth + 1} />
      ))}
    </div>
  );
}

function isCallFrame(value: unknown): value is CallFrame {
  return value !== null && typeof value === "object" && typeof (value as { type?: unknown }).type === "string" && typeof (value as { from?: unknown }).from === "string";
}

function TraceTab({ hash }: { hash: string }): ReactNode {
  const [enabled, setEnabled] = useState(false);
  const trace = useAsync<TraceResponse | null>(async () => (enabled ? api.trace(hash) : null), [hash, enabled]);
  return (
    <section className="card">
      <div className="card-head">
        <h3 className="card-title">
          <Icon name="layers" /> Call tree
        </h3>
        <button type="button" className="btn btn-sm btn-primary" onClick={() => (enabled ? trace.reload() : setEnabled(true))} disabled={trace.loading && enabled}>
          {enabled ? "Reload" : "Fetch call tree"}
        </button>
      </div>
      {!enabled ? (
        <EmptyState title="Fetch the call tree" icon="layers">
          CHAINREPLAY asks the node for a callTracer trace through Ethermint TraceTx (tier B). If TraceTx is unreachable it replays the transaction on
          a local fork instead and labels the result tier C.
        </EmptyState>
      ) : trace.loading ? (
        <Loading label="Fetching call tree…" />
      ) : trace.error !== null ? (
        <ErrorBox title="Trace unavailable" message={trace.error} onRetry={trace.reload} />
      ) : trace.data !== null ? (
        <div className="stack">
          <div className="row">
            <TierBadge tier={trace.data.tier} label={trace.data.tier === "B" ? "Tier B · node TraceTx" : "Tier C · local fork trace"} />
            <RecordedBadge recorded={trace.data.recorded} />
            {trace.data.traceGas !== null && <span className="small muted">trace gas {fmtInt(trace.data.traceGas)}</span>}
          </div>
          {trace.data.fallbackReason !== null && <div className="notice small">TraceTx was unavailable, so this tree comes from a local fork replay: {trace.data.fallbackReason}</div>}
          {isCallFrame(trace.data.frame) ? (
            <div className="tree" tabIndex={0} aria-label="Call tree">
              <FrameView frame={trace.data.frame} depth={0} />
            </div>
          ) : (
            <CodeBlock title="trace frame" code={jsonPretty(trace.data.frame)} wrap maxHeight={360} />
          )}
          <span className="xsmall muted">
            Source {trace.data.source} · collected {formatTimestamp(trace.data.collectedAt)}
          </span>
        </div>
      ) : null}
    </section>
  );
}

// ----------------------------------------------------------- page

export function InspectPage({ param, recordedParam = false }: { param?: string; recordedParam?: boolean }): ReactNode {
  const [input, setInput] = useState(param ?? "");
  const [recorded, setRecorded] = useState(recordedParam);
  const [tab, setTab] = useState("overview");
  const hash = param !== undefined ? normalizeHashInput(param) : null;

  useEffect(() => {
    setInput(param ?? "");
    setRecorded(recordedParam);
    setTab("overview");
  }, [param, recordedParam]);

  const inspection = useAsync<InspectResponse | null>(async () => {
    if (hash === null) return null;
    const result = await api.inspect(hash, recorded);
    if (!result.ok) throw new Error(result.error.message);
    return result;
  }, [hash, recorded]);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const normalized = normalizeHashInput(input);
    if (normalized !== null) navigate(`/inspect/${normalized}${recorded ? "?recorded=1" : ""}`);
  };

  const data = inspection.data?.ok === true ? inspection.data.inspection : null;
  const logCount = data?.receipt?.logs.length ?? 0;

  return (
    <AppShell path={hash === null ? "/inspect" : `/inspect/${hash}`} title={hash === null ? "Inspect" : "Transaction"}>
      <PageHeader
        eyebrow="Inspect · tier A"
        title={hash === null ? "Inspect a transaction" : "Transaction"}
        lede={hash === null ? "Read a transaction, its receipt, logs and block from ME, and decode calldata, events and custom errors against the contract ABI." : undefined}
      />

      <form className="card" onSubmit={submit} noValidate aria-label="Transaction lookup">
        <div className="form-row">
          <label className="sr-only" htmlFor="inspect-hash">
            Transaction hash
          </label>
          <input id="inspect-hash" className="input" placeholder="0x… transaction hash" value={input} onChange={(event) => setInput(event.target.value)} spellCheck={false} autoComplete="off" />
          <button type="submit" className="btn btn-primary">
            <Icon name="search" size={14} /> Inspect
          </button>
        </div>
        <div className="row-between mt-8">
          <label className="check">
            <input type="checkbox" checked={recorded} onChange={(event) => setRecorded(event.target.checked)} />
            Recorded fixtures only (no network)
          </label>
          <div className="row">
            <Link to={`/inspect/${EXAMPLES.reverted.hash}?recorded=1`} className="btn btn-sm">
              Example: revert
            </Link>
            <Link to={`/inspect/${EXAMPLES.knownGood.hash}?recorded=1`} className="btn btn-sm">
              Example: success
            </Link>
          </div>
        </div>
      </form>

      {hash === null ? (
        <EmptyState title="Paste a transaction hash to begin" icon="search">
          Or open one of the recorded examples above. They are real ME testnet transactions captured read-only, so they work without a network.
        </EmptyState>
      ) : inspection.loading ? (
        <div className="card stack-sm" aria-busy="true">
          <Loading label={recorded ? "Reading recorded fixtures…" : "Reading the transaction from ME testnet…"} />
          <div className="skeleton" style={{ width: "60%" }} />
          <div className="skeleton" style={{ width: "85%" }} />
        </div>
      ) : inspection.error !== null ? (
        <ErrorBox title="Inspection failed" message={inspection.error} onRetry={inspection.reload} />
      ) : data === null ? (
        <EmptyState title="No inspection data" />
      ) : (
        <>
          <Tabs
            idPrefix="inspect"
            label="Transaction sections"
            active={tab}
            onChange={setTab}
            tabs={[
              { id: "overview", label: "Overview" },
              { id: "decoded", label: "Decoded" },
              { id: "trace", label: "Call tree" },
              { id: "logs", label: "Logs", count: logCount }
            ]}
          />
          <TabPanel idPrefix="inspect" active={tab}>
            {tab === "overview" && <Overview inspection={data} onReplay={() => navigate(`/replay/${data.tx.hash}`)} onCapsule={() => navigate(`/capsules?tx=${data.tx.hash}`)} />}
            {tab === "decoded" && <DecodedTab inspection={data} />}
            {tab === "trace" && <TraceTab hash={data.tx.hash} />}
            {tab === "logs" && (
              <section className="card">
                <div className="card-head">
                  <h3 className="card-title">
                    <Icon name="file" /> Receipt logs
                  </h3>
                  <TierBadge tier="A" />
                </div>
                {data.receipt === null || data.receipt.logs.length === 0 ? (
                  <EmptyState title="No logs" icon="file">
                    {data.receipt?.status === "reverted" ? "A reverted transaction keeps no logs." : "This transaction produced no logs."}
                  </EmptyState>
                ) : (
                  <div className="stack-sm">
                    {data.receipt.logs.map((log, index) => (
                      <div key={index} className="case-row">
                        <div className="row">
                          <Badge>LOG {log.logIndex !== undefined ? fmtInt(log.logIndex) : index}</Badge>
                          <Hash value={log.address} prefix={10} suffix={6} label="log address" explorer="address" />
                        </div>
                        <CodeBlock title="topics" code={log.topics.join("\n")} wrap />
                        <CodeBlock title="data" code={log.data} wrap />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </TabPanel>
        </>
      )}
    </AppShell>
  );
}
