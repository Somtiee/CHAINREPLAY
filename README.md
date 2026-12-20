# CHAINREPLAY

**Inspect. Replay. Resolve. Ship with confidence.**

CHAINREPLAY is a transaction-debugging, replay and release-assurance toolkit for **MetaEarth (ME) EVM** smart contracts.
Paste a transaction hash, see what happened and why it failed, reproduce it locally, package the evidence as a
verifiable **ReplayCapsule**, and gate the next contract release with **ReleaseGuard** before you deploy it.

- Built for **MetaEarth HARBOR 2026**, track *Developer Tools and Infrastructure*.
- Team **VINDIAMOND**, team leader ME ID **2611291382035**.
- Network: **ME testnet, EVM chain ID 400** (`mechain_400-1`). Testnet only; no real funds.

---

## 1. Problems solved, and for whom

CHAINREPLAY is for Solidity developers and auditors building on ME's Ethermint-based EVM, where the usual Ethereum
debugging tools are missing or misleading:

| Problem on ME | What CHAINREPLAY does |
|---|---|
| No `debug_*` / `trace_*` RPC, so failed transactions are hard to diagnose | Decodes calldata, events and revert reasons, and fetches the **node's own** call trace through Ethermint `TraceTx` over CometBFT `abci_query` |
| `eth_call` state overrides are silently ignored | Does what-if and reproduction runs on a **local Anvil** instead, never with fake overrides |
| A bug report is a screenshot and a hash; nobody can reproduce it | A **ReplayCapsule** packs the tx, receipt, block context and the node's prestate into one signed, content-hashed file that replays **offline** |
| `PUSH0` is rejected on ME, but solc ≥ 0.8.20 emits it by default | **ReleaseGuard** scans bytecode for PUSH0 and post-London opcodes before deployment |
| A "fix" can silently break other behaviour | ReleaseGuard replays a scenario corpus on baseline and candidate code with identical state and returns **PASS / WARN / FAIL** |
| "Trust me, it passed" | Capsule and report hashes can be committed on ME via the `CapsuleRegistry` and `ReleaseAttestor` contracts |

## 2. Evidence tiers (shown on every panel)

| Tier | Meaning | Source |
|---|---|---|
| **A** | Historical record: tx, receipt, logs, block | ME EVM JSON-RPC + Hub REST |
| **B** | Historical execution trace produced by the ME node | Ethermint `TraceTx` (`callTracer`, `prestateTracer`) |
| **C** | Local reproduction on forked or prestate-seeded state | Loopback Anvil |
| **D** | Fresh simulation with modified code or inputs | Loopback Anvil + `anvil_setCode` |

Tiers are never merged. Recorded fixtures are labelled **RECORDED**; live data is labelled **LIVE**. Gas estimation is
never presented as a replay.

## 3. Architecture

```
apps/web  (React 19 + Vite SPA) ──HTTP──►  apps/api (Fastify 5 + zod, 127.0.0.1 only)
apps/cli  (chainreplay command) ─────────►  packages/core
                                              ├─ me-adapter   ME EVM RPC, Hub REST/RPC, TraceTx protobuf client,
                                              │               endpoint pool (≤4 req/s), disk cache
                                              ├─ decoder      validated ABI registry; calldata/event/revert decoding
                                              ├─ replay       Anvil fork replay, offline prestate replay, receipt comparison
                                              ├─ capsule      ReplayCapsule v1: RFC 8785 JCS, SHA-256, Ed25519, gzip, limits
                                              └─ releaseguard ME opcode check, ABI diff, differential replay, signed report
contracts/ (Foundry, Solidity 0.8.24, evm_version = paris)
data/      (gitignored) capsules, reports, traces and cache, as files named by SHA-256
```

- No accounts, no database, no cloud services.
- The server is **read-only** towards ME: it never signs or broadcasts.
- On-chain writes happen only from the user's own wallet.

## 4. Features

- **Inspect (tier A).**
  - Transaction, receipt, logs, block and the Cosmos wrapper. The Cosmos tx hash is correlated with the Ethereum hash.
  - Decoding against the compiled ABI. The deployed `VaultV2Fixed` ABI is registered automatically.
  - For other contracts, paste or upload their ABI or artifact on the **Decoded** tab (used for that request only, not stored), or pass `--abi` in the CLI.
  - Without an ABI, known ERC-20 / ERC-721 / ERC-1155 / WETH9 / Ownable signatures are decoded and marked **standard**: a match does not prove the contract implements that standard.
  - Contract-creation transactions show the created address, not a selector.
  - The revert reason is recovered with a parent-block `eth_call`, labelled *approximate*.
