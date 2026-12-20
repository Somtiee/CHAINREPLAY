# CHAINREPLAY run records — ME testnet (chain 400)

**Status: COMPLETE — ME testnet run recorded 2026-12-16.**

- 3 contracts deployed to ME testnet and verified against the compiled artifacts.
- 4 vault transactions sent, including **1 reverted transaction** (status 0).
- `VaultV1` and `VaultV2Broken` were **not** deployed: the owner declined to authorize the deliberately
  vulnerable/broken fixtures. The intended VaultV1 lock revert and VaultV2Broken regression revert therefore
  do not exist on ME; the recorded revert is `VaultV2Fixed.withdraw(0)` (`ZeroAmount()`).
- Every address, hash, block and gas value below comes from read-only `eth_getTransactionByHash`,
  `eth_getTransactionReceipt` and `eth_getCode` responses. Nothing was invented.

## 0. Owner authorization and signing

The owner gave an explicit, written, per-contract decision before any deployment.

| Contract | Owner decision for chain 400 | Result |
|---|---|---|
| `VaultV1` (deliberate full-withdraw lock) | **NO — not authorized** | Not deployed |
| `VaultV2Broken` (deliberate partial-withdraw regression) | **NO — not authorized** | Not deployed |
| `CapsuleRegistry` | Authorized | Deployed |
| `ReleaseAttestor` | Authorized | Deployed |
| `VaultV2Fixed` | Authorized | Deployed |

- **Signing:** the agent launched `forge create --browser` and `cast send --browser` against chain 400; the
  owner reviewed and approved every transaction in Rabby. The agent never signed and never handled key
  material. No private key, seed phrase or keystore was requested, used or stored.
- **Optional:** the `anchor` and `attest` test calls were prepared but **not sent**; they are not required for
  Task 03.
- **Operational notes from the run:**
  - Foundry 1.7.1's browser-wallet page posts its confirmation API to `http://127.0.0.1:9545` even when a
    custom `--browser-port` is used, so the default port **9545** is required.
  - Rabby pins the selected chain per browser origin. The chain must be switched to 400 **on the exact
    `127.0.0.1:9545` origin** before launching the deployment page; switching on another port does not
    affect it.
  - The browser wallet chose a 2,000,000 gas limit for the intentional revert despite the prepared 100,000
    limit; the executed gas is recorded from the receipt, not the preparation.

## 1. Network and deployer

| Item | Pre-broadcast (read-only) | After the run (read-only) |
|---|---|---|
| `eth_chainId` | **400** (`0x190`) | **400** (`0x190`) |
| EVM RPC | `https://beta-hub-8545.explorer-testnet.me` | same |
| `eth_blockNumber` | `5,878,501` | `5,879,344` |
| Deployer public address | `0xD4d3E342902766344075D06c94391e61A9bB7e60` | same |
| Deployer balance | `2,000,000,000,000,000,000` wei (2 MEC) | `1,999,999,930,000,000,000` wei (1.99999993 MEC) |
| Deployer nonce | `0` | `7` |
| Explorer base | `https://www.explorer-testnet.me` | same |

Total fees paid across the seven transactions: `70,000,000,000` wei = **0.00000007 MEC**. The vault deposit
was fully withdrawn again, so the net value spent is fees only. Only the public address is recorded.

## 2. Compiler settings and pre-deploy checks

`contracts/foundry.toml`: `solc_version = "0.8.24"`, `evm_version = "paris"`, optimizer enabled with 200
runs, `bytecode_hash = "none"`, `cbor_metadata = false`. Compiled metadata reports
`0.8.24+commit.e11b9ed9`.

| Check | Command | Result |
|---|---|---|
| Full contract workflow | `node scripts\contracts-check.mjs` | **exit 0** |
| Formatting | `forge fmt --check` | **exit 0** |
| Build | `forge build` | **exit 0** |
| Tests | `forge test -vvv` | **32 passed, 0 failed** |
| PUSH0 scan | `node scripts\verify-no-push0.mjs` | **PASS** — 22 bytecode streams |
| Decoder self-test | `node scripts\verify-no-push0.test.mjs` | **7/7 passed** |

## 3. Compiled bytecode hashes

Computed with `cast keccak` over the exact `contracts/out/<Name>.sol/<Name>.json` fields. These are the
reference values used for the on-chain equality check.

