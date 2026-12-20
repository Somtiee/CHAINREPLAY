# CHAINREPLAY CLI (`chainreplay`)

Command line for MetaEarth (ME) testnet chain 400: inspect a transaction, replay
it on a local Anvil, build/verify/replay ReplayCapsules, and run ReleaseGuard.
Every command is read-only: nothing is signed with a wallet key and nothing is
broadcast. Evidence tiers are always labelled (A historical record, B node
trace, C local reproduction, D modified-code simulation).

## Build and run (Windows Command Prompt)

```bat
cd /d D:\CHAINREPLAY
set PATH=%USERPROFILE%\.foundry\bin;%PATH%
pnpm install
pnpm cli:build
node apps\cli\dist\index.js --help
```

`pnpm cli:build` bundles `apps/cli/src` (and `@chainreplay/core`) into
`apps/cli/dist/index.js` with rolldown (already in the lockfile through vite);
the output has a `#!/usr/bin/env node` shebang. After `pnpm install` you can
also run `pnpm chainreplay <command>` (a root script) or
`node apps\cli\dist\index.js <command>`. No global install is needed.

`anvil` is located from `ANVIL_BIN`, then `%USERPROFILE%\.foundry\bin\anvil.exe`,
then `PATH`. Endpoints come from the environment (`.env.example`); there is no
user-supplied RPC URL option. Set `CHAINREPLAY_DATA_DIR` to move `data/`.

## Commands

### inspect

```bat
node apps\cli\dist\index.js inspect 0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34 --abi contracts\out\VaultV2Fixed.sol\VaultV2Fixed.json
node apps\cli\dist\index.js inspect 0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34 --recorded --json
```

Tier-A inspection: tx, receipt, status, gasUsed, block, Cosmos correlation,
decoded calldata/events/revert (with `--abi <file>` or artifact JSON), and the
ME legacy chain-100 receipt flag. `--recorded` uses recorded fixtures only (no
network; output is labelled RECORDED). `--no-revert-probe` skips the
approximate parent-state `eth_call`. `--abi-address <0x>` associates an ABI.
Without an ABI, known selectors and events from a small built-in set (ERC-20,
ERC-721, ERC-1155, WETH9, Ownable, EIP-6093 errors) are decoded and marked
"standard X signature, not the contract's own ABI". A contract-creation tx is
shown as `contract creation (N bytes of init code) -> <address>`.

### replay

```bat
node apps\cli\dist\index.js replay 0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f
node apps\cli\dist\index.js replay 0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f --json
node apps\cli\dist\index.js replay --offline data\capsules\<sha256>.rcap.json.gz
```

Fork replay (tier C): forks ME testnet at the transaction on a local Anvil
bound to 127.0.0.1 and compares the local receipt with the on-chain receipt
(`MATCH` / `DIVERGENT` / `NOT_COMPARABLE` + explicit reasons). Read-only ME
RPC; the fork endpoint defaults to the raw-IP EVM endpoint from the env config.

`--offline <capsule>` replays a verified ReplayCapsule offline: no network,
non-forked Anvil seeded from the capsule prestate (Task 06 PROVEN path).
Exit code: 0 MATCH/DIVERGENT, 1 NOT_COMPARABLE or invalid capsule.

### capsule

```bat
node apps\cli\dist\index.js capsule create --tx 0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f --recorded --title "Known-good 0x57a8" --out out.rcap.json.gz
node apps\cli\dist\index.js capsule verify out.rcap.json.gz
node apps\cli\dist\index.js capsule replay out.rcap.json.gz
```

- `create --tx <hash>` reads tier-A tx/receipt/block and the tier-B
  `prestateTracer` trace (read-only, throttled), runs the redaction pipeline
  (blocks export with exit 1 when high-confidence secrets are found in notes),
  signs with the Ed25519 attestation key when present
  (`.secrets/capsule-ed25519.pem`, `CAPSULE_SIGNING_KEY_PATH` or
  `--signing-key`; never a wallet key) and writes deterministic gzip canonical
  JSON (`*.rcap.json.gz`) to `--out` or `data/capsules/<sha256>.rcap.json.gz`.
  Options: `--title`, `--description`, `--tag` (repeatable), `--abi`,
  `--recorded`, `--preview-only`, `--json`.
