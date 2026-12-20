/**
 * Public landing page. Product story first, then the real tools.
 * Every number shown comes from recorded, verified runs (src/facts.ts, docs/RUN_RECORDS.md); none is an adoption metric.
 */

import { useEffect, useState, type ReactNode } from "react";
import { CHAIN, CONTRACTS, EXAMPLES, ONCHAIN_RECORDS, REPO_URL } from "../facts.js";
import { Link } from "../router.js";
import { Brand, ThemeToggle } from "../shell.js";
import { Bar, CodeBlock, ExplorerLink, Hash, Icon, Pill, TierBadge, explorerUrl, fmtInt, shortHash } from "../ui.js";

// ----------------------------------------------------------- scroll reveal (respects reduced motion via CSS)

function useReveal(): void {
  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(".reveal"));
    if (!("IntersectionObserver" in window)) {
      nodes.forEach((n) => n.classList.add("in"));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("in");
            observer.unobserve(entry.target);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }
    );
    nodes.forEach((n) => observer.observe(n));
    return () => observer.disconnect();
  }, []);
}

function useScrolled(): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = (): void => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return scrolled;
}

// ----------------------------------------------------------- product preview (recorded scenes)

const SCENES = [
  { id: "inspect", label: "Inspect", icon: "search" },
  { id: "replay", label: "Replay Studio", icon: "replay" },
  { id: "capsule", label: "ReplayCapsule", icon: "box" },
  { id: "guard", label: "ReleaseGuard", icon: "shield" }
] as const;
type SceneId = (typeof SCENES)[number]["id"];
const SCENE_MS = 6500;

function SceneInspect(): ReactNode {
  const ex = EXAMPLES.reverted;
  return (
    <div className="scene">
      <div className="row-between">
        <div className="row">
          <Pill tone="danger" icon="x-circle">
            Reverted
          </Pill>
          <span className="mono small text-2">{shortHash(ex.hash, 10, 6)}</span>
        </div>
        <div className="row">
          <TierBadge tier="A" />
          <span className="badge badge-warning">RECORDED</span>
        </div>
      </div>
      <div className="fail-banner">
        <span className="fb-icon">
          <Icon name="alert" size={18} strokeWidth={2.2} />
        </span>
        <span className="fb-title">Execution reverted with a custom error</span>
        <span className="fb-error">ZeroAmount()</span>
        <span className="fb-explain">The vault refuses a deposit or withdrawal of zero. withdraw(amount = 0) reverted before any balance changed.</span>
      </div>
      <div className="metrics">
        <div className="metric">
          <span className="k">Function</span>
          <span className="v mono" style={{ fontSize: "0.9rem" }}>
            withdraw(0)
          </span>
        </div>
        <div className="metric">
          <span className="k">Gas used / limit</span>
          <span className="v">
            {fmtInt(ex.gasUsed)} <span className="muted small">/ {fmtInt(ex.gasLimit)}</span>
          </span>
          <Bar value={ex.gasUsed} max={ex.gasLimit} tone="danger" />
        </div>
        <div className="metric">
          <span className="k">Block</span>
          <span className="v">#{fmtInt(ex.block)}</span>
        </div>
      </div>
    </div>
  );
}

function SceneReplay(): ReactNode {
  return (
    <div className="scene">
      <div className="row-between">
        <div className="row">
          <span className="label-mono">Fork replay · loopback Anvil</span>
        </div>
        <TierBadge tier="C" />
      </div>
      <div className="compare" role="group" aria-label="Recorded comparison of on-chain receipt and local replay">
        <div className="h hk">
          Field
        </div>
        <div className="h">
          On-chain
        </div>
        <div className="h">
          Local replay
        </div>
        <div className="h hr">
          Result
        </div>
        <div className="k">Status</div>
        <div>reverted</div>
        <div>reverted</div>
        <div className="res">
          <span className="badge badge-success">equal</span>
        </div>
        <div className="k">Logs</div>
        <div>0</div>
        <div>0</div>
        <div className="res">
          <span className="badge badge-success">equal</span>
        </div>
        <div className="k last">gasUsed</div>
        <div className="last num">1,000,000</div>
        <div className="last num">21,455</div>
        <div className="res last">
          <span className="badge badge-warning">differs</span>
        </div>
      </div>
      <div className="row-between">
        <div className="row">
          <Pill tone="warning" icon="alert">
            DIVERGENT
          </Pill>
          <span className="small text-2">Ethermint charges failed txs differently; shown, never hidden.</span>
        </div>
      </div>
      <div className="okbox small">
        <strong className="tone-success">MATCH</strong> on the known-good transaction: status, logs and exactly {fmtInt(EXAMPLES.knownGood.gasUsed)} gas on both sides.
      </div>
    </div>
  );
}

