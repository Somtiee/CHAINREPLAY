/** ReleaseGuard: baseline/candidate selection, checks, ABI diff, corpus cases, verdict, report, attest anchor. */

import { useEffect, useState, type ReactNode } from "react";
import { api, type GuardRunResponse, type GuardReportSummary } from "../api.js";
import { useAsync } from "../hooks.js";
import { AppShell } from "../shell.js";
import { useAnchorState, useWallet } from "../wallet.js";
import { Badge, CodeBlock, Dialog, EmptyState, ErrorBox, Hash, Icon, Loading, StatusBadge, TierBadge, formatTimestamp } from "../ui.js";

function VerdictBanner({ result }: { result: GuardRunResponse }): ReactNode {
  const tone = result.verdict === "PASS" ? "pass" : result.verdict === "WARN" ? "warn" : "fail";
  return (
    <div className={`verdict-banner ${tone}`} role="status">
      <div>
        <div className="small muted">ReleaseGuard verdict</div>
        <div className="verdict-label">{result.verdict}</div>
      </div>
      <div className="row">
        <Badge>verdict code {result.verdictCode}</Badge>
        <Badge>exit code {result.exitCode}</Badge>
        <TierBadge tier="D" label="Tier D · differential replay" />
        <Badge tone={result.signature !== null ? "accent" : "warning"}>{result.signature !== null ? `signed ${result.signature.keyId}` : "unsigned report"}</Badge>
      </div>
      <div className="grow" />
      <div className="small">
        <div className="muted">report hash</div>
        <Hash value={result.reportHash} prefix={14} suffix={8} label="report hash" />
      </div>
    </div>
  );
}

