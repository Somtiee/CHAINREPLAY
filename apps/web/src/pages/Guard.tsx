/** ReleaseGuard: baseline vs candidate, compatibility checks, ABI diff, differential replay with gas deltas, signed verdict, attestation. */

import { useEffect, useState, type ReactNode } from "react";
import { api, type GuardRunResponse, type GuardReportSummary } from "../api.js";
import { CONTRACTS, ONCHAIN_RECORDS } from "../facts.js";
import { useAsync } from "../hooks.js";
import { AppShell, PageHeader } from "../shell.js";
import { useAnchorState, useWallet } from "../wallet.js";
import { Badge, CodeBlock, Dialog, EmptyState, ErrorBox, ExplorerLink, Hash, Icon, Loading, Pill, TierBadge, fmtInt, formatTimestamp, pctDelta, toNumber } from "../ui.js";

const VERDICT_TEXT: Record<GuardRunResponse["verdict"], { tone: "pass" | "warn" | "fail"; head: string; body: string }> = {
  PASS: { tone: "pass", head: "No regressions found", body: "The candidate is ME-compatible, keeps the ABI and preserves or fixes every scenario in the corpus." },
  WARN: { tone: "warn", head: "Review before release", body: "No scenario regressed, but at least one check raised a warning. Read the warnings below." },
  FAIL: { tone: "fail", head: "Do not release this build", body: "At least one check failed. A previously working scenario now behaves differently, or the build cannot run on ME." }
};

const OUTCOME_TONE: Record<string, "success" | "danger" | "warning" | "neutral"> = {
  PRESERVED: "success",
  FIXED: "success",
  REGRESSED: "danger",
  BUG_NOT_FIXED: "danger",
  CHANGED: "warning"
};

function StatusText({ status }: { status: string }): ReactNode {
  const ok = status === "success";
  return <span className={ok ? "tone-success" : "tone-danger"}>{status}</span>;
}

