# CHAINREPLAY security summary

**Review date:** 2026-12-20.
**Code reviewed:** commit `7a5b8fe`.
**Threat model:** [THREAT_MODEL.md](THREAT_MODEL.md).
**Scope:** the local web console, API, CLI and the core library, plus the two registry contracts.

**Design assumptions:** CHAINREPLAY runs on the user's own machine and binds to `127.0.0.1`. It never holds wallet keys, and it never signs or broadcasts transactions.

## Result by area

| Area | What was checked | Result |
|---|---|---|
| Secrets and environment | `git ls-files` and full git history for `.env`, `.secrets`, key and PEM files; pattern scan of tracked files for private keys, mnemonics and PEM blocks; owner email and Drive link | **PASS.** No secrets tracked, now or in history. `.secrets/` (the per-install Ed25519 capsule signing key, not a wallet key) and `.env*` are gitignored. The only "mnemonic" in the repo is a fake phrase in a redaction test |
| `.env.example` | Matches the variables the code reads | **FIXED this run.** It used to advertise `DATABASE_URL` and `SESSION_SECRET` for features that do not exist, and said to copy it to `.env`, which the app never loads. It now lists only real variables and holds no secret |
| Logs | Fastify serializer; core `console.log` use | **PASS.** Request logs keep only method, path and remote address: no bodies, headers or query values. No logging in core library code |
| Sensitive data in capsules | Redaction pipeline and preview; export blocks on detected secrets | **PASS** (unit-tested): detected private keys and mnemonic-like text block export, and the user sees a preview first |
| API validation | zod strict schemas on every route | **PASS.** Probes gave 400 for a short hash, a non-hex hash, traversal in `:hash` and `:id`, a bad bytes32, bad JSON, unknown body keys and an artifact name with a path; 413 for a 1.2 MB body |
| Untrusted file imports | Capsule import (gzip, size, ratio, strict schema, hash, signature); ABI and artifact input; ReleaseGuard report import | **PASS.** Caps: 20 MB compressed, 100 MB expanded, 1:20 ratio; ABI body 2 MB (API) and 1 MB (web); constructor arguments 64 entries and 64 KB |
| Gzip bombs | `gunzipSync` calls | **FIXED this run.** `readCapsuleJson` (stored capsules) gunzipped with no output cap; a later size check caught a 100 MB expansion, but only after it was all in memory. It now uses `maxOutputLength` like `importCapsule`, and a regression test fails without the fix. Import and report paths were already capped |
| Directory traversal | Capsule ids, static file serving | **PASS.** Ids must match `^(sha256:)?[a-f0-9]{64}$`. `/../.secrets/capsule-ed25519.pem` (raw, encoded and under `/assets`) returns the SPA's `index.html`, never the file (checked: no key material in any response) |
| RPC responses | ME adapter validation of JSON-RPC, receipts, Hub REST, protobuf | **PASS** (unit-tested with malformed fixtures). Chain data is treated as untrusted data |
| Rate limits | Outbound and inbound | **PARTIAL.** Outbound ME calls are throttled (≤ 4 req/s), cached, and fork replays are capped. **The API has no inbound rate limit or authentication**: it is designed for loopback only (`API_HOST` defaults to `127.0.0.1`, and the README says not to expose it) |
| Content Security Policy | Response headers | **PASS.** `default-src 'self'; script-src 'self'`; `object-src 'none'`; `frame-ancestors 'none'`; `base-uri 'none'`; plus `nosniff`, `no-referrer`, `X-Frame-Options: DENY` and a `Permissions-Policy`. 0 CSP violations in the browser run. `style-src` allows `'unsafe-inline'` (style attributes) |
| Dependencies | `pnpm audit --prod`, `pnpm audit` | **PASS:** no known vulnerabilities. No dependency was added or upgraded in this release |
| Unsafe shell execution | `child_process` use | **PASS.** Anvil and Forge are started with `spawn`/`spawnSync`, an argument array, `shell: false`, a minimal environment, loopback `--host 127.0.0.1` and a random port. No string-built commands |
| Contract access control | `CapsuleRegistry`, `ReleaseAttestor` | **PASS by design.** Both are admin-less with no owner, upgrade or funds. `anchor` is idempotent (the first submitter is kept); `attest` allows one record per report hash and rejects zero values and invalid verdicts. 32 Foundry tests including fuzz. **Limit:** anyone can submit, so a record proves *who submitted a hash*, not authorship or truth |
| Hash integrity | Capsule content hash (RFC 8785 JCS + SHA-256), Ed25519 signatures, ReleaseGuard report hash | **PASS.** A one-character edit gives `HASH_MISMATCH` (CLI exit 1); a corrupted container gives `INVALID_CONTAINER` |
| CLI input validation | Hash format, file size caps, JSON arguments | **PASS** (unit-tested). Bad `--candidate-args` gives exit 2 |
| Wallet and keys | Signing path | **PASS.** The app never asks for a key. On-chain writes are prepared as calldata and signed in the user's wallet. The server never signs or broadcasts |

## Residual risks (accepted, documented)

1. **No authentication or inbound rate limit on the API.** Safe only on loopback. Exposing it would let anyone trigger Anvil runs and live ME reads.
2. **TraceTx uses plain HTTP to a raw IP** (`118.175.0.249:26657`). The responses are not authenticated by TLS. They are used only as tier-B evidence and are labelled with their source.
3. **Per-install signing key.** A capsule or report signature proves which installation produced the file, not which person.
4. **Admin-less registries.** Anyone can anchor or attest any hash.
5. **`style-src 'unsafe-inline'`** remains for inline style attributes. Scripts are not affected.
6. **No linter** is configured (audit item P2-10, deferred).

## Changes made by this review

- `packages/core/src/capsule/storage.ts`: added a gunzip output cap, plus a regression test.
- `.env.example`: rewritten to list only real, non-secret variables.

No dependency was added or upgraded.
