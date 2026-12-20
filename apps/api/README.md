# CHAINREPLAY API and web console

The API (`apps/api`) is a Fastify 5 server that wraps `@chainreplay/core`; the
web console (`apps/web`) is a React 19 + Vite SPA served by the same server on
`http://127.0.0.1:8787`. There is no auth, no accounts, no database, no
workspace storage: capsules, replays, traces and ReleaseGuard reports are
files under `data/`.

## Build and run (Windows Command Prompt)

```bat
cd /d D:\CHAINREPLAY
set PATH=%USERPROFILE%\.foundry\bin;%PATH%
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

`pnpm build` (`scripts/build-all.mjs`) runs `forge build`, creates the local signing key if absent, and builds the
CLI, API and web console. `pnpm start` (`scripts/web-start.mjs`, aliases `pnpm dev` / `pnpm web:start`) builds anything
still missing, then starts the server.

Open `http://127.0.0.1:8787/` in a browser. `pnpm start` runs
`apps/api/dist/server.js`; the server serves `apps/web/dist` and the `/v1`
API on the same origin (so the strict CSP `connect-src 'self'` holds).

Development with hot reload (two terminals):

```bat
set PATH=%USERPROFILE%\.foundry\bin;%PATH%
pnpm api:build && pnpm api:start
pnpm web:dev
```

Vite dev server on `http://127.0.0.1:5173` proxies `/v1` and `/healthz` to
`http://127.0.0.1:8787`.

`anvil` is resolved from `ANVIL_BIN`, then `%USERPROFILE%\.foundry\bin\anvil.exe`,
then `PATH`. Contract artifacts for ReleaseGuard are read from
`contracts/out/<Name>/<Name>.json` (run `forge build` first).

## Environment (optional, no secrets)

| Variable | Default | Meaning |
|---|---|---|
| `API_HOST` | `127.0.0.1` | Bind host (loopback by default) |
| `API_PORT` | `8787` | Listen port |
| `API_LOG_LEVEL` | `info` | pino log level; request bodies are never logged |
| `CHAINREPLAY_DATA_DIR` | `data` | Root for `cache/`, `capsules/`, `replays/`, `traces/`, `releaseguard/` |
| `CHAINREPLAY_WEB_DIST` | `apps/web/dist` | Built SPA directory |
| `CHAINREPLAY_OFFLINE` | unset | `1` disables live ME network calls |
| `ME_EVM_RPC_URL`, `ME_SDK_EVM_RPC_URL`, `ME_HUB_REST_URL`, … | `.env.example` defaults | Read-only ME endpoints (same as CLI) |
| `CAPSULE_SIGNING_KEY_PATH` | `.secrets/capsule-ed25519.pem` | Ed25519 attestation key (non-wallet); if absent reports/capsules are unsigned |

## API routes

All responses are JSON; errors are `{ "error": { "code", "message" } }`.
Bodies are limited to 1 MB (capsule upload 20 MB, guard artifact upload 2 MB).
Every response carries a strict CSP (`default-src 'self'`, `script-src 'self'`).

