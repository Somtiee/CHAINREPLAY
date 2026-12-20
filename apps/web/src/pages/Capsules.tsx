/** ReplayCapsules: library, integrity checks, offline replay, create (with redaction preview), import & verify, anchor from wallet. */

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { api, normalizeHashInput, type CapsuleCreateResponse, type CapsuleDocumentView, type CapsulePreviewResponse, type CapsuleReplayResponse, type CapsuleSummary, type CapsuleVerification } from "../api.js";
import { ONCHAIN_RECORDS } from "../facts.js";
import { useAsync } from "../hooks.js";
import { AppShell, PageHeader } from "../shell.js";
import { useAnchorState, useWallet } from "../wallet.js";
import { Badge, CodeBlock, Dialog, EmptyState, ErrorBox, ExplorerLink, Hash, Icon, Loading, Pill, RecordedBadge, StatusBadge, TierBadge, fmtInt, jsonPretty } from "../ui.js";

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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${fmtInt(bytes)} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

/** Plain-language explanation of verification and import failures. */
function explainError(code: string): string {
  if (code === "content-hash-mismatch" || code.includes("HASH_MISMATCH") || /hash does not match/i.test(code)) {
    return "The contents were changed after the capsule was created: the recomputed SHA-256 does not match the hash declared inside the file.";
  }
  if (code.startsWith("ed25519-signature-invalid") || code.startsWith("eip191-signature-invalid") || code.includes("SIGNATURE_INVALID")) {
    return "A signature does not verify against the capsule's content hash, so it was not produced by the stated key for this content.";
  }
  if (code.includes("SIZE_LIMIT") || /limit|too large|ratio/i.test(code)) {
    return "The file is too large or decompresses to far more data than a capsule should (decompression-bomb guard). It was not processed.";
  }
  if (code.includes("INVALID_CONTAINER") || /gzip|container/i.test(code)) {
    return "This is not a single gzip-compressed JSON document (.rcap.json.gz).";
  }
  if (code.includes("INVALID_SCHEMA") || /schema/i.test(code)) {
    return "The JSON does not follow the chainreplay.capsule/v1 schema.";
  }
  return code;
}

function IntegrityChecks({ verification, anchorPresent, anchorBlock }: { verification: CapsuleVerification; anchorPresent: boolean | null; anchorBlock: number | null }): ReactNode {
  const sig = verification.signatures;
  const sigValid = sig.length > 0 && sig.every((s) => s.valid);
  const items: { ok: boolean | null; title: string; detail: ReactNode }[] = [
    {
      ok: verification.hashValid,
      title: verification.hashValid ? "Content hash verified" : "Content hash mismatch",
      detail: verification.hashValid ? "Recomputed SHA-256 over the canonical JSON equals the declared hash." : explainError("content-hash-mismatch")
    },
    {
      ok: sig.length === 0 ? null : sigValid,
      title: sig.length === 0 ? "Unsigned" : sigValid ? `Signature valid · ${sig.map((s) => s.alg).join(", ")}` : "Signature invalid",
      detail:
        sig.length === 0
          ? "No signature is attached. The hash still proves integrity, not origin."
          : sig.map((s) => `${s.alg} key ${s.keyId ?? s.signer ?? "?"}${s.trusted ? " (this install)" : ""}`).join(" · ")
    },
    {
      ok: anchorPresent,
      title: anchorPresent === null ? "Anchor not checked" : anchorPresent ? "Anchored on ME testnet" : "Not anchored on ME",
      detail:
        anchorPresent === null
          ? "Open a stored capsule to read CapsuleRegistry.isAnchored live."
          : anchorPresent
            ? `CapsuleRegistry.isAnchored = true (read at block ${fmtInt(anchorBlock)}).`
            : "CapsuleRegistry has no anchor for this content hash. Anchor it from your own wallet if you want a public timestamp."
    }
  ];
  return (
    <div className="stack-sm">
      {items.map((item) => (
        <div key={item.title} className={`case-row ${item.ok === true ? "pass" : item.ok === false ? (item.title.startsWith("Not anchored") ? "" : "fail") : ""}`}>
          <div className="row">
            <Icon name={item.ok === true ? "check-circle" : item.ok === false ? (item.title.startsWith("Not anchored") ? "info" : "x-circle") : "info"} size={16} />
            <strong className="small">{item.title}</strong>
          </div>
          <span className="small text-2">{item.detail}</span>
        </div>
      ))}
      {verification.errors.length > 0 && (
        <div className="errorbox" role="alert">
          <strong>This capsule failed verification and will not be replayed</strong>
          {verification.errors.map((e) => (
            <span key={e}>{explainError(e)}</span>
          ))}
        </div>
      )}
    </div>
  );
}