- `verify <file>` imports with size/ratio caps, strict schema, recomputed
  content hash and signature verification; prints `hash valid`,
  `signed by CHAINREPLAY`, `signed by 0x…`, `anchored …` labels. Exit 0 valid,
  1 invalid.
- `replay <file>` verifies first, then replays offline on a non-forked Anvil
  seeded from the capsule prestate. Exit 0 MATCH/DIVERGENT, 1 NOT_COMPARABLE
  or invalid capsule.

### guard

```bat
node apps\cli\dist\index.js guard --baseline contracts\out\VaultV1.sol\VaultV1.json --candidate contracts\out\VaultV2Broken.sol\VaultV2Broken.json
node apps\cli\dist\index.js guard --baseline contracts\out\VaultV1.sol\VaultV1.json --candidate contracts\out\VaultV2Fixed.sol\VaultV2Fixed.json
node apps\cli\dist\index.js guard --baseline contracts\out\VaultV1.sol\VaultV1.json --candidate contracts\out\VaultV2Fixed.sol\VaultV2Fixed.json --json
```

ReleaseGuard (Task 08): ME compatibility (executable `PUSH0`/post-London
opcodes with offsets, metadata `evmVersion`), ABI diff, differential replay on
a seeded local Anvil (tier D, `anvil_setCode`), verdict and deterministic
signed report.

Exit codes: **PASS 0, WARN 0, FAIL 2** (non-zero on FAIL only; WARN is shown in
the output and `verdictCode` 1 in `--json`).

Options: `--baseline-address <0x> --baseline-code <hex>` for an address
baseline, `--candidate-args` / `--baseline-args <json-array|file.json>` for an
artifact that has creation `bytecode` but no `deployedBytecode` (SDK and
Remix exports: the constructor runs on a local non-forked Anvil to derive the
runtime code, and the report records `creationCodeHash` and a warning saying
so), `--policy <file.json>` to override policy fields, `--signing-key`,
`--report-out <file.rguard.json.gz>`, `--attest-release-id <0x32> [--attestor
<0x>]` to print `ReleaseAttestor.attest` calldata (not sent), `--no-replay`,
`--allow-no-replay`, `--generated-at <iso>`, `--timeout-ms`, `--anvil-bin`,
`--json`.

### network health (optional)

```bat
node apps\cli\dist\index.js network health
```

Read-only status: chain ID, `rpc_modules`, Hub `/status`, TraceTx reachability
and endpoint health counters. Makes a handful of throttled requests.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | success / PASS / WARN / MATCH / DIVERGENT / valid capsule |
| 1 | negative result: NOT_COMPARABLE, invalid capsule, inspection failure, blocked export |
| 2 | usage error (bad arguments), guard FAIL |

## Tests

```bat
pnpm typecheck
pnpm test
```

`apps/cli/src/cli.test.ts` covers argument parsing, input validation, exit
codes, the inspect command over recorded fixtures, guard verdict/exit mapping
and the capsule create/verify/tamper round trip over recorded fixtures. No
live network is used by the default tests.

## Limitations

- Live `inspect`/`replay`/`capsule create` make read-only ME RPC calls. The
  HTTPS proxy can rate-limit; the adapter throttles (<= 4 rps) and caches
  finalised data under `data/cache/`. Use `--recorded` for deterministic
  offline demos with the three recorded transactions.
- `capsule replay`/`replay --offline` require local Anvil (Foundry) and are
  offline tier C; `guard` replay is tier D on deterministic seeded state, not
  ME historical state.
- `guard` ABI diff needs an artifact baseline; an address baseline skips it.