function SceneCapsule(): ReactNode {
  const rec = ONCHAIN_RECORDS.anchor;
  return (
    <div className="scene">
      <div className="row-between">
        <span className="mono small">capsule-vault-withdraw0-revert.rcap.json.gz</span>
        <span className="badge">2.1 KB</span>
      </div>
      <div className="kv compact">
        <div>
          <dt>Content hash</dt>
          <dd className="mono xsmall">{shortHash(rec.contentHash, 16, 6)}</dd>
        </div>
        <div>
          <dt>Integrity</dt>
          <dd>
            <span className="badge badge-success">HASH VALID</span>
            <span className="badge badge-success">ED25519 VALID</span>
          </dd>
        </div>
        <div>
          <dt>Prestate</dt>
          <dd>
            <TierBadge tier="B" label="B · prestateTracer" />
          </dd>
        </div>
        <div>
          <dt>Anchored on ME</dt>
          <dd>
            <Pill tone="success" icon="check-circle">
              block {fmtInt(rec.block)}
            </Pill>
          </dd>
        </div>
      </div>
      <div className="small muted">Replays offline on a non-forked Anvil from the embedded prestate. No network needed.</div>
    </div>
  );
}

function SceneGuard(): ReactNode {
  return (
    <div className="scene">
      <div className="case-row fail">
        <div className="row-between">
          <span className="mono small">VaultV1 → VaultV2Broken</span>
          <Pill tone="danger" icon="x-circle">
            FAIL · exit 2
          </Pill>
        </div>
        <span className="small text-2">partial-withdraw regressed: success → revert</span>
      </div>
      <div className="case-row pass">
        <div className="row-between">
          <span className="mono small">VaultV1 → VaultV2Fixed</span>
          <Pill tone="success" icon="check-circle">
            PASS · exit 0
          </Pill>
        </div>
        <span className="small text-2">full-withdraw fixed: revert → success (gas 90,929 → 99,327)</span>
      </div>
      <div className="row small text-2">
        <Icon name="anchor" size={14} />
        PASS report attested in ReleaseAttestor at block {fmtInt(ONCHAIN_RECORDS.attest.block)}
      </div>
    </div>
  );
}

function ProductPreview(): ReactNode {
  const [active, setActive] = useState<SceneId>("inspect");
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [cycle, setCycle] = useState(0);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = (): void => setReduced(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (paused || reduced) return;
    const timer = window.setTimeout(() => {
      const index = SCENES.findIndex((s) => s.id === active);
      setActive(SCENES[(index + 1) % SCENES.length]?.id ?? "inspect");
      setCycle((c) => c + 1);
    }, SCENE_MS);
    return () => window.clearTimeout(timer);
  }, [active, paused, reduced, cycle]);

  const choose = (id: SceneId): void => {
    setActive(id);
    setPaused(true);
  };

  const urlFor: Record<SceneId, string> = {
    inspect: `127.0.0.1:8787/inspect/${shortHash(EXAMPLES.reverted.hash, 8, 4)}`,
    replay: `127.0.0.1:8787/replay/${shortHash(EXAMPLES.reverted.hash, 8, 4)}`,
    capsule: "127.0.0.1:8787/capsules",
    guard: "127.0.0.1:8787/guard"
  };

  const SHORT_LABEL: Record<SceneId, string> = { inspect: "Inspect", replay: "Replay", capsule: "Capsule", guard: "Guard" };

  const tablist = (cls: string, itemClass: string, showIcons: boolean): ReactNode => (
    <div className={cls} role="tablist" aria-label="Product preview">
      {SCENES.map((scene) => (
        <button
          key={scene.id}
          type="button"
          role="tab"
          className={itemClass}
          aria-selected={active === scene.id}
          aria-controls="preview-panel"
          onClick={() => choose(scene.id)}
        >
          {showIcons && <Icon name={scene.icon} size={15} />}
          {showIcons ? scene.label : SHORT_LABEL[scene.id]}
        </button>
      ))}
    </div>
  );

  return (
    <div className="window" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocusCapture={() => setPaused(true)}>
      <div className="window-bar">
        <div className="window-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <div className="window-url" aria-hidden="true">
          {urlFor[active]}
        </div>
        <span className="label-mono" style={{ whiteSpace: "nowrap" }}>
          recorded demo
        </span>
      </div>
      {tablist("preview-tabs", "tab", false)}
      <div className="window-body">
        <div className="window-side">
          <span className="nav-section" style={{ marginTop: 2 }}>
            Workspace
          </span>
          {tablist("stack-sm", "ws-item", true)}
          <div className="grow" />
          <div className="me-status" style={{ pointerEvents: "none" }}>
            <span className="dot ok" aria-hidden="true" />
            <span>Chain 400 · ME testnet</span>
          </div>
        </div>
        <div className="window-main" id="preview-panel" role="tabpanel" aria-live="polite">
          {SCENES.map((scene) => {
            const on = active === scene.id;
            const Scene = scene.id === "inspect" ? SceneInspect : scene.id === "replay" ? SceneReplay : scene.id === "capsule" ? SceneCapsule : SceneGuard;
            return (
              <div key={scene.id} className={`scene-slot${on ? " on" : ""}`} aria-hidden={!on} inert={!on}>
                <Scene key={on ? `${scene.id}${cycle}` : scene.id} />
              </div>
            );
          })}
        </div>
      </div>
      {!paused && !reduced && <span key={`${active}-${cycle}`} className="scene-progress" style={{ animationDuration: `${SCENE_MS}ms` }} aria-hidden="true" />}
    </div>
  );
}

