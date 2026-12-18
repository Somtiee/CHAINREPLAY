/** Transaction inspection screen: tier A overview, decoded data, tier B/C call tree, logs. */

import { useState, type FormEvent, type ReactNode } from "react";
import {
  api,
  normalizeHashInput,
  type CallFrame,
  type DecodedLog,
  type DecodedRevert,
  type InspectResponse,
  type TierAInspection,
  type TraceResponse
} from "../api.js";
import { useAsync } from "../hooks.js";
import { navigate } from "../router.js";
import { AppShell } from "../shell.js";
import {
  Badge,
  CodeBlock,
  EmptyState,
  ErrorBox,
  Hash,
  Icon,
  jsonPretty,
  Loading,
  RecordedBadge,
  StatusBadge,
  TierBadge,
  formatTimestamp,
  formatValue,
  weiToMec
} from "../ui.js";
import { Tabs } from "../ui.js";

function RevertView({ revert, approximate }: { revert: DecodedRevert; approximate: boolean }): ReactNode {
  let label: ReactNode;
  switch (revert.kind) {
    case "error-string":
      label = <>Error({JSON.stringify(revert.message)})</>;
      break;
    case "panic":
      label = <>Panic({revert.code}) — {revert.description}</>;
      break;
    case "custom":
      label = (
        <>
          <span className="mono">{revert.signature}</span> (custom error {revert.selector})
          {revert.args.length > 0 && <span className="muted"> · {revert.args.map((arg) => `${arg.name || "_"}: ${formatValue(arg.value)}`).join(", ")}</span>}
        </>
      );
      break;
    case "unknown":
      label = <>Unknown revert data <span className="mono">{revert.data}</span> — {revert.reason}</>;
      break;
    case "none":
      label = <>{revert.reason}</>;
      break;
  }
  return (
    <div className="notice">
      <div className="row">
        <Badge tone="danger">REVERT</Badge>
        <span className="text-2">{label}</span>
      </div>
      {approximate && <div className="small muted mt-8">Recovered with an eth_call at the parent block — approximate, not a replay.</div>}
    </div>
  );
}

