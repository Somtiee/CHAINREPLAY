# CHAINREPLAY on-chain evidence: prepared transactions

**Status (2026-12-20): BOTH SENT and verified.** TX 1 `0x30fe2dc2…b0e8` (block 5,946,563); TX 2 `0x870ca7b8…6373` (block 5,946,592). See `RUN_RECORDS.md` §12. Each transaction
needs the owner's explicit approval, given in chat, and is signed only in the owner's own Rabby wallet. When a
transaction is actually mined, its receipt is verified read-only and recorded in [`RUN_RECORDS.md`](RUN_RECORDS.md) §12.

Send **one transaction at a time**, in this order: TX 1, verify, then TX 2.

## What a commitment does and does not prove

Both registries are admin-less and accept public submissions from any account.

- A recorded `anchor` or `attest` proves that **a specific sender submitted a specific hash at a specific block**. Nothing more.
- It does **not** prove authorship. Anyone who knows a hash can submit it, and for `CapsuleRegistry` the first submitter is stored as `author`.
- It does **not** prove that the underlying capsule or report is true or correct. Anyone can recompute the hash from the published file, but the content's meaning rests on CHAINREPLAY's tooling and evidence tiers.
- A ReleaseGuard PASS attestation means the candidate passed *CHAINREPLAY's configured checks and replay corpus*. It is **not** a security audit and does not certify the contract safe.
- Readers should trust an attestation only if they trust the attesting address (here the team wallet `0xD4d3…7e60`).

## Shared facts (verified read-only 2026-12-20)