// ----------------------------------------------------------- sections

function Check({ children }: { children: ReactNode }): ReactNode {
  return (
    <li>
      <Icon name="check" size={16} strokeWidth={2.2} />
      <span>{children}</span>
    </li>
  );
}

const PROBLEMS = [
  { icon: "x-circle", title: "Opaque reverts", body: "An explorer shows status 0 and raw revert bytes. It does not tell you which rule failed or why." },
  { icon: "lock", title: "No debug RPC", body: "The public ME JSON-RPC exposes no debug_* or trace_* methods, so the usual tracing tools return nothing." },
  { icon: "replay", title: "Hard to reproduce", body: "Re-running a failure needs the exact block state, timestamp, base fee and sender. Guessing gives you a different result." },
  { icon: "shield", title: "Risky fixes", body: "A fix can break another path, and ME rejects PUSH0, so code from newer compilers may not even deploy." }
];

const STEPS = [
  { icon: "search", title: "Inspect", tier: "A" as const, body: "Read the tx, receipt, logs and block. Decode calldata, events and custom errors against the contract ABI." },
  { icon: "layers", title: "Trace", tier: "B" as const, body: "Fetch the node's call tree through Ethermint TraceTx, the trace path ME actually supports." },
  { icon: "replay", title: "Replay", tier: "C" as const, body: "Fork ME at the transaction on a loopback Anvil and compare status, logs and exact gas." },
  { icon: "box", title: "Capsule", tier: "C" as const, body: "Package tx, prestate and evidence into one signed, hashed file anyone can verify offline." },
  { icon: "shield", title: "Guard & attest", tier: "D" as const, body: "Replay the corpus on the candidate build, get PASS / WARN / FAIL, and attest the verdict on ME." }
];

const SHOTS = [
  { src: "/shots/console.png", title: "Console", body: "Look up a transaction, check ME status and the live registry records." },
  { src: "/shots/inspect-revert.png", title: "Failure analysis", body: "The decoded custom error and its meaning, right on the overview." },
  { src: "/shots/releaseguard.png", title: "ReleaseGuard", body: "Baseline vs candidate, per-scenario gas, and a signed verdict." }
];

