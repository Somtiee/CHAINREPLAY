# CHAINREPLAY threat model (initial)

Method: asset and trust-boundary analysis with STRIDE per boundary. Status: Phase 01 draft. Review again before public deployment (Roadmap P5).

## 1. Assets

| Asset | Why it matters |
|---|---|
| Private workspace data: capsules, notes, unpublished ABIs and sources, ReleaseGuard reports | Confidential pre-release code and vulnerabilities |
| Server attestation key (Ed25519) | Forged capsule or report signatures destroy trust |
| Sessions and API keys | Workspace takeover |
| Upstream ME endpoint access | A ban or rate limit takes the product down. Abuse also hurts ME infrastructure |
| Host resources: CPU, RAM, disk, child processes | Denial of service through replay jobs |
| Integrity of diagnostics | Misleading output leads to wrong fixes or unsafe releases |
| On-chain anchors and attestations | Public, permanent record. Wrong data cannot be deleted |

**Not an asset (by design):** wallet seed phrases and private keys. CHAINREPLAY never receives them. Signing happens only in the user's wallet.

## 2. Trust boundaries

1. Browser or CLI → API (untrusted input).
2. API → ME endpoints (untrusted responses; the network may be manipulated over plain HTTP).
3. API → Anvil child process (it executes attacker-supplied bytecode).
4. Imported capsules and artifacts → parser and replay (fully untrusted files).
5. API → on-chain (through the user's wallet; permanent and public).
6. Third-party dependencies → everything (supply chain).

## 3. Threats and controls

| # | Threat | STRIDE | Controls | Phase |
|---|---|---|---|---|
| T1 | **Malicious transaction inputs** (huge calldata, odd hashes, injection through hash or address params) | T, D | zod validation: hash `^0x[0-9a-f]{64}$`, Cosmos hash `^[0-9A-F]{64}$`, checksummed addresses, block ranges ≤ 10k. Body size limit 1 MB (capsule upload 20 MB). Parameterised SQL through Drizzle. No user input in shell args (Anvil is spawned with an argv array, never a shell string) | P1 |
| T2 | **Untrusted ABIs and artifacts** (prototype pollution, ReDoS, gigantic ABIs, bytecode bombs) | T, D | Parse with `JSON.parse` plus a strict zod schema (no `__proto__`). Caps: 2k ABI entries, 1 MB per artifact, 48 KB bytecode. Decode with viem, never `eval`. Escape names in the UI (React default). No `dangerouslySetInnerHTML` | P2 |
| T3 | **RPC endpoint abuse**: users turning CHAINREPLAY into an open proxy or scanner, which gets us banned | D, E | No passthrough RPC. Only typed, bounded operations. Per-user and per-IP quotas (anonymous: 30 inspections/hour). Per-upstream token bucket (≤4 rps). Response cache keyed by block hash. Backoff on 403/429. Failover. The audit showed the proxy can ban us | P1 |
| T4 | **Upstream response tampering** (raw-IP endpoint is plain HTTP) | T, S | Cross-check critical facts: block hash and receipt from two endpoints when both are available. Store endpoint fingerprints in evidence. Prefer HTTPS when it is healthy. Label tier-B data from HTTP sources with its source. Capsules record which endpoint supplied each item | P2 |
| T5 | **Private workspace access** (IDOR, broken access control) | I, E | Every query is scoped by `workspace_id` from the session, with no client-supplied workspace for authorisation. Capsule IDs are random (UUIDv7) and are not the content hash, so hashes can't be enumerated. Public visibility requires an explicit opt-in. Authorisation tests for each route | P4 |
| T6 | **SIWE and session attacks** (replay, CSRF, fixation) | S | Server nonce (single use, 5 min). Validate domain, URI and chain ID 400. httpOnly, Secure, SameSite=Lax cookies. CSRF token on state-changing routes. Rotate the session on login | P4 |
| T7 | **Sensitive data in ReplayCapsules** (private keys, mnemonics, API keys, `.env` contents, personal data in notes or sources) | I | Redaction pipeline before hashing: detect 64-hex private-key patterns, BIP-39 word sequences (12/24 words of the wordlist), common API-key formats and emails in user text and attached sources. **Block** export when high-confidence secrets are found. The `redactions[]` log is included. Sources are excluded by default. A creation preview shows exactly what will be shared. Only hashes go on-chain | P2 |
| T8 | **Malicious imported capsules** (zip or JSON bombs, path traversal, hostile bytecode, forged signatures) | T, D, E | Single JSON document, so no archive extraction or paths. Decompression ratio cap 1:20 and a 100 MB ceiling. Schema validation. Recompute the hash and verify signatures **before** any execution. Replay only in sandboxed Anvil (T10). Unknown fields are rejected | P2 |
| T9 | **Forged "verified" capsules** | S, R | `contentHash` is recomputed, never trusted. Ed25519 server signature plus an optional author EIP-191 signature. The UI distinguishes "hash valid", "signed by CHAINREPLAY", "signed by 0x…" and "anchored at tx …". Attestation key rotation through `keyId` | P2 |
| T10 | **Resource exhaustion during simulation** (infinite loops, huge forks, many parallel jobs, giant traces) | D | Job queue with concurrency 2. Wall-clock timeout of 60 s that kills the process tree. Gas cap on what-if calls (block gas limit). Anvil bound to 127.0.0.1 on a random port, with `--compute-units-per-second`. structLog step limit (default 5k, max 50k). Trace size cap 50 MB. Per-workspace daily job quota. Temporary dirs cleaned. On Linux, a cgroup memory limit in the container | P2 |
| T11 | **Anvil process escape or port exposure** | E | Never bind to 0.0.0.0. Spawn with a minimal env (no secrets inherited). Run as a non-root container user. Pin the Anvil version and verify its checksum in the Docker build | P5 |
| T12 | **Incorrect or misleading diagnostics** | T (integrity) | Tier labelling (A/B/C/D) everywhere. Show DIVERGENT on mismatch instead of hiding it. "Approximate" badge for parent-state `eth_call`. ME-specific known-issue banners (legacy chain-100 receipts, ignored state overrides, London-only EVM). Explanations cite the evidence item they derive from. Golden tests on real captured txs | P2 |
| T13 | **Wrong or malicious on-chain anchors** | R, T | The contracts store only hashes plus the sender. Anchors are idempotent. The UI shows exactly the bytes32 to be signed. Users sign in their own wallet. No server-side keys means the server can't anchor on anyone's behalf | P3 |
| T14 | **Compromised third-party dependencies** | T, E | pnpm with a lockfile and `--frozen-lockfile` in CI. `onlyBuiltDependencies` allowlist (no arbitrary install scripts). Renovate plus `pnpm audit` and OSV scan. Minimal dependency set. The ME SDK is **vendored from a pinned commit** after review (it is unpublished on npm, so there is no registry integrity). SRI for any CDN asset (prefer none) | P1 |
| T15 | **Secrets leakage in logs** | I | pino redaction paths (cookie, authorization, apiKey). Never log request bodies of capsule uploads. Error messages sanitised before reaching clients | P1 |
| T16 | **XSS through decoded data** (strings from revert reasons, event data, token names) | T, E | React escaping. Strict CSP (`default-src 'self'`). Strings stay text and are never rendered as HTML or markdown | P2 |
| T17 | **SSRF through user-supplied RPC URLs** (if custom endpoints are allowed) | I, E | Phase 1–5: **no user-supplied endpoints** server-side. If added later: allowlist schemes and hosts, resolve and block private ranges, no redirects | — |

## 4. Residual risks and assumptions

- **Upstream availability:** ME endpoints are outside our control. The raw-IP TraceTx path may disappear. Mitigation: tier fallback and recorded mode. This can't be eliminated.
- **Plain-HTTP upstream:** traffic to `118.175.0.249` can be intercepted on path. We record provenance and cross-check, but cannot fully prevent this. We will ask organisers whether an HTTPS route for ABCI queries exists.
- **Replay fidelity:** Anvil is not Ethermint. Precompiles or Cosmos-module interactions may diverge. Every replay therefore compares with the receipt and reports divergence.
- **Single attestation key:** if it is compromised, rotate it (`keyId`) and publish revocation. A hardware or KMS key is out of scope for the hackathon.
- **Hackathon judging environment:** judges may use shared IPs that are already rate-limited by the ME proxy. That is outside our control, so the demo video is the fallback.
