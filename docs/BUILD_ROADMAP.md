# CHAINREPLAY build roadmap (HARBOR 2026)

**Hard deadline: 2026-12-21 15:59 UTC.** Internal freeze **2026-12-19 23:59 UTC**. Submit on **2026-12-20**, leaving a day of buffer. Today is 2026-12-06, so there are **13 working days** to the freeze.

> **Status 2026-12-16: behind schedule.** P1 has not started, so the dates below for P1–P4 are out of date. About 5 days 7 hours remain to the deadline and under 4 days to the internal freeze. The current reduced scope and dated plan are in [CONTINUE_HERE.md](CONTINUE_HERE.md) §6–7.

Rule: protect the core path (**inspection → genuine reproduction → ReplayCapsules → ReleaseGuard**). Nothing in SHOULD or STRETCH starts until every MUST item in the current phase passes its acceptance check.

## 1. Feature scope

### MUST BUILD (credible, functional submission)

| ID | Feature | Acceptance |
|---|---|---|
| M1 | Monorepo, strict TS, CI on Windows and Linux, lint, typecheck, tests | Green CI on both OSes |
| M2 | `me-adapter`: EvmRpc, CometRpc, HubRest, **TraceTx (ABCI)**, MeSdkAdapter, EndpointPool (failover, rate limit, cache), capability registry | Unit tests. Live smoke passes. Survives an HTTPS 403 by failing over to raw-IP |
| M3 | Tx inspection (tier A): eth or Cosmos hash → tx, receipt, logs, block, Hub correlation. Decoded calldata, events and revert with a user-supplied ABI. Legacy-receipt flag | Works on arbitrary recent testnet txs. p95 ≤ 3 s |
| M4 | Trace view (tier B): call tree plus prestate, with capability fallback to tier C | callTracer is shown for a live tx. With TraceTx disabled by config, it falls back to a local trace |
| M5 | Replay engine (tier C): Anvil fork-at-tx, re-execute, receipt comparison MATCH, DIVERGENT or NOT_COMPARABLE | Matches on ≥20 sampled live txs, including ones with same-block predecessors |
| M6 | ReplayCapsule v1: create (with redaction), export, import, verify (hash, signature), **offline replay from prestate** | A round-trip capsule verifies and replays with the network disabled |
| M7 | Contracts: CapsuleRegistry, ReleaseAttestor and Vault fixtures, `evm_version=paris`, deployed on ME testnet | Deployed addresses plus ≥10 tx records on chain 400 |
| M8 | Capsule anchoring through the user's wallet (MetaMask, chain 400) | The anchor tx appears on chain. The UI shows the "anchored" state from the event |
| M9 | ReleaseGuard v1: PUSH0/evmVersion check, ABI diff, differential corpus replay (baseline vs candidate), capsule regression, verdict, signed report, CLI exit code | The demo regression (`VaultV2Broken`) gives FAIL. `VaultV2Fixed` gives PASS and turns the bug capsule from failing to passing |
| M10 | Web UI for M3–M9 with evidence-tier badges | The demo script runs end to end without CLI |
| M11 | CLI: `inspect`, `replay`, `capsule create/verify/replay`, `guard` | Works on Windows cmd |
| M12 | Submission package: README, SUBMISSION.md, run records, 3–5 min English demo video, deployment | All HARBOR S1–S6 items ticked |

### SHOULD BUILD (moves judging scores)

| ID | Feature | Score lever |
|---|---|---|
| S1 | Gas profiler (by call frame and opcode) | Tech, Product |
| S2 | Failure explainer rules (revert, panic, OOG, insufficient funds, PUSH0, access control) | UX, Product |
| S3 | Network health panel (latency, availability, block time, capability map) | ME Application, Infrastructure track fit |
| S4 | SIWE auth plus workspaces plus private capsules plus API keys | Product, Tech |
| S5 | Public REST API with OpenAPI docs | Developer tools fit |
| S6 | Storage-layout diff in ReleaseGuard | Innovation, Product |
| S7 | ME ID enrichment of addresses (SDK identity module) | ME Application |
| S8 | GitHub Action wrapper for `chainreplay guard` | Product |
| S9 | Hosted deployment with HTTPS | UX (online experience entry) |

### STRETCH (only when the core is stable)

Source-level debugging (source maps), CosmWasm tx inspection, Rollapp (`mecheckin_401-1`) support, shareable public capsule gallery, AI-assisted explanation, IPFS capsule storage, VS Code extension, Hardhat plugin, Postgres deployment, multi-endpoint consistency proofs.

## 2. Schedule

| Phase | Dates (2026) | Deliverables | Exit gate |
|---|---|---|---|
| **P0 Foundation research** | Dec 6 | This document set and network-audit scripts | ✅ Review of architecture and matrix (**current gate**) |
| **P1 Skeleton and de-risk** | Dec 7–8 | M1, M2, M7 (contracts deployed early). Get faucet MEC. Vendor the SDK build. libSQL works on Windows | CI green. Contracts on ME testnet. TraceTx client ported from the probe with tests |
| **P2 Core investigation and replay** | Dec 9–11 | M3, M4, M5, M6. Spike: offline replay from prestate | M5 match-rate gate. Capsule offline replay passes |
| **P3 Release assurance** | Dec 12–14 | M8, M9, M11, S2 | Demo regression FAIL→PASS works through the CLI |
| **P4 Product surface** | Dec 15–17 | M10, S1, S3, S4, S5 | Full demo flow in the UI. Authorisation tests pass |
| **P5 Harden and ship** | Dec 18–19 | Security pass (THREAT_MODEL), fixture mode, deployment S9, docs, video recording, M12 | Freeze Dec 19 23:59 UTC |
| **Submit** | Dec 20 | Final commit tag `harbor-2026-final`, then the portal submission | Confirmation received |

## 3. Critical path and early de-risking

1. **Funded testnet account and contract deployment (P1).** The run records depend on it, and so does part of the ME Application score. Needs a team wallet and the faucet.
2. **TraceTx client (P1).** It is the most ME-specific capability, but it depends on an undocumented raw-IP endpoint. Ask organisers early (see HANDOFF blockers).
3. **Offline replay from prestate (P2).** It underpins the "portable, verifiable" claim. If it fails, capsules still verify by hash and signature and replay by fork, and the claim is downgraded in docs.
4. **Upstream rate limiting.** Build EndpointPool and caching first. Develop against recorded fixtures plus a local Anvil, not against the live testnet.

## 4. Cut list (in order, if behind schedule)

STRETCH → S8 → S7 → S6 → S4 (keep anonymous mode plus local storage) → S5 docs polish → S1 opcode-level view (keep frame-level). **Never cut** M3–M9.