| Item | Value |
|---|---|
| Network | MetaEarth testnet, EVM chain ID **400** (`0x190`), Hub `mechain_400-1` |
| RPC used for checks | `https://beta-hub-8545.explorer-testnet.me` |
| Explorer | `https://www.explorer-testnet.me` |
| Sender (owner's Rabby) | `0xD4d3E342902766344075D06c94391e61A9bB7e60`: nonce **7**, balance 1.99999993 MEC at block 5,946,290 |
| Gas price (`eth_gasPrice`) | 7 wei |
| Observed fee | Earlier txs from this sender cost about 0.00000001 MEC each (`RUN_RECORDS.md` §1) |
| Value | 0 for both transactions |

## TX 1: anchor the vault-revert ReplayCapsule in `CapsuleRegistry`

| Field | Value |
|---|---|
| Target contract | `CapsuleRegistry` `0x9085f251f2818af189d99F00891563B43aBaa388` (deployed in tx `0x75ae1279…36b1`, block 5,879,080; live runtime 879 bytes, byte-identical to `contracts/out`) |
| Function | `anchor(bytes32 contentHash, uint8 kind, bytes32 uriHash)` |
| Selector | `0x5c4993f7` |
| `contentHash` | `0xa8ea940618d1ce462c25b82315977eee6ceae705fbd5d3b148d754a1b426a46b` |
| `kind` | `1` (ReplayCapsule, the API's default `kindCode`) |
| `uriHash` | `0x0000000000000000000000000000000000000000000000000000000000000000` (no URI recorded) |
| Calldata | `0x5c4993f7a8ea940618d1ce462c25b82315977eee6ceae705fbd5d3b148d754a1b426a46b00000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000000` |
| Value | 0 |
| `eth_estimateGas` (from sender) | **93,817**. Suggested gas limit 150,000 |
| State before | `isAnchored(contentHash)` = **false** (checked at block 5,946,549) |
| **Result** | **Sent 2026-12-20, owner-approved and signed in Rabby.** Tx `0x30fe2dc2b6b82daa04db315c9f837427bfa121388391b2737b1457bcda0cb0e8`, block 5,946,563, status success, gasUsed 93,817; `isAnchored` = true |
| Expected event | `Anchored(bytes32 indexed contentHash, address indexed author, uint8 kind, bytes32 uriHash, uint64 timestamp)`, topic0 `0x2aaf807cb1f91d5fc10b17cb9bfe7a5a2f8374c9c35a16b2117bddc444c8a8f6`, topic1 = contentHash, topic2 = sender |
| Expected state after | `isAnchored` = true; `getAnchor` → author `0xD4d3…7e60`, kind 1, uriHash 0, timestamp = block time |

**Where the hash comes from.** The capsule file is [`docs/evidence/capsule-vault-withdraw0-revert.rcap.json.gz`](evidence/capsule-vault-withdraw0-revert.rcap.json.gz) (2,122 bytes).
- **Created by:** `chainreplay capsule create`.
- **Contents:** the **live** ME data for the reverted `VaultV2Fixed.withdraw(0)` tx `0x6460…2f34`: tier A tx and receipt, tier B node `prestateTracer` state, Cosmos hash correlation.
- **Hash rule:** `contentHash` is SHA-256 over the RFC 8785 canonical JSON of the capsule content, as implemented in `packages/core/src/capsule/hash.ts`. The 32 hash bytes are passed unchanged as `bytes32`, which is what `/v1/anchors/prepare` does.
- **Verify:** `node apps\cli\dist\index.js capsule verify docs\evidence\capsule-vault-withdraw0-revert.rcap.json.gz` → `hash valid: yes`, `verdict: VALID`. The file contains only public chain data and the notes text (scanned: no local paths or personal data).
- **Offline replay:** `capsule replay` → **DIVERGENT**. Status (reverted) and logs (0) agree; gasUsed differs (local 21,455 vs on-chain 1,000,000) because of Ethermint's failed-transaction gas accounting. This is documented and expected, and it does not affect the commitment.

**Risks and duplicate behaviour.**
- `anchor` is idempotent. If the hash is already anchored, the call succeeds but changes nothing and emits no event (the fee is still paid).
- **First submitter wins `author`.** Send TX 1 **before** the evidence file is pushed to a public repository; otherwise anyone could anchor the hash first.
- An anchor cannot be removed or edited.

**How the owner sends it.** Use the same Foundry browser-wallet flow as the Task 03 deployments. The signature happens in Rabby and no key is ever handled by a script or agent. Rabby must be switched to chain 400 on the `127.0.0.1:9545` origin; see `RUN_RECORDS.md` §9. Before approving, check that Rabby shows the same contract and calldata as above.
```bat
cast send 0x9085f251f2818af189d99F00891563B43aBaa388 "anchor(bytes32,uint8,bytes32)" 0xa8ea940618d1ce462c25b82315977eee6ceae705fbd5d3b148d754a1b426a46b 1 0x0000000000000000000000000000000000000000000000000000000000000000 --rpc-url https://beta-hub-8545.explorer-testnet.me --browser --gas-limit 150000
```
(The web console's anchor dialog works only for capsules stored by that console; "Import & verify" checks a file but does not store it.)

## TX 2: attest the ReleaseGuard PASS report in `ReleaseAttestor`

| Field | Value |
|---|---|
| Target contract | `ReleaseAttestor` `0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa` (deployed in tx `0x51bf2404…9544`, block 5,879,133; live runtime 1,132 bytes, byte-identical to `contracts/out`) |
| Function | `attest(bytes32 codeHash, bytes32 reportHash, uint8 verdict, bytes32 releaseId)` |
| Selector | `0xd039fa03` |
| `codeHash` | `0xf2cf10e8b6b3c3b76499b6fd6f53046bc9515c237fcdc7a0677bb2f4a9db2b39`: keccak256 of `VaultV2Fixed` runtime bytecode (`packages/core/src/releaseguard/artifact.ts`). **Equals the keccak256 of the code live at `0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc` on chain 400** (checked with `cast keccak $(cast code …)`) |
| `reportHash` | `0x913f1c22ba36bc9ad7a72bfae41028af1039805156ec8f19f210a7554c575724` (report `integrity.reportHash` `sha256:913f1c22…5724`, SHA-256 over RFC 8785 JCS of the report body) |
| `verdict` | `0` = PASS |
| `releaseId` | `0x591887d34f3782c58305b725165b5242b966ae131ee6005927b940c1c5565eaa` = `keccak256("chainreplay:release:VaultV2Fixed:harbor-2026")` (UTF-8). The contract only requires non-zero; this is our documented convention |
| Calldata | `0xd039fa03f2cf10e8b6b3c3b76499b6fd6f53046bc9515c237fcdc7a0677bb2f4a9db2b39913f1c22ba36bc9ad7a72bfae41028af1039805156ec8f19f210a7554c5757240000000000000000000000000000000000000000000000000000000000000000591887d34f3782c58305b725165b5242b966ae131ee6005927b940c1c5565eaa`. Identical bytes from the app (`chainreplay guard --attest-release-id`) and from an independent `cast calldata` |
| Value | 0 |
| `eth_estimateGas` (from sender) | **161,581**. Suggested gas limit 250,000 |
| State before | `isAttested(reportHash)` = **false** |
| **Result** | **Sent 2026-12-20, owner-approved and signed in Rabby.** Tx `0x870ca7b8566002a56af889a21d3bb41c7fa35e9ef135f40f423ca14441a76373`, block 5,946,592, status success, gasUsed 161,581; `isAttested` = true |
| Expected event | `Attested(bytes32 indexed reportHash, address indexed attestor, bytes32 indexed codeHash, uint8 verdict, bytes32 releaseId, uint64 timestamp)`, topic0 `0xe1b0af35d71c2ab03460c2df797f33ff052eef88964ccb835c7812fb2110c58c` |
| Expected state after | `isAttested` = true; `getAttestation` → attestor `0xD4d3…7e60`, the codeHash/reportHash above, verdict 0, releaseId above, timestamp = block time |

**Where the report comes from.** [`docs/evidence/releaseguard-VaultV1-to-VaultV2Fixed-PASS.rguard.json.gz`](evidence/releaseguard-VaultV1-to-VaultV2Fixed-PASS.rguard.json.gz) was produced by:
```bat
node apps\cli\dist\index.js guard --baseline contracts\out\VaultV1.sol\VaultV1.json --candidate contracts\out\VaultV2Fixed.sol\VaultV2Fixed.json --report-out docs\evidence\releaseguard-VaultV1-to-VaultV2Fixed-PASS.rguard.json.gz --attest-release-id 0x591887d34f3782c58305b725165b5242b966ae131ee6005927b940c1c5565eaa
```

The run returned verdict **PASS** (exit 0), Ed25519-signed with the local key `ed25519:b3bcf29a5c0b6a00`. Its checks:
- ME compatibility: PASS;
- ABI diff: PASS;
- differential replay (tier D, local seeded Anvil): partial-withdraw PRESERVED, full-withdraw FIXED, zero-withdraw PRESERVED.

The report contains no local paths or personal data. A fresh ReleaseGuard run produces a **different** report hash because the report includes `generatedAt`, so attest *this file's* hash.

**Risks and duplicate behaviour.**
- A second `attest` with the same `reportHash` **reverts** with `AlreadyAttested(reportHash)` (fee still paid). Check `isAttested` first.
- An attestation is permanent: it cannot be revoked or corrected, and the `releaseId` cannot be changed later.
- The PASS covers the hand-written vault scenario corpus only (tier D local simulation). It is not a security audit of `VaultV2Fixed`.

**How the owner sends it** (after TX 1 is verified):
```bat
cast send 0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa "attest(bytes32,bytes32,uint8,bytes32)" 0xf2cf10e8b6b3c3b76499b6fd6f53046bc9515c237fcdc7a0677bb2f4a9db2b39 0x913f1c22ba36bc9ad7a72bfae41028af1039805156ec8f19f210a7554c575724 0 0x591887d34f3782c58305b725165b5242b966ae131ee6005927b940c1c5565eaa --rpc-url https://beta-hub-8545.explorer-testnet.me --browser --gas-limit 250000
```

## Verification after each transaction (read-only)

```bat
cast receipt <tx-hash> --rpc-url https://beta-hub-8545.explorer-testnet.me
cast call 0x9085f251f2818af189d99F00891563B43aBaa388 "isAnchored(bytes32)(bool)" 0xa8ea940618d1ce462c25b82315977eee6ceae705fbd5d3b148d754a1b426a46b --rpc-url https://beta-hub-8545.explorer-testnet.me
cast call 0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa "isAttested(bytes32)(bool)" 0x913f1c22ba36bc9ad7a72bfae41028af1039805156ec8f19f210a7554c575724 --rpc-url https://beta-hub-8545.explorer-testnet.me
```

Check that the receipt has `status 1`, `to` = the target contract, `from` = `0xD4d3…7e60`, one log with the expected topic0, and that the view call returns `true`. Then record it in `RUN_RECORDS.md` §12.