function AttestDialog({ open, onClose, report, reportHash }: { open: boolean; onClose: () => void; report: GuardReportSummary; reportHash: string }): ReactNode {
  const wallet = useWallet();
  const anchorState = useAnchorState();
  const [releaseId, setReleaseId] = useState<string>(() => `0x${"00".repeat(32)}`);
  const [prepared, setPrepared] = useState<Awaited<ReturnType<typeof api.anchorPrepareAttestation>> | null>(null);
  const [prepError, setPrepError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const validReleaseId = /^0x[0-9a-f]{64}$/.test(releaseId) && !/^0x0{64}$/.test(releaseId);
  const bytes32 = `0x${reportHash.slice(7)}`;

  useEffect(() => {
    if (!validReleaseId) {
      setPrepared(null);
      return;
    }
    let cancelled = false;
    setPrepError(null);
    api
      .anchorPrepareAttestation(report, reportHash, releaseId)
      .then((result) => {
        if (!cancelled) setPrepared(result);
      })
      .catch((error: unknown) => {
        if (!cancelled) setPrepError(error instanceof Error ? error.message : "Could not prepare attestation calldata.");
      });
    return () => {
      cancelled = true;
    };
  }, [open, report, reportHash, releaseId, validReleaseId]);

  const send = async (): Promise<void> => {
    if (prepared === null) return;
    setSending(true);
    setSendError(null);
    try {
      setTxHash(await wallet.sendAnchor(prepared, prepared.chainConfig));
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "Wallet transaction failed.");
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Attest verdict on chain 400">
      <div className="wallet-panel">
        <div className="notice small">
          <span className="mono">ReleaseAttestor.attest(codeHash, reportHash, verdict, releaseId)</span>. Only hashes and the verdict code go
          on-chain. <strong>Your wallet signs and sends</strong>; CHAINREPLAY never signs or broadcasts.
        </div>
        <dl className="kv">
          <dt>Contract</dt>
          <dd><Hash value="0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa" prefix={12} suffix={8} label="ReleaseAttestor address" /></dd>
          <dt>codeHash</dt>
          <dd><Hash value={report.subject.candidate.codeHash} prefix={14} suffix={8} label="candidate codeHash" /></dd>
          <dt>reportHash</dt>
          <dd><Hash value={bytes32} prefix={14} suffix={8} label="report hash bytes32" /></dd>
          <dt>verdict</dt>
          <dd>
            <Badge tone={report.verdict === "PASS" ? "success" : report.verdict === "FAIL" ? "danger" : "warning"}>{report.verdict}</Badge>{" "}
            <span className="mono">code {report.verdictCode}</span>
          </dd>
        </dl>
        <div className="field">
          <label className="label" htmlFor="release-id">releaseId (bytes32, non-zero — your release identifier)</label>
          <div className="row">
            <input id="release-id" className="input" value={releaseId} onChange={(e) => setReleaseId(e.target.value.trim().toLowerCase())} spellCheck={false} aria-invalid={!validReleaseId} />
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                const bytes = new Uint8Array(32);
                crypto.getRandomValues(bytes);
                setReleaseId(`0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`);
              }}
            >
              Generate
            </button>
          </div>
          {!validReleaseId && <p className="hint error">Enter a non-zero 0x-prefixed 32-byte hex release identifier (or click Generate).</p>}
        </div>
        {prepError !== null && <ErrorBox title="Could not prepare attestation" message={prepError} />}
        {prepared !== null ? (
          <>
            <CodeBlock title="calldata" code={prepared.calldata} wrap />
            <div className="wallet-status">
              {!wallet.available ? (
                <Badge tone="warning">No browser wallet detected</Badge>
              ) : wallet.address === null ? (
                <button type="button" className="btn btn-primary" onClick={() => void wallet.connect()} disabled={wallet.connecting}>
                  <Icon name="wallet" size={15} /> {wallet.connecting ? "Connecting…" : "Connect wallet"}
                </button>
              ) : (
                <>
                  <Badge tone="success">Connected</Badge>
                  <Hash value={wallet.address} prefix={10} suffix={6} label="wallet address" />
                  <Badge tone={wallet.chainId === "0x190" ? "success" : "warning"}>chain {wallet.chainId ?? "?"}</Badge>
                  {wallet.chainId !== "0x190" && (
                    <button type="button" className="btn btn-sm" onClick={() => void wallet.switchChain(prepared.chainConfig).catch((e: unknown) => setSendError(e instanceof Error ? e.message : "Switch failed"))}>
                      Switch to chain 400
                    </button>
                  )}
                </>
              )}
            </div>
            {wallet.error !== null && <div className="errorbox" role="alert">{wallet.error}</div>}
            {wallet.available && wallet.address !== null && (
              <div className="row">
                <button type="button" className="btn btn-primary" onClick={() => void send()} disabled={sending || wallet.chainId !== "0x190"}>
                  <Icon name="wallet" size={15} /> {sending ? "Waiting for wallet…" : "Send attestation in wallet"}
                </button>
                <button type="button" className="btn" onClick={() => void anchorState.check("attestation", bytes32)} disabled={anchorState.loading}>
                  {anchorState.loading ? "Checking…" : "Check on-chain state"}
                </button>
              </div>
            )}
            {txHash !== null && (
              <div className="notice small">
                <strong>Attestation submitted by your wallet:</strong> <Hash value={txHash} prefix={12} suffix={8} label="attestation tx hash" />
              </div>
            )}
            {sendError !== null && <div className="errorbox" role="alert">{sendError}</div>}
            {anchorState.error !== null && <div className="errorbox small">{anchorState.error}</div>}
            {anchorState.state !== null && (
              <div className="notice small">
                On-chain <span className="mono">isAttested</span> at block {anchorState.state.checkedAtBlock}:{" "}
                {anchorState.state.present ? <Badge tone="success">ATTESTED</Badge> : <Badge tone="warning">not attested yet</Badge>}
              </div>
            )}
          </>
        ) : validReleaseId ? (
          <Loading label="Preparing calldata…" />
        ) : null}
      </div>
    </Dialog>
  );
}