| Contract | `deployedBytecode.object` keccak256 | `bytecode.object` keccak256 | Runtime size |
|---|---|---|---|
| `CapsuleRegistry` | `0x953be5f4a4fac46c61024048062159b60ba06d1b1a7e010e78d2ebe6b3cb2402` | `0x7626fe833bffe9a306701c4061e4a6a0f9a569958c800bf33b8fb1cca73a7851` | 879 bytes |
| `ReleaseAttestor` | `0xd881ae429bf66cafff932458ab1cc0338376bfa01dfeff8fb78b735a161615f1` | `0xb63c43a503e85fe0e088997cd2ff96b2a012a564f420b538e8e3bc7825dd3596` | 1,132 bytes |
| `VaultV1` (not deployed) | `0x6435d22ed08d886d990038b76c570ed2f590158b3ad6a901ddefcfbdaa0fa5cb` | `0x5fe298c113c218748d980ec93febaa84169498f08c003288a47c06f0f90a0abf` | 793 bytes |
| `VaultV2Broken` (not deployed) | `0xba953b05453d723dc4ced06388a729a9f69498467c0734e6ac73bb13555d7269` | `0xc94ab0395389bccd7abbbec5285a866ee39d3c6ef7076c71aea1c318198ad224` | 793 bytes |
| `VaultV2Fixed` | `0xf2cf10e8b6b3c3b76499b6fd6f53046bc9515c237fcdc7a0677bb2f4a9db2b39` | `0x301e346ed952b2231ba3c218cfc4c639b2da92fa2b6e381b65f5d928863f0e88` | 794 bytes |

## 4. Deployments on ME testnet

No constructor arguments. `CREATE` means a contract-creation transaction (`to` is null).

