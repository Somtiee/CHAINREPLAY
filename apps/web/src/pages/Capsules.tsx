/** ReplayCapsules: create (redaction preview + block), list, verify upload, offline replay, anchor. */

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import {
  api,
  normalizeHashInput,
  type CapsuleCreateResponse,
  type CapsuleDocumentView,
  type CapsulePreviewResponse,
  type CapsuleReplayResponse,
  type CapsuleSummary,
  type CapsuleVerification
} from "../api.js";
import { useAsync } from "../hooks.js";
import { AppShell } from "../shell.js";
import { useAnchorState, useWallet } from "../wallet.js";
import { Badge, CodeBlock, Dialog, EmptyState, ErrorBox, Hash, Icon, jsonPretty, Loading, RecordedBadge, StatusBadge, TierBadge } from "../ui.js";

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("Could not read the file."));
        return;
      }
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not read the file."));
    reader.readAsDataURL(file);
  });
}

function VerificationView({ verification }: { verification: CapsuleVerification }): ReactNode {
  return (
    <div className="stack-sm">
      <div className="row">
        <Badge tone={verification.valid ? "success" : "danger"}>{verification.valid ? "VALID" : "INVALID"}</Badge>
        <Badge tone={verification.hashValid ? "success" : "danger"}>hash {verification.hashValid ? "valid" : "mismatch"}</Badge>
        {verification.signedByChainReplay && <Badge tone="accent">signed by CHAINREPLAY</Badge>}
        {verification.signedBy.map((signer) => (
          <Badge key={signer} tone="accent">signed by {signer}</Badge>
        ))}
        {verification.anchored && <Badge tone="info">anchor declared</Badge>}
      </div>
      <dl className="kv">
        <dt>declared hash</dt>
        <dd><Hash value={verification.declaredHash} prefix={14} suffix={8} label="declared content hash" /></dd>
        <dt>recomputed hash</dt>
        <dd><Hash value={verification.computedHash} prefix={14} suffix={8} label="recomputed content hash" /></dd>
        <dt>signatures</dt>
        <dd className="small text-2">
          {verification.signatures.length === 0
            ? "none (unsigned capsule)"
            : verification.signatures.map((s, i) => (
                <div key={i} className="mono">
                  {s.alg} · {s.keyId ?? s.signer ?? "?"} · valid={String(s.valid)} · trusted={String(s.trusted)}
                </div>
              ))}
        </dd>
      </dl>
      {verification.errors.length > 0 && (
        <div className="errorbox">
          <strong>Verification errors</strong>
          {verification.errors.join(", ")}
        </div>
      )}
    </div>
  );
}

