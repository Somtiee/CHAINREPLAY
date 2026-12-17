# CHAINREPLAY architecture

Status: **Proposed (Phase 01)**. Decisions and alternatives are in [`ADR/0001-architecture-decisions.md`](ADR/0001-architecture-decisions.md). Every network claim here is backed by [`ME_CAPABILITY_MATRIX.md`](ME_CAPABILITY_MATRIX.md).

## 1. Product lifecycle → system capabilities

| Stage | Capability | Evidence tier | Component |
|---|---|---|---|
| INSPECT | Tx, receipt, logs, block, Cosmos wrapper, decoded calldata, events and revert | A | `me-adapter`, `decoder` |
| UNDERSTAND | Call tree, opcode trace, gas profile, state diff, failure explanation | B (opportunistic) or C | `me-adapter/trace`, `replay`, `decoder`, `profiler` |
| REPRODUCE | Fork at tx, re-execute, compare with receipt, offline replay from capsule | C | `replay` |
| FIX | What-if: modified calldata, sender, value or **patched bytecode** at the same state | D | `replay` |
| TEST | Turn capsules into regression cases. Replay a corpus against a candidate build | C / D | `releaseguard` |
| VERIFY | Capsule hash, signature, replay determinism and on-chain anchor | — | `capsule`, `contracts` |
| RELEASE | Gate verdict (PASS / WARN / FAIL), signed report, on-chain attestation, CI exit code | — | `releaseguard`, `cli`, `contracts` |

**Honesty invariant.** Every fact the UI, API, CLI or a capsule shows is labelled with its tier (A/B/C/D), the source (endpoint fingerprint), and the block height or hash. Tiers are never merged. If tier C disagrees with tier A, the product shows **DIVERGENT** and explains why. It never silently "fixes" the result.

## 2. System context

```
                         ┌──────────────────────── ME testnet ────────────────────────┐
 Browser (React SPA)     │  EVM JSON-RPC (eth/net/web3)   https://beta-hub-8545…      │
   │  HTTPS              │                                http://118.175.0.249:8545   │
   ▼                     │  CometBFT RPC (+abci_query→TraceTx)  :26657                 │
 ┌──────────────┐        │  Cosmos REST (tx index, ethermint params)  :1317            │
 │  API server  │──────► │  CapsuleRegistry / ReleaseAttestor contracts (chain 400)    │
 │  (Fastify)   │        └─────────────────────────────────────────────────────────────┘
 │              │                  ▲ wallet-signed anchor txs (user's wallet, never server)
 │  ┌────────┐  │                  │
 │  │ Fork   │──┼──► Anvil child processes (hardfork london, 127.0.0.1 only)
 │  │ worker │  │
 │  └────────┘  │──► SQLite/libSQL (metadata) + content-addressed blob store (capsules)
 └──────────────┘
   ▲      ▲
   │      └── CLI `chainreplay` (CI usage, API key) ── also runs fully offline for capsule verify/replay
   └── Public REST API (OpenAPI)
```

- The **browser never calls ME endpoints directly** for data. The only HTTPS EVM endpoint is rate-limited, the raw-IP endpoints are HTTP (mixed content), and centralising calls lets us cache and rate-limit. The one exception is the user's **wallet**, which signs anchor transactions with its own RPC configuration.
- The **server never holds wallet keys.** It holds one Ed25519 *attestation* key that signs capsules and reports. That key has no on-chain funds.

## 3. Repository layout (pnpm workspace)

