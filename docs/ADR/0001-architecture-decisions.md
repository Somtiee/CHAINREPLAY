# ADR 0001: Foundational architecture decisions

- **Status:** Proposed, pending team review at the Phase 01 gate
- **Date:** 2026-12-06
- **Context sources:** [ME_CAPABILITY_MATRIX.md](../ME_CAPABILITY_MATRIX.md), [HARBOR_REQUIREMENTS.md](../HARBOR_REQUIREMENTS.md)

## Context

CHAINREPLAY must investigate, reproduce and regression-test ME EVM transactions within 15 days of today, on infrastructure we don't control. The audit found:

- Public JSON-RPC has **no `debug_*` or `trace_*`**, but Ethermint `TraceTx` works through `abci_query`, only on a plain-HTTP raw-IP endpoint.
- The archive is complete from block 1. Historical `eth_call` works.
- **London-level EVM**: `PUSH0` is invalid, even though the chain config says otherwise.
- `eth_call` state overrides are ignored. `eth_getLogs` is capped at 10k blocks and 10k results.
- The HTTPS proxy rate-limits or blocks clients and filters ABCI TraceTx.
- The official JS SDK is unpublished on npm, browser-oriented, hard-codes raw-IP Hub URLs, and its `getTransaction` and `simulateGas` are Cosmos-level only.
- The dev machine runs Windows 11, Node 25.3, pnpm through npx, and Foundry 1.7.1. Anvil fork replay works on Windows.

## Decisions

### D1. TypeScript monorepo on pnpm workspaces; Node 22 LTS as the supported runtime

- **Chosen:** pnpm workspaces, TS `strict`, ESM, Node **22 LTS** in `engines` and `.nvmrc`. Development also works on Node 25.
- **Alternatives:** Nx or Turborepo (unnecessary orchestration for this size); npm workspaces (weaker strictness; we already depend on pnpm for the SDK build).
- **Why:** the SDK build already requires pnpm, and strict linking catches phantom dependencies. LTS gives judges a predictable runtime.

### D2. Backend: Fastify 5 + zod; frontend: React 19 + Vite SPA (not Next.js)