function AttestDialog({ open, onClose, report, reportHash }: { open: boolean; onClose: () => void; report: GuardReportSummary; reportHash: string }): ReactNode {
  const wallet = useWallet();
  const anchorState = useAnchorState();
  const [releaseId, setReleaseId] = useState<string>("");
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
    <Dialog open={open} onClose={onClose} title="Attest this verdict on ME testnet">
      <div className="wallet-panel">
        <div className="notice info small">
          <span className="mono">ReleaseAttestor.attest(codeHash, reportHash, verdict, releaseId)</span>. Only hashes and the verdict code go on-chain.{" "}
          <strong>Your wallet signs and sends</strong>; CHAINREPLAY never does. An attestation cannot be changed or repeated for the same report.
        </div>
        <dl className="kv compact">
          <div>
            <dt>Contract</dt>
            <dd>
              <Hash value={CONTRACTS.releaseAttestor} prefix={10} suffix={6} label="ReleaseAttestor address" explorer="address" />
            </dd>
          </div>
          <div>
            <dt>codeHash</dt>
            <dd>
              <Hash value={report.subject.candidate.codeHash} prefix={12} suffix={6} label="candidate codeHash" />
            </dd>
          </div>
          <div>
            <dt>reportHash</dt>
            <dd>
              <Hash value={bytes32} prefix={12} suffix={6} label="report hash" />
            </dd>
          </div>
          <div>
            <dt>Verdict</dt>
            <dd>
              <Badge tone={report.verdict === "PASS" ? "success" : report.verdict === "FAIL" ? "danger" : "warning"}>{report.verdict}</Badge>
              <span className="mono small">code {report.verdictCode}</span>
            </dd>
          </div>
        </dl>
        <div className="field">
          <label className="label" htmlFor="release-id">
            Release ID (bytes32, non-zero)
          </label>
          <div className="form-row">
            <input id="release-id" className="input" placeholder="0x… 64 hex characters" value={releaseId} onChange={(e) => setReleaseId(e.target.value.trim().toLowerCase())} spellCheck={false} aria-invalid={releaseId !== "" && !validReleaseId} aria-describedby="release-id-hint" />
            <button
              type="button"
              className="btn"
              onClick={() => {
                const bytes = new Uint8Array(32);
                crypto.getRandomValues(bytes);
                setReleaseId(`0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`);
              }}
            >
              Generate
            </button>
          </div>
          <p id="release-id-hint" className={`hint${releaseId !== "" && !validReleaseId ? " error" : ""}`}>
            Your own identifier for this release, for example keccak256 of a tag name.
          </p>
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
                  <Hash value={wallet.address} prefix={8} suffix={4} label="wallet address" />
                  <Badge tone={wallet.chainId === "0x190" ? "success" : "warning"}>chain {wallet.chainId ?? "?"}</Badge>
                  {wallet.chainId !== "0x190" && (
                    <button type="button" className="btn btn-sm" onClick={() => void wallet.switchChain(prepared.chainConfig).catch((e: unknown) => setSendError(e instanceof Error ? e.message : "Switch failed"))}>
                      Switch to chain 400
                    </button>
                  )}
                </>
              )}
            </div>
            {wallet.error !== null && (
              <div className="errorbox" role="alert">
                {wallet.error}
              </div>
            )}
            <div className="row">
              {wallet.available && wallet.address !== null && (
                <button type="button" className="btn btn-primary" onClick={() => void send()} disabled={sending || wallet.chainId !== "0x190"}>
                  <Icon name="wallet" size={15} /> {sending ? "Waiting for wallet…" : "Review and send in wallet"}
                </button>
              )}
              <button type="button" className="btn" onClick={() => void anchorState.check("attestation", bytes32)} disabled={anchorState.loading}>
                {anchorState.loading ? "Checking…" : "Check on-chain state"}
              </button>
            </div>
            {txHash !== null && (
              <div className="okbox small">
                <strong>Submitted by your wallet:</strong> <Hash value={txHash} prefix={10} suffix={6} label="attestation transaction" explorer="tx" />
              </div>
            )}
            {sendError !== null && (
              <div className="errorbox" role="alert">
                {sendError}
              </div>
            )}
            {anchorState.error !== null && <div className="errorbox small">{anchorState.error}</div>}
            {anchorState.state !== null && (
              <div className={anchorState.state.present ? "okbox small" : "notice small"} role="status">
                <span className="mono">isAttested</span> at block {fmtInt(anchorState.state.checkedAtBlock)}:{" "}
                {anchorState.state.present ? <Badge tone="success">ATTESTED</Badge> : <Badge tone="warning">not attested</Badge>}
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

function AttestationStatus({ run, onAttest }: { run: GuardRunResponse; onAttest: () => void }): ReactNode {
  const bytes32 = `0x${run.reportHash.slice(7)}`;
  const state = useAsync(() => api.anchorState("attestation", bytes32), [bytes32]);
  const sameBuild = run.report.subject.candidate.codeHash.toLowerCase() === ONCHAIN_RECORDS.attest.codeHash;
  return (
    <div className="stack-sm">
      {state.loading ? (
        <Loading label="Reading ReleaseAttestor…" />
      ) : state.error !== null ? (
        <div className="notice small">Could not read ReleaseAttestor: {state.error}</div>
      ) : state.data?.present === true ? (
        <div className="okbox small row">
          <Pill tone="success" icon="check-circle">
            Attested on ME
          </Pill>
          <span>This exact report is attested (read at block {fmtInt(state.data.checkedAtBlock)}).</span>
        </div>
      ) : (
        <div className="row-between">
          <span className="small text-2">
            <Badge>not attested</Badge> This report has not been attested on ME (read at block {fmtInt(state.data?.checkedAtBlock ?? null)}).
          </span>
          {run.verdict === "PASS" && (
            <button type="button" className="btn btn-sm btn-primary" onClick={onAttest}>
              <Icon name="wallet" size={14} /> Prepare attestation
            </button>
          )}
        </div>
      )}
      {sameBuild && state.data?.present !== true && (
        <p className="xsmall muted">
          A PASS report for this same build (codeHash {ONCHAIN_RECORDS.attest.codeHash.slice(0, 10)}…) was attested on {ONCHAIN_RECORDS.attest.time.slice(0, 10)} in block{" "}
          <ExplorerLink kind="tx" id={ONCHAIN_RECORDS.attest.tx}>
            {fmtInt(ONCHAIN_RECORDS.attest.block)}
          </ExplorerLink>
          . Each run creates a new report with a new hash, so this run is reported separately.
        </p>
      )}
    </div>
  );
}

function Result({ run, onAttest }: { run: GuardRunResponse; onAttest: () => void }): ReactNode {
  const text = VERDICT_TEXT[run.verdict];
  return (
    <div className="stack">
      <section className={`verdict-banner ${text.tone}`} aria-live="polite" aria-labelledby="verdict-title">
        <div className="stack-sm" style={{ flex: "1 1 320px" }}>
          <span className="label-mono">
            {run.report.subject.baseline.name} → {run.report.subject.candidate.name}
          </span>
          <span id="verdict-title" className="verdict-label">
            {run.verdict}
          </span>
          <span className="small text-2">
            <strong>{text.head}.</strong> {text.body}
          </span>
        </div>
        <div className="stack-sm" style={{ alignItems: "flex-start" }}>
          <div className="row">
            <Badge>exit {run.exitCode}</Badge>
            <TierBadge tier="D" />
            <Badge tone={run.signature !== null ? "accent" : "warning"}>{run.signature !== null ? "signed · Ed25519" : "unsigned"}</Badge>
          </div>
          <Hash value={run.reportHash} prefix={14} suffix={6} label="report hash" />
        </div>
      </section>

      <div className="grid-3">
        {run.checks.map((check) => (
          <section key={check.id} className={`case-row ${check.status === "PASS" ? "pass" : check.status === "WARN" ? "warn" : "fail"}`}>
            <div className="row-between">
              <strong className="small">{check.title.split(" (")[0]}</strong>
              <Badge tone={check.status === "PASS" ? "success" : check.status === "WARN" ? "warning" : "danger"}>{check.status}</Badge>
            </div>
            {check.findings.length > 0 ? (
              <div className="stack-sm">
                {check.findings.slice(0, 4).map((finding, i) => (
                  <span key={i} className="xsmall text-2 mono break">
                    {finding}
                  </span>
                ))}
              </div>
            ) : (
              <span className="xsmall muted">{check.title.includes("(") ? check.title.slice(check.title.indexOf("(") + 1, -1) : "No findings"}</span>
            )}
          </section>
        ))}
      </div>

      <section className="card card-flush" aria-labelledby="corpus-title">
        <div className="card-head">
          <h3 id="corpus-title" className="card-title">
            <Icon name="compare" /> Differential replay
          </h3>
          <span className="card-sub">{run.replayCases.length} scenarios · identical state, baseline code vs candidate code</span>
        </div>
        <div className="table-wrap">
          <table className="data stackable">
            <thead>
              <tr>
                <th>Scenario</th>
                <th>Baseline</th>
                <th>Candidate</th>
                <th className="r">Gas Δ</th>
                <th>Outcome</th>
              </tr>
            </thead>
            <tbody>
              {run.replayCases.map((c) => {
                const bg = toNumber(c.baseline.gasUsed);
                const cg = toNumber(c.candidate.gasUsed);
                return (
                  <tr key={c.id}>
                    <td data-label="Scenario" className="wrap">
                      <div className="stack-sm" style={{ gap: 2 }}>
                        <span className="mono small" style={{ fontWeight: 600 }}>
                          {c.id.replace(/^scenario:/, "")}
                        </span>
                        <span className="xsmall muted">{c.description}</span>
                      </div>
                    </td>
                    <td data-label="Baseline" className="small">
                      <StatusText status={c.baseline.status} /> <span className="num muted">· {fmtInt(c.baseline.gasUsed)}</span>
                    </td>
                    <td data-label="Candidate" className="small">
                      <StatusText status={c.candidate.status} /> <span className="num muted">· {fmtInt(c.candidate.gasUsed)}</span>
                    </td>
                    <td data-label="Gas Δ" className="r num small">
                      {bg !== null && cg !== null ? pctDelta(bg, cg) : "—"}
                    </td>
                    <td data-label="Outcome">
                      <Badge tone={OUTCOME_TONE[c.outcome] ?? "neutral"}>{c.outcome}</Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {(run.failures.length > 0 || run.warnings.length > 0) && (
        <section className="card" aria-labelledby="findings-title">
          <div className="card-head">
            <h3 id="findings-title" className="card-title">
              <Icon name="alert" /> Findings
            </h3>
          </div>
          <div className="stack-sm">
            {run.failures.map((failure, i) => (
              <div key={`f${i}`} className="case-row fail small">
                {failure}
              </div>
            ))}
            {run.warnings.map((warning, i) => (
              <div key={`w${i}`} className="case-row warn small">
                {warning}
              </div>
            ))}
          </div>
        </section>
      )}

      {run.diff.length > 0 && (
        <section className="card" aria-labelledby="abi-title">
          <div className="card-head">
            <h3 id="abi-title" className="card-title">
              <Icon name="code" /> ABI changes
            </h3>
          </div>
          <div className="stack-sm">
            {run.diff.map((item) => (
              <div key={item.id} className="row small">
                <Badge tone={item.severity === "FAIL" ? "danger" : item.severity === "WARN" ? "warning" : "info"}>{item.change}</Badge>
                <span className="text-2">{item.message}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="card" aria-labelledby="report-title">
        <div className="card-head">
          <h3 id="report-title" className="card-title">
            <Icon name="file" /> Signed report &amp; attestation
          </h3>
        </div>
        <div className="grid-2">
          <dl className="kv compact">
            <div>
              <dt>Candidate</dt>
              <dd>
                <span className="mono small">{run.report.subject.candidate.name}</span>
                <span className="small muted">
                  {fmtInt(run.report.subject.candidate.deployedBytecodeBytes)} bytes · {run.report.subject.candidate.evmVersion ?? "evm ?"}
                </span>
              </dd>
            </div>
            <div>
              <dt>codeHash</dt>
              <dd>
                <Hash value={run.report.subject.candidate.codeHash} prefix={12} suffix={6} label="candidate codeHash" />
              </dd>
            </div>
            <div>
              <dt>Report hash</dt>
              <dd>
                <Hash value={run.reportHash} prefix={14} suffix={6} label="report hash" />
              </dd>
            </div>
            <div>
              <dt>Generated</dt>
              <dd className="small">{formatTimestamp(run.report.generatedAt)}</dd>
            </div>
            <div>
              <dt>Signature</dt>
              <dd className="small">{run.signature === null ? "unsigned (no key on this install)" : `${run.signature.alg} · key ${run.signature.keyId}`}</dd>
            </div>
          </dl>
          <div className="stack-sm">
            <span className="label-mono">On ME testnet</span>
            <AttestationStatus run={run} onAttest={onAttest} />
            <p className="xsmall muted">An attestation proves who committed which verdict for which code, and when. It is not a security audit.</p>
          </div>
        </div>
      </section>
    </div>
  );
}

export function GuardPage(): ReactNode {
  const artifacts = useAsync(() => api.guardArtifacts(), []);
  const [baseline, setBaseline] = useState("VaultV1");
  const [candidate, setCandidate] = useState("VaultV2Fixed");
  const [run, setRun] = useState<GuardRunResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [attestOpen, setAttestOpen] = useState(false);

  const available = artifacts.data?.artifacts ?? {};
  const names = Object.keys(available);
  const canRun = names.includes(baseline) && names.includes(candidate) && baseline !== candidate && !running;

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

  const versionCard = (role: "Baseline" | "Candidate", value: string, set: (v: string) => void): ReactNode => {
    const meta = available[value];
    const id = role.toLowerCase();
    return (
      <div className="version">
        <label className="label-mono" htmlFor={id}>
          {role} {role === "Baseline" ? "· released" : "· proposed"}
        </label>
        <select id={id} className="select" value={value} onChange={(e) => set(e.target.value)}>
          {names.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        {meta !== undefined && (
          <span className="xsmall muted">
            {fmtInt(meta.deployedBytes)} bytes · evm {meta.evmVersion ?? "unknown"} · {meta.abiEntries} ABI entries
          </span>
        )}
      </div>
    );
  };

  const preset = (b: string, c: string): void => {
    setBaseline(b);
    setCandidate(c);
    setRun(null);
  };

  return (
    <AppShell path="/guard" title="ReleaseGuard">
      <PageHeader
        eyebrow="ReleaseGuard · tier D"
        title="ReleaseGuard"
        lede="Check a candidate build before it ships: ME compatibility, ABI changes, and a replay of every scenario with baseline and candidate code on identical state."
      />

      <section className="card card-elevated" aria-labelledby="config-title">
        <div className="card-head">
          <h2 id="config-title" className="card-title">
            <Icon name="compare" /> Compare builds
          </h2>
          <div className="segmented" role="group" aria-label="Presets">
            <button type="button" aria-pressed={baseline === "VaultV1" && candidate === "VaultV2Fixed"} onClick={() => preset("VaultV1", "VaultV2Fixed")} disabled={!names.includes("VaultV2Fixed")}>
              Correct fix
            </button>
            <button type="button" aria-pressed={baseline === "VaultV1" && candidate === "VaultV2Broken"} onClick={() => preset("VaultV1", "VaultV2Broken")} disabled={!names.includes("VaultV2Broken")}>
              Broken fix
            </button>
          </div>
        </div>
        {artifacts.loading ? (
          <Loading label="Loading compiled artifacts…" />
        ) : artifacts.error !== null ? (
          <ErrorBox message={artifacts.error} onRetry={artifacts.reload} />
        ) : names.length === 0 ? (
          <EmptyState title="No compiled contracts found" icon="file">
            Run <span className="mono">pnpm build</span> (it runs forge build), then reload this page.
          </EmptyState>
        ) : (
          <div className="stack">
            <div className="versions">
              {versionCard("Baseline", baseline, setBaseline)}
              <span className="versions-arrow" aria-hidden="true">
                <Icon name="arrow-right" size={20} />
              </span>
              {versionCard("Candidate", candidate, setCandidate)}
            </div>
            {baseline === candidate && <p className="hint error">Choose two different builds.</p>}
            <div className="row-between">
              <p className="hint" style={{ maxWidth: 620 }}>
                Runs on a loopback Anvil seeded with the baseline state; the candidate code is installed with anvil_setCode. Nothing is broadcast.
              </p>
              <button type="button" className="btn btn-primary" onClick={() => void execute()} disabled={!canRun}>
                <Icon name="shield" size={15} /> {running ? "Running…" : "Run ReleaseGuard"}
              </button>
            </div>
          </div>
        )}
      </section>

      {error !== null && <ErrorBox title="ReleaseGuard failed" message={error} />}
      {running && (
        <div className="card stack-sm" aria-busy="true">
          <Loading label="Checking compatibility and ABI, then replaying each scenario on both builds…" />
          <div className="skeleton" style={{ width: "50%" }} />
        </div>
      )}
      {run !== null && <Result run={run} onAttest={() => setAttestOpen(true)} />}
      {run === null && !running && error === null && (
        <EmptyState title="Pick two builds and run" icon="shield">
          The presets compare the released VaultV1 with a correct fix (expected PASS) and with a fix that breaks partial withdrawals (expected FAIL).
        </EmptyState>
      )}

      {run !== null && attestOpen && <AttestDialog open={attestOpen} onClose={() => setAttestOpen(false)} report={run.report} reportHash={run.reportHash} />}
    </AppShell>
  );
}