| Contract | Address | Tx hash | Block | Status | gasUsed | Explorer |
|---|---|---|---|---|---|---|
| `CapsuleRegistry` | `0x9085f251f2818af189d99F00891563B43aBaa388` | `0x75ae1279c908513daff17aab8197cea0c22c20f7ccc1bbb0fce8b6905e6036b1` | 5,879,080 | **success** | 243,176 | [tx](https://www.explorer-testnet.me/tx/0x75ae1279c908513daff17aab8197cea0c22c20f7ccc1bbb0fce8b6905e6036b1) · [address](https://www.explorer-testnet.me/address/0x9085f251f2818af189d99F00891563B43aBaa388) |
| `ReleaseAttestor` | `0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa` | `0x51bf2404954fbf9e3b486deac59efab9ef44093f26efcdd829deb2be47d49544` | 5,879,133 | **success** | 297,873 | [tx](https://www.explorer-testnet.me/tx/0x51bf2404954fbf9e3b486deac59efab9ef44093f26efcdd829deb2be47d49544) · [address](https://www.explorer-testnet.me/address/0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa) |
| `VaultV2Fixed` | `0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc` | `0x1fb5ddcc27b276edb04f8cdb58376ff567f643602fa6318b063b655e15e34198` | 5,879,156 | **success** | 224,690 | [tx](https://www.explorer-testnet.me/tx/0x1fb5ddcc27b276edb04f8cdb58376ff567f643602fa6318b063b655e15e34198) · [address](https://www.explorer-testnet.me/address/0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc) |
| `VaultV1` | — | — | — | **not deployed** | — | owner declined authorization |
| `VaultV2Broken` | — | — | — | **not deployed** | — | owner declined authorization |

The actual `gasUsed` matched the pre-broadcast `eth_estimateGas` values exactly for all three creations
(243,176 / 297,873 / 224,690).

## 5. Vault transactions on ME testnet

All calls are to `VaultV2Fixed` at `0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc`. Value is in wei:
0.002 MEC = 2,000,000,000,000,000 and 0.001 MEC = 1,000,000,000,000,000.

| Step | Function and args | Value | Tx hash | Block | Status | gasUsed | Explorer |
|---|---|---|---|---|---|---|---|
| 1 | `deposit()` | 0.002 MEC | `0x803b50a34f106754a1c649c8e220140dbcbf26b602f550ea8c303949f3b0aa10` | 5,879,186 | **success** | 67,163 | [tx](https://www.explorer-testnet.me/tx/0x803b50a34f106754a1c649c8e220140dbcbf26b602f550ea8c303949f3b0aa10) |
| 2 | `withdraw(1000000000000000)` | 0 | `0x407c5a15b05fe331550972a7cfe044bf742c4beed845914d9ab2babc6573c947` | 5,879,231 | **success** | 40,205 | [tx](https://www.explorer-testnet.me/tx/0x407c5a15b05fe331550972a7cfe044bf742c4beed845914d9ab2babc6573c947) |
| 3 | `withdraw(1000000000000000)` (full remaining) | 0 | `0x0da663ff75a772bfbd3314e75dff5fc6f2dee82e2ec426dff5184ac116b824a5` | 5,879,256 | **success** | 40,205 | [tx](https://www.explorer-testnet.me/tx/0x0da663ff75a772bfbd3314e75dff5fc6f2dee82e2ec426dff5184ac116b824a5) |
| 4 | `withdraw(0)` (intentional revert) | 0 | `0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34` | 5,879,289 | **status 0 (revert)** | 1,000,000 | [tx](https://www.explorer-testnet.me/tx/0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34) |

Revert details, verified read-only:

- `chainId` = `0x190`, `from` = `0xD4d3E342902766344075D06c94391e61A9bB7e60`, `to` =
  `0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc`, `value` = 0.
- `input` = `0x2e1a7d4d0000000000000000000000000000000000000000000000000000000000000000`, which is exactly
  `withdraw(0)`.
- Receipt `status` = `0x0`; receipt `gasUsed` = `1,000,000`; tx gas limit = `2,000,000`; effective gas price
  = `8` wei.
- A read-only `eth_call` of the same calldata returns `execution reverted` with data `0x1f2a2005`, the
  `ZeroAmount()` selector, matching the local dry run.

**Limitation:** because `VaultV1` and `VaultV2Broken` were not authorized, the demo's intended live
full-withdraw lock revert and partial-withdraw regression revert do not exist on ME. This is recorded as a
blocker, not replaced with fabricated data.

## 6. On-chain bytecode and state verification

For each deployed address, `eth_getCode <address> latest` was compared byte-for-byte with
`contracts/out/<Name>.sol/<Name>.json` → `deployedBytecode.object`, and the existing decoder was run over the
live code.

| Contract | Live bytes | Artifact bytes | Exact equality | Executable PUSH0 |
|---|---|---|---|---|
| `CapsuleRegistry` | 879 | 879 | **MATCH** | **none** (630 ops decoded) |
| `ReleaseAttestor` | 1,132 | 1,132 | **MATCH** | **none** (808 ops decoded) |
| `VaultV2Fixed` | 794 | 794 | **MATCH** | **none** (530 ops decoded) |

View checks after the run:

- `VaultV2Fixed.balanceOf(0xD4d3…7e60)` = `0`.
- `VaultV2Fixed.totalDeposits()` = `0`.
- `VaultV2Fixed.withdraw(0)` via `eth_call` reverts with `0x1f2a2005` (`ZeroAmount()`).

Receipt fields checked for every transaction: `chainId` = `0x190`, `from` =
`0xD4d3E342902766344075D06c94391e61A9bB7e60`, and the expected `to` or `contractAddress`.

## 7. Calldata used

| Action | Calldata | Value |
|---|---|---|
| `deposit()` | `0xd0e30db0` | 0.002 MEC |
| `withdraw(0.001)` | `0x2e1a7d4d00000000000000000000000000000000000000000000000000038d7ea4c68000` | 0 |
| `withdraw(0)` | `0x2e1a7d4d0000000000000000000000000000000000000000000000000000000000000000` | 0 |

Optional test calldata prepared but not sent:

- `anchor(bytes32,uint8,bytes32)`:
  `0x5c4993f7111111111111111111111111111111111111111111111111111111111111111100000000000000000000000000000000000000000000000000000000000000012222222222222222222222222222222222222222222222222222222222222222`
- `attest(bytes32,bytes32,uint8,bytes32)`:
  `0xd039fa033333333333333333333333333333333333333333333333333333333333333333444444444444444444444444444444444444444444444444444444444444444400000000000000000000000000000000000000000000000000000000000000005555555555555555555555555555555555555555555555555555555555555555`

## 8. Local dry run (Anvil, **LOCAL ONLY**)

Before any broadcast, an Anvil node was run on `127.0.0.1:8547` with `--chain-id 400 --hardfork london`. All
five contracts were deployed there with an unlocked local test account and the flows were exercised. **The
addresses and hashes in this section are local Anvil artifacts, not ME transactions.**

| Contract | Local address | Local deployment tx |
|---|---|---|
| `CapsuleRegistry` | `0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0` | `0xf433a0406dcee7a77dbe866c83563322a5c927316b5af79c262b0f089faf0460` |
| `ReleaseAttestor` | `0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9` | `0x1d1ad933222177857e3b34af620d31efe9d2c08c3501534d4c24f4e3507027ec` |
| `VaultV1` | `0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9` | `0x1538d6bfef9ed7bad1162e4b8975a33c4aed6a68d1ba66097de0988fa9c9c8d9` |
| `VaultV2Broken` | `0x5FC8d32690cc91D4c39d9d3abcBD16989F875707` | `0x274910af35405f5c30bcd83e06e3d6c119dd8475fce97a59cc2bb1faa711d543` |
| `VaultV2Fixed` | `0x0165878A594ca255338adfa4d48449f69242Eb8F` | `0xf028f1c44981c0ced91b3b658ee9f48edc4bf585083ee6b5f3e1ce1cc6099df8` |

Local deployed-code equality: all five **MATCH** the artifacts (879 / 1,132 / 793 / 793 / 794 bytes).

| Fixture | Local behaviour proven |
|---|---|
| `VaultV1` | deposit 0.002 succeeds; partial withdraw 0.001 succeeds; full remaining 0.001 **reverts** with `WithdrawalNotAllowed(1000000000000000, 1000000000000000)` (`0x37dda784`) |
| `VaultV2Broken` | deposit succeeds; partial withdraw 0.001 **reverts** with `WithdrawalNotAllowed(1000000000000000, 2000000000000000)`; full withdraw succeeds |
| `VaultV2Fixed` | deposit, partial withdraw and full withdraw all succeed; `withdraw(0)` **reverts** with `ZeroAmount()` (`0x1f2a2005`) |

Local anchor/attest round trip also succeeded (`isAnchored` returned true and `getAttestation` returned the
stored values). The local Anvil process was stopped after the dry run.

## 9. Browser-wallet and Remix notes

- The run used Foundry 1.7.1's browser wallet, not Remix. `forge create --browser` / `cast send --browser`
  deploy and call the exact compiled artifacts, so no metadata mismatch is possible.
- The browser-wallet confirmation API is served on the default port **9545**. A custom `--browser-port`
  breaks the "Confirm Connection" button.
- Rabby's chain selection is per browser origin; switch to ME testnet 400 on the same `127.0.0.1:9545`
  origin before launching the command.
- Remix remains a documented fallback. If it is used, compile with solc 0.8.24, EVM version **paris**,
  optimizer 200, metadata `bytecodeHash = none` and `appendCBOR = false`, otherwise the live bytecode will
  not match the Task 2 artifacts.

## 10. Blockers and limitations

1. **Vault fixture demonstrations not on ME.** The owner did not authorize `VaultV1` or `VaultV2Broken`, so
   the intended live full-withdraw lock revert and partial-withdraw regression revert are unavailable. The
   recorded revert is `VaultV2Fixed.withdraw(0)`, which is honest but does not exercise the fixture bugs.
2. **Optional anchor/attest not sent.** The `CapsuleRegistry.anchor` and `ReleaseAttestor.attest` test calls
   remain prepared in section 7 if the owner wants them later.
3. **Browser-wallet operational constraints.** Default port 9545 and per-origin chain switching are required
   (section 9). These are tooling quirks, not contract issues.
4. Organiser blockers B3, B4, B6 and B8 from `docs/HANDOFF.md` are unchanged and out of scope here.

## 11. Secrets check

No private keys, seed phrases, keystore passwords, emails or Drive links are recorded here. Only public
addresses, transaction hashes, calldata, gas values and network observations. No wallet material was
requested, used or stored at any point. `git diff` and a scan of this file found no bare 64-hex secret-looking
strings.

## 12. Registry usage on ME testnet (CapsuleRegistry anchor, ReleaseAttestor attest)

**Status (2026-12-20): TX 1 and TX 2 COMPLETE and verified.** Before TX 1 (read-only, block 5,946,549): deployer
nonce **7**, `CapsuleRegistry.isAnchored(0xa8ea…a46b)` = false, `ReleaseAttestor.isAttested(0x913f…5724)` = false.
Each transaction was approved separately by the owner in chat and signed by the owner in Rabby through `cast send --browser`.
The agent never handled key material.

Both transactions are fully prepared and reviewed in [`ONCHAIN_EVIDENCE.md`](ONCHAIN_EVIDENCE.md): target, decoded
arguments, selector, calldata, `eth_estimateGas`, expected event and state, and risks. They will be sent one at a
time, only after the owner's explicit approval, signed in the owner's Rabby wallet. Rows are filled in only from
verified receipts; nothing below is a placeholder hash.

| # | Contract | Function | Tx hash | Block | Status | gasUsed | Event | Post-state check | Evidence |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `CapsuleRegistry` `0x9085f251f2818af189d99F00891563B43aBaa388` | `anchor(0xa8ea940618d1ce462c25b82315977eee6ceae705fbd5d3b148d754a1b426a46b, 1, 0x0)` | [`0x30fe2dc2b6b82daa04db315c9f837427bfa121388391b2737b1457bcda0cb0e8`](https://www.explorer-testnet.me/tx/0x30fe2dc2b6b82daa04db315c9f837427bfa121388391b2737b1457bcda0cb0e8) | 5,946,563 (`0x3217e510…4150`), time 1797758916 = 2026-12-20 09:28:36 UTC | **success** (`0x1`) | 93,817 (= estimate) | `Anchored` topic0 `0x2aaf807c…a8f6`, contentHash `0xa8ea…a46b`, author `0xD4d3…7e60`, kind 1, uriHash 0, timestamp 1797758916 | `isAnchored` = **true**; `getAnchor` = (`0xD4d3…7e60`, 1, 0x0, 1797758916) | `docs/evidence/capsule-vault-withdraw0-revert.rcap.json.gz` |
| 2 | `ReleaseAttestor` `0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa` | `attest(0xf2cf…2b39, 0x913f…5724, 0 = PASS, 0x5918…5eaa)` | [`0x870ca7b8566002a56af889a21d3bb41c7fa35e9ef135f40f423ca14441a76373`](https://www.explorer-testnet.me/tx/0x870ca7b8566002a56af889a21d3bb41c7fa35e9ef135f40f423ca14441a76373) | 5,946,592 (`0x5859c1c1…136a`), time 1797759058 = 2026-12-20 09:30:58 UTC | **success** (`0x1`) | 161,581 (= estimate) | `Attested` topic0 `0xe1b0af35…c58c`, reportHash `0x913f…5724`, attestor `0xD4d3…7e60`, codeHash `0xf2cf…2b39`, verdict 0, releaseId `0x5918…5eaa`, timestamp 1797759058 | `isAttested` = **true**; `getAttestation` = (`0xD4d3…7e60`, `0xf2cf…2b39`, `0x913f…5724`, 0, `0x5918…5eaa`, 1797759058) | `docs/evidence/releaseguard-VaultV1-to-VaultV2Fixed-PASS.rguard.json.gz` |

What these records prove and do not prove: see `ONCHAIN_EVIDENCE.md`, "What a commitment does and does not prove".

**TX 1 verification (read-only, independent of the sending tool):**
- `eth_getTransactionReceipt`: status `0x1`, from `0xD4d3E342902766344075D06c94391e61A9bB7e60`, to `0x9085f251f2818af189d99F00891563B43aBaa388`, one log from the registry.
- `eth_getTransactionByHash`: chainId `0x190`, nonce 7, value 0, gas limit 150,000, type 2, effective gas price 8 wei. The input is byte-identical to the prepared calldata in `ONCHAIN_EVIDENCE.md`.
- After the tx: deployer nonce **8**; balance 1,999,999,920,000,000,000 wei, so the fee was 0.00000001 MEC.

**TX 2 verification (read-only, independent of the sending tool):**
- `eth_getTransactionReceipt`: status `0x1`, from `0xD4d3…7e60`, to `0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa`, one log from the attestor.
- `eth_getTransactionByHash`: chainId `0x190`, nonce 8, value 0, gas limit 250,000. The input is byte-identical to the prepared calldata.
- After the tx: deployer nonce **9**; balance 1,999,999,910,000,000,000 wei, so the fee was 0.00000001 MEC. `isAnchored` from TX 1 is still true.
- The attested `codeHash` `0xf2cf…2b39` is the keccak256 of the runtime code live at `VaultV2Fixed` `0xf9Ac…aFCc`.

**Totals after §12:** 9 transactions from the deployer on chain 400: 3 deployments, 4 vault calls, 1 anchor, 1 attest. Total fees 0.00000009 MEC.
