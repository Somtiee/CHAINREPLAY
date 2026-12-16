# CHAINREPLAY contracts

Foundry project for the CHAINREPLAY on-chain components and demo fixtures. Compiled with Solidity 0.8.24 and
`evm_version = "paris"` because ME Network rejects the `PUSH0` opcode (EIP-3855).

## Safety

- **Do not deploy `VaultV1` or `VaultV2Broken` to a public network without a separate security review and
  explicit owner authorization.** They are deliberately vulnerable / broken demonstration fixtures.
- `CapsuleRegistry` and `ReleaseAttestor` hold hashes and public metadata only. Never store capsule bodies,
  logs, sources, secrets or user data on-chain.
- Signing and deployment happen only in the owner's Rabby wallet. Never use `--private-key`.

## Layout

| File | Purpose |
|---|---|
| `src/CapsuleRegistry.sol` | Admin-less, idempotent registry: `anchor(bytes32 contentHash, uint8 kind, bytes32 uriHash)`; emits `Anchored`; `getAnchor` / `isAnchored` views |
| `src/ReleaseAttestor.sol` | One attestation per report hash: `attest(bytes32 codeHash, bytes32 reportHash, uint8 verdict, bytes32 releaseId)`; emits `Attested`; verdicts `0 = PASS`, `1 = WARN`, `2 = FAIL`; `getAttestation` / `isAttested` views |
| `src/VaultV1.sol` | Baseline fixture with a deliberate bug: `withdraw` rejects full-balance withdrawals (`balance <= amount`), locking the last wei |
| `src/VaultV2Broken.sol` | Regression candidate: full withdrawal works, but any partial withdrawal reverts (`amount != balance`) |
| `src/VaultV2Fixed.sol` | Corrected vault: both partial and full withdrawals succeed within the recorded balance |
| `test/*.t.sol` | Unit, fuzz and differential tests for all five contracts |

## Vault fixture scenario (for the ReleaseGuard demo)

The Phase 01 docs name the three vaults and the expected ReleaseGuard outcomes (`VaultV2Broken` -> FAIL,
`VaultV2Fixed` -> PASS) but do not spell out the bug mechanics. This implementation uses one concrete,
explicitly documented scenario:

1. **VaultV1 (baseline bug):** a depositor can withdraw part of their balance, but withdrawing the full balance
   reverts. A failing ME testnet transaction against VaultV1 supplies the live demo failure.
2. **VaultV2Broken (regression):** fixes full withdrawal but rejects partial withdrawals, so replaying the
   VaultV1 partial-withdrawal capsule diverges -> ReleaseGuard verdict **FAIL**.
3. **VaultV2Fixed (correct fix):** allows both partial and full withdrawals and keeps `totalDeposits` equal to
   the contract balance -> VaultV1's failure capsule turns into a success and the partial-withdrawal behaviour
   is preserved -> ReleaseGuard verdict **PASS**.

This is a local demonstration fixture, not a production vault.

## Run (Windows Command Prompt)

```bat
cd /d D:\CHAINREPLAY
node scripts\contracts-check.mjs
```

That runs, in order:

1. `forge fmt --check`
2. `forge build`
3. `forge test -vvv`
4. `node scripts\verify-no-push0.mjs` (decodes every runtime and creation bytecode stream and fails on any
   executable `PUSH0` opcode; bytes inside `PUSH1..PUSH32` immediate data are ignored)
5. `node scripts\verify-no-push0.test.mjs` (decoder self-test: 7/7)

If `forge` is not on `PATH`, add it for the session (default Foundry user install):

```bat
set PATH=%USERPROFILE%\.foundry\bin;%PATH%
```

Or point the script at the binary explicitly with `set FORGE_BIN=C:\path\to\forge.exe`.

Manual equivalent:

```bat
cd /d D:\CHAINREPLAY\contracts
forge fmt --check
forge build
forge test -vvv
cd /d D:\CHAINREPLAY
node scripts\verify-no-push0.mjs
```

## Configuration

`foundry.toml`: `solc_version = "0.8.24"`, `evm_version = "paris"`, optimizer 200 runs, `bytecode_hash = "none"`,
`cbor_metadata = false`. Keep `evm_version = "paris"`; the verifier will fail the build check if it is raised to a
target that emits `PUSH0` (for example `shanghai`).