function DocumentView({ document }: { document: CapsuleDocumentView }): ReactNode {
  return (
    <dl className="kv">
      <dt>format</dt>
      <dd className="mono">{document.format}</dd>
      <dt>subject tx</dt>
      <dd><Hash value={document.subject.ethTxHash} prefix={12} suffix={8} label="subject tx hash" /></dd>
      <dt>block</dt>
      <dd>#{document.subject.blockNumber} · txIndex {document.subject.txIndex}</dd>
      <dt>state source</dt>
      <dd className="mono">{document.state.source} · {Object.keys(document.state.prestate).length} accounts</dd>
      <dt>evidence</dt>
      <dd className="small text-2">
        {document.evidence.map((item, index) => (
          <div key={index}>
            <TierBadge tier={item.tier as "A" | "B" | "C" | "D"} /> <span className="mono">{item.kind}</span> · {item.recorded === true ? "RECORDED" : "LIVE"}
          </div>
        ))}
      </dd>
      <dt>title</dt>
      <dd>{document.notes.title}</dd>
      <dt>tags</dt>
      <dd className="row">{document.notes.tags.length === 0 ? <span className="muted">—</span> : document.notes.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</dd>
      <dt>redactions</dt>
      <dd className="small text-2">{document.redactions.length === 0 ? "none" : document.redactions.map((r) => `${r.path} (${r.reason})`).join(", ")}</dd>
    </dl>
  );
}

function CapsuleReplayPanel({ response }: { response: CapsuleReplayResponse }): ReactNode {
  const result = response.result;
  const tone = result.comparison === "MATCH" ? "pass" : result.comparison === "DIVERGENT" ? "warn" : "fail";
  return (
    <div className="stack">
      <div className={`verdict-banner ${tone}`}>
        <div>
          <div className="small muted">Offline capsule replay</div>
          <div className="verdict-label">{result.comparison}</div>
        </div>
        <div className="row">
          <TierBadge tier="C" label="Tier C · offline Anvil" />
          <Badge tone="accent">state {result.stateSource}</Badge>
          {result.anvil?.forkUrl === null && <Badge tone="success">no fork URL</Badge>}
        </div>
        <div className="grow" />
        <div className="small muted">elapsed {result.elapsedMs} ms</div>
      </div>
      <div className="grid-2">
        <div className="card">
          <div className="card-head">
            <div className="card-title"><Icon name="replay" /> Local execution</div>
          </div>
          {result.localReceipt === null ? (
            <EmptyState title="No local receipt" />
          ) : (
            <dl className="kv">
              <dt>Status</dt>
              <dd><StatusBadge status={result.localReceipt.status} /></dd>
              <dt>gasUsed</dt>
              <dd className="mono">{result.localReceipt.gasUsed}</dd>
              <dt>Logs</dt>
              <dd>{result.localReceipt.logs.length}</dd>
              <dt>Prestate</dt>
              <dd>{result.prestate.accounts} accounts · {result.prestate.slots} slots</dd>
              <dt>Nonce adjusted</dt>
              <dd>{result.nonceAdjusted ? <Badge tone="warning">prestate-nonce-adjusted (recorded)</Badge> : "no"}</dd>
            </dl>
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <div className="card-title"><Icon name="info" /> Reasons</div>
          </div>
          {result.reasons.length === 0 ? (
            <EmptyState title="No divergence">Status, gasUsed, log count and return/revert data matched the capsule receipt evidence.</EmptyState>
          ) : (
            <div className="stack-sm">
              {result.reasons.map((reason, index) => (
                <div key={index} className="case-row">
                  <div className="row">
                    <Badge tone={reason.kind === "mismatch" ? "warning" : "info"}>{reason.kind}</Badge>
                    <span className="mono small text-2">{reason.code}</span>
                  </div>
                  <div className="small text-2">{reason.message}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function AnchorDialog({
  open,
  onClose,
  contentHash
}: {
  open: boolean;
  onClose: () => void;
  contentHash: string;
}): ReactNode {
  const wallet = useWallet();
  const anchorState = useAnchorState();
  const [prepared, setPrepared] = useState<Awaited<ReturnType<typeof api.anchorPrepareCapsule>> | null>(null);
  const [prepError, setPrepError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setPrepared(null);
      setPrepError(null);
      setTxHash(null);
      setSendError(null);
      return;
    }
    let cancelled = false;
    api
      .anchorPrepareCapsule(contentHash)
      .then((result) => {
        if (!cancelled) setPrepared(result);
      })
      .catch((error: unknown) => {
        if (!cancelled) setPrepError(error instanceof Error ? error.message : "Could not prepare anchor calldata.");
      });
    return () => {
      cancelled = true;
    };
  }, [open, contentHash]);

  const bytes32 = `0x${contentHash.slice(7)}`;

  const checkState = (): void => {
    void anchorState.check("capsule", bytes32);
  };

  const send = async (): Promise<void> => {
    if (prepared === null) return;
    setSending(true);
    setSendError(null);
    try {
      const hash = await wallet.sendAnchor(prepared, prepared.chainConfig);
      setTxHash(hash);
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "Wallet transaction failed.");
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Anchor capsule hash on chain 400">
      {prepError !== null ? (
        <ErrorBox title="Could not prepare anchor" message={prepError} />
      ) : prepared === null ? (
        <Loading label="Preparing CapsuleRegistry.anchor calldata…" />
      ) : (
        <div className="wallet-panel">
          <div className="notice small">
            Only the content hash and public metadata go on-chain. <strong>Your wallet signs and sends</strong>; CHAINREPLAY never signs or
            broadcasts. Verify the contract and calldata below before approving in your wallet.
          </div>
          <dl className="kv">
            <dt>Chain ID</dt>
            <dd className="mono">{prepared.chainId} (0x190) · MetaEarth Testnet</dd>
            <dt>Contract</dt>
            <dd><Hash value={prepared.contract} prefix={12} suffix={8} label="CapsuleRegistry address" /></dd>
            <dt>Function</dt>
            <dd className="mono small">{prepared.function}</dd>
            <dt>contentHash</dt>
            <dd><Hash value={bytes32} prefix={14} suffix={8} label="contentHash bytes32" /></dd>
            <dt>Value</dt>
            <dd>0 wei</dd>
          </dl>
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
          {!wallet.available && (
            <div className="small muted">
              Install Rabby (or another EIP-1193 wallet), add MetaEarth Testnet (chain 400, RPC https://beta-hub-8545.explorer-testnet.me, symbol
              MEC), fund it from the faucet, then reopen this dialog. Nothing was sent.
            </div>
          )}
          {wallet.available && wallet.address !== null && (
            <div className="row">
              <button type="button" className="btn btn-primary" onClick={() => void send()} disabled={sending || wallet.chainId !== "0x190"}>
                <Icon name="wallet" size={15} /> {sending ? "Waiting for wallet…" : "Send anchor in wallet"}
              </button>
              <button type="button" className="btn" onClick={checkState} disabled={anchorState.loading}>
                {anchorState.loading ? "Checking…" : "Check on-chain state"}
              </button>
            </div>
          )}
          {sendError !== null && <div className="errorbox" role="alert">{sendError}</div>}
          {txHash !== null && (
            <div className="notice small">
              <strong>Anchor transaction submitted by your wallet:</strong> <Hash value={txHash} prefix={12} suffix={8} label="anchor tx hash" />
              <div className="mt-8">
                <button type="button" className="btn btn-sm" onClick={checkState}>Check on-chain state</button>
              </div>
            </div>
          )}
          {anchorState.error !== null && <div className="errorbox small">{anchorState.error}</div>}
          {anchorState.state !== null && (
            <div className="notice small">
              On-chain <span className="mono">isAnchored</span> at block {anchorState.state.checkedAtBlock}:{" "}
              {anchorState.state.present ? <Badge tone="success">ANCHORED</Badge> : <Badge tone="warning">not anchored yet</Badge>}
            </div>
          )}
          {!wallet.available && (
            <button type="button" className="btn" onClick={checkState} disabled={anchorState.loading}>
              Check if this hash is already anchored on-chain
            </button>
          )}
        </div>
      )}
    </Dialog>
  );
}

export function CapsulesPage({ initialTx }: { initialTx?: string }): ReactNode {
  const list = useAsync(() => api.capsules(), []);
  const [txInput, setTxInput] = useState(initialTx ?? "");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState("console");
  const [recorded, setRecorded] = useState(false);
  const [preview, setPreview] = useState<CapsulePreviewResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [created, setCreated] = useState<CapsuleCreateResponse | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ document: CapsuleDocumentView; verification: CapsuleVerification } | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [replay, setReplay] = useState<CapsuleReplayResponse | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);
  const [replaying, setReplaying] = useState(false);
  const [anchorOpen, setAnchorOpen] = useState(false);

  const [uploadName, setUploadName] = useState<string | null>(null);
  const [uploadVerification, setUploadVerification] = useState<CapsuleVerification | null>(null);
  const [uploadDocument, setUploadDocument] = useState<CapsuleDocumentView | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const txHash = normalizeHashInput(txInput);
  const tagList = tags.split(",").map((t) => t.trim()).filter((t) => t.length > 0);

  const runPreview = async (): Promise<void> => {
    if (txHash === null) {
      setValidationError("Enter a transaction hash: 0x followed by 64 hex characters.");
      return;
    }
    setValidationError(null);
    setPreviewError(null);
    setPreviewing(true);
    setPreview(null);
    try {
      const result = await api.capsulePreview({
        txHash,
        ...(title.trim() === "" ? {} : { title: title.trim() }),
        ...(description.trim() === "" ? {} : { description: description.trim() }),
        tags: tagList,
        recorded
      });
      setPreview(result);
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : "Preview failed.");
    } finally {
      setPreviewing(false);
    }
  };

  const runCreate = async (): Promise<void> => {
    if (txHash === null) {
      setValidationError("Enter a transaction hash: 0x followed by 64 hex characters.");
      return;
    }
    setValidationError(null);
    setCreateError(null);
    setCreating(true);
    setCreated(null);
    try {
      const result = await api.capsuleCreate({
        txHash,
        ...(title.trim() === "" ? {} : { title: title.trim() }),
        ...(description.trim() === "" ? {} : { description: description.trim() }),
        tags: tagList,
        recorded
      });
      setCreated(result);
      list.reload();
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "Capsule creation failed.");
    } finally {
      setCreating(false);
    }
  };

  const openCapsule = async (contentHash: string): Promise<void> => {
    setSelected(contentHash);
    setDetail(null);
    setDetailError(null);
    setReplay(null);
    setReplayError(null);
    setDetailLoading(true);
    try {
      const result = await api.capsule(contentHash);
      setDetail(result);
    } catch (error) {
      setDetailError(error instanceof Error ? error.message : "Could not load capsule.");
    } finally {
      setDetailLoading(false);
    }
  };

  const runReplay = async (contentHash: string): Promise<void> => {
    setReplayError(null);
    setReplay(null);
    setReplaying(true);
    try {
      setReplay(await api.capsuleReplay(contentHash));
    } catch (error) {
      setReplayError(error instanceof Error ? error.message : "Capsule replay failed.");
    } finally {
      setReplaying(false);
    }
  };

  const onFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    if (file === undefined) return;
    setUploadName(file.name);
    setUploadVerification(null);
    setUploadDocument(null);
    setUploadError(null);
    if (file.size > 20 * 1024 * 1024) {
      setUploadError("Capsule file exceeds the 20 MB limit.");
      return;
    }
    setUploading(true);
    try {
      const b64 = await fileToBase64(file);
      const result = await api.capsuleVerify(b64);
      setUploadVerification(result.verification);
      setUploadDocument(result.document);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Verification failed.");
    } finally {
      setUploading(false);
      if (fileRef.current !== null) fileRef.current.value = "";
    }
  };

  return (
    <AppShell path="/capsules" title="ReplayCapsules">
      <div className="page-header">
        <div>
          <h1>ReplayCapsules</h1>
          <p className="lede">
            A capsule is one deterministic gzip canonical JSON document (<span className="mono">*.rcap.json.gz</span>): the transaction, its prestate
            and tier-labelled evidence, hashed with SHA-256 and signed with the Ed25519 attestation key. Import verifies size, ratio, schema, hash
            and signatures before anything runs.
          </p>
        </div>
        <div className="row">
          <TierBadge tier="C" />
          <Badge>format chainreplay.capsule/v1</Badge>
        </div>
      </div>

      <div className="grid-2">
        <section className="card card-elevated" aria-labelledby="create-title">
          <div className="card-head">
            <h2 id="create-title" className="card-title">
              <Icon name="box" /> Create from a transaction
            </h2>
            <RecordedBadge recorded={recorded} />
          </div>
          <form
            className="stack-sm"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              void runPreview();
            }}
            noValidate
          >
            <div className="field">
              <label className="label" htmlFor="cap-tx">Transaction hash</label>
              <input id="cap-tx" className="input" placeholder="0x… transaction hash" value={txInput} onChange={(e) => setTxInput(e.target.value)} spellCheck={false} autoComplete="off" aria-invalid={validationError !== null} />
            </div>
            <div className="form-grid">
              <div className="field">
                <label className="label" htmlFor="cap-title">Title (optional)</label>
                <input id="cap-title" className="input" style={{ fontFamily: "var(--font-sans)" }} placeholder="e.g. Vault withdraw revert" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
              </div>
              <div className="field">
                <label className="label" htmlFor="cap-tags">Tags (comma separated)</label>
                <input id="cap-tags" className="input" style={{ fontFamily: "var(--font-sans)" }} value={tags} onChange={(e) => setTags(e.target.value)} />
              </div>
            </div>
            <div className="field">
              <label className="label" htmlFor="cap-desc">Description (optional)</label>
              <textarea id="cap-desc" className="textarea" placeholder="What should a reader know about this capsule? (scanned for secrets before export)" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={20000} />
            </div>
            <label className="row small text-2" style={{ cursor: "pointer", gap: 6 }}>
              <input type="checkbox" checked={recorded} onChange={(e) => setRecorded(e.target.checked)} />
              Use recorded fixtures only (no network; capsule evidence labelled RECORDED)
            </label>
            {validationError !== null && <p className="hint error" role="alert">{validationError}</p>}
            <div className="row">
              <button type="submit" className="btn" disabled={previewing || creating}>
                <Icon name="search" size={14} /> {previewing ? "Scanning…" : "Preview redactions"}
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void runCreate()} disabled={creating || previewing || (preview !== null && preview.blocked)}>
                <Icon name="box" size={14} /> {creating ? "Creating…" : "Create capsule"}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  const h = "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f";
                  setTxInput(h);
                  setRecorded(true);
                }}
              >
                Use recorded known-good tx
              </button>
            </div>
            <p className="hint">
              The redaction pipeline scans notes and attached sources for 64-hex private-key-like strings, BIP-39 mnemonics, common API keys and
              emails. High-confidence secrets block export and are recorded in <span className="mono">redactions[]</span>, never exported.
            </p>
          </form>

          {previewError !== null && <div className="mt-12"><ErrorBox title="Preview failed" message={previewError} /></div>}
          {preview !== null && (
            <div className="mt-12">
              {preview.blocked ? (
                <div className="errorbox" role="alert">
                  <strong>Export blocked — high-confidence secrets detected</strong>
                  <div className="mt-8">
                    {preview.findings.map((finding, index) => (
                      <div key={index} className="small mono">{finding.path} · {finding.reason}</div>
                    ))}
                  </div>
                  <div className="small mt-8">Remove the secret from the notes (or attach sources explicitly) and preview again.</div>
                </div>
              ) : (
                <div className="notice small">
                  <Badge tone="success">Ready to share</Badge>{" "}
                  {preview.redactions.length === 0 ? "No secrets detected in scanned fields." : `${preview.redactions.length} field(s) below the block threshold were sanitised and recorded.`}
                  {preview.redactions.length > 0 && (
                    <div className="mt-8">
                      {preview.redactions.map((r, i) => (
                        <div key={i} className="small mono">{r.path} · {r.reason}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          {createError !== null && <div className="mt-12"><ErrorBox title="Capsule creation failed" message={createError} /></div>}
          {created !== null && (
            <div className="notice mt-12">
              <div className="row">
                <Badge tone="success">Created</Badge>
                <Badge tone={created.signed ? "accent" : "warning"}>{created.signed ? "signed · Ed25519" : "unsigned (no attestation key on server)"}</Badge>
                <span className="small muted">{created.bytes} bytes</span>
              </div>
              <div className="mt-8 small">
                contentHash <Hash value={created.contentHash} prefix={14} suffix={8} label="content hash" />
              </div>
              <div className="row mt-8">
                <a className="btn btn-sm btn-primary" href={created.downloadPath}>
                  <Icon name="download" size={14} /> Download .rcap.json.gz
                </a>
                <button type="button" className="btn btn-sm" onClick={() => void openCapsule(created.contentHash)}>
                  Open
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setAnchorOpen(true)}>
                  <Icon name="wallet" size={14} /> Anchor on chain 400
                </button>
              </div>
            </div>
          )}
        </section>

        <section className="card" aria-labelledby="verify-title">
          <div className="card-head">
            <h2 id="verify-title" className="card-title">
              <Icon name="shield" /> Import &amp; verify
            </h2>
          </div>
          <div className="stack-sm">
            <label className="label" htmlFor="cap-file">Choose a *.rcap.json.gz file</label>
            <input
              id="cap-file"
              ref={fileRef}
              type="file"
              accept=".gz,application/gzip"
              onChange={(e) => void onFile(e)}
              className="input"
              style={{ fontFamily: "var(--font-sans)", paddingTop: 8 }}
            />
            <div className="small muted">The file stays in your browser until uploaded to the local API for verification (20 MB max, 100 MB expanded, 1:20 ratio cap). No archive extraction.</div>
            {uploading && <Loading label="Verifying capsule…" />}
            {uploadError !== null && <ErrorBox title="Verification failed" message={uploadError} />}
            {uploadName !== null && uploadVerification !== null && (
              <div className="stack-sm mt-8">
                <div className="small text-2">File: <span className="mono">{uploadName}</span></div>
                <VerificationView verification={uploadVerification} />
                {uploadDocument !== null && (
                  <details>
                    <summary style={{ cursor: "pointer", fontWeight: 600 }}>Capsule document</summary>
                    <div className="mt-8">
                      <DocumentView document={uploadDocument} />
                    </div>
                  </details>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      <section className="card" aria-labelledby="stored-title">
        <div className="card-head">
          <h2 id="stored-title" className="card-title">
            <Icon name="box" /> Stored capsules <span className="small muted">data/capsules</span>
          </h2>
          <button type="button" className="btn btn-sm" onClick={list.reload}>Refresh</button>
        </div>
        {list.loading ? (
          <Loading />
        ) : list.error !== null ? (
          <ErrorBox message={list.error} onRetry={list.reload} />
        ) : (list.data?.capsules.length ?? 0) === 0 ? (
          <EmptyState title="No capsules stored yet">
            Create one above (recorded fixtures work offline) or run <span className="mono">chainreplay capsule create</span> from the CLI. Capsules are
            stored content-addressed at <span className="mono">data/capsules/&lt;sha256&gt;.rcap.json.gz</span>.
          </EmptyState>
        ) : (
          <div className="stack-sm">
            {(list.data?.capsules ?? []).slice().reverse().map((capsule) => (
              <CapsuleRow key={capsule.contentHash} capsule={capsule} onOpen={() => void openCapsule(capsule.contentHash)} selected={selected === capsule.contentHash} />
            ))}
          </div>
        )}
      </section>

      {selected !== null && (
        <section className="card card-elevated" aria-label="Capsule detail">
          <div className="card-head">
            <div className="card-title">
              <Icon name="box" /> Capsule detail
              <Hash value={selected} prefix={14} suffix={8} label="capsule content hash" />
            </div>
            <div className="row">
              <button type="button" className="btn btn-sm btn-primary" onClick={() => void runReplay(selected)} disabled={replaying}>
                <Icon name="replay" size={14} /> {replaying ? "Replaying offline…" : "Replay offline (tier C)"}
              </button>
              <a className="btn btn-sm" href={`/v1/capsules/${selected.slice(7)}/download`}>
                <Icon name="download" size={14} /> Download
              </a>
              <button type="button" className="btn btn-sm" onClick={() => setAnchorOpen(true)}>
                <Icon name="wallet" size={14} /> Anchor
              </button>
            </div>
          </div>
          {detailLoading ? (
            <Loading label="Loading capsule…" />
          ) : detailError !== null ? (
            <ErrorBox message={detailError} onRetry={() => void openCapsule(selected)} />
          ) : detail !== null ? (
            <div className="stack">
              <div className="card">
                <div className="card-head"><div className="card-title">Verification</div></div>
                <VerificationView verification={detail.verification} />
              </div>
              <div className="grid-2">
                <div className="card">
                  <div className="card-head"><div className="card-title">Document</div></div>
                  <DocumentView document={detail.document} />
                </div>
                <div className="card">
                  <div className="card-head"><div className="card-title">Capsule JSON (canonical)</div></div>
                  <CodeBlock title="capsule document" code={jsonPretty(detail.document)} maxHeight={320} />
                </div>
              </div>
            </div>
          ) : null}
          {replayError !== null && <div className="mt-12"><ErrorBox title="Capsule replay failed" message={replayError} /></div>}
          {replay !== null && (
            <div className="mt-16">
              <CapsuleReplayPanel response={replay} />
            </div>
          )}
        </section>
      )}

      {anchorOpen && created !== null && (
        <AnchorDialog open={anchorOpen} onClose={() => setAnchorOpen(false)} contentHash={created.contentHash} />
      )}
      {anchorOpen && created === null && selected !== null && (
        <AnchorDialog open={anchorOpen} onClose={() => setAnchorOpen(false)} contentHash={selected} />
      )}
      <div className="row small muted">
        <span>Prefer the terminal?</span>
        <span className="mono">pnpm chainreplay capsule create --tx &lt;hash&gt; --recorded --out out.rcap.json.gz</span>
      </div>
    </AppShell>
  );
}

function CapsuleRow({ capsule, onOpen, selected }: { capsule: CapsuleSummary; onOpen: () => void; selected: boolean }): ReactNode {
  return (
    <div className={`case-row${selected ? " pass" : ""}`} style={{ cursor: "pointer" }} onClick={onOpen}>
      <div className="row-between">
        <div className="row">
          <Badge tone="accent">{capsule.title}</Badge>
          {capsule.tags.map((tag) => (
            <Badge key={tag}>{tag}</Badge>
          ))}
        </div>
        <span className="small muted">{capsule.bytes} bytes</span>
      </div>
      <div className="row small">
        <span className="muted">content</span>
        <Hash value={capsule.contentHash} prefix={14} suffix={8} label="content hash" />
      </div>
      <div className="row small">
        <span className="muted">tx</span>
        <Hash value={capsule.txHash} prefix={10} suffix={8} label="tx hash" />
      </div>
    </div>
  );
}