```
apps/
  web/            React 19 + Vite + TanStack Router/Query + Tailwind + shadcn/ui
  api/            Fastify 5 + zod (fastify-type-provider-zod) + @fastify/swagger (OpenAPI)
  cli/            `chainreplay` CLI (citty). Uses packages/client or runs offline with packages/*
packages/
  core/           domain types, evidence tiers, Result/Error types, config schema (zod)
  me-adapter/     ME network access: EvmRpc (viem), HubRest, CometRpc, TraceTx (ABCI+protobuf),
                  MeSdkAdapter (official meta-earth-js-sdk), endpoint pool (failover, rate limit, cache)
  decoder/        ABI registry, calldata/event/error decoding (Error, Panic, custom), selector DB
  replay/         Anvil orchestration (fork-at-tx, seed-from-prestate), receipt comparison, what-if
  profiler/       gas by opcode / call frame / (stretch) source line from structLogs + callTracer
  capsule/        ReplayCapsule schema, JCS canonicalisation, SHA-256, Ed25519, redaction, pack/unpack
  releaseguard/   corpus builder, differential runner, ABI/storage-layout/bytecode checks, verdicts
  client/         typed HTTP client for the public API (shared by web + cli)
contracts/        Foundry project: CapsuleRegistry, ReleaseAttestor, demo fixtures (evm_version=paris)
scripts/network-audit/   Phase 01 read-only probes (already present)
docs/
```

Dependency direction is one-way: `core` ← `me-adapter`, `decoder`, `capsule` ← `replay`, `profiler` ← `releaseguard` ← `api`, `cli`. Nothing in `packages/` imports from `apps/`.

## 4. ME network adapters (`packages/me-adapter`)

| Adapter | Transport | Used for | Notes |
|---|---|---|---|
| `EvmRpcClient` | viem `createPublicClient` with a custom chain `{id: 400, nativeCurrency: MEC/umec}` | Tier A data, historical `eth_call`, log scans | Splits log scans into ≤10k blocks and ≤10k results. Caches by block hash |
| `CometRpcClient` | fetch | `/status`, `/block`, `/tx`, `abci_query` | |
| `HubRestClient` | fetch | tx search, Cosmos tx, **Eth↔Cosmos hash correlation**, EVM and fee-market params | Uses `page`/`limit`, because `pagination.limit` is ignored |
| `TraceTxClient` | `abci_query /ethermint.evm.v1.Query/TraceTx` | Tier B traces (struct, callTracer, prestateTracer) | Builds the request from the tx's **original protobuf bytes** and same-block predecessors (proven in `trace-probe.mjs`). Capability-detected at startup and per endpoint |
| `MeSdkAdapter` | official `meta-earth-js-sdk` (vendored build, pinned commit) | Network status, Cosmos tx lookup, EVM contract info, historical `queryEvmContract`, (SHOULD) ME ID lookups | Isolated behind an interface because the SDK is unpublished and its Hub URLs are hard-coded. Its wallet module is **never** used server-side |
| `EndpointPool` | — | Failover HTTPS ↔ raw-IP, per-host token bucket (default 4 rps), exponential backoff on 403/429/5xx, circuit breaker, health stats | The audit found the HTTPS proxy can block a client for >1 h |

**Capability registry.** At boot and every 10 min, the adapter probes cheaply (`rpc_modules`, a 1-byte TraceTx sanity query, the `PUSH0` check) and publishes a capability map such as `{traceTx: 'raw-ip-only', debugNamespace: false, stateOverride: false, logsMaxSpan: 10000}`. Features read this map. They never assume.

## 5. Transaction investigation pipeline

```
input (0x eth hash | Cosmos hash | block:index)
  → resolve (HubRest correlation: eth hash ⇄ cosmos hash, height, index, predecessors)
  → tier A: tx + receipt + logs + block + Cosmos events      [legacy chain-100 receipt bug → flagged]
  → decode: function, args, events, revert (ABI registry: user-supplied / verified / selector DB)
  → tier B (if capability): callTracer + prestateTracer (+ structLogs on demand, step-limited)
  → else tier C: Anvil fork-at-tx → re-execute → compare receipt → local trace (debug_traceTransaction on Anvil)
  → explain: rule-based failure analysis (revert reason, panic code, OOG, insufficient balance,
             PUSH0/invalid opcode, nonce, access-control patterns) with tier-labelled evidence
```

