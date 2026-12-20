/** CLI & API reference: real commands and endpoints of this build, evidence tiers, local setup. */

import type { ReactNode } from "react";
import { EXAMPLES } from "../facts.js";
import { AppShell, PageHeader } from "../shell.js";
import { CodeBlock, Icon, TierBadge } from "../ui.js";

const SETUP = [
  "git clone <repository-url> chainreplay",
  "cd chainreplay",
  "set PATH=%USERPROFILE%\\.foundry\\bin;%PATH%",
  "pnpm install --frozen-lockfile",
  "pnpm build",
  "pnpm start",
  ":: open http://127.0.0.1:8787/"
].join("\n");

const COMMANDS: { title: string; body: string; code: string }[] = [
  {
    title: "Inspect a transaction (tier A)",
    body: "Transaction, receipt, block and Cosmos correlation, with calldata, events and revert decoded when you pass the contract ABI.",
    code: `pnpm chainreplay inspect --recorded ^\n  --abi contracts\\out\\VaultV2Fixed.sol\\VaultV2Fixed.json ^\n${EXAMPLES.reverted.hash}`
  },
  {
    title: "Replay on a local fork (tier C)",
    body: "Forks ME at the transaction on a loopback Anvil and prints MATCH, DIVERGENT or NOT_COMPARABLE with the reasons.",
    code: `pnpm chainreplay replay ^\n${EXAMPLES.knownGood.hash}`
  },
  {
    title: "Create, verify and replay a capsule",
    body: "Verify exits 0 when valid and 1 when not. Replay runs offline from the embedded prestate.",
    code: [
      "pnpm chainreplay capsule create --out revert.rcap.json.gz ^",
      `--tx ${EXAMPLES.reverted.hash}`,
      "pnpm chainreplay capsule verify ^",
      "  docs\\evidence\\capsule-vault-withdraw0-revert.rcap.json.gz",
      "pnpm chainreplay capsule replay ^",
      "  docs\\evidence\\capsule-vault-withdraw0-revert.rcap.json.gz"
    ].join("\n")
  },
  {
    title: "Gate a release with ReleaseGuard (tier D)",
    body: "Exit code 0 for PASS or WARN and 2 for FAIL, so a CI step fails on a regression. The report-out option writes the signed report.",
    code: [
      "pnpm chainreplay guard ^",
      "  --baseline contracts\\out\\VaultV1.sol\\VaultV1.json ^",
      "  --candidate contracts\\out\\VaultV2Fixed.sol\\VaultV2Fixed.json ^",
      "  --report-out report.rguard.json.gz",
      "echo %ERRORLEVEL%"
    ].join("\n")
  },
  {
    title: "Check the network",
    body: "Chain ID, Hub status and whether TraceTx is reachable. A handful of throttled reads.",
    code: "pnpm chainreplay network health"
  }
];

const ENDPOINTS: { method: string; path: string; body: string }[] = [
  { method: "GET", path: "/v1/tx/:hash?recorded=0|1", body: "Tier-A inspection with decoding" },
  { method: "POST", path: "/v1/tx/:hash/inspect", body: "Inspect with your ABI { abi, abiAddress? }, not stored" },
  { method: "GET", path: "/v1/tx/:hash/trace", body: "Call tree: TraceTx (B) or local fallback (C)" },
  { method: "POST", path: "/v1/replays", body: "Fork replay and comparison { hash }" },
  { method: "GET", path: "/v1/capsules", body: "List stored capsules" },
  { method: "POST", path: "/v1/capsules", body: "Create a capsule from a transaction" },
  { method: "POST", path: "/v1/capsules/verify", body: "Verify an uploaded capsule (base64)" },
  { method: "POST", path: "/v1/capsules/:id/replay", body: "Offline replay of a stored capsule" },
  { method: "GET", path: "/v1/capsules/:id/download", body: "Download .rcap.json.gz" },
  { method: "POST", path: "/v1/releaseguard/runs", body: "Run ReleaseGuard { baseline, candidate }" },
  { method: "POST", path: "/v1/anchors/prepare", body: "Prepare anchor / attest calldata (never signs)" },
  { method: "GET", path: "/v1/anchors/state", body: "Read isAnchored / isAttested on chain 400" },
  { method: "GET", path: "/v1/network/health", body: "Read-only ME health probe" }
];