function EventList({ events }: { events: DecodedLog[] }): ReactNode {
  if (events.length === 0) return <EmptyState title="No events">This transaction emitted no logs.</EmptyState>;
  return (
    <div className="stack-sm">
      {events.map((event, index) => (
        <div key={index} className="case-row">
          {event.kind === "event" ? (
            <>
              <div className="row">
                <Badge tone="accent">EVENT</Badge>
                <span className="mono text-2">{event.signature}</span>
                {event.logIndex !== null && <span className="small muted">log #{event.logIndex}</span>}
              </div>
              <div className="small text-2">from <Hash value={event.address} prefix={10} suffix={6} label="event address" /></div>
              {event.args.length > 0 && (
                <div className="small mono">
                  {event.args.map((arg) => `${arg.name || "_"}: ${arg.type} = ${formatValue(arg.value)}`).join("  ·  ")}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="row">
                <Badge>UNKNOWN LOG</Badge>
                <span className="small muted">{event.reason}</span>
              </div>
              <div className="small text-2 mono">topic0 {event.topic0 ?? "n/a"} · {event.address}</div>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

function FrameView({ frame, depth }: { frame: CallFrame; depth: number }): ReactNode {
  const calls = Array.isArray(frame.calls) ? frame.calls : [];
  const isError = frame.error !== undefined && frame.error !== "";
  return (
    <div className={`tree-node${depth === 0 ? " root" : ""}`}>
      <div className={`tree-line${isError ? " error" : ""}`}>
        <span className="tree-op">{frame.type ?? "CALL"}</span>
        {frame.to !== undefined && <span>{frame.to}</span>}
        {frame.value !== undefined && frame.value !== "0" && <span className="tree-meta">value {frame.value}</span>}
        {frame.gasUsed !== undefined && <span className="tree-meta">gasUsed {frame.gasUsed}</span>}
        {frame.error !== undefined && <Badge tone="danger">{frame.error}</Badge>}
        {frame.revertReason !== undefined && <span className="tree-meta">{frame.revertReason}</span>}
      </div>
      {(frame.input !== undefined && frame.input !== "0x") || (frame.output !== undefined && frame.output !== "0x") ? (
        <details style={{ margin: "2px 0 6px 12px" }}>
          <summary className="small muted" style={{ cursor: "pointer" }}>details</summary>
          <div className="stack-sm mt-8" style={{ marginLeft: 12 }}>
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

function TracePanel({ trace }: { trace: TraceResponse }): ReactNode {
  const frame = trace.frame;
  return (
    <div className="stack">
      <div className="row-between">
        <div className="row">
          <TierBadge tier={trace.tier} label={trace.tier === "B" ? "Tier B · node TraceTx" : "Tier C · local fork trace"} />
          <RecordedBadge recorded={trace.recorded} />
          {trace.fallback && <Badge tone="warning">fallback</Badge>}
        </div>
        <span className="small muted">collected {formatTimestamp(trace.collectedAt)}</span>
      </div>
      <div className="small text-2 break">source: {trace.source}</div>
      {trace.fallbackReason !== null && (
        <div className="notice small">
          TraceTx was unavailable, so this call tree comes from the local Anvil fork fallback: {trace.fallbackReason}
        </div>
      )}
      {trace.traceGas !== null && <div className="small muted">trace gas: {trace.traceGas}</div>}
      {isCallFrame(frame) ? (
        <div className="tree">
          <FrameView frame={frame} depth={0} />
        </div>
      ) : (
        <CodeBlock title="trace frame" code={jsonPretty(frame)} wrap maxHeight={360} />
      )}
    </div>
  );
}

function InspectionView({ inspection, onReplay, onCapsule }: { inspection: TierAInspection; onReplay: () => void; onCapsule: () => void }): ReactNode {
  const tx = inspection.tx;
  const receipt = inspection.receipt;
  return (
    <div className="stack">
      <div className="card card-elevated">
        <div className="card-head">
          <div className="card-title">
            <TierBadge tier="A" />
            <RecordedBadge recorded={inspection.evidence.recorded} />
            {receipt?.status === "success" ? <StatusBadge status="success" /> : receipt?.status === "reverted" ? <StatusBadge status="reverted" /> : <Badge tone="warning">receipt unavailable</Badge>}
            <Badge>{inspection.status}</Badge>
          </div>
          <div className="row">
            <button type="button" className="btn btn-sm btn-primary" onClick={onReplay}>
              <Icon name="replay" size={14} /> Replay on fork
            </button>
            <button type="button" className="btn btn-sm" onClick={onCapsule}>
              <Icon name="box" size={14} /> Create capsule
            </button>
          </div>
        </div>
        <dl className="kv">
          <dt>Transaction</dt>
          <dd><Hash value={tx.hash} prefix={14} suffix={8} label="transaction hash" /></dd>
          <dt>From</dt>
          <dd><Hash value={tx.from} prefix={10} suffix={6} label="from address" /></dd>
          <dt>To</dt>
          <dd>{tx.to === null ? <Badge tone="accent">contract creation</Badge> : <Hash value={tx.to} prefix={10} suffix={6} label="to address" />}</dd>
          <dt>Value</dt>
          <dd>{weiToMec(tx.value)} <span className="small muted">({tx.value} wei)</span></dd>
          <dt>Nonce · gas limit · type</dt>
          <dd>{tx.nonce} · {tx.gas} · {tx.type ?? "unknown"}</dd>
          <dt>Status · gasUsed</dt>
          <dd>
            {receipt === null ? <span className="muted">unavailable</span> : <>{receipt.status === "success" ? <StatusBadge status="success" /> : <StatusBadge status="reverted" />} <span className="mono">{receipt.gasUsed}</span></>}
          </dd>
          <dt>Block</dt>
          <dd>{tx.blockNumber === null ? "pending" : <>#{tx.blockNumber} · index {tx.transactionIndex ?? "—"}</>} {tx.blockHash !== null && <Hash value={tx.blockHash} prefix={10} suffix={6} label="block hash" />}</dd>
          {inspection.block !== null && (
            <>
              <dt>Block time · miner</dt>
              <dd>{inspection.block.timestamp} <span className="muted">(unix)</span> · <Hash value={inspection.block.miner} prefix={10} suffix={6} label="miner" /></dd>
            </>
          )}
          {inspection.cosmos !== null && (
            <>
              <dt>Cosmos wrapper</dt>
              <dd>
                {inspection.cosmos.status === "found" ? (
                  <>hash {inspection.cosmos.cosmosTxHash !== undefined && <Hash value={inspection.cosmos.cosmosTxHash} prefix={12} suffix={8} label="cosmos tx hash" />} · height {inspection.cosmos.height}</>
                ) : (
                  <span className="muted">{inspection.cosmos.status}</span>
                )}
              </dd>
            </>
          )}
        </dl>
        {inspection.legacyReceiptBug !== null && (
          <div className="notice mt-12">
            <div className="row">
              <Badge tone="warning">{inspection.legacyReceiptBug.flag}</Badge>
              <span className="small text-2">{inspection.legacyReceiptBug.rpcMessage}</span>
            </div>
            <p className="small text-2 mt-8">{inspection.legacyReceiptBug.explanation}</p>
          </div>
        )}
        <div className="divider mt-16" />
        <div className="stack-sm mt-12">
          <span className="small muted">Evidence sources (tier A historical record):</span>
          {inspection.evidence.sources.map((source, index) => (
            <div key={index} className="small text-2 break">
              <span className="mono">{source.component}</span> · {source.recorded ? `RECORDED ${source.recordedAt ?? ""}` : "LIVE"} · {source.endpoints.map((e) => `${e.transport}://${e.host} (${e.fingerprint})`).join(", ")}
            </div>
          ))}
          <span className="small muted">inspected {formatTimestamp(inspection.evidence.inspectedAt)}</span>
        </div>
        {inspection.issues.length > 0 && (
          <div className="stack-sm mt-12">
            {inspection.issues.map((issue, index) => (
              <div key={index} className={`notice small${issue.severity === "warning" ? "" : ""}`}>
                <span className="mono">{issue.code}</span> · {issue.message}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function InspectPage({ param }: { param?: string }): ReactNode {
  const [input, setInput] = useState(param ?? "");
  const [recorded, setRecorded] = useState(false);
  const [traceEnabled, setTraceEnabled] = useState(false);
  const [tab, setTab] = useState("overview");
  const hash = param !== undefined ? normalizeHashInput(param) : null;

  const inspection = useAsync<InspectResponse | null>(async () => {
    if (hash === null) return null;
    const result = await api.inspect(hash, recorded);
    if (!result.ok) throw new Error(result.error.message);
    return result;
  }, [hash, recorded]);

  const trace = useAsync<TraceResponse | null>(async () => {
    if (hash === null || !traceEnabled) return null;
    return api.trace(hash);
  }, [hash, traceEnabled]);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const normalized = normalizeHashInput(input);
    if (normalized !== null) navigate(`/inspect/${normalized}`);
  };

  const inspectionData = inspection.data?.ok === true ? inspection.data.inspection : null;
  const decoded = inspectionData?.decoded ?? null;
  const activeTab = hash === null ? "overview" : tab;

  return (
    <AppShell path={hash === null ? "/inspect" : `/inspect/${hash}`} title="Inspect">
      <div className="page-header">
        <div>
          <h1>Inspect</h1>
          <p className="lede">
            Tier-A historical record: transaction, receipt, logs, block and Cosmos wrapper. The server decodes calldata, events and reverts
            when the compiled contract ABI matches the transaction target (the deployed VaultV2Fixed artifact is registered automatically).
          </p>
        </div>
        <TierBadge tier="A" />
      </div>

      <form className="card" onSubmit={submit} noValidate>
        <div className="form-row">
          <label className="sr-only" htmlFor="inspect-hash">
            Transaction hash
          </label>
          <input id="inspect-hash" className="input" placeholder="0x… transaction hash" value={input} onChange={(event) => setInput(event.target.value)} spellCheck={false} autoComplete="off" />
          <button type="submit" className="btn btn-primary">
            <Icon name="search" size={14} /> Inspect
          </button>
        </div>
        <div className="row mt-12">
          <label className="row small text-2" style={{ cursor: "pointer", gap: 6 }}>
            <input type="checkbox" checked={recorded} onChange={(event) => setRecorded(event.target.checked)} />
            Use recorded fixtures only (no network; labelled RECORDED)
          </label>
        </div>
        <div className="row mt-8">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              const known = input.trim().toLowerCase() === "" ? "0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34" : input;
              setInput(known);
              setRecorded(true);
              const normalized = normalizeHashInput(known);
              if (normalized !== null) navigate(`/inspect/${normalized}`);
            }}
          >
            Load recorded reverted vault tx
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              const known = "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f";
              setInput(known);
              setRecorded(true);
              navigate(`/inspect/${known}`);
            }}
          >
            Load recorded known-good tx
          </button>
        </div>
      </form>

      {hash === null ? (
        <EmptyState title="Enter a transaction hash to inspect">
          Paste a 0x-prefixed 64-hex transaction hash above, or load one of the recorded examples. Recorded fixtures are for two ME testnet
          transactions captured read-only: a reverted vault transaction and the known-good trace target.
        </EmptyState>
      ) : inspection.loading ? (
        <div className="card">
          <Loading label={recorded ? "Reading recorded fixtures…" : "Reading transaction from ME…"} />
        </div>
      ) : inspection.error !== null ? (
        <ErrorBox title="Inspection failed" message={inspection.error} onRetry={inspection.reload} />
      ) : inspectionData === null ? (
        <EmptyState title="No inspection data" />
      ) : (
        <>
          <Tabs
            active={activeTab}
            onChange={setTab}
            tabs={[
              { id: "overview", label: "Overview" },
              { id: "decoded", label: `Decoded${decoded === null ? "" : " · ABI"}` },
              { id: "trace", label: "Call tree" },
              { id: "logs", label: `Logs (${inspectionData.logs.length})` }
            ]}
          />
          {activeTab === "overview" && (
            <InspectionView
              inspection={inspectionData}
              onReplay={() => navigate(`/replay/${inspectionData.tx.hash}`)}
              onCapsule={() => navigate(`/capsules?tx=${inspectionData.tx.hash}`)}
            />
          )}
          {activeTab === "decoded" && (
            <div className="stack">
              {decoded === null ? (
                <EmptyState title="Decoding not performed">
                  The server had no matching ABI for this transaction's target contract, so calldata, events and revert data were not decoded.
                  The raw input is available on the Overview tab. Decoding applies only to the registered contract address, never to guesses.
                </EmptyState>
              ) : (
                <>
                  <div className="card">
                    <div className="card-head">
                      <div className="card-title">
                        <Icon name="search" /> Calldata
                      </div>
                      <div className="row">
                        {!decoded.abiRegisteredForAddress && <Badge tone="warning">ABI not registered for this target</Badge>}
                        <TierBadge tier="A" label="A · decoded from record" />
                      </div>
                    </div>
                    {decoded.calldata.kind === "function" ? (
                      <div className="stack-sm">
                        <div className="row">
                          <Badge tone="accent">FUNCTION</Badge>
                          <span className="mono text">{decoded.calldata.signature}</span>
                          <span className="small muted">selector {decoded.calldata.selector}</span>
                        </div>
                        <dl className="kv">
                          {decoded.calldata.args.map((arg, index) => (
                            <div key={index} style={{ display: "contents" }}>
                              <dt className="mono">{arg.name || `arg${index}`} <span className="muted">{arg.type}</span></dt>
                              <dd className="mono">{formatValue(arg.value)}</dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    ) : decoded.calldata.kind === "empty" ? (
                      <EmptyState title="No calldata">This is a plain value transfer.</EmptyState>
                    ) : (
                      <EmptyState title={`Unknown selector ${decoded.calldata.selector ?? "n/a"}`}>{decoded.calldata.reason}</EmptyState>
                    )}
                  </div>
                  <div className="card">
                    <div className="card-head">
                      <div className="card-title">
                        <Icon name="info" /> Revert
                      </div>
                    </div>
                    {decoded.revert !== null ? (
                      <RevertView revert={decoded.revert} approximate={decoded.revertApproximate} />
                    ) : inspectionData.receipt?.status === "reverted" ? (
                      <EmptyState title="Revert reason not recovered">The receipt is reverted but no revert data was decoded.</EmptyState>
                    ) : (
                      <EmptyState title="Transaction did not revert">The receipt status is success.</EmptyState>
                    )}
                  </div>
                  <div className="card">
                    <div className="card-head">
                      <div className="card-title">
                        <Icon name="info" /> Events ({decoded.events.length})
                      </div>
                    </div>
                    <EventList events={decoded.events} />
                  </div>
                </>
              )}
            </div>
          )}
          {activeTab === "trace" && (
            <div className="card">
              <div className="card-head">
                <div className="card-title">
                  <Icon name="pulse" /> Call tree
                </div>
                <div className="row">
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => setTraceEnabled(true)} disabled={trace.loading}>
                    {traceEnabled ? "Reload trace" : "Fetch call tree"}
                  </button>
                </div>
              </div>
              {!traceEnabled && trace.data === null ? (
                <EmptyState title="Fetch the call tree">
                  Tier B via Ethermint TraceTx (callTracer) when the endpoint allows it. If TraceTx is unavailable, CHAINREPLAY runs a local
                  fork replay and returns a tier C call tree instead — the tier badge always says which one you are looking at.
                </EmptyState>
              ) : trace.loading ? (
                <Loading label="Fetching call tree (TraceTx, or local fork fallback)…" />
              ) : trace.error !== null ? (
                <ErrorBox title="Trace unavailable" message={trace.error} onRetry={trace.reload} />
              ) : trace.data !== null ? (
                <TracePanel trace={trace.data} />
              ) : null}
            </div>
          )}
          {activeTab === "logs" && (
            <div className="card">
              <div className="card-head">
                <div className="card-title">
                  <Icon name="info" /> Receipt logs
                </div>
                <TierBadge tier="A" />
              </div>
              {inspectionData.receipt === null || inspectionData.receipt.logs.length === 0 ? (
                <EmptyState title="No logs">This transaction produced no logs.</EmptyState>
              ) : (
                <div className="stack-sm">
                  {inspectionData.receipt.logs.map((log, index) => (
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
            </div>
          )}
        </>
      )}
    </AppShell>
  );
}

export { StatusBadge, formatTimestamp, formatValue };