Results are cached by `(evmChainId, txHash, tier, tracerConfig)`. Finalised data never changes because CometBFT has instant finality.

## 6. Replay engine (`packages/replay`)

- **Engine:** Foundry **Anvil** (verified on Windows 1.7.1). Always run with `--hardfork london`, because ME rejects `PUSH0`. Bind to `127.0.0.1` on a random free port. Use `--no-mining`, plus `--compute-units-per-second` and `--retries` to protect upstream.
- **Mode 1, fork-at-tx:** `--fork-url <evm> --fork-transaction-hash <hash>`. Anvil replays the same-block predecessors. Then impersonate the sender, set the block env (`evm_setNextBlockTimestamp` to the original block time, coinbase and base fee), send the same tx, mine, and compare. Verified: status, gasUsed, log topics and data matched.
- **Mode 2, offline from capsule:** start Anvil with no fork. Seed the capsule's `prestate` (`anvil_setCode`, `anvil_setStorageAt`, `anvil_setBalance`, `anvil_setNonce`), set the block env, then execute. This needs no ME access, which is what makes a capsule *portable and verifiable*. (Phase 02 spike. The matrix marks it NOT YET VERIFIED.) **Status 2026-12-17 (Task 06): PROVEN on 4 runs** — known-good `0x57a8…9b2f` and `0x4293…6e30` MATCH (status, exact gasUsed, logs), the reverted vault tx reproduces status+logs but diverges on gasUsed (Ethermint failed-tx accounting), and a recorded-fixture run matched with zero external fetch. Known quirk: Ethermint `prestateTracer` reports the sender nonce one lower than the tx nonce; the seed sets it to the tx nonce and records `prestate-nonce-adjusted`. The prestate must still be fetched once (TraceTx) or embedded in a capsule before replay. See `docs/OFFLINE_REPLAY_RESULT.md`.
- **Mode 3, what-if (tier D):** Mode 1 or 2, plus modified calldata, sender, value, block env or **patched code** (`anvil_setCode` with a candidate build). This is also what ReleaseGuard builds on.
- **Comparison:** status, return data, gasUsed (exact or Δ), logs (address, topics, data), storage diff (from prestate/poststate). The outcome is `MATCH`, `DIVERGENT(reason[])` or `NOT_COMPARABLE` (for example, a legacy receipt is missing).
- **Known divergence sources** (surfaced, not hidden): block timestamp and coinbase semantics, Ethermint precompiles or stateful modules not present in Anvil, and Cosmos-side effects (fees, ante handlers) that the EVM can't see.

## 7. ReplayCapsules (`packages/capsule`)

A capsule is a single gzip-compressed canonical JSON document (`*.rcap.json.gz`) with this shape:

```jsonc
{
  "format": "chainreplay.capsule/v1",
  "subject": { "network": {"hubChainId": "mechain_400-1", "evmChainId": 400}, "ethTxHash": "0x…",
               "cosmosTxHash": "…", "blockNumber": 5705856, "blockHash": "0x…", "txIndex": 1 },
  "environment": { "hardfork": "london", "blockContext": {"timestamp": …, "baseFee": "0x7", "coinbase": "0x…", "gasLimit": "0xffffffff"},
                   "tools": {"anvil": "1.7.1", "chainreplay": "x.y.z"} },
  "inputs":   { "tx": {from,to,nonce,gas,gasPrice,value,input,type,v,r,s}, "rawMsgEthereumTx": "base64…" },
  "state":    { "prestate": { "<addr>": {balance, nonce, code, storage{…}} }, "source": "B:prestateTracer" | "C:anvil" },
  "evidence": [ {"tier":"A","kind":"receipt","source":"endpoint-fingerprint","data":{…}},
                {"tier":"B","kind":"callTrace",…}, {"tier":"C","kind":"localReplay","comparison":"MATCH",…} ],
  "artifacts":{ "abis": {"0x…": [...]}, "sources": null },
  "notes":    { "title": "…", "description": "…", "tags": [] },
  "redactions": [ {"path":"notes.description","reason":"pattern:private-key"} ],
  "integrity":{ "contentHash": "sha256:…", "signatures": [ {"alg":"ed25519","keyId":"…","sig":"…"},
                {"alg":"eip191","signer":"0x…","sig":"…"} ], "anchor": {"chainId":400,"registry":"0x…","tx":"0x…"} }
}
```