export function LandingPage(): ReactNode {
  useReveal();
  const scrolled = useScrolled();
  const anchor = ONCHAIN_RECORDS.anchor;
  const attest = ONCHAIN_RECORDS.attest;

  return (
    <div className="lp">
      <a href="#main" className="skip-link">
        Skip to main content
      </a>

      <header className={`lp-nav${scrolled ? " scrolled" : ""}`}>
        <div className="lp-nav-inner">
          <Brand sub="Debug · Replay · Verify" />
          <nav className="lp-links" aria-label="Page sections">
            <a href="#workflow">Workflow</a>
            <a href="#capsules">Capsules</a>
            <a href="#releaseguard">ReleaseGuard</a>
            <a href="#network">ME Network</a>
            <Link to="/developers">CLI &amp; API</Link>
          </nav>
          <div className="lp-nav-actions">
            <ThemeToggle />
            {REPO_URL !== null && (
              <a className="btn btn-ghost btn-icon" href={REPO_URL} target="_blank" rel="noopener noreferrer" aria-label="Source code on GitHub (opens in a new tab)">
                <Icon name="github" />
              </a>
            )}
            <Link to="/app" className="btn btn-primary btn-sm">
              <span className="lbl-long">Open console</span>
              <span className="lbl-short">Console</span>
              <Icon name="arrow-right" size={14} />
            </Link>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} style={{ outline: "none" }}>
        {/* ------------------------------------------------------------ hero */}
        <section className="lp-hero" aria-labelledby="hero-title">
          <div className="lp-grid-bg" aria-hidden="true" />
          <div className="lp-wrap">
            <div className="lp-hero-copy">
              <span className="lp-tag">
                <span className="badge badge-accent">HARBOR 2026</span>
                <span>Developer tools for MetaEarth</span>
              </span>
              <h1 id="hero-title" className="lp-h1">
                Transactions fail.
                <br />
                <span className="grad">Know exactly why.</span>
              </h1>
              <p className="lp-sub">
                CHAINREPLAY turns a failed MetaEarth transaction into a reproducible investigation: it decodes the revert, replays it on a local fork,
                packages the evidence as a signed ReplayCapsule, and checks your fix with ReleaseGuard before you ship.
              </p>
              <div className="lp-cta">
                <Link to="/app" className="btn btn-primary btn-lg">
                  Open the console
                  <Icon name="arrow-right" size={16} />
                </Link>
                <Link to={`/inspect/${EXAMPLES.reverted.hash}?recorded=1`} className="btn btn-lg">
                  <Icon name="play" size={14} />
                  Inspect a real revert
                </Link>
              </div>
              <div className="lp-proof" aria-label="Product facts">
                <span>
                  <Icon name="check" size={13} strokeWidth={2.4} /> Chain 400 · ME testnet
                </span>
                <span>
                  <Icon name="check" size={13} strokeWidth={2.4} /> Server signs nothing
                </span>
                <span>
                  <Icon name="check" size={13} strokeWidth={2.4} /> Evidence anchored on ME
                </span>
              </div>
            </div>
            <div className="lp-stage reveal">
              <ProductPreview />
              <p className="small muted" style={{ textAlign: "center", marginTop: 14 }}>
                Recorded from real ME testnet runs. Open the console to run each step yourself.
              </p>
            </div>
          </div>
        </section>

        {/* --------------------------------------------------------- problem */}
        <section className="lp-section tight" aria-labelledby="problem-title">
          <div className="lp-wrap">
            <div className="lp-head split-head reveal">
              <span className="eyebrow">The problem</span>
              <h2 id="problem-title" className="lp-h2">
                A revert tells you it failed.
                <br />
                <span className="dim">Not why, and not whether the fix holds.</span>
              </h2>
              <p className="lp-p">
                Debugging on MetaEarth means working without the node tracing most EVM tooling depends on. CHAINREPLAY is built around what the
                network actually exposes.
              </p>
            </div>
            <div className="lp-cards reveal">
              {PROBLEMS.map((p) => (
                <article key={p.title} className="lp-card">
                  <span className="ic">
                    <Icon name={p.icon} size={18} />
                  </span>
                  <h3>{p.title}</h3>
                  <p>{p.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* -------------------------------------------------------- workflow */}
        <section id="workflow" className="lp-section inverse" aria-labelledby="workflow-title">
          <div className="lp-grid-bg" aria-hidden="true" />
          <div className="lp-wrap" style={{ position: "relative" }}>
            <div className="lp-head center reveal">
              <span className="eyebrow">How it works</span>
              <h2 id="workflow-title" className="lp-h2">
                From failure to verified fix,
                <br />
                <span className="dim">one evidence trail.</span>
              </h2>
              <p className="lp-p">
                Every result carries its evidence tier, so you always know whether you are looking at the on-chain record, a node trace, a local
                reproduction or a what-if run.
              </p>
            </div>
            <ol className="pipeline reveal" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {STEPS.map((step) => (
                <li key={step.title} className="pipe-step">
                  <span className="pipe-node">
                    <Icon name={step.icon} size={24} strokeWidth={1.6} />
                  </span>
                  <h3>{step.title}</h3>
                  <TierBadge tier={step.tier} />
                  <p>{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ------------------------------------------------- debugging feature */}
        <section className="lp-section" aria-labelledby="debug-title">
          <div className="lp-wrap">
            <div className="feature-row">
              <div className="feature-copy reveal">
                <span className="eyebrow">Transaction inspection</span>
                <h2 id="debug-title" className="lp-h2">
                  The reason first.
                  <br />
                  <span className="dim">Raw bytes second.</span>
                </h2>
                <p className="lp-p">
                  Paste a hash and the overview leads with what went wrong: the decoded custom error, what it means according to the contract source,
                  and how much gas the failure burned.
                </p>
                <ul className="feature-list">
                  <Check>Calldata, events and custom errors decoded against the deployed ABI, never guessed</Check>
                  <Check>Call tree from Ethermint TraceTx (tier B) with a local fallback, labelled as tier C</Check>
                  <Check>Explorer links for every transaction, block and address</Check>
                </ul>
                <div>
                  <Link to={`/inspect/${EXAMPLES.reverted.hash}?recorded=1`} className="btn">
                    Open this revert <Icon name="arrow-right" size={14} />
                  </Link>
                </div>
              </div>
              <div className="mock reveal">
                <div className="mock-head">
                  <span>Inspect · overview</span>
                  <TierBadge tier="A" />
                </div>
                <div className="mock-body">
                  <div className="row">
                    <Pill tone="danger" icon="x-circle">
                      Reverted
                    </Pill>
                    <span className="mono small">VaultV2Fixed.withdraw(uint256)</span>
                  </div>
                  <div className="fail-banner">
                    <span className="fb-icon">
                      <Icon name="alert" size={18} strokeWidth={2.2} />
                    </span>
                    <span className="fb-title">Why it failed</span>
                    <span className="fb-error">ZeroAmount()</span>
                    <span className="fb-explain">The vault refuses a withdrawal of zero. The call reverted before any balance changed.</span>
                    <span className="fb-source mono">if (amount == 0) revert ZeroAmount();</span>
                  </div>
                  <div className="codeblock">
                    <div className="codeblock-head">
                      <span>decoded calldata</span>
                    </div>
                    <pre>{"withdraw(\n  amount: uint256 = 0\n)"}</pre>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------- replay feature */}
        <section className="lp-section tight" aria-labelledby="replay-title" style={{ paddingTop: 0 }}>
          <div className="lp-wrap">
            <div className="feature-row flip">
              <div className="feature-copy reveal">
                <span className="eyebrow">Replay Studio</span>
                <h2 id="replay-title" className="lp-h2">
                  Reproduce it locally.
                  <br />
                  <span className="dim">Compare to the gas unit.</span>
                </h2>
                <p className="lp-p">
                  CHAINREPLAY forks ME at the transaction on a loopback Anvil with the original timestamp, coinbase and base fee, replays it as the
                  original sender, and compares status, logs and exact gasUsed with the on-chain receipt.
                </p>
                <ul className="feature-list">
                  <Check>MATCH, DIVERGENT or NOT_COMPARABLE, always with the reasons</Check>
                  <Check>Known-good ME transaction: exact MATCH at {fmtInt(EXAMPLES.knownGood.gasUsed)} gas</Check>
                  <Check>Known Ethermint gas-accounting differences on failed txs are reported, not hidden</Check>
                </ul>
              </div>
              <div className="mock reveal">
                <div className="mock-head">
                  <span>Replay · comparison</span>
                  <TierBadge tier="C" />
                </div>
                <div className="mock-body">
                  <div className="verdict-banner pass" style={{ padding: 16 }}>
                    <div>
                      <div className="label-mono">Comparison</div>
                      <div className="verdict-label">MATCH</div>
                    </div>
                    <div className="grow" />
                    <span className="mono small text-2">{shortHash(EXAMPLES.knownGood.hash, 10, 6)}</span>
                  </div>
                  <div className="compare" role="group" aria-label="Recorded MATCH comparison">
                    <div className="h hk">Field</div>
                    <div className="h">On-chain</div>
                    <div className="h">Local</div>
                    <div className="h hr">Result</div>
                    <div className="k">Status</div>
                    <div>success</div>
                    <div>success</div>
                    <div className="res">
                      <span className="badge badge-success">equal</span>
                    </div>
                    <div className="k last">gasUsed</div>
                    <div className="last num">{fmtInt(EXAMPLES.knownGood.gasUsed)}</div>
                    <div className="last num">{fmtInt(EXAMPLES.knownGood.gasUsed)}</div>
                    <div className="res last">
                      <span className="badge badge-success">equal</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* --------------------------------------------------- capsule feature */}
        <section id="capsules" className="lp-section tight" aria-labelledby="capsule-title" style={{ paddingTop: 0 }}>
          <div className="lp-wrap">
            <div className="feature-row">
              <div className="feature-copy reveal">
                <span className="eyebrow">ReplayCapsule</span>
                <h2 id="capsule-title" className="lp-h2">
                  One file.
                  <br />
                  <span className="dim">The whole investigation.</span>
                </h2>
                <p className="lp-p">
                  A capsule is a deterministic, gzip-compressed JSON document holding the transaction, its prestate and every piece of evidence,
                  hashed with SHA-256 and signed with Ed25519. Hand it to a teammate and they can verify and replay it with no network at all.
                </p>
                <ul className="feature-list">
                  <Check>Import checks size, compression ratio, schema, hash and signatures before anything runs</Check>
                  <Check>Secrets scanner blocks export when notes contain keys or recovery phrases</Check>
                  <Check>Anchor the content hash on ME from your own wallet; only the hash goes on-chain</Check>
                </ul>
              </div>
              <div className="mock reveal">
                <div className="mock-head">
                  <span>Capsule · verification</span>
                  <span className="badge badge-success">VALID</span>
                </div>
                <div className="mock-body">
                  <div className="kv compact">
                    <div>
                      <dt>File</dt>
                      <dd className="mono xsmall break">capsule-vault-withdraw0-revert.rcap.json.gz</dd>
                    </div>
                    <div>
                      <dt>Content hash</dt>
                      <dd className="mono xsmall">{shortHash(anchor.contentHash, 18, 6)}</dd>
                    </div>
                    <div>
                      <dt>Hash</dt>
                      <dd>
                        <span className="badge badge-success">recomputed · equal</span>
                      </dd>
                    </div>
                    <div>
                      <dt>Signature</dt>
                      <dd>
                        <span className="badge badge-success">ed25519 · valid</span>
                      </dd>
                    </div>
                    <div>
                      <dt>On ME</dt>
                      <dd>
                        <span className="badge badge-success">isAnchored = true</span>
                      </dd>
                    </div>
                  </div>
                  <div className="errorbox small">
                    <strong>Tampered copy</strong>
                    <span>One edited byte gives HASH_MISMATCH and the capsule is refused.</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ---------------------------------------------- releaseguard feature */}
        <section id="releaseguard" className="lp-section tight" aria-labelledby="guard-title" style={{ paddingTop: 0 }}>
          <div className="lp-wrap">
            <div className="feature-row flip">
              <div className="feature-copy reveal">
                <span className="eyebrow">ReleaseGuard</span>
                <h2 id="guard-title" className="lp-h2">
                  Ship the fix,
                  <br />
                  <span className="dim">not a new bug.</span>
                </h2>
                <p className="lp-p">
                  ReleaseGuard checks a candidate build for ME compatibility, diffs its ABI, and replays a scenario corpus with baseline and candidate
                  code on identical state. The verdict is a signed report your CI can gate on: exit 0 for PASS or WARN, 2 for FAIL.
                </p>
                <ul className="feature-list">
                  <Check>Catches PUSH0 and post-London opcodes that ME rejects</Check>
                  <Check>Per-scenario outcome: preserved, fixed or regressed, with gas deltas</Check>
                  <Check>Attest a PASS on ME: codeHash, report hash and verdict, from your wallet</Check>
                </ul>
              </div>
              <div className="mock reveal">
                <div className="mock-head">
                  <span>ReleaseGuard · VaultV1 → VaultV2Broken</span>
                  <span className="badge badge-danger">FAIL</span>
                </div>
                <div className="mock-body">
                  <div className="table-wrap">
                    <table className="data">
                      <thead>
                        <tr>
                          <th>Scenario</th>
                          <th>Outcome</th>
                          <th className="r">Change</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td className="mono small">partial-withdraw</td>
                          <td>
                            <span className="badge badge-danger">REGRESSED</span>
                          </td>
                          <td className="r num small">success → revert</td>
                        </tr>
                        <tr>
                          <td className="mono small">full-withdraw</td>
                          <td>
                            <span className="badge badge-success">FIXED</span>
                          </td>
                          <td className="r num small">revert → success</td>
                        </tr>
                        <tr>
                          <td className="mono small">zero-withdraw</td>
                          <td>
                            <span className="badge badge-success">PRESERVED</span>
                          </td>
                          <td className="r num small">0%</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <div className="okbox small">
                    <strong className="tone-success">VaultV2Fixed: PASS.</strong> All three scenarios preserved or fixed; attested on ME at block{" "}
                    {fmtInt(attest.block)}.
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ----------------------------------------------------- ME network */}
        <section id="network" className="lp-section inverse" aria-labelledby="network-title">
          <div className="lp-wrap" style={{ position: "relative" }}>
            <div className="lp-head split-head reveal">
              <span className="eyebrow">Built on MetaEarth</span>
              <h2 id="network-title" className="lp-h2">
                Native to ME testnet.
                <br />
                <span className="dim">Evidence lives on-chain.</span>
              </h2>
              <p className="lp-p">
                CHAINREPLAY reads ME through a throttled read-only adapter, traces through Ethermint TraceTx, and records its own evidence in two
                contracts deployed on chain {CHAIN.evmChainId}.
              </p>
            </div>
            <div className="chain-grid reveal">
              <div className="chain-cell">
                <span className="k">EVM chain</span>
                <span className="v">
                  {CHAIN.evmChainId} <span className="muted mono small">({CHAIN.evmChainIdHex})</span>
                </span>
                <p>Hub {CHAIN.hubChainId}. EVM and Hub share one block stream.</p>
              </div>
              <div className="chain-cell">
                <span className="k">Tracing</span>
                <span className="v">Ethermint TraceTx</span>
                <p>callTracer and prestateTracer over ABCI, since public RPC has no debug_* methods.</p>
              </div>
              <div className="chain-cell">
                <span className="k">Hardfork</span>
                <span className="v">London rules</span>
                <p>PUSH0 is rejected. Contracts compile with evmVersion paris; replays force <span className="mono nowrap">--hardfork london</span>.</p>
              </div>
              <div className="chain-cell">
                <span className="k">CapsuleRegistry</span>
                <span className="v">
                  <Hash value={CONTRACTS.capsuleRegistry} prefix={8} suffix={6} label="CapsuleRegistry address" explorer="address" />
                </span>
                <p>Anchors capsule content hashes. First anchor records the author.</p>
              </div>
              <div className="chain-cell">
                <span className="k">ReleaseAttestor</span>
                <span className="v">
                  <Hash value={CONTRACTS.releaseAttestor} prefix={8} suffix={6} label="ReleaseAttestor address" explorer="address" />
                </span>
                <p>Records codeHash, report hash and verdict for a release. Immutable once written.</p>
              </div>
              <div className="chain-cell">
                <span className="k">Recorded on chain 400</span>
                <span className="v stack-sm" style={{ fontSize: "0.86rem" }}>
                  <a href={explorerUrl("tx", anchor.tx)} target="_blank" rel="noopener noreferrer" className="ext-link">
                    Capsule anchor · block {fmtInt(anchor.block)} <Icon name="external" size={13} />
                  </a>
                  <a href={explorerUrl("tx", attest.tx)} target="_blank" rel="noopener noreferrer" className="ext-link">
                    PASS attestation · block {fmtInt(attest.block)} <Icon name="external" size={13} />
                  </a>
                </span>
                <p>Both sent from the owner's wallet on {anchor.time.slice(0, 10)} and verified read-only.</p>
              </div>
            </div>
            <p className="small muted mt-16">
              What a record proves: that a sender committed that hash at that block. It does not prove who wrote the content, that it is true, or that
              the code is secure. A PASS is not a security audit.
            </p>
          </div>
        </section>

        {/* ---------------------------------------------------- screenshots */}
        <section className="lp-section" aria-labelledby="shots-title">
          <div className="lp-wrap">
            <div className="lp-head reveal">
              <span className="eyebrow">The product</span>
              <h2 id="shots-title" className="lp-h2">
                A real workspace,
                <br />
                <span className="dim">not a mock-up.</span>
              </h2>
              <p className="lp-p">Screenshots of the local console running against ME testnet and its recorded fixtures.</p>
            </div>
            <div className="shots reveal">
              {SHOTS.map((shot) => (
                <figure key={shot.src} className="shot">
                  <img src={shot.src} alt={`${shot.title} screen of the CHAINREPLAY console`} loading="lazy" width={1440} height={900} />
                  <figcaption>
                    <strong>{shot.title}</strong>
                    <span>{shot.body}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------ CLI */}
        <section className="lp-section tight" aria-labelledby="cli-title" style={{ paddingTop: 0 }}>
          <div className="lp-wrap">
            <div className="feature-row">
              <div className="feature-copy reveal">
                <span className="eyebrow">CLI &amp; CI</span>
                <h2 id="cli-title" className="lp-h2">
                  Same engine,
                  <br />
                  <span className="dim">in your terminal.</span>
                </h2>
                <p className="lp-p">
                  The <span className="mono">chainreplay</span> CLI runs every step without the browser. ReleaseGuard exit codes slot straight into a
                  CI job.
                </p>
                <div className="row">
                  <Link to="/developers" className="btn">
                    <Icon name="book" size={14} /> CLI &amp; API reference
                  </Link>
                </div>
              </div>
              <div className="reveal terminal">
                <CodeBlock
                  wrap
                  title="Windows Command Prompt"
                  code={[
                    "pnpm install --frozen-lockfile",
                    "pnpm build",
                    "pnpm start",
                    "",
                    "pnpm chainreplay inspect --recorded ^",
                    "  --abi contracts\\out\\VaultV2Fixed.sol\\VaultV2Fixed.json ^",
                    EXAMPLES.reverted.hash,
                    "",
                    "pnpm chainreplay capsule verify ^",
                    "  docs\\evidence\\capsule-vault-withdraw0-revert.rcap.json.gz",
                    "",
                    "pnpm chainreplay guard ^",
                    "  --baseline contracts\\out\\VaultV1.sol\\VaultV1.json ^",
                    "  --candidate contracts\\out\\VaultV2Fixed.sol\\VaultV2Fixed.json",
                    "echo %ERRORLEVEL%   :: 0 = PASS or WARN, 2 = FAIL"
                  ].join("\n")}
                />
              </div>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------ final CTA */}
        <section className="lp-section tight" aria-labelledby="final-title" style={{ paddingTop: 0 }}>
          <div className="lp-wrap">
            <div className="lp-final reveal">
              <span className="eyebrow">Get started</span>
              <h2 id="final-title" className="lp-h2">
                Inspect. Replay. Resolve.
                <br />
                <span className="dim">Ship with confidence.</span>
              </h2>
              <p className="lp-p" style={{ maxWidth: 560 }}>
                Runs locally on Windows, macOS or Linux with Node 22+ and Foundry. Your keys never touch it.
              </p>
              <div className="lp-cta">
                <Link to="/app" className="btn btn-primary btn-lg">
                  Open the console <Icon name="arrow-right" size={16} />
                </Link>
                <Link to="/developers" className="btn btn-lg">
                  <Icon name="terminal" size={15} /> CLI &amp; API reference
                </Link>
                {REPO_URL !== null && (
                  <a href={REPO_URL} className="btn btn-lg" target="_blank" rel="noopener noreferrer">
                    <Icon name="github" size={15} /> GitHub
                  </a>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap">
          <div className="lp-footer-grid">
            <div className="lp-footer-col">
              <Brand sub="Debug · Replay · Verify" />
              <p>Transaction debugging, deterministic replay and release assurance for MetaEarth EVM contracts.</p>
            </div>
            <div className="lp-footer-col">
              <h4>Product</h4>
              <Link to="/app">Console</Link>
              <Link to="/inspect">Inspect</Link>
              <Link to="/replay">Replay Studio</Link>
              <Link to="/capsules">ReplayCapsules</Link>
              <Link to="/guard">ReleaseGuard</Link>
            </div>
            <div className="lp-footer-col">
              <h4>Network</h4>
              <Link to="/network">ME status</Link>
              <ExplorerLink kind="address" id={CONTRACTS.capsuleRegistry} className="ext-link">
                CapsuleRegistry
              </ExplorerLink>
              <ExplorerLink kind="address" id={CONTRACTS.releaseAttestor} className="ext-link">
                ReleaseAttestor
              </ExplorerLink>
            </div>
            <div className="lp-footer-col">
              <h4>Resources</h4>
              <Link to="/developers">CLI &amp; API</Link>
              <a href="#workflow">Evidence tiers</a>
              {REPO_URL !== null && (
                <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
                  GitHub
                </a>
              )}
            </div>
          </div>
          <div className="lp-footer-base">
            <span>CHAINREPLAY · MetaEarth HARBOR 2026</span>
            <span>Testnet only · chain {CHAIN.evmChainId}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