- **Call tree (tier B, fallback C).** The node's `callTracer` via `TraceTx`. If that endpoint is unavailable, a local fork trace is labelled tier C.
- **Replay Studio (tier C).**
  - Re-executes the tx on a loopback Anvil fork with the original timestamp, coinbase and base fee.
  - Compares status, exact `gasUsed` and logs, and returns **MATCH / DIVERGENT / NOT_COMPARABLE** with reasons.
- **ReplayCapsules.** Create (with a redaction preview), export, import, verify and **replay offline** (non-forked Anvil seeded from the node's prestate). See §11.
- **ReleaseGuard.** Static checks, ABI diff, differential replay and a signed verdict. Accepts Foundry/Hardhat artifacts, and artifacts with only creation `bytecode` (the ME SDK format) when you pass the constructor arguments. See §12.
- **Anchor / attest.** Prepares `CapsuleRegistry.anchor` / `ReleaseAttestor.attest` calldata for the user's wallet on chain 400.
- **Network status.** Chain ID, Hub height and TraceTx reachability.

## 5. ME Network integration

| Item | Value |
|---|---|
| EVM chain ID | 400 (`0x190`); Hub chain `mechain_400-1` |
| EVM RPC | `https://beta-hub-8545.explorer-testnet.me` |
| Hub RPC / REST | `https://beta-hub-26657.explorer-testnet.me` / `https://beta-hub-1317.explorer-testnet.me` |
| TraceTx (tier B) | `http://118.175.0.249:26657`: raw-IP, plain HTTP, read-only, server-side only. The HTTPS proxy blocks this path |
| Explorer | `https://www.explorer-testnet.me` |

ME-specific behaviour handled in code:
- `PUSH0` rejection.
- No `debug_*` / `trace_*` methods.
- Ignored `eth_call` overrides.
- `eth_getLogs` 10,000-block cap.
- Cosmos ↔ Ethereum hash mapping.
- Ethermint failed-tx gas accounting, which is reported as DIVERGENT rather than hidden.
- Proxy rate limits: throttled to ≤ 4 req/s and cached.

Details: [`docs/ME_CAPABILITY_MATRIX.md`](docs/ME_CAPABILITY_MATRIX.md).

The official `meta-earth-js-sdk` is **not** used at runtime. It is not published on npm, and its transaction and gas
helpers are Cosmos-only. We probed it in `scripts/network-audit/sdk-probe.mjs`.

**On-chain records** (all verified read-only; full detail in [`docs/RUN_RECORDS.md`](docs/RUN_RECORDS.md)):

| Contract | Address on chain 400 |
|---|---|
| `CapsuleRegistry` | [`0x9085f251f2818af189d99F00891563B43aBaa388`](https://www.explorer-testnet.me/address/0x9085f251f2818af189d99F00891563B43aBaa388) |
| `ReleaseAttestor` | [`0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa`](https://www.explorer-testnet.me/address/0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa) |
| `VaultV2Fixed` | [`0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc`](https://www.explorer-testnet.me/address/0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc) |

There are 3 deployments plus 4 vault transactions, including one deliberate revert
[`0x6460…2f34`](https://www.explorer-testnet.me/tx/0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34)
(`withdraw(0)` → `ZeroAmount()`). ReplayCapsule `sha256:a8ea…a46b` (the capsule of that reverted tx, in `docs/evidence/`) is anchored in
`CapsuleRegistry` by tx
[`0x30fe2dc2…b0e8`](https://www.explorer-testnet.me/tx/0x30fe2dc2b6b82daa04db315c9f837427bfa121388391b2737b1457bcda0cb0e8)
(block 5,946,563). The ReleaseGuard PASS report `sha256:913f…5724` (VaultV1 → VaultV2Fixed) is attested in `ReleaseAttestor`
by tx [`0x870ca7b8…6373`](https://www.explorer-testnet.me/tx/0x870ca7b8566002a56af889a21d3bb41c7fa35e9ef135f40f423ca14441a76373)
(block 5,946,592). Its `codeHash` equals the keccak256 of the code live at `VaultV2Fixed`. Details:
[`docs/ONCHAIN_EVIDENCE.md`](docs/ONCHAIN_EVIDENCE.md) and `RUN_RECORDS.md` §12.

## 6. Contracts

| Contract | Role | On ME |
|---|---|---|
| `CapsuleRegistry` | Admin-less, idempotent `anchor(bytes32 contentHash, uint8 kind, bytes32 uriHash)`; first submitter recorded | Deployed |
| `ReleaseAttestor` | Admin-less `attest(bytes32 codeHash, bytes32 reportHash, uint8 verdict, bytes32 releaseId)`; verdict 0 PASS, 1 WARN, 2 FAIL; one attestation per report hash | Deployed |
| `VaultV2Fixed` | Correct demo vault | Deployed |
| `VaultV1`, `VaultV2Broken` | **Intentionally buggy** local fixtures for the ReleaseGuard demo | Not deployed (by decision) |

Solidity 0.8.24, `evm_version = "paris"`, optimizer 200 runs, no CBOR metadata. Live bytecode of all three
deployments is byte-identical to `contracts/out`, and none contains executable `PUSH0`.

### What an on-chain commitment proves

The registries accept public submissions from any account. A recorded `anchor` or `attest` proves only that **a
specific sender submitted a specific hash at a specific block**.
- It does **not** prove who authored the capsule or report.
- It does **not** prove that the content is true.
- A ReleaseGuard PASS is **not a security audit**.

Trust an attestation only as far as you trust the attesting address.

## 7. Local installation (Windows Command Prompt)

Prerequisites:

| Tool | Version used | Notes |
|---|---|---|
| Node.js | 22 or newer (tested with 25.3.0) | |
| pnpm | 10.30.1 | `corepack enable` or `npm i -g pnpm@10.30.1` |
| Foundry | 1.7.1 (`forge`, `anvil`, `cast`) | Required for contract artifacts, replay, capsule replay and ReleaseGuard. Install via [getfoundry.sh](https://book.getfoundry.sh/getting-started/installation) |
| Git | any | |

```bat
git clone <repository-url> chainreplay
cd chainreplay
set PATH=%USERPROFILE%\.foundry\bin;%PATH%
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Then open **http://127.0.0.1:8787/**.

`pnpm build` runs these steps in order:
1. `forge build` (creates `contracts/out`, which the API, CLI and ReleaseGuard read);
2. generates a local **non-wallet** Ed25519 signing key at `.secrets\capsule-ed25519.pem` if none exists;
3. bundles the CLI and API, and builds the web console.

`pnpm start` (alias `pnpm dev`) also builds anything still missing before it starts, so a fresh clone can go
straight from `pnpm install` to `pnpm start`.

## 8. Environment configuration

**No configuration is required.** The ME testnet endpoints are built in. CHAINREPLAY reads **process environment
variables only**; it does not load a `.env` file. Override with `set NAME=value` in the same Command Prompt before
`pnpm start`. `.env.example` lists the endpoint variables.

| Variable | Default | Purpose |
|---|---|---|
| `API_PORT` / `API_HOST` | `8787` / `127.0.0.1` | Web/API listen address (keep it on loopback) |
| `CHAINREPLAY_OFFLINE` | unset | `1` = no live ME calls; recorded fixtures only |
| `CHAINREPLAY_DATA_DIR` | `data` | Where capsules, reports, traces and cache are stored |
| `ME_EVM_RPC_URL`, `ME_HUB_RPC_URL`, `ME_HUB_REST_URL` | HTTPS endpoints above | Read-only ME endpoints |
| `ME_SDK_EVM_RPC_URL`, `ME_SDK_HUB_RPC_URL`, `ME_SDK_HUB_REST_URL`, `ME_TRACE_RPC_URL` | `http://118.175.0.249:*` | Raw-IP fallbacks and the TraceTx endpoint |
| `CAPSULE_SIGNING_KEY_PATH` | `.secrets\capsule-ed25519.pem` | Local Ed25519 key (not a wallet key) |
| `ANVIL_BIN`, `FORGE_BIN` | Foundry user install, then `PATH` | Explicit Foundry binaries |

Never put a wallet private key or recovery phrase anywhere in this project. Nothing in CHAINREPLAY asks for one.

## 9. Development startup

```bat
pnpm start
```

This serves the built web console and the API on `http://127.0.0.1:8787/`. After you change source code, run
`pnpm build` again; `pnpm start` only builds outputs that do not exist yet.

Hot-reload UI development uses two Command Prompts:

```bat
:: terminal 1
pnpm start
:: terminal 2
pnpm web:dev
```

Vite serves `http://127.0.0.1:5173` and proxies `/v1` to port 8787.

## 10. Build and test

```bat
pnpm typecheck
pnpm test
pnpm contracts:check
pnpm build
```

| Command | What it checks |
|---|---|
| `pnpm typecheck` | Strict TypeScript across `packages/core`, `apps/api`, `apps/cli`, `apps/web` |
| `pnpm test` | Vitest: 267 tests pass, 8 are skipped by design. The skipped ones are opt-in live-network tests (`CHAINREPLAY_LIVE=1`, `CHAINREPLAY_RUN_FORK_TESTS=1`, `CHAINREPLAY_RUN_SPIKE_TESTS=1`) and one Anvil-unavailable branch. Tests use recorded fixtures and do not hit the live RPC. Set `CHAINREPLAY_OFFLINE=1` to be strict |
| `pnpm contracts:check` | `forge fmt --check`, `forge build`, `forge test -vvv` (32 tests incl. fuzz and differential), opcode-aware PUSH0 scan, decoder self-test |
| `pnpm build` | Everything in §7 |

## 11. ReplayCapsules

A ReplayCapsule (`*.rcap.json.gz`) is one gzip-compressed canonical JSON document (`chainreplay.capsule/v1`). It holds:
- the tx and receipt (tier A);
- the block context;
- the node's `prestateTracer` state (tier B);
- notes and redaction records.

`contentHash` is SHA-256 over the RFC 8785 canonical content, and the capsule is signed with this install's Ed25519
key. On import, size limits apply (20 MB compressed, 100 MB expanded, 1:20 ratio), the strict schema rejects
unknown fields, and the hash and signatures are checked.

```bat
node apps\cli\dist\index.js capsule create --tx 0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34 --abi contracts\out\VaultV2Fixed.sol\VaultV2Fixed.json --out my.rcap.json.gz
node apps\cli\dist\index.js capsule verify my.rcap.json.gz
node apps\cli\dist\index.js capsule replay my.rcap.json.gz
```

`capsule replay` runs on a **non-forked** Anvil with no network access (tier C). `capsule create` reads the live
network (tier A record and the node's tier-B prestate).

A real capsule to try: `docs\evidence\capsule-vault-withdraw0-revert.rcap.json.gz`. Verification gives
`VALID`. Offline replay gives `DIVERGENT`: status and logs agree, but gasUsed differs because of Ethermint's
failed-tx gas accounting.

## 12. ReleaseGuard

ReleaseGuard compares a **candidate** build against a **baseline**:
1. ME compatibility: `PUSH0` / post-London opcodes, metadata `evmVersion`;
2. ABI diff, including selector collisions;
3. differential replay of a scenario corpus on identical seeded state (tier D);
4. a JCS-hashed, Ed25519-signed report.

Exit codes: **PASS 0, WARN 0, FAIL 2**, so it can gate a script.

```bat
node apps\cli\dist\index.js guard --baseline contracts\out\VaultV1.sol\VaultV1.json --candidate contracts\out\VaultV2Broken.sol\VaultV2Broken.json
node apps\cli\dist\index.js guard --baseline contracts\out\VaultV1.sol\VaultV1.json --candidate contracts\out\VaultV2Fixed.sol\VaultV2Fixed.json --report-out report.rguard.json.gz
```

The first gives **FAIL** (partial withdrawal regressed); the second gives **PASS** (full withdrawal fixed, the rest
preserved).

For an artifact that has creation `bytecode` but no `deployedBytecode`, add `--candidate-args` / `--baseline-args`
with the constructor arguments as a JSON array (inline or a `.json` file). ReleaseGuard runs the constructor on a
local non-forked Anvil to get the runtime code and says so in the report; it never guesses arguments. In the web console: **ReleaseGuard** → choose baseline and candidate → **Run ReleaseGuard**.

The behavioural corpus is written for the bundled vault fixtures. For your own contracts you get the opcode and ABI
checks, plus regression cases from ReplayCapsules tagged for the corpus.

## 13. CLI

```bat
node apps\cli\dist\index.js --help
node apps\cli\dist\index.js inspect <tx-hash> [--recorded] [--abi <artifact.json>]
node apps\cli\dist\index.js replay <tx-hash>
node apps\cli\dist\index.js capsule create|verify|replay ...
node apps\cli\dist\index.js guard --baseline <artifact.json> --candidate <artifact.json> [--report-out <file>] [--attest-release-id <0x…>]
node apps\cli\dist\index.js network health
```

`pnpm chainreplay <args>` is equivalent (no `--` separator). Every command prints its evidence tier. `--json` gives machine-readable
output where supported.

## 14. Troubleshooting

| Symptom | Fix |
|---|---|
| `forge` / `anvil` not found | `set PATH=%USERPROFILE%\.foundry\bin;%PATH%`, or `set FORGE_BIN=…` / `set ANVIL_BIN=…` |
| `EADDRINUSE` on start | Port 8787 is busy: `set API_PORT=8797 && pnpm start` |
| "Artifact … is not built; run forge build" | Run `pnpm build` |
| UI shows an old version after a code change | Run `pnpm build`, then restart `pnpm start` |
| Network status "unreachable" / HTTP 403 | The ME HTTPS proxy rate-limits bursts. Wait a few minutes, or use recorded examples (`set CHAINREPLAY_OFFLINE=1`) |
| Call tree falls back to tier C | `TraceTx` needs `http://118.175.0.249:26657`; if your network blocks plain HTTP to that IP, the local fork trace is used and labelled C |
| Capsules show "unsigned" | `.secrets\capsule-ed25519.pem` is missing; `pnpm build` creates it |

## 15. Known limitations

- **Testnet only** (chain 400).
- **External RPC dependence.** Live features need the ME testnet endpoints. The HTTPS proxy rate-limits bursts (it blocked this machine for over an hour after about 1,000 requests), so the client throttles to ≤ 4 req/s and caches. Without the network, only recorded examples, stored capsules and local ReleaseGuard runs work.
- **Historical trace availability.** Tier B traces come from Ethermint `TraceTx`, which answered only on the raw-IP, plain-HTTP endpoint `http://118.175.0.249:26657`. The organisers have not said it will stay up. When it is unreachable, the call tree falls back to a local tier C trace, and new capsules cannot include the node's prestate. Receipts are unavailable for 42 early transactions (blocks 940,387–945,202); they work from block 5,195,657.
- **Off-chain simulation limits.** Replay (tier C) and ReleaseGuard (tier D) run on local Anvil, not on ME. ME's `eth_call` ignores state overrides, so what-if runs are local only. Exact MATCH is shown on 2 of our transactions plus 4 third-party transactions; 5 third-party replays were DIVERGENT on gasUsed only, consistent with ME not deducting SSTORE refunds (a hypothesis, not confirmed). Reverted transactions reproduce status and logs, but gasUsed is DIVERGENT (Ethermint charges failed transactions differently). This is reported, not hidden. No large-sample match rate has been measured.
- **Registry authorship.** `CapsuleRegistry` and `ReleaseAttestor` are admin-less and accept any sender. A record proves that an address submitted a hash at a block. It does not prove who authored the capsule or report, or that its content is true. The anchor's `author` field is the first anchoring account.
- Offline capsule replay needs the prestate captured from the node at creation time.
- The ReleaseGuard behavioural corpus covers the bundled vault scenarios; general contracts get static checks and capsule-based cases only.
- Capsule and report signatures come from a **per-install** key. They show that this installation produced the file, not who the author is.
- `VaultV1` / `VaultV2Broken` are deliberately broken and exist only locally. The FAIL/PASS demo is tier D (local simulation).
- The server has no authentication and is designed for **127.0.0.1**. Do not expose it publicly as-is.
- The two recorded on-chain transactions were signed in Rabby through Foundry's browser wallet (`cast send --browser`). The in-app wallet button and the anchor/attest dialogs (EIP-1193) are tested only against a mock provider, not a live wallet.
- A ReleaseGuard skipped differential replay (`--no-replay`) still shows the check as PASS; read the warnings (open issue I-5 in `docs/EXTERNAL_CONTRACT_TEST_REPORT.md`). The web ReleaseGuard page offers only the bundled vault artifacts; use the CLI or API for your own (I-3).
- Not implemented: accounts, workspaces, hosted demo, opcode-level gas profiler, storage-layout diff, official SDK runtime integration.
- Optional screenshot tooling (`scripts\screenshots.mjs`) needs a separately installed `playwright-core`; see the script header.

## Further reading

[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) ·
[`docs/RUN_RECORDS.md`](docs/RUN_RECORDS.md) · [`docs/ONCHAIN_EVIDENCE.md`](docs/ONCHAIN_EVIDENCE.md) ·
[`docs/TASK07_CAPSULE.md`](docs/TASK07_CAPSULE.md) · [`docs/TASK08_RELEASEGUARD.md`](docs/TASK08_RELEASEGUARD.md) ·
[`apps/cli/README.md`](apps/cli/README.md) · [`apps/api/README.md`](apps/api/README.md) · [`contracts/README.md`](contracts/README.md)