- `contentHash` is SHA-256 over the **RFC 8785 (JCS)** canonical form of everything except `integrity`.
- Signatures: the server Ed25519 attestation and, optionally, the author's EIP-191 wallet signature over `contentHash`.
- Anchor: `CapsuleRegistry.anchor(contentHash, kind, uriHash)` on ME EVM. Only the hash and public metadata go on-chain.
- Import validation: a size limit, a strict zod schema, recomputed hash, signature check and replay in a sandbox. See THREAT_MODEL.

## 8. ReleaseGuard (`packages/releaseguard`)

Inputs: a **baseline** (a deployed address on ME, or an artifact) and a **candidate** (Foundry or Hardhat artifact JSON with `deployedBytecode`, ABI, and optionally `storageLayout` and `metadata`).

Checks:

1. **ME compatibility:** disassemble the candidate bytecode. Fail on `PUSH0` or other post-London opcodes, because ME rejects them. Read `metadata.settings.evmVersion`.
2. **ABI diff:** removed or changed functions, events and errors. Selector collisions.
3. **Storage-layout diff** (if `storageLayout` is present): slot or offset changes on retained variables. This is what breaks upgrades.
4. **Differential corpus replay:** build a corpus from the last N successful txs to the baseline (`eth_getLogs` and the Hub tx index), plus every capsule tagged for this contract. Run each corpus tx on a fork at its block with the baseline code and with `anvil_setCode(candidate)` at the same state. Compare status, return data, events and gas.
5. **Capsule regression:** a capsule for a *bug* must change outcome under the candidate. That proves the fix. A capsule for *expected behaviour* must stay unchanged.

Verdict policy (configurable): FAIL on a compatibility failure, a storage-layout break, or an unexpected status or event change. WARN on a gas increase over a threshold or an ABI addition. Otherwise PASS. The report is JCS-hashed and signed, and `ReleaseAttestor.attest(subjectCodeHash, reportHash, verdict)` can be anchored on ME. The CLI exits non-zero on FAIL, for CI.

## 9. Contracts (`contracts/`, Foundry, `evm_version = "paris"`)

- `CapsuleRegistry`: `anchor(bytes32 contentHash, uint8 kind, bytes32 uriHash)`. It emits `Anchored(contentHash, author, kind, uriHash, timestamp)`, is idempotent per hash, and has no admin and no funds.
- `ReleaseAttestor`: `attest(bytes32 codeHash, bytes32 reportHash, uint8 verdict, bytes32 releaseId)`. It emits `Attested`.
- Demo fixtures: `VaultV1` (with a deliberate bug), `VaultV2Broken` (regression) and `VaultV2Fixed`. Their transactions on ME testnet supply the live failing tx for the demo and the HARBOR "run records".
- CI asserts that no `PUSH0` appears in any deployed bytecode.

## 10. Persistence

- **Metadata:** SQLite through `@libsql/client` (N-API, Windows prebuilt) with **Drizzle ORM**. The schema is portable to Postgres for scale-out. Tables: users, workspaces, memberships, api_keys (hashed), investigations, capsules (hash, title, visibility, workspace), releaseguard_runs, anchors, endpoint_health.
- **Blobs:** a content-addressed directory (`data/blobs/sha256/ab/cd…`) for capsules, traces and reports. An S3-compatible store is optional.
- **RPC cache:** block-hash-keyed responses in SQLite plus Anvil `--cache-path`.

