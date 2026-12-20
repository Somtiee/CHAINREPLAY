# CHAINREPLAY

**Inspect. Replay. Resolve. Ship with confidence.**

CHAINREPLAY is a debugging, replay and release-assurance toolkit for **MetaEarth (ME) EVM** smart contracts.

Paste a transaction hash and CHAINREPLAY will:
- show what happened and why it failed;
- reproduce it on your machine;
- package the evidence as a verifiable **ReplayCapsule** that anyone can replay offline;
- gate your next contract release with **ReleaseGuard**, and record the proof on ME.

| | |
|---|---|
| Event | MetaEarth **HARBOR 2026**, track *Developer Tools and Infrastructure* |
| Team | **VINDIAMOND**, team leader ME ID **2611291382035** |
| Network | **ME testnet**, EVM chain ID **400** (`0x190`), Hub `mechain_400-1`. Testnet only, no real funds |
| Release | tag `harbor-2026-final` on `main` |
| **Live demo** | **https://chainreplay.onrender.com** (free Render instance: the first visit after a quiet period takes about a minute to wake up). Every feature also runs locally ([§9](#9-run-it-locally-windows-command-prompt)) |

![CHAINREPLAY console: decoded failed transaction](artifacts/final-ui/transaction-detail-revert.png)

---

## Contents