- **Why:** the backend must spawn and supervise Anvil child processes and run long jobs. That rules out serverless and edge runtimes, and favours a plain long-running Node server. Fastify gives schema-first validation and OpenAPI generation. A SPA keeps the frontend static and CDN-hostable, with no SSR complexity.
- **Rejected:** Next.js full-stack (route handlers on serverless can't host Anvil; mixing concerns); NestJS (heavy for the timeline).

### D3. EVM client library: viem in CHAINREPLAY code; ethers only inside the SDK adapter

- **Why:** viem has first-class typed ABI decoding (`decodeFunctionData`, `decodeErrorResult`, `decodeEventLog`) and custom-chain support, and is tree-shakeable. The official SDK bundles ethers v6, which stays encapsulated in `MeSdkAdapter`.

### D4. Official ME SDK: vendored, pinned build behind an adapter interface

- **Chosen:** build `openmetaearth/meta-earth-js-sdk@a56f3e93` from source (`pnpm --shamefully-hoist`, `vite build`), review it, and vendor `dist/` into `packages/me-sdk-vendor` with a provenance note and the declared MIT licence. Re-vendor deliberately.
- **Use for:** `getNetworkStatus`, `getNodeVersion`, Cosmos `getTransaction`, `getEvmContractInfo`, `queryEvmContract` (historical blockTag), and later identity lookups.
- **Don't use:** the wallet, signing, `deployEvmContract` and `executeEvmContract` modules server-side (key custody). Don't use `simulateGas` as "simulation", because it is Cosmos gas estimation for signed Cosmos tx bytes.
- **Why:** it demonstrates genuine use of the official SDK for the ME Application score without making the product depend on an unpublished package's network config.

### D5. Tier-B traces via Ethermint TraceTx over ABCI, capability-detected and never assumed

- **Chosen:** port `scripts/network-audit/trace-probe.mjs` into `TraceTxClient`. Build requests from the original `MsgEthereumTx` bytes, same-block predecessors and block context at `height-1`.
- **Fallback:** a local Anvil trace (tier C) when TraceTx is unreachable or filtered.
- **Why:** it is the only source of node-produced historical traces on ME. It is fragile (undocumented, plain HTTP), so it must degrade cleanly.

### D6. Local execution engine: Foundry Anvil (not Hardhat, not an in-process EVM) with `--hardfork london`

- **Evidence:** Anvil 1.7.1 on Windows forked chain 400 at a historical tx in about 3.3 s, replayed predecessors, and matched the on-chain status, gas and logs exactly.
- **Alternatives considered:**
  - **Hardhat (EDR) forking.** Also capable, but it needs Hardhat project scaffolding per fork, has no `--fork-transaction-hash` equivalent, and was not tested on ME. Kept as a STRETCH plugin target.
  - **In-process `@ethereumjs/evm` or revm-wasm.** Avoids child processes and works in browsers, but means rebuilding forking, state fetching and tracing ourselves. Not justified for 15 days. We may revisit it for browser-side offline replay.
- **Constraint:** all replays force London rules, matching ME's go-ethereum 1.10.26.

### D7. ReplayCapsule format: single canonical JSON (RFC 8785 JCS) + SHA-256 + Ed25519 / EIP-191, gzip

- **Why:** a single document avoids archive-extraction attack surface, and JCS gives deterministic hashing across languages. Embedding `prestate` makes offline replay possible. Only `contentHash` goes on-chain.
- **Rejected:** zip bundles (path traversal and zip bombs); CBOR (less inspectable for users); IPFS by default (availability and privacy concerns, so STRETCH).

### D8. On-chain component: two minimal, admin-less EVM contracts on ME (CapsuleRegistry, ReleaseAttestor), compiled with `evm_version = "paris"`

- **Why:** they give verifiable public commitments and HARBOR "run records" with no custody or upgrade risk. `paris` (or lower) is required because ME rejects `PUSH0`, and Solidity ≥0.8.20 defaults to shanghai.
- **Rejected:** CosmWasm registry (second toolchain; STRETCH); storing capsule data on-chain (privacy and cost).

### D9. Persistence: SQLite via `@libsql/client` + Drizzle, content-addressed blob directory

- **Why:** zero-ops, Windows-friendly (N-API prebuilt, so no native build tied to the Node ABI), and portable to Postgres. Blobs are immutable and hash-addressed.
- **To verify in P1:** a libSQL install on Windows with Node 22 and 25.

### D10. Authentication: SIWE (EIP-4361) wallet sign-in + workspace RBAC + hashed API keys

- **Why:** there are no passwords to protect, the wallet is already required for anchoring, and the API keys serve CLI and CI.

### D11. Upstream access policy: no browser-direct ME data calls; server-side EndpointPool with failover, rate limiting and permanent block-hash caching

- **Why:** we were blocked by the HTTPS proxy during the audit, the raw-IP endpoints are HTTP (mixed content), and CometBFT has instant finality, which makes caching safe.

### D12. Evidence tiers A/B/C/D are a first-class data type

- Every evidence item carries `{tier, kind, source, blockRef, collectedAt}`. The UI, API, CLI and capsules all render the tier. Comparison results are explicit (`MATCH`, `DIVERGENT`, `NOT_COMPARABLE`).

## Consequences

- Positive: an honest, ME-specific product with a clear fallback path. Every capability claim maps to a probe.
- Negative: dependence on an undocumented endpoint for the best experience, an extra step to vendor the SDK, and the child-process architecture needs a VM or container host.
- Follow-ups: confirm blockers with organisers (see HANDOFF), and re-run the network audit before submission and record the results in the matrix.