## 11. Authentication and workspaces

- **Sign-In with Ethereum (EIP-4361)** on chain 400, using a MetaMask-compatible wallet. There are no passwords. The session is an httpOnly, SameSite=Lax, Secure cookie, rotated on login.
- Workspaces with roles `owner`, `member` and `viewer`. Capsules are `private` by default (workspace), with optional `unlisted-link` or `public` visibility.
- CLI and CI use **API keys** scoped to a workspace (`cr_…`). Only a SHA-256 of the key is stored, and the key is shown once.
- Anonymous users can inspect public tx data (rate-limited) but cannot store anything.

## 12. API and CLI

- REST under `/v1`. The OpenAPI 3.1 spec is generated from zod. Key routes: `GET /v1/tx/:hash`, `POST /v1/replays`, `GET /v1/replays/:id`, `POST /v1/capsules`, `POST /v1/capsules/verify`, `POST /v1/releaseguard/runs`, `GET /v1/network/health`.
- Long jobs (replays, ReleaseGuard runs) are async. A `202` returns a job id, and progress comes through polling or SSE.
- CLI commands: `chainreplay inspect <hash>`, `replay <hash> [--offline capsule]`, `capsule create|verify|replay|anchor`, `guard --baseline <addr|artifact> --candidate <artifact> [--corpus N]`, `network health`.

## 13. Frontend

Routes: Home (paste hash) → Investigation (tabs: Overview, Call tree, Trace, Gas, State diff, Logs, Hub view) → Reproduce panel → Capsule (create, share, verify) → ReleaseGuard runs → Network health → Workspace settings.

Every panel header shows its evidence-tier badge and source. Accessibility: keyboard-navigable trees, colour plus text for status, and WCAG AA contrast.

## 14. Testing and CI/CD

- **Unit:** Vitest for `core`, `decoder`, `capsule` (golden JCS vectors), `releaseguard` rules and the protobuf codec.
- **Integration:** a local Anvil with deployed fixtures, covering the replay engine and ReleaseGuard end to end and offline.
- **Contract:** `forge test`, a `forge build` assertion that `evm_version=paris`, and a scan for `PUSH0`.
- **Live smoke (nightly or manual):** `scripts/network-audit/run-all.mjs` plus API smoke against testnet. Not part of required CI, because the upstream rate-limits.
- **Recorded fixtures:** captured real responses with provenance metadata (`recordedAt`, `endpoint`). The UI labels any fixture-backed view "RECORDED". Fixtures are never presented as live.
- **E2E (SHOULD):** Playwright on the demo flow.
- **CI:** GitHub Actions matrix `windows-latest` and `ubuntu-latest`. Steps: install, lint (ESLint and Prettier), typecheck, test, forge, build. Dependabot or Renovate. `pnpm audit` gating on high severity.

## 15. Deployment

- One Docker image (Node 22 LTS, Anvil binary, app). It runs on a small VM or container host. It cannot be serverless, because it needs child processes and long jobs. The static SPA goes on a CDN, or is served by the API.
- **Egress:** the server reaches both the HTTPS and raw-IP ME endpoints. Per-host request budgets are enforced.
- **Secrets:** only `SESSION_SECRET` and the Ed25519 attestation key, from env or files. No wallet keys.
- **Observability:** structured pino logs, a `/healthz` probe, and endpoint-health metrics shown in-app.

## 16. Non-functional targets

| Metric | Target |
|---|---|
| Tier-A inspection (cache miss) | p95 ≤ 3 s |
| Tier-B trace (callTracer) | p95 ≤ 5 s |
| Tier-C fork replay | p95 ≤ 30 s |
| Concurrent fork jobs | 2 (configurable). Queue beyond that |
| Upstream request rate | ≤ 4 rps per host, burst 8 |
| Capsule max size | 20 MB compressed, 100 MB expanded |