1. [Why this exists](#1-why-this-exists)
2. [What you can do with it](#2-what-you-can-do-with-it)
3. [A five-minute tour for judges](#3-a-five-minute-tour-for-judges)
4. [Evidence tiers: how CHAINREPLAY stays honest](#4-evidence-tiers-how-chainreplay-stays-honest)
5. [How it uses ME Network](#5-how-it-uses-me-network)
6. [On-chain records on ME testnet](#6-on-chain-records-on-me-testnet)
7. [Architecture](#7-architecture)
8. [Features in detail](#8-features-in-detail)
9. [Run it locally (Windows Command Prompt)](#9-run-it-locally-windows-command-prompt)
10. [CLI](#10-cli)
11. [Configuration](#11-configuration)
12. [Tests and quality](#12-tests-and-quality)
13. [Deployment](#13-deployment)
14. [Security](#14-security)
15. [Known limitations](#15-known-limitations)
16. [Repository map and further reading](#16-repository-map-and-further-reading)

---

## 1. Why this exists

ME runs an Ethermint EVM. It accepts Solidity contracts, but several debugging tools that Ethereum developers rely on are missing there, or quietly give wrong answers:

| Problem on ME | What it costs a developer | What CHAINREPLAY does |
|---|---|---|
| No `debug_*` or `trace_*` RPC methods | A failed transaction is just "status 0" with no explanation | Decodes calldata, events and the revert reason. Fetches the **ME node's own call trace** through Ethermint `TraceTx` over CometBFT `abci_query` |
| `eth_call` **silently ignores** state overrides | What-if tests give wrong answers with no error | Runs every reproduction and what-if on a **local Anvil**, never with fake overrides |
| `PUSH0` is rejected, but solc ≥ 0.8.20 emits it by default | Deployments fail with an unclear error | **ReleaseGuard** scans the bytecode for `PUSH0` and other post-London opcodes **before** you deploy |
| A bug report is a screenshot and a hash | Nobody can reproduce it, and nobody can tell if it was edited | A **ReplayCapsule** bundles the tx, receipt, block context and the node's prestate into one signed, content-hashed file that **replays offline** |
| A "fix" can silently break something else | Regressions reach production | ReleaseGuard replays the same scenarios on the old and new code and returns **PASS / WARN / FAIL** with an exit code for scripts |
| "Trust me, it passed" | No shared, tamper-evident record | Capsule and report hashes can be **anchored and attested on ME** with two small contracts |

**Who it is for:** Solidity developers, auditors and support engineers working on ME, and teams that want a repeatable release gate.

## 2. What you can do with it

| Step | In the web console | What you get |
|---|---|---|
| **Inspect** | Paste a tx hash | Status, gas, block, the Cosmos ↔ Ethereum hash link, decoded call, events and revert reason, and a plain-language failure banner for the demo vault's errors |
| **Understand** | *Call tree* tab | The node-produced call tree (tier B), or a clearly labelled local trace (tier C) if the node endpoint is down |
| **Reproduce** | *Replay* | The tx re-executed on a local Anvil fork at the original block, then compared: **MATCH / DIVERGENT / NOT_COMPARABLE** with the reasons |
| **Package** | *ReplayCapsules* | A signed `.rcap.json.gz` file: verify it, import it, and replay it **offline** with no network at all |
| **Gate a release** | *ReleaseGuard* | Baseline vs candidate: ME opcode check, ABI diff, differential replay, and a signed verdict |
| **Record on ME** | *Anchor* / *Attest* | Calldata for `CapsuleRegistry.anchor` or `ReleaseAttestor.attest`, signed in **your** wallet on chain 400 |

It also works on **other teams' contracts**:
- paste their ABI on the *Decoded* tab;
- or rely on built-in **standard** ERC-20 / ERC-721 / ERC-1155 / WETH9 / Ownable signatures, always labelled as standard;
- contract-creation transactions show the address they created.

We tested this on 23 third-party contracts deployed on ME ([report](docs/EXTERNAL_CONTRACT_TEST_REPORT.md)).

## 3. A five-minute tour for judges

**Setup:** open **https://chainreplay.onrender.com**, or start the app locally ([§9](#9-run-it-locally-windows-command-prompt)) and open http://127.0.0.1:8787/. Each step below uses a real transaction or a bundled fixture.

1. **Inspect a real failed transaction.**
   - Open *Inspect* → **Example: revert** (`0x6460…2f34`, a deliberate `withdraw(0)` we sent on ME).
   - You see `withdraw(uint256)` → `ZeroAmount()`, the explanation and the exact source line.
2. **See the node's trace.**
   - Open the *Call tree* tab → **Fetch call tree**.
   - The badge reads **Tier B · node TraceTx**: the trace came from the ME node itself.
3. **Reproduce it.**
   - Click **Replay on local fork**, or try the known-good tx `0x57a8…9b2f` in *Replay Studio*.
   - It gives **MATCH**: same status, exact gasUsed (70,379) and the same logs.
   - The reverted tx gives **DIVERGENT** on gas only: Ethermint charges failed transactions differently, and CHAINREPLAY reports that instead of hiding it.
4. **Make evidence portable.**
   - Click **Create capsule**, download it, then import it on *ReplayCapsules* → **VALID**.
   - Change one character inside it and import again → **rejected** (`HASH_MISMATCH`).
   - **Replay offline** → MATCH, with no network.
5. **Gate a release.** On *ReleaseGuard*, set baseline **VaultV1**:
   - candidate **Broken fix** → **FAIL**: partial withdrawals regressed;
   - candidate **Correct fix** → **PASS**.
6. **Check the proof on ME.**
   - The *Console* re-reads `isAnchored` and `isAttested` live from the two registry contracts.
   - Explorer links are in [§6](#6-on-chain-records-on-me-testnet).

| Replay MATCH | ReleaseGuard FAIL | ReleaseGuard PASS |
|---|---|---|
| ![Replay MATCH](artifacts/final-ui/replay-studio-match.png) | ![ReleaseGuard FAIL](artifacts/final-ui/releaseguard-fail.png) | ![ReleaseGuard PASS](artifacts/final-ui/releaseguard-pass.png) |

## 4. Evidence tiers: how CHAINREPLAY stays honest

Every panel shows where its data came from. Tiers are never merged, and recorded fixtures are labelled **RECORDED**.

| Tier | Meaning | Source |
|---|---|---|
| **A** | Historical record: tx, receipt, logs, block | ME EVM JSON-RPC and Hub REST |
| **B** | Historical execution trace **produced by the ME node** | Ethermint `TraceTx` (`callTracer`, `prestateTracer`) |
| **C** | Local reproduction on forked or prestate-seeded state | Loopback Anvil |
| **D** | Fresh simulation with modified code or inputs | Loopback Anvil with `anvil_setCode` |

**Rules the product follows:**
- Gas estimation is never presented as a replay.
- A DIVERGENT result is never relabelled.
- An on-chain record is never described as proof of authorship.

## 5. How it uses ME Network

| ME capability | How CHAINREPLAY uses it |
|---|---|
| EVM JSON-RPC (`https://beta-hub-8545.explorer-testnet.me`) | Tier A records, the code at addresses, registry reads, and the fork source for Anvil |
| Hub REST and RPC (`beta-hub-1317` / `beta-hub-26657`) | Finds the Cosmos transaction that wraps each Ethereum tx (`ethereum_tx.ethereumTxHash`); network status |
| Ethermint **`TraceTx`** via CometBFT `abci_query` | **Tier B call trees and prestate**, from a hand-written protobuf client. It answered only on the raw-IP endpoint `http://118.175.0.249:26657` (the HTTPS proxy returns 403) |
| Chain 400 contracts | `CapsuleRegistry` and `ReleaseAttestor` store capsule and report hashes; `VaultV2Fixed` is the demo contract |

**ME-specific behaviour handled in code:**
- `PUSH0` rejection: contracts are compiled for `paris`, and ReleaseGuard checks for it.
- No `debug_*` methods.
- Ignored `eth_call` overrides.
- The 10,000-block `eth_getLogs` cap.
- Cosmos ↔ Ethereum hash mapping.
- Ethermint failed-tx gas accounting.
- The 42 early transactions with no receipt.
- The proxy's rate limit: requests are throttled to ≤ 4 per second and cached.

Details: [`docs/ME_CAPABILITY_MATRIX.md`](docs/ME_CAPABILITY_MATRIX.md).

**The official `meta-earth-js-sdk`** was probed (`scripts/network-audit/sdk-probe.mjs`) but is **not** used at runtime. It is not published on npm, and its transaction and gas helpers are Cosmos-only.

## 6. On-chain records on ME testnet

All of these were re-checked read-only on 2026-12-20. Each contract's live bytecode is **byte-identical** to `contracts/out` and contains no executable `PUSH0`.

| Contract | Address (chain 400) |
|---|---|
| `CapsuleRegistry` | [`0x9085f251f2818af189d99F00891563B43aBaa388`](https://www.explorer-testnet.me/address/0x9085f251f2818af189d99F00891563B43aBaa388) |
| `ReleaseAttestor` | [`0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa`](https://www.explorer-testnet.me/address/0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa) |
| `VaultV2Fixed` | [`0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc`](https://www.explorer-testnet.me/address/0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc) |

| Transaction | What it is | Block |
|---|---|---|
| [`0x64606111…2f34`](https://www.explorer-testnet.me/tx/0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34) | Deliberate failing `withdraw(0)` → `ZeroAmount()` (the demo failure) | 5,879,289 |
| [`0x30fe2dc2…b0e8`](https://www.explorer-testnet.me/tx/0x30fe2dc2b6b82daa04db315c9f837427bfa121388391b2737b1457bcda0cb0e8) | `CapsuleRegistry.anchor` of the capsule of that failure (`sha256:a8ea…a46b`, file in `docs/evidence/`) | 5,946,563 |
| [`0x870ca7b8…6373`](https://www.explorer-testnet.me/tx/0x870ca7b8566002a56af889a21d3bb41c7fa35e9ef135f40f423ca14441a76373) | `ReleaseAttestor.attest` of the ReleaseGuard **PASS** report VaultV1 → VaultV2Fixed (`sha256:913f…5724`). Its `codeHash` equals the keccak256 of the code live at `VaultV2Fixed` | 5,946,592 |

**Totals:** 3 deployments, 4 vault calls, 1 anchor and 1 attestation, all signed by the team in Rabby. Total fees were 0.00000009 MEC.
**Full records:** [`docs/RUN_RECORDS.md`](docs/RUN_RECORDS.md) and [`docs/ONCHAIN_EVIDENCE.md`](docs/ONCHAIN_EVIDENCE.md).

**What a record proves:** the registries are admin-less and accept any sender. A record proves that **a specific address submitted a specific hash at a specific block**. It does not prove who wrote the capsule or report, or that the content is true. A ReleaseGuard PASS is **not** a security audit.

## 7. Architecture

```mermaid
flowchart LR
  subgraph User
    W[Web console<br/>React 19 + Vite]
    C[CLI<br/>chainreplay]
    Wallet[(User's wallet<br/>Rabby / EIP-1193)]
  end
  subgraph Server["Local server (127.0.0.1) or container"]
    A[API<br/>Fastify 5 + zod]
    Core[packages/core]
    Anvil[[Anvil<br/>loopback only]]
    Data[(data/<br/>files named by SHA-256)]
  end
  subgraph ME["ME testnet (chain 400)"]
    RPC[EVM JSON-RPC]
    Hub[Hub REST / RPC]
    Trace[TraceTx via abci_query]
    Reg[CapsuleRegistry<br/>ReleaseAttestor]
  end
  W -->|/v1| A --> Core
  C --> Core
  Core -->|tier A| RPC
  Core --> Hub
  Core -->|tier B| Trace
  Core -->|tier C / D| Anvil
  Core --> Data
  W -. prepared calldata .-> Wallet -. signs .-> Reg
```

```
packages/core
  ├─ me-adapter    ME EVM RPC, Hub REST/RPC, TraceTx protobuf client, endpoint pool (≤ 4 req/s), disk cache
  ├─ decoder       validated ABI registry, standard-interface fallback, calldata/event/revert decoding
  ├─ replay        Anvil fork replay, offline prestate replay, receipt comparison
  ├─ capsule       ReplayCapsule v1: RFC 8785 canonical JSON, SHA-256, Ed25519, gzip, import limits, redaction
  └─ releaseguard  ME opcode check, ABI diff, differential replay, creation-code derivation, signed report
apps/api   Fastify + zod HTTP API that also serves the built web console
apps/web   React 19 single-page console
apps/cli   the chainreplay command
contracts  Foundry, Solidity 0.8.24, evm_version = paris, 32 tests
```

**Design choices:**
- No accounts, database or cloud services: storage is plain files named by SHA-256.
- The server is **read-only towards ME**. It never holds a wallet key, never signs, never broadcasts.
- Anvil binds only to `127.0.0.1` on a random port, started with an argument list (no shell).

More: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## 8. Features in detail

### Inspect (tier A)
- Shows the transaction, receipt, logs, block, and the Cosmos transaction that wraps it.
- **Decoding:**
  - against the deployed `VaultV2Fixed` ABI, registered automatically;
  - against any ABI or Foundry/Hardhat artifact you paste or upload on the *Decoded* tab (used for that one request, never stored);
  - against built-in **standard** signatures, each labelled "standard X", because a match does not prove the contract implements that standard.
- **Revert reason:** recovered with a parent-block `eth_call` and marked *approximate*.
- **Contract creations:** show the created address and the init-code size.

### Call tree (tier B, fallback C)
- The node's `callTracer` through `TraceTx`.
- If that endpoint is unreachable, a local fork trace is shown and labelled tier C.

### Replay Studio (tier C)
- Re-executes the transaction on a loopback Anvil fork at its original position in its block (earlier transactions in the block are applied first), with the original timestamp, coinbase and base fee. No balance top-ups.
- Compares status, **exact** `gasUsed` and logs.
- Each difference is explained, for example `ethermint-failed-tx-gas-accounting`.

### ReplayCapsules
**A capsule holds:**
- the tx and receipt (tier A);
- the block context;
- the node's `prestateTracer` state (tier B);
- notes and a redaction log.

**How it is protected:**
- `contentHash` = SHA-256 over the RFC 8785 canonical JSON.
- It is signed with this install's Ed25519 key, which is not a wallet key.
- **Import limits:** 20 MB compressed, 100 MB expanded, 1:20 ratio, a strict schema, and hash and signature checks.
- **Secret scan:** a preview blocks export if a private key or mnemonic-like text is found.
- **Offline replay** seeds a **non-forked** Anvil from the prestate, so it needs no network.

### ReleaseGuard
1. **ME compatibility:** executable `PUSH0` and post-London opcodes (with byte offsets), and metadata `evmVersion`.
2. **ABI diff:** removed, added and changed functions, events and errors, plus selector collisions.
3. **Differential replay (tier D):** the same scenario corpus runs on baseline and candidate code with identical state.
4. **A JCS-hashed, Ed25519-signed report.** Exit codes: **PASS 0, WARN 0, FAIL 2**.

**Accepted inputs:**
- Foundry and Hardhat artifacts.
- Artifacts with **only creation bytecode** (the ME SDK's own format). The runtime code is derived by running the constructor with arguments you supply, on a local Anvil, and the report says so.

### Anchor and attest
- Prepares the calldata for `CapsuleRegistry.anchor` or `ReleaseAttestor.attest`.
- It is sent from **your own wallet** on chain 400.
- The app re-reads `isAnchored` and `isAttested` live.

## 9. Run it locally (Windows Command Prompt)

**Prerequisites:**

| Tool | Version | Notes |
|---|---|---|
| Node.js | 22 or newer (tested with 25.3.0) | |
| pnpm | 10.30.1 | `corepack enable`, or `npm i -g pnpm@10.30.1` |
| Foundry | 1.7.1 (`forge`, `anvil`) | Needed for contracts, replay and ReleaseGuard. [Install guide](https://book.getfoundry.sh/getting-started/installation) |
| Git | any | |

**Run:**

```bat
git clone https://github.com/Somtiee/CHAINREPLAY.git chainreplay
cd chainreplay
set PATH=%USERPROFILE%\.foundry\bin;%PATH%
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Open **http://127.0.0.1:8787/**.

**What `pnpm build` does:**
1. compiles the contracts (`contracts/out`);
2. creates a local, **non-wallet** Ed25519 signing key at `.secrets\capsule-ed25519.pem` if there is none;
3. bundles the CLI and the API, and builds the web console.

`pnpm start` also builds anything still missing. These steps were verified from a fresh clone in `cmd.exe` on 2026-12-20.

**Other ways to run it:**
- **With Docker:** `docker build -t chainreplay .` then `docker run --rm -p 8787:8787 chainreplay`. This is the same image the live demo runs on Render.
- **Hot-reload UI development:** run `pnpm start` in one window and `pnpm web:dev` in another. Vite serves `http://127.0.0.1:5173` and proxies `/v1`.

## 10. CLI

```bat
node apps\cli\dist\index.js --help
node apps\cli\dist\index.js inspect 0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34
node apps\cli\dist\index.js replay 0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f
node apps\cli\dist\index.js capsule create --tx 0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34 --abi contracts\out\VaultV2Fixed.sol\VaultV2Fixed.json --out my.rcap.json.gz
node apps\cli\dist\index.js capsule verify my.rcap.json.gz
node apps\cli\dist\index.js capsule replay my.rcap.json.gz
node apps\cli\dist\index.js guard --baseline contracts\out\VaultV1.sol\VaultV1.json --candidate contracts\out\VaultV2Broken.sol\VaultV2Broken.json
node apps\cli\dist\index.js guard --baseline contracts\out\VaultV1.sol\VaultV1.json --candidate contracts\out\VaultV2Fixed.sol\VaultV2Fixed.json --report-out report.rguard.json.gz
node apps\cli\dist\index.js network health
```

**Notes:**
- The first `guard` gives **FAIL** (exit 2); the second gives **PASS** (exit 0).
- Every command prints its evidence tier. `--json` gives machine-readable output.
- `inspect --abi <file>` decodes a third-party contract.
- `guard --candidate-args args.json` takes the constructor arguments for a creation-only artifact, as a JSON array file such as `["Name","SYM",18,"1000"]`.
- `pnpm chainreplay <args>` is the same as `node apps\cli\dist\index.js <args>`.
- Details: [`apps/cli/README.md`](apps/cli/README.md). HTTP API: [`apps/api/README.md`](apps/api/README.md).

## 11. Configuration

**Nothing is required:** the ME testnet endpoints are built in. CHAINREPLAY reads process environment variables only; it does **not** load a `.env` file. [`.env.example`](.env.example) lists every variable. The common ones:

| Variable | Default | Purpose |
|---|---|---|
| `API_PORT` (or `PORT`) / `API_HOST` | `8787` / `127.0.0.1` | Listen address |
| `CHAINREPLAY_OFFLINE` | unset | `1` = no live ME calls, recorded examples only |
| `CHAINREPLAY_DATA_DIR` | `data` | Where capsules, reports and caches are stored |
| `ME_EVM_RPC_URL`, `ME_HUB_RPC_URL`, `ME_HUB_REST_URL`, `ME_TRACE_RPC_URL` | ME testnet | Read-only endpoints |
| `ANVIL_BIN`, `FORGE_BIN` | Foundry user install, then `PATH` | Explicit Foundry binaries |

Never put a wallet private key or recovery phrase in this project. Nothing in CHAINREPLAY asks for one.

## 12. Tests and quality

Results from 2026-12-20, also re-run from a fresh clone ([`docs/FINAL_TEST_RESULTS.md`](docs/FINAL_TEST_RESULTS.md)):

| Check | Command | Result |
|---|---|---|
| TypeScript (strict) | `pnpm typecheck` | pass |
| Unit, API, CLI, capsule, replay and ReleaseGuard tests | `pnpm test` | **267 passed, 8 skipped, 0 failed** |
| Contracts | `pnpm contracts:check` | `forge fmt`, build, **32/32 Foundry tests** (fuzz and differential), no `PUSH0` in 22 bytecode streams |
| Browser checks | `node scripts\ui-check.mjs` | 117 route/width/theme checks and 13 interactions (incl. live MATCH, DIVERGENT, FAIL, PASS), 0 console or CSP errors |
| Dependencies | `pnpm audit --prod` | no known vulnerabilities |

**About the skipped tests:**
- 7 of the 8 are **opt-in live-network tests** (`CHAINREPLAY_LIVE=1`, `CHAINREPLAY_RUN_FORK_TESTS=1`, `CHAINREPLAY_RUN_SPIKE_TESTS=1`). They are off by default so the test suite does not load ME's rate-limited RPC.
- The 8th runs only when Anvil is missing.
- The normal suite uses recorded ME responses.

**Third-party check:** 23 contracts from other ME projects were inspected, traced and replayed. The results are 4 fork MATCHes and 5 gas-only DIVERGENT replays, with the cause stated as a hypothesis. See [`docs/EXTERNAL_CONTRACT_TEST_REPORT.md`](docs/EXTERNAL_CONTRACT_TEST_REPORT.md).

## 13. Deployment

CHAINREPLAY needs a long-running server that can start Anvil, so it deploys as **one Docker container** (`Dockerfile`, plus `render.yaml` for Render). Vercel alone cannot run it. Vercel can optionally serve the pages in front of the container.

**No environment variables are required.** The live demo at https://chainreplay.onrender.com is this container on Render's free tier, deployed from `render.yaml`. Step-by-step guide: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

## 14. Security

**Summary** ([`docs/SECURITY_SUMMARY.md`](docs/SECURITY_SUMMARY.md), threat model in [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md)):
- No secrets in the repository or its history.
- Strict zod validation on every route.
- Size, ratio and gzip-bomb limits on every import.
- Content-addressed storage with path checks.
- Anvil started without a shell and bound to loopback.
- A strict Content-Security-Policy.
- Request bodies are never logged.

**Accepted risk:** the API has **no login and no inbound rate limit**. It is designed for `127.0.0.1` or a demo container; add authentication before any long-term public use.

## 15. Known limitations

- **Testnet only** (chain 400).
- **Depends on ME's public endpoints.** The HTTPS proxy rate-limits bursts (it once blocked our machine for over an hour after about 1,000 requests). Without the network, only recorded examples, stored capsules and local ReleaseGuard runs work.
- **Historical traces:**
  - Tier B needs `TraceTx` on the raw-IP, plain-HTTP endpoint `118.175.0.249:26657`, which the organisers have not promised to keep up. Without it, call trees fall back to tier C, and new capsules cannot include the node's prestate.
  - Receipts are unavailable for 42 early transactions (blocks 940,387–945,202).
- **Off-chain simulation:**
  - Replay and ReleaseGuard run on local Anvil, not on ME.
  - Exact MATCH is shown on 2 of our transactions and 4 third-party ones. No large-sample match rate has been measured.
  - Reverted transactions match on status and logs but diverge on gas, because of Ethermint's accounting.
- **ReleaseGuard scope:** behavioural scenarios exist for the bundled vault fixtures only. Other contracts get the opcode and ABI checks plus capsule-based cases. A replay skipped with `--no-replay` still shows the check as PASS, so read the warnings. The web page offers only the bundled vault artifacts; use the CLI or API for your own.
- **Registry authorship:** anyone can anchor or attest any hash. Records prove submission, not authorship or truth. Signatures come from a **per-install** key.
- **Demo fixtures:** `VaultV1` and `VaultV2Broken` are intentionally buggy and exist only locally. The FAIL/PASS demo is a tier D simulation.
- **Wallet testing:** the in-app wallet button is tested against a mock provider. The recorded on-chain transactions were signed in Rabby through Foundry's browser wallet.
- **Not built:** accounts, workspaces, opcode-level gas profiler, storage-layout diff, runtime use of the official ME SDK, a linter.

## 16. Repository map and further reading

| Path | What is there |
|---|---|
| `apps/web`, `apps/api`, `apps/cli` | Web console, HTTP API, CLI |
| `packages/core` | All product logic (see [§7](#7-architecture)) |
| `contracts/` | Solidity sources and Foundry tests ([`contracts/README.md`](contracts/README.md)) |
| `docs/evidence/` | The anchored capsule and the attested ReleaseGuard report |
| `artifacts/final-ui/` | Screenshots of the final build |
| `artifacts/external-contract-tests/` | Third-party contract evidence |
| `scripts/` | Build, checks, UI checks, network probes |

**Key documents:**
- [FINAL_RELEASE_REPORT.md](docs/FINAL_RELEASE_REPORT.md): release verdicts and judging evidence.
- [FINAL_TEST_RESULTS.md](docs/FINAL_TEST_RESULTS.md).
- [SECURITY_SUMMARY.md](docs/SECURITY_SUMMARY.md).
- [ONCHAIN_EVIDENCE.md](docs/ONCHAIN_EVIDENCE.md) and [RUN_RECORDS.md](docs/RUN_RECORDS.md).
- [ME_CAPABILITY_MATRIX.md](docs/ME_CAPABILITY_MATRIX.md).
- [EXTERNAL_CONTRACT_TEST_REPORT.md](docs/EXTERNAL_CONTRACT_TEST_REPORT.md).
- [ARCHITECTURE.md](docs/ARCHITECTURE.md) and [THREAT_MODEL.md](docs/THREAT_MODEL.md).
- [DEPLOYMENT.md](docs/DEPLOYMENT.md).

License: not yet chosen (`UNLICENSED` in `package.json`); all rights reserved by the team.