export function GuardPage(): ReactNode {
  const artifacts = useAsync(() => api.guardArtifacts(), []);
  const [baseline, setBaseline] = useState("VaultV1");
  const [candidate, setCandidate] = useState("VaultV2Broken");
  const [run, setRun] = useState<GuardRunResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [attestOpen, setAttestOpen] = useState(false);

  const available = artifacts.data?.artifacts ?? {};
  const names = Object.keys(available);
  const canRun = names.includes(baseline) && names.includes(candidate) && !running;

  useEffect(() => {
    if (names.length > 0 && !names.includes(baseline)) setBaseline(names[0] as string);
    if (names.length > 0 && !names.includes(candidate)) setCandidate(names[names.length - 1] as string);
  }, [names, baseline, candidate]);

  const execute = async (): Promise<void> => {
    setError(null);
    setRun(null);
    setRunning(true);
    try {
      setRun(await api.guardRun({ baseline: { name: baseline }, candidate: { name: candidate } }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "ReleaseGuard run failed.");
    } finally {
      setRunning(false);
    }
  };

  return (
    <AppShell path="/guard" title="ReleaseGuard">
      <div className="page-header">
        <div>
          <h1>ReleaseGuard</h1>
          <p className="lede">
            Compare a candidate build against a baseline: ME compatibility (PUSH0 / post-London opcodes and metadata evmVersion), ABI diff, and a
            differential replay corpus on identical seeded state with the candidate installed via <span className="mono">anvil_setCode</span>.
          </p>
        </div>
        <div className="row">
          <TierBadge tier="D" />
          <Badge tone="accent">verdict codes 0/1/2</Badge>
        </div>
      </div>

      <section className="card card-elevated" aria-label="Run configuration">
        {artifacts.loading ? (
          <Loading label="Loading built artifacts…" />
        ) : artifacts.error !== null ? (
          <ErrorBox message={artifacts.error} onRetry={artifacts.reload} />
        ) : names.length === 0 ? (
          <EmptyState title="No compiled artifacts found">
            Build the contracts first: <span className="mono">forge build</span> in the contracts folder, then reload this page. Artifacts are read from{" "}
            <span className="mono">contracts/out</span>.
          </EmptyState>
        ) : (
          <div className="stack">
            <div className="form-grid">
              <div className="field">
                <label className="label" htmlFor="baseline">Baseline artifact</label>
                <select id="baseline" className="select" value={baseline} onChange={(e) => setBaseline(e.target.value)}>
                  {names.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
                {available[baseline] !== undefined && (
                  <span className="hint">{available[baseline]?.deployedBytes} bytes · evmVersion {available[baseline]?.evmVersion ?? "unknown"} · {available[baseline]?.abiEntries} ABI entries</span>
                )}
              </div>
              <div className="field">
                <label className="label" htmlFor="candidate">Candidate artifact</label>
                <select id="candidate" className="select" value={candidate} onChange={(e) => setCandidate(e.target.value)}>
                  {names.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
                {available[candidate] !== undefined && (
                  <span className="hint">{available[candidate]?.deployedBytes} bytes · evmVersion {available[candidate]?.evmVersion ?? "unknown"} · {available[candidate]?.abiEntries} ABI entries</span>
                )}
              </div>
            </div>
            <div className="row">
              <button type="button" className="btn btn-primary" onClick={() => void execute()} disabled={!canRun}>
                <Icon name="shield" size={15} /> {running ? "Running checks and differential replay…" : "Run ReleaseGuard"}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => { setBaseline("VaultV1"); setCandidate("VaultV2Broken"); }} disabled={!names.includes("VaultV1") || !names.includes("VaultV2Broken")}>
                Preset: VaultV1 → VaultV2Broken (expect FAIL)
              </button>
              <button type="button" className="btn btn-sm" onClick={() => { setBaseline("VaultV1"); setCandidate("VaultV2Fixed"); }} disabled={!names.includes("VaultV1") || !names.includes("VaultV2Fixed")}>
                Preset: VaultV1 → VaultV2Fixed (expect PASS)
              </button>
            </div>
            <p className="hint">
              Tier D: the candidate runtime is installed with <span className="mono">anvil_setCode</span> on a loopback Anvil seeded with baseline state.
              Each corpus case runs baseline code, reverts the snapshot, then runs candidate code on identical state. Nothing is broadcast.
            </p>
          </div>
        )}
      </section>

      {error !== null && <ErrorBox title="ReleaseGuard failed" message={error} />}
      {running && (
        <div className="card">
          <Loading label="Starting loopback Anvil, running compatibility, ABI diff and differential replay cases…" />
        </div>
      )}

      {run !== null && (
        <>
          <VerdictBanner result={run} />

          <div className="grid-3">
            {run.checks.map((check) => (
              <div key={check.id} className="card">
                <div className="card-head">
                  <div className="card-title">{check.title}</div>
                  <StatusBadge status={check.status} />
                </div>
                <div className="row">
                  <Badge tone="info">{check.evidenceTier}</Badge>
                  <span className="small muted">{check.id}</span>
                </div>
                {check.findings.length > 0 ? (
                  <div className="stack-sm mt-8">
                    {check.findings.slice(0, 8).map((finding, i) => (
                      <div key={i} className="small text-2 mono">{finding}</div>
                    ))}
                  </div>
                ) : (
                  <p className="small muted mt-8">No findings.</p>
                )}
              </div>
            ))}
          </div>

          {(run.failures.length > 0 || run.warnings.length > 0) && (
            <div className="grid-2">
              {run.failures.length > 0 && (
                <div className="card">
                  <div className="card-head">
                    <div className="card-title"><Badge tone="danger">FAILURES</Badge></div>
                  </div>
                  <div className="stack-sm">
                    {run.failures.map((failure, i) => (
                      <div key={i} className="small text-2">{failure}</div>
                    ))}
                  </div>
                </div>
              )}
              {run.warnings.length > 0 && (
                <div className="card">
                  <div className="card-head">
                    <div className="card-title"><Badge tone="warning">WARNINGS</Badge></div>
                  </div>
                  <div className="stack-sm">
                    {run.warnings.map((warning, i) => (
                      <div key={i} className="small text-2">{warning}</div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="card">
            <div className="card-head">
              <div className="card-title"><Icon name="replay" /> Differential replay corpus</div>
              <span className="small muted">{run.replayCases.length} case(s) · tier D</span>
            </div>
            <div className="stack-sm">
              {run.replayCases.map((caseItem) => (
                <div key={caseItem.id} className={`case-row ${caseItem.verdict === "FAIL" ? "fail" : caseItem.verdict === "WARN" ? "warn" : "pass"}`}>
                  <div className="row-between">
                    <div className="row">
                      <Badge tone={caseItem.verdict === "PASS" ? "success" : caseItem.verdict === "FAIL" ? "danger" : "warning"}>{caseItem.outcome}</Badge>
                      <span className="mono small text-2">{caseItem.id}</span>
                    </div>
                    <div className="row">
                      <Badge>{caseItem.expectation.kind}</Badge>
                      <StatusBadge status={caseItem.verdict} />
                    </div>
                  </div>
                  <div className="small text-2">{caseItem.description}</div>
                  <div className="small mono text-2">
                    baseline <StatusBadge status={caseItem.baseline.status} /> gas {caseItem.baseline.gasUsed} logs {caseItem.baseline.logCount} → candidate{" "}
                    <StatusBadge status={caseItem.candidate.status} /> gas {caseItem.candidate.gasUsed} logs {caseItem.candidate.logCount}
                  </div>
                  {caseItem.reasons.length > 0 && <div className="small text-2">{caseItem.reasons.join("; ")}</div>}
                </div>
              ))}
            </div>
          </div>

          {run.diff.length > 0 && (
            <div className="card">
              <div className="card-head">
                <div className="card-title"><Icon name="info" /> ABI diff</div>
              </div>
              <div className="stack-sm">
                {run.diff.map((item) => (
                  <div key={item.id} className="case-row">
                    <div className="row">
                      <Badge tone={item.severity === "FAIL" ? "danger" : item.severity === "WARN" ? "warning" : "info"}>{item.change}</Badge>
                      <span className="small text-2">{item.message}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="card">
            <div className="card-head">
              <div className="card-title"><Icon name="shield" /> Report</div>
              <div className="row">
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setAttestOpen(true)}>
                  <Icon name="wallet" size={14} /> Prepare attestation in wallet
                </button>
              </div>
            </div>
            <dl className="kv">
              <dt>format</dt>
              <dd className="mono">{run.report.format}</dd>
              <dt>generated</dt>
              <dd>{formatTimestamp(run.report.generatedAt)}</dd>
              <dt>candidate</dt>
              <dd>
                {run.report.subject.candidate.name} · <span className="mono">{run.report.subject.candidate.evmVersion ?? "unknown evmVersion"}</span> · {run.report.subject.candidate.deployedBytecodeBytes} bytes
                <div className="mt-8"><Hash value={run.report.subject.candidate.codeHash} prefix={14} suffix={8} label="candidate codeHash" /></div>
              </dd>
              <dt>baseline</dt>
              <dd>{run.report.subject.baseline.name} ({run.report.subject.baseline.kind})</dd>
              <dt>reportHash</dt>
              <dd><Hash value={run.reportHash} prefix={14} suffix={8} label="report hash" /></dd>
              <dt>signature</dt>
              <dd className="small text-2">
                {run.signature === null ? "unsigned (no attestation key on server)" : `${run.signature.alg} · keyId ${run.signature.keyId} · over sha256:<hex> reportHash`}
              </dd>
            </dl>
            <div className="small muted mt-12">
              Report hash is SHA-256 over the RFC 8785 canonical JSON of the report body (everything except integrity). Export via the CLI:{" "}
              <span className="mono">chainreplay guard --baseline … --candidate … --report-out report.rguard.json.gz</span>
            </div>
          </div>
        </>
      )}

      {run !== null && attestOpen && <AttestDialog open={attestOpen} onClose={() => setAttestOpen(false)} report={run.report} reportHash={run.reportHash} />}
    </AppShell>
  );
}