function DocumentView({ document }: { document: CapsuleDocumentView }): ReactNode {
  return (
    <dl className="kv">
      <div>
        <dt>Transaction</dt>
        <dd>
          <Hash value={document.subject.ethTxHash} prefix={10} suffix={6} label="subject tx hash" explorer="tx" />
        </dd>
      </div>
      <div>
        <dt>Block</dt>
        <dd>
          <ExplorerLink kind="block" id={document.subject.blockNumber}>
            #{fmtInt(document.subject.blockNumber)}
          </ExplorerLink>
          <span className="small muted">index {document.subject.txIndex}</span>
        </dd>
      </div>
      <div>
        <dt>Prestate</dt>
        <dd className="small">
          {Object.keys(document.state.prestate).length} accounts · <span className="mono">{document.state.source}</span>
        </dd>
      </div>
      <div>
        <dt>Evidence</dt>
        <dd>
          {document.evidence.map((item, index) => (
            <TierBadge key={index} tier={item.tier as "A" | "B" | "C" | "D"} label={`${item.tier} · ${item.kind}`} />
          ))}
        </dd>
      </div>
      <div>
        <dt>Tags</dt>
        <dd>{document.notes.tags.length === 0 ? <span className="muted">—</span> : document.notes.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</dd>
      </div>
      <div>
        <dt>Redactions</dt>
        <dd className="small">{document.redactions.length === 0 ? "none" : document.redactions.map((r) => `${r.path} (${r.reason})`).join(", ")}</dd>
      </div>
      <div>
        <dt>Format</dt>
        <dd className="mono small">{document.format}</dd>
      </div>
    </dl>
  );
}

function CapsuleReplayPanel({ response }: { response: CapsuleReplayResponse }): ReactNode {
  const result = response.result;
  const tone = result.comparison === "MATCH" ? "pass" : result.comparison === "DIVERGENT" ? "warn" : "fail";
  return (
    <div className="stack">
      <section className={`verdict-banner ${tone}`} aria-live="polite">
        <div className="stack-sm" style={{ flex: "1 1 260px" }}>
          <span className="label-mono">Offline replay · no network</span>
          <span className="verdict-label">{result.comparison}</span>
        </div>
        <div className="row">
          <TierBadge tier="C" label="Tier C · offline Anvil" />
          <Badge tone="accent">state {result.stateSource}</Badge>
          <span className="xsmall muted">{fmtInt(result.elapsedMs)} ms</span>
        </div>
      </section>
      <div className="grid-2">
        <section className="card">
          <div className="card-head">
            <h4 className="card-title">
              <Icon name="cpu" /> Local execution
            </h4>
          </div>
          {result.localReceipt === null ? (
            <EmptyState title="No local receipt" />
          ) : (
            <dl className="kv compact">
              <div>
                <dt>Status</dt>
                <dd>
                  <StatusBadge status={result.localReceipt.status} />
                </dd>
              </div>
              <div>
                <dt>gasUsed</dt>
                <dd className="num">{fmtInt(result.localReceipt.gasUsed)}</dd>
              </div>
              <div>
                <dt>Logs</dt>
                <dd>{result.localReceipt.logs.length}</dd>
              </div>
              <div>
                <dt>Prestate</dt>
                <dd>
                  {result.prestate.accounts} accounts · {result.prestate.slots} slots
                </dd>
              </div>
              <div>
                <dt>Nonce</dt>
                <dd>{result.nonceAdjusted ? <Badge tone="warning">sender nonce adjusted (recorded)</Badge> : "unchanged"}</dd>
              </div>
            </dl>
          )}
        </section>
        <section className="card">
          <div className="card-head">
            <h4 className="card-title">
              <Icon name="info" /> Differences
            </h4>
          </div>
          {result.reasons.length === 0 ? (
            <EmptyState title="None">Status, gasUsed, log count and return data match the receipt recorded in the capsule.</EmptyState>
          ) : (
            <div className="stack-sm">
              {result.reasons.map((reason, index) => (
                <div key={index} className="case-row warn">
                  <span className="mono xsmall text-2">{reason.code}</span>
                  <span className="small text-2">{reason.message}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function AnchorDialog({ open, onClose, contentHash }: { open: boolean; onClose: () => void; contentHash: string }): ReactNode {
  const wallet = useWallet();
  const anchorState = useAnchorState();
  const [prepared, setPrepared] = useState<Awaited<ReturnType<typeof api.anchorPrepareCapsule>> | null>(null);
  const [prepError, setPrepError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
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
      setTxHash(await wallet.sendAnchor(prepared, prepared.chainConfig));
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "Wallet transaction failed.");
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Anchor this capsule on ME testnet">
      {prepError !== null ? (
        <ErrorBox title="Could not prepare the anchor" message={prepError} />
      ) : prepared === null ? (
        <Loading label="Preparing CapsuleRegistry.anchor calldata…" />
      ) : (
        <div className="wallet-panel">
          <div className="notice info small">
            Only the content hash goes on-chain. <strong>Your wallet signs and sends</strong>; CHAINREPLAY never does. Check the contract and calldata
            in your wallet before approving. The first anchor of a hash records its sender as author.
          </div>
          <dl className="kv compact">
            <div>
              <dt>Network</dt>
              <dd>ME testnet · chain {prepared.chainId}</dd>
            </div>
            <div>
              <dt>Contract</dt>
              <dd>
                <Hash value={prepared.contract} prefix={10} suffix={6} label="CapsuleRegistry address" explorer="address" />
              </dd>
            </div>
            <div>
              <dt>Function</dt>
              <dd className="mono small break">{prepared.function}</dd>
            </div>
            <div>
              <dt>Content hash</dt>
              <dd>
                <Hash value={bytes32} prefix={12} suffix={6} label="content hash" />
              </dd>
            </div>
            <div>
              <dt>Value</dt>
              <dd>0 MEC</dd>
            </div>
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
          {!wallet.available && <p className="small muted">Install an EIP-1193 wallet such as Rabby, add ME testnet (chain 400), then reopen this dialog. Nothing was sent.</p>}
          <div className="row">
            {wallet.available && wallet.address !== null && (
              <button type="button" className="btn btn-primary" onClick={() => void send()} disabled={sending || wallet.chainId !== "0x190"}>
                <Icon name="wallet" size={15} /> {sending ? "Waiting for wallet…" : "Review and send in wallet"}
              </button>
            )}
            <button type="button" className="btn" onClick={checkState} disabled={anchorState.loading}>
              {anchorState.loading ? "Checking…" : "Check on-chain state"}
            </button>
          </div>
          {sendError !== null && (
            <div className="errorbox" role="alert">
              {sendError}
            </div>
          )}
          {txHash !== null && (
            <div className="okbox small">
              <strong>Submitted by your wallet:</strong> <Hash value={txHash} prefix={10} suffix={6} label="anchor transaction" explorer="tx" />
            </div>
          )}
          {anchorState.error !== null && <div className="errorbox small">{anchorState.error}</div>}
          {anchorState.state !== null && (
            <div className={anchorState.state.present ? "okbox small" : "notice small"} role="status">
              <span className="mono">isAnchored</span> at block {fmtInt(anchorState.state.checkedAtBlock)}:{" "}
              {anchorState.state.present ? <Badge tone="success">ANCHORED</Badge> : <Badge tone="warning">not anchored</Badge>}
            </div>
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
  const [tags, setTags] = useState("");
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
  const [anchor, setAnchor] = useState<{ present: boolean; block: number } | null>(null);
  const [replay, setReplay] = useState<CapsuleReplayResponse | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);
  const [replaying, setReplaying] = useState(false);
  const [anchorTarget, setAnchorTarget] = useState<string | null>(null);

  const [uploadName, setUploadName] = useState<string | null>(null);
  const [uploadVerification, setUploadVerification] = useState<CapsuleVerification | null>(null);
  const [uploadDocument, setUploadDocument] = useState<CapsuleDocumentView | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const detailRef = useRef<HTMLElement | null>(null);

  const txHash = normalizeHashInput(txInput);
  const tagList = tags
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  const capsules = list.data?.capsules ?? [];

  const input = (): { txHash: string; title?: string; description?: string; tags: string[]; recorded: boolean } | null => {
    if (txHash === null) {
      setValidationError("Enter a transaction hash: 0x followed by 64 hexadecimal characters.");
      return null;
    }
    setValidationError(null);
    return {
      txHash,
      ...(title.trim() === "" ? {} : { title: title.trim() }),
      ...(description.trim() === "" ? {} : { description: description.trim() }),
      tags: tagList,
      recorded
    };
  };

  const runPreview = async (): Promise<void> => {
    const body = input();
    if (body === null) return;
    setPreviewError(null);
    setPreviewing(true);
    setPreview(null);
    try {
      setPreview(await api.capsulePreview(body));
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : "Preview failed.");
    } finally {
      setPreviewing(false);
    }
  };

  const runCreate = async (): Promise<void> => {
    const body = input();
    if (body === null) return;
    setCreateError(null);
    setCreating(true);
    setCreated(null);
    try {
      const result = await api.capsuleCreate(body);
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
    setAnchor(null);
    setDetailLoading(true);
    window.setTimeout(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    try {
      setDetail(await api.capsule(contentHash));
    } catch (error) {
      setDetailError(error instanceof Error ? error.message : "Could not load capsule.");
    } finally {
      setDetailLoading(false);
    }
    try {
      const state = await api.anchorState("capsule", `0x${contentHash.slice(7)}`);
      setAnchor({ present: state.present, block: state.checkedAtBlock });
    } catch {
      setAnchor(null);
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
      setUploadError(explainError("SIZE_LIMIT"));
      return;
    }
    setUploading(true);
    try {
      const result = await api.capsuleVerify(await fileToBase64(file));
      setUploadVerification(result.verification);
      setUploadDocument(result.document);
    } catch (error) {
      setUploadError(explainError(error instanceof Error ? error.message : "Verification failed."));
    } finally {
      setUploading(false);
      if (fileRef.current !== null) fileRef.current.value = "";
    }
  };

  const selectedSummary = capsules.find((c) => c.contentHash === selected) ?? null;
  const knownAnchor = selected === ONCHAIN_RECORDS.anchor.contentHash ? ONCHAIN_RECORDS.anchor : null;

  return (
    <AppShell path="/capsules" title="ReplayCapsules">
      <PageHeader
        eyebrow="ReplayCapsules · chainreplay.capsule/v1"
        title="ReplayCapsules"
        lede="A capsule is one hashed, signed file holding a transaction, its prestate and its evidence. Anyone can verify it and replay it offline."
        actions={
          <>
            <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
              <Icon name="upload" size={14} /> Import &amp; verify
            </button>
            <a href="#create" className="btn btn-primary">
              <Icon name="box" size={14} /> New capsule
            </a>
          </>
        }
      />

      <section className="card card-flush" aria-labelledby="library-title">
        <div className="card-head">
          <h2 id="library-title" className="card-title">
            <Icon name="layers" /> Library
          </h2>
          <div className="row">
            <span className="card-sub">{capsules.length} stored locally</span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={list.reload} aria-label="Refresh library">
              <Icon name="replay" size={14} />
            </button>
          </div>
        </div>
        {list.loading ? (
          <div className="card-body">
            <Loading />
          </div>
        ) : list.error !== null ? (
          <div className="card-body">
            <ErrorBox message={list.error} onRetry={list.reload} />
          </div>
        ) : capsules.length === 0 ? (
          <div className="card-body">
            <EmptyState title="No capsules yet" icon="box">
              Create one from a transaction below, or import a <span className="mono">.rcap.json.gz</span> file to verify it.
            </EmptyState>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data stackable">
              <thead>
                <tr>
                  <th>Capsule</th>
                  <th>Content hash</th>
                  <th>Transaction</th>
                  <th className="r">Size</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {capsules
                  .slice()
                  .reverse()
                  .map((capsule: CapsuleSummary) => (
                    <tr key={capsule.contentHash} data-selected={selected === capsule.contentHash ? "true" : undefined}>
                      <td className="wrap" data-label="Capsule">
                        <div className="stack-sm" style={{ gap: 4 }}>
                          <strong className="small">{capsule.title}</strong>
                          {capsule.tags.length > 0 && (
                            <span className="row" style={{ gap: 4 }}>
                              {capsule.tags.map((tag) => (
                                <Badge key={tag}>{tag}</Badge>
                              ))}
                            </span>
                          )}
                        </div>
                      </td>
                      <td data-label="Content hash">
                        <Hash value={capsule.contentHash} prefix={13} suffix={4} label="content hash" />
                      </td>
                      <td data-label="Transaction">
                        <Hash value={capsule.txHash} prefix={8} suffix={4} label="transaction hash" explorer="tx" />
                      </td>
                      <td data-label="Size" className="r num small">
                        {formatBytes(capsule.bytes)}
                      </td>
                      <td data-label="">
                        <button type="button" className="btn btn-sm" onClick={() => void openCapsule(capsule.contentHash)} aria-label={`Open capsule ${capsule.title}`}>
                          Open
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selected !== null && (
        <section ref={detailRef} className="card card-elevated" aria-labelledby="detail-title" style={{ scrollMarginTop: 72 }}>
          <div className="card-head">
            <div className="stack-sm" style={{ gap: 4 }}>
              <h2 id="detail-title" className="card-title">
                <Icon name="box" /> {selectedSummary?.title ?? detail?.document.notes.title ?? "Capsule"}
              </h2>
              <Hash value={selected} prefix={18} suffix={6} label="capsule content hash" />
            </div>
            <div className="row">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void runReplay(selected)} disabled={replaying || detail?.verification.valid === false}>
                <Icon name="play" size={12} /> {replaying ? "Replaying offline…" : "Replay offline"}
              </button>
              <a className="btn btn-sm" href={`/v1/capsules/${selected.slice(7)}/download`} download>
                <Icon name="download" size={14} /> Download
              </a>
              {anchor?.present !== true && (
                <button type="button" className="btn btn-sm" onClick={() => setAnchorTarget(selected)}>
                  <Icon name="anchor" size={14} /> Anchor
                </button>
              )}
              <button type="button" className="btn btn-sm btn-ghost btn-icon" onClick={() => setSelected(null)} aria-label="Close capsule detail">
                <Icon name="close" size={14} />
              </button>
            </div>
          </div>
          {detailLoading ? (
            <Loading label="Loading and verifying capsule…" />
          ) : detailError !== null ? (
            <ErrorBox message={explainError(detailError)} onRetry={() => void openCapsule(selected)} />
          ) : detail !== null ? (
            <div className="stack">
              {anchor?.present === true && (
                <div className="okbox small row">
                  <Pill tone="success" icon="check-circle">
                    Anchored on ME
                  </Pill>
                  <span>
                    CapsuleRegistry.isAnchored is true at block {fmtInt(anchor.block)}.
                    {knownAnchor !== null && (
                      <>
                        {" "}
                        Anchor tx{" "}
                        <ExplorerLink kind="tx" id={knownAnchor.tx}>
                          {knownAnchor.tx.slice(0, 10)}…
                        </ExplorerLink>{" "}
                        in block {fmtInt(knownAnchor.block)}.
                      </>
                    )}
                  </span>
                </div>
              )}
              <div className="grid-2">
                <section className="card">
                  <div className="card-head">
                    <h3 className="card-title">
                      <Icon name="shield" /> Integrity
                    </h3>
                    <Badge tone={detail.verification.valid ? "success" : "danger"}>{detail.verification.valid ? "VALID" : "INVALID"}</Badge>
                  </div>
                  <IntegrityChecks verification={detail.verification} anchorPresent={anchor?.present ?? null} anchorBlock={anchor?.block ?? null} />
                </section>
                <section className="card">
                  <div className="card-head">
                    <h3 className="card-title">
                      <Icon name="file" /> Contents
                    </h3>
                  </div>
                  <DocumentView document={detail.document} />
                </section>
              </div>
              <details className="card">
                <summary className="card-title" style={{ cursor: "pointer" }}>
                  <Icon name="code" /> Capsule JSON
                </summary>
                <div className="mt-12">
                  <CodeBlock title="capsule document" code={jsonPretty(detail.document)} maxHeight={360} />
                </div>
              </details>
            </div>
          ) : null}
          {replayError !== null && (
            <div className="mt-12">
              <ErrorBox title="Offline replay failed" message={replayError} />
            </div>
          )}
          {replay !== null && (
            <div className="mt-16">
              <CapsuleReplayPanel response={replay} />
            </div>
          )}
        </section>
      )}

      <div className="grid-2">
        <section id="create" className="card" aria-labelledby="create-title" style={{ scrollMarginTop: 72 }}>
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
              <label className="label" htmlFor="cap-tx">
                Transaction hash
              </label>
              <input id="cap-tx" className="input" placeholder="0x…" value={txInput} onChange={(e) => setTxInput(e.target.value)} spellCheck={false} autoComplete="off" aria-invalid={validationError !== null} aria-describedby={validationError !== null ? "cap-tx-error" : undefined} />
            </div>
            <div className="form-grid">
              <div className="field">
                <label className="label" htmlFor="cap-title">
                  Title
                </label>
                <input id="cap-title" className="input sans" placeholder="e.g. Vault withdraw revert" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
              </div>
              <div className="field">
                <label className="label" htmlFor="cap-tags">
                  Tags <span className="muted">(comma separated)</span>
                </label>
                <input id="cap-tags" className="input sans" placeholder="vault, revert" value={tags} onChange={(e) => setTags(e.target.value)} />
              </div>
            </div>
            <div className="field">
              <label className="label" htmlFor="cap-desc">
                Notes
              </label>
              <textarea id="cap-desc" className="textarea" placeholder="What should a reader know? Notes are scanned for secrets before export." value={description} onChange={(e) => setDescription(e.target.value)} maxLength={20000} />
            </div>
            <label className="check">
              <input type="checkbox" checked={recorded} onChange={(e) => setRecorded(e.target.checked)} />
              Recorded fixtures only (no network)
            </label>
            {validationError !== null && (
              <p id="cap-tx-error" className="hint error" role="alert">
                {validationError}
              </p>
            )}
            <div className="row">
              <button type="submit" className="btn" disabled={previewing || creating}>
                <Icon name="search" size={14} /> {previewing ? "Scanning…" : "Scan for secrets"}
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void runCreate()} disabled={creating || previewing || (preview !== null && preview.blocked)}>
                <Icon name="box" size={14} /> {creating ? "Creating…" : "Create capsule"}
              </button>
            </div>
          </form>

          {previewError !== null && (
            <div className="mt-12">
              <ErrorBox title="Scan failed" message={previewError} />
            </div>
          )}
          {preview !== null && (
            <div className="mt-12">
              {preview.blocked ? (
                <div className="errorbox" role="alert">
                  <strong>Export blocked: secrets detected</strong>
                  {preview.findings.map((finding, index) => (
                    <span key={index} className="small mono">
                      {finding.path} · {finding.reason}
                    </span>
                  ))}
                  <span className="small">Remove the secret from the notes and scan again.</span>
                </div>
              ) : (
                <div className="okbox small" role="status">
                  <strong>Ready to share.</strong> {preview.redactions.length === 0 ? "No secrets found in the scanned fields." : `${preview.redactions.length} low-confidence finding(s) were redacted and recorded.`}
                </div>
              )}
            </div>
          )}
          {createError !== null && (
            <div className="mt-12">
              <ErrorBox title="Capsule creation failed" message={createError} />
            </div>
          )}
          {created !== null && (
            <div className="okbox mt-12 stack-sm" role="status">
              <div className="row">
                <Badge tone="success">Created</Badge>
                <Badge tone={created.signed ? "accent" : "warning"}>{created.signed ? "signed · Ed25519" : "unsigned"}</Badge>
                <span className="small muted">{formatBytes(created.bytes)}</span>
              </div>
              <Hash value={created.contentHash} prefix={16} suffix={6} label="content hash" />
              <div className="row">
                <a className="btn btn-sm btn-primary" href={created.downloadPath} download>
                  <Icon name="download" size={14} /> Download
                </a>
                <button type="button" className="btn btn-sm" onClick={() => void openCapsule(created.contentHash)}>
                  Open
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
            <label className="label" htmlFor="cap-file">
              Capsule file (.rcap.json.gz)
            </label>
            <input id="cap-file" ref={fileRef} type="file" accept=".gz,application/gzip" onChange={(e) => void onFile(e)} className="input sans" style={{ paddingTop: 8 }} />
            <p className="hint">Checked for size (20 MB), decompression ratio, schema, content hash and signatures before anything runs. Verification does not store the file.</p>
            {uploading && <Loading label="Verifying capsule…" />}
            {uploadError !== null && <ErrorBox title={uploadName === null ? "Verification failed" : `${uploadName} was rejected`} message={uploadError} />}
            {uploadName !== null && uploadVerification !== null && (
              <div className="stack-sm mt-8">
                <div className="row-between">
                  <span className="mono small break">{uploadName}</span>
                  <Badge tone={uploadVerification.valid ? "success" : "danger"}>{uploadVerification.valid ? "VALID" : "INVALID"}</Badge>
                </div>
                <IntegrityChecks verification={uploadVerification} anchorPresent={null} anchorBlock={null} />
                {uploadDocument !== null && (
                  <details>
                    <summary className="small" style={{ cursor: "pointer", fontWeight: 600 }}>
                      Contents
                    </summary>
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

      {anchorTarget !== null && <AnchorDialog open onClose={() => setAnchorTarget(null)} contentHash={anchorTarget} />}
    </AppShell>
  );
}
