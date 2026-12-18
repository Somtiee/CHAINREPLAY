/** Public landing/overview page: honest product description, no fake metrics. */

import type { ReactNode } from "react";
import { Link } from "../router.js";
import { LandingChrome } from "../shell.js";
import { Icon, TierBadge } from "../ui.js";

const FEATURES: { title: string; body: string; tier?: "A" | "B" | "C" | "D" }[] = [
  {
    title: "Inspect",
    tier: "A",
    body: "Read a MetaEarth transaction, receipt, logs and block; decode calldata, events and reverts against the deployed contract ABI; surface the ME legacy chain-100 receipt bug instead of inventing a receipt."
  },
  {
    title: "Understand",
    tier: "B",
    body: "Fetch the node's callTracer via Ethermint TraceTx when the endpoint allows it. If it does not, fall back to a local callTracer from a fork replay and label it tier C."
  },
  {
    title: "Replay",
    tier: "C",
    body: "Re-execute the transaction on a loopback Anvil fork with the original timestamp, coinbase and base fee, then compare status, exact gasUsed and logs: MATCH, DIVERGENT or NOT_COMPARABLE with reasons."
  },
  {
    title: "Capsule",
    tier: "C",
    body: "Export a ReplayCapsule: one deterministic gzip canonical JSON document with a SHA-256 content hash and an Ed25519 attestation signature. Replay it offline with no network once the prestate is embedded."
  },
  {
    title: "ReleaseGuard",
    tier: "D",
    body: "Check PUSH0 and post-London opcodes, diff the ABI, replay a corpus of baseline-vs-candidate runs on identical state via anvil_setCode, and produce a signed PASS / WARN / FAIL report."
  },
  {
    title: "Anchor",
    body: "Prepare CapsuleRegistry.anchor or ReleaseAttestor.attest calldata and send it from your own wallet on chain 400. Only hashes and public metadata ever go on-chain."
  }
];

export function LandingPage(): ReactNode {
  return (
    <LandingChrome>
      <section className="hero">
        <div>
          <div className="row mb-8">
            <span className="badge badge-accent">MetaEarth HARBOR 2026</span>
            <span className="badge">chain 400 · testnet</span>
          </div>
          <h1>Inspect. Replay. Resolve.</h1>
          <p className="lede">
            CHAINREPLAY is a debugging, replay and release-assurance workspace for MetaEarth EVM contracts. It reads a
            transaction, reproduces it locally, packages the evidence as a verifiable capsule, and checks a candidate
            build against the baseline before you ship it.
          </p>
          <div className="hero-actions">
            <Link to="/app" className="btn btn-primary">
              Open the console
              <Icon name="arrow-right" size={15} />
            </Link>
            <Link to="/inspect" className="btn">
              <Icon name="search" size={15} />
              Inspect a transaction
            </Link>
          </div>
          <div className="pill-row mt-16">
            <TierBadge tier="A" label="A · historical record" />
            <TierBadge tier="B" label="B · node trace" />
            <TierBadge tier="C" label="C · local reproduction" />
            <TierBadge tier="D" label="D · modified-code simulation" />
          </div>
        </div>

        <div className="hero-panel" aria-label="Example replay comparison">
          <div className="hero-panel-bar">
            <span className="dot ok" /> Replay · tier C · VaultV2Fixed flow
          </div>
          <div className="hero-panel-body">
            <div>
              <span className="muted">tx </span>
              0x64606111…6758b2f34
            </div>
            <div className="row">
              <span className="badge badge-danger">REVERTED</span>
              <span className="muted">on-chain</span>
              <span className="muted">gasUsed 1,000,000</span>
            </div>
            <div className="row">
              <span className="badge badge-warning">DIVERGENT</span>
              <span className="muted">local fork</span>
              <span className="muted">gasUsed 21,455</span>
            </div>
            <div className="muted">reason: ethermint-failed-tx-gas-accounting</div>
            <div className="divider" />
            <div className="row">
              <span className="badge badge-success">PASS</span>
              <span>ReleaseGuard · VaultV1 → VaultV2Fixed</span>
            </div>
            <div className="row">
              <span className="badge badge-danger">FAIL</span>
              <span>ReleaseGuard · VaultV1 → VaultV2Broken</span>
            </div>
          </div>
        </div>
      </section>

      <section className="feature-grid" aria-label="Capabilities">
        {FEATURES.map((feature) => (
          <article key={feature.title} className="feature">
            <div className="row-between">
              <h3>{feature.title}</h3>
              {feature.tier !== undefined ? <TierBadge tier={feature.tier} /> : <span className="badge">wallet</span>}
            </div>
            <p>{feature.body}</p>
          </article>
        ))}
      </section>

      <section className="section">
        <div className="card card-elevated">
          <div className="row-between">
            <h2 className="section-title">How it works</h2>
            <span className="small muted">Live ME testnet data + local Anvil replay</span>
          </div>
          <div className="grid-3 mt-12">
            <div className="stack-sm">
              <strong>1. Paste a hash</strong>
              <p className="text-2 small">The console reads the transaction, receipt, logs and block from ME, then decodes calldata, events and reverts against the compiled contract ABI for the transaction target.</p>
            </div>
            <div className="stack-sm">
              <strong>2. Replay &amp; compare</strong>
              <p className="text-2 small">A local Anvil fork re-executes it. CHAINREPLAY reports MATCH, DIVERGENT or NOT_COMPARABLE and never hides a divergence.</p>
            </div>
            <div className="stack-sm">
              <strong>3. Share &amp; gate</strong>
              <p className="text-2 small">Save a ReplayCapsule with embedded prestate, verify it offline, and run ReleaseGuard against a candidate artifact before release.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="card">
          <h2 className="section-title">Honesty by design</h2>
          <ul className="text-2 small stack-sm" style={{ margin: 0, paddingLeft: 18 }}>
            <li>Every panel carries its evidence tier and source; recorded fixtures are labelled RECORDED.</li>
            <li>Offline replay is proven only for the recorded targets from the Task 06 spike; the UI never claims more.</li>
            <li>The reverted ME vault transaction reproduces status and logs locally but diverges on gasUsed — shown as DIVERGENT, not MATCH.</li>
            <li>The server is read-only. Signing and anchoring happen only in your own wallet on chain 400.</li>
          </ul>
        </div>
      </section>
    </LandingChrome>
  );
}