| Method | Path | Purpose |
|---|---|---|
| GET | `/healthz` | Liveness |
| GET | `/v1/meta` | Chain 400 metadata, deployed contract addresses (from `docs/RUN_RECORDS.md`), wallet chain config, ABIs |
| GET | `/v1/tx/:hash?recorded=0\|1` | Tier-A inspection (`recorded=1` uses recorded fixtures, labelled RECORDED) |
| POST | `/v1/tx/:hash/inspect` `{abi, abiAddress?, recorded?}` | Same inspection, decoded with a caller-supplied ABI or Foundry/Hardhat artifact (2 MB cap) for this request only; nothing is stored. Invalid ABI → 400 `ABI_INVALID` |
| GET | `/v1/tx/:hash/trace` | Call tree: tier B via TraceTx `callTracer`, falling back to tier C local fork trace; cached under `data/traces/` |
| POST | `/v1/replays` `{hash}` | Fork replay (tier C); result stored under `data/replays/<hash>.json` |
| GET | `/v1/replays/:hash` | Last stored replay result |
| GET | `/v1/capsules` | Stored capsules (`data/capsules/`) |
| POST | `/v1/capsules/preview` | Redaction preview for a draft capsule (no file written) |
| POST | `/v1/capsules` | Create capsule from a tx (tier-A + prestateTracer), redaction-blocked on secrets, signed if key present |
| POST | `/v1/capsules/verify` | `{capsuleBase64}` or raw gzip body; verifies size/ratio/schema/hash/signatures |
| GET | `/v1/capsules/:id` | Stored capsule document + verification |
| GET | `/v1/capsules/:id/download` | `*.rcap.json.gz` download |
| POST | `/v1/capsules/:id/replay` | Offline replay on non-forked loopback Anvil (Task 06 PROVEN path) |
| GET | `/v1/releaseguard/artifacts` | Built vault artifacts (`contracts/out`) |
| POST | `/v1/releaseguard/runs` | `{baseline:{name}\|{artifact}, candidate:{name}\|{artifact}}` → checks, ABI diff, tier-D replay cases, signed report |
| GET | `/v1/releaseguard/runs`, `/v1/releaseguard/runs/:id` | Stored runs (`data/releaseguard/`) |
| POST | `/v1/anchors/prepare` | Returns `{chainId:400, contract, calldata, value:"0", object}` for `CapsuleRegistry.anchor` or `ReleaseAttestor.attest`; never signs or broadcasts |
| GET | `/v1/anchors/state?kind=capsule\|attestation&bytes32=0x…` | Reads `isAnchored` / `isAttested` through the read-only adapter |
| GET | `/v1/network/health` | Chain ID, `rpc_modules`, Hub `/status`, TraceTx reachability, endpoint counters |

## Web console pages

- `/` — landing/overview (honest feature description, no fabricated metrics).
- `/app` — console: tx lookup input, ME network status, quick actions, deployed contracts, stored capsules and ReleaseGuard runs.
- `/inspect` and `/inspect/:hash` — tier-A overview, decoded calldata/events/revert, tier B/C call tree, receipt logs.
- `/replay` and `/replay/:hash` — Replay Studio: comparison banner, reasons, on-chain vs local receipt, Anvil and block environment.
- `/capsules` — create with redaction preview/block, download, upload & verify, list stored, offline replay, anchor through the wallet.
- `/guard` — pick baseline/candidate artifacts (presets for VaultV1 → VaultV2Broken FAIL / VaultV2Fixed PASS), checks, ABI diff, replay cases, verdict, report hash/signature, attest through the wallet.
- `/network` — ME testnet status and endpoint counters.

Every panel shows its evidence tier (A/B/C/D) and whether data is LIVE or
RECORDED. Theme switching (dark graphite default, light off-white) is stored
per viewer in `localStorage`.

## Anchoring through Rabby / EIP-1193

The "Anchor" and "Attest" dialogs build calldata through
`POST /v1/anchors/prepare`, show the exact contract, calldata and value (0),
then use the browser wallet's `eth_requestAccounts`,
`wallet_switchEthereumChain` (0x190) / `wallet_addEthereumChain` and
`eth_sendTransaction`. The server never signs or broadcasts. On-chain state is
read back with `isAnchored` / `isAttested` through the API. Without a browser
wallet the dialog says so honestly and offers a read-only state check.

## Tests and screenshots

```bat
pnpm typecheck
pnpm test
node scripts\screenshots.mjs
```

`apps/api/src/api.test.ts` covers the routes offline with injected services.
`scripts/screenshots.mjs` drives the built console with Playwright Chromium
and writes PNGs to `docs/screenshots/`, failing if any viewport has horizontal
overflow.

## Limitations

- No accounts, workspaces, API keys, database or GitHub Actions (approved §6
  reduced scope).
- TraceTx is only reachable on the raw-IP endpoint; when it is filtered or
  unreachable the call tree falls back to a tier-C local fork trace.
- ReleaseGuard differential replay is tier D on deterministic seeded state.
- The anchor flow is prepared and wired to EIP-1193; sending requires the
  owner's wallet on chain 400 and was not exercised against a real wallet in
  this environment (no browser wallet installed in the test browser).