const TIERS: { tier: "A" | "B" | "C" | "D"; title: string; body: string }[] = [
  { tier: "A", title: "On-chain record", body: "What ME returned: transaction, receipt, logs, block. The ground truth." },
  { tier: "B", title: "Node trace", body: "A trace computed by the ME node through Ethermint TraceTx." },
  { tier: "C", title: "Local reproduction", body: "Re-executed on a local Anvil from forked or embedded state. Compared, never assumed equal." },
  { tier: "D", title: "Modified-code simulation", body: "What-if runs with different contract code. Never presented as something that happened on-chain." }
];

export function DevelopersPage(): ReactNode {
  return (
    <AppShell path="/developers" title="CLI & API">
      <PageHeader
        eyebrow="Reference"
        title="CLI & API"
        lede="Everything in the console is also available from the chainreplay CLI and the local HTTP API. Commands below are for Windows Command Prompt."
      />

      <div className="split">
        <section className="card terminal" aria-labelledby="setup-title">
          <div className="card-head">
            <h2 id="setup-title" className="card-title">
              <Icon name="terminal" /> Run it locally
            </h2>
            <span className="card-sub">Node 22+, pnpm 10, Foundry</span>
          </div>
          <CodeBlock title="Command Prompt" code={SETUP} />
          <p className="xsmall muted mt-12">
            The server binds 127.0.0.1 only. If port 8787 is busy: <span className="mono">set API_PORT=8797 &amp;&amp; pnpm start</span>
          </p>
        </section>
        <section className="card" aria-labelledby="tiers-title">
          <div className="card-head">
            <h2 id="tiers-title" className="card-title">
              <Icon name="layers" /> Evidence tiers
            </h2>
          </div>
          <div className="stack-sm">
            {TIERS.map((t) => (
              <div key={t.tier} className="tier-row">
                <TierBadge tier={t.tier} />
                <div className="stack-sm" style={{ gap: 2 }}>
                  <strong className="small">{t.title}</strong>
                  <span className="xsmall text-2">{t.body}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section aria-labelledby="cli-title" className="stack">
        <h2 id="cli-title" className="card-title" style={{ fontSize: "1.05rem" }}>
          <Icon name="terminal" /> CLI
        </h2>
        <div className="grid-2">
          {COMMANDS.map((c) => (
            <article key={c.title} className="card stack-sm">
              <h3 className="card-title">{c.title}</h3>
              <p className="small text-2">{c.body}</p>
              <CodeBlock title="cmd" code={c.code} wrap />
            </article>
          ))}
        </div>
      </section>

      <section className="card card-flush" aria-labelledby="api-title">
        <div className="card-head">
          <h2 id="api-title" className="card-title">
            <Icon name="code" /> HTTP API
          </h2>
          <span className="card-sub">same origin · JSON · strict CSP</span>
        </div>
        <div className="table-wrap">
          <table className="data stackable">
            <thead>
              <tr>
                <th>Method</th>
                <th>Path</th>
                <th>Purpose</th>
              </tr>
            </thead>
            <tbody>
              {ENDPOINTS.map((e) => (
                <tr key={`${e.method} ${e.path}`}>
                  <td data-label="Method">
                    <span className={`badge ${e.method === "GET" ? "badge-info" : "badge-accent"}`}>{e.method}</span>
                  </td>
                  <td data-label="Path" className="mono small">
                    {e.path}
                  </td>
                  <td data-label="Purpose" className="small text-2 wrap">
                    {e.body}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </AppShell>
  );
}
