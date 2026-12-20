# ME ecosystem contract catalog

Date: 2026-12-20. Network: Meta Earth (ME) testnet, EVM chain ID 400 (`eth_chainId` returned `0x190`).
EVM RPC used: `https://beta-hub-8545.explorer-testnet.me`. Chain head at the time of testing: about 5,947,946.

This catalog lists contracts on the ME testnet that **other people** wrote and deployed. They are used to test CHAINREPLAY against code we did not write. The results are in [EXTERNAL_CONTRACT_TEST_REPORT.md](EXTERNAL_CONTRACT_TEST_REPORT.md). The screenshots and other evidence are indexed in [VIDEO_EVIDENCE_INDEX.md](VIDEO_EVIDENCE_INDEX.md).

## Ground rules for this catalog

- **No endorsement:** none of these builders took part in our testing, was contacted, or endorses CHAINREPLAY.
- **Attribution:** project names, hackathon labels and descriptions come from each project's own public README, so they are self-described. Where we could not confirm a label independently, this catalog says so.
- **Verification:**
  - Every address listed as verified was checked read-only on chain 400 with `eth_getCode`.
  - Every transaction listed was checked with `eth_getTransactionReceipt`.
  - For deployment transactions, the receipt's `contractAddress` was compared with the published address.
- **Nothing written to the chain:**
  - No transaction was sent, no wallet was connected, and no state-changing function was called.
  - The only `eth_call`s were view functions, and only ones found in the published source or in standard ERC-20/721 metadata.
- **Personal data:** only public on-chain addresses are given. Wallet addresses of individual participants (for example circle members) are shortened.

Raw records:
- `artifacts/external-contract-tests/rpc-verification-1.json` … `rpc-verification-5.json` hold the request, result, block head and timestamp of every check.
- `artifacts/external-contract-tests/tools/verify.mjs` is the script that made them: read-only, one request per 350 ms, disk cache, stops on HTTP 403.

## Summary

| Group | Projects | Contracts verified on chain 400 | Transactions verified |
|---|---|---|---|
| HARBOR hackathon (self-described) | 3 with addresses (OriginProof, Ajo Circle, Meta Pay); 1 without (AgentProof) | 8 | 22 (OriginProof 1, Ajo Circle 20, Meta Pay 1) |
| Earlier ME ecosystem event (self-described BEACON, Taiwan) | 1 (Succession Registrar) | 7 | 6 |
| Independent, unattributed | unknown | 8 | 4 |
| **External total** | | **23** | **32** |
| CHAINREPLAY internal (controls only, not external) | 1 (this repo) | 3 | 1 used as a control |
| Official SDK example (not deployed, not external evidence) | `examples/react-demo` | 0 | 0 |

**HARBOR projects on CosmWasm:**
- These were found but are not EVM contracts, so CHAINREPLAY's EVM tooling does not apply to them (NOT APPLICABLE).
- SettleSafe, LockedIn, Rillo, Leash ID, Pentos and cargo-chain.
- A post-quantum DEX from a BEACON-labelled repository was also CosmWasm.
- None of their contracts were called.

## 1. HARBOR projects (EVM, with published addresses)

### 1.1 OriginProof

- **Source:** https://github.com/maniking7021/originproof. The README describes it as "MetaEarth Hackathon 2026: HARBOR", track AI & Trust Infrastructure.
- **Purpose:** provenance records on chain.

| Item | Value | Verified |
|---|---|---|
| Contract (v3) | `0xbc6a84934ED39AB96259022Ac80d18C4b3d143cc` | code 13,090 B, no PUSH0 |
| Deploy tx | `0xe162495961fc364b1f2ac00348cb3738201b5b6d38e26376c6b8cacd04f07706` | status 1, block 5,502,685 (2026-11-25 03:01:57 UTC), gasUsed 2,866,099; `contractAddress` matches |
| Deployer | `0x43eef80bb4ac4d5157863e666ff49e822b1ec7b9` | matches the deploy tx `from` |
| Views | `VERSION()` = "3", `totalRecords()` = 6 | read 2026-12-20 |
| Source / ABI | Solidity in the repo; ABI built locally with Foundry (solc 0.8.24, paris): `abis/OriginProof.abi.json` | |

**Suitability:**
- The deployment tx is a large contract creation, a good replay test.
- We found no recorded calls to use as test transactions.

### 1.2 Ajo Circle

- **Source:** https://github.com/kingbuno-source/ajo-circle. The README describes it as "Team Kingz Harbor — MetaEarth HARBOR Hackathon 2026", track On-chain finance and trading.
- **Purpose:** a rotating savings circle (ajo).

| Item | Value | Verified |
|---|---|---|
| Contract | `0x21ef3FE87ba703A6cfAd53ce6Ffa8A13252ca02a` | code 6,288 B, no PUSH0 |
| Deploy tx | `0x782aa2a5da54c5bdfd63b51cd9bbb14520a1d4c4b99dcbdd9d3ed50a590a6035` | status 1, block 5,576,313, gasUsed 1,410,364; `contractAddress` matches |
| Deployer | `0xf0eb8af75d07ef16b112fa22d4ad58155fff19a5` | matches the README and the deploy tx |
| Views | `nextCircleId()` = 1 | |
| Source / ABI | Solidity in the repo; ABI built locally: `abis/AjoCircle.abi.json` | |

**Published rotation record** (README): 19 transactions after deployment, in blocks 5,576,380–5,576,398. All 19 were found with status 1:

| Step | Tx | gasUsed |
|---|---|---|
| createCircle | `0x2a97675edf8e8e29d71cf349231ae5e373007b17b64cb503ee65af6e9c7029fb` | 336,768 |
| fund member 2 (plain transfer) | `0xee0a5c9d5849190d5ded8516824be9253fd8912bb38971f987e6301823a3ccd1` | 21,000 |
| fund member 3 (plain transfer) | `0xd91197701531828f758a6281316b6e8c998ecfe4fefd15dd127c27defb7878d9` | 21,000 |
| addVerifiedMember | `0x738a4ffda6b589290e19e57efba5b40a8a9a03aa226105d850fb46747603c34b` | 52,352 |
| joinCircle (member 2) | `0x94bc17d58ca23cadf461bfb3465204e4d6815efde48e82df7c847f493664a42b` | 85,942 |
| addVerifiedMember | `0x071610a7154ba834c7af3eaef99af79abf5fb6c8343a40d0c8e1e97dbb906536` | 52,352 |
| joinCircle (member 3) | `0xbe0049a388d51a54a872e7085283addaf66609ca412025a21b3006dd8708bd24` | 85,942 |
| round 1 contribute ×3 | `0xfee05b65bbbeb2edf294b1a4b2e0ce85e36fd3c4374f10c6ea4de943fe4c7009`, `0x3de4a7985ff81d2cf52e5e81e2ed189dfa30f1af71c883a2ef49a4c94956829e`, `0x6ea2df657689cba34a8ef2bc53cece89c5a92f450525bff3ee82f7a43745dc66` | 124,039 / 89,839 / 89,839 |
| round 1 payoutRound | `0xc7bd49ba33c3eacdeb307935ee7d1f9564a9fa6260c2c21f5ebd1652278b8dd4` | 82,136 |
| round 2 contribute ×3 | `0x575d222cbc9d900a360293d3f0148f9fa8aec8ba24a681e252b06bfee2f930fb`, `0xcb13497c7c27e7dcef26cf106c51c9a7ba556b274b6090069d2388d267e5a32b`, `0xe6b325ffdf96692cc0d814a088246ab5a3b3969db52ab69bc2d1988bd5902ca0` | 106,939 / 72,739 / 72,739 |
| round 2 payoutRound | `0x00d3272381858dca6ee02f9d52997c0f5040d92f8f40602bec08f27e7f38b139` | 84,636 |
| round 3 contribute ×3 | `0x45339c97dade67be654747ff32370ad9df49b9c5ecc65826bade5e4c2ff3a345`, `0xc5bea6b11c26dcc961447e71441e374f2b5df3784ec747795c299c971e6a5d4e`, `0xc6357983ba4b10283ed51607c8f3c33d18778d335e0b7426719518186a751c10` | 106,939 / 72,739 / 72,739 |
| round 3 payoutRound | `0x6aae46363f1904a257c0a406f1e128596dea3687778e974f13ae8b1a2231879b` | 80,478 |

**Suitability:** a full real-use record with value transfers and payouts. It is the best HARBOR set for testing gas refunds.

### 1.3 Meta Pay

- **Source:** https://github.com/Metapay-App/metapay-smartcontract. The README describes the contracts as built "for HARBOR".
- **Purpose:** a payment gateway with a swap router and test tokens.
- **Deployer:** `0xaa47500F55FCf6b40fb18B036f2B4446A9D510c0` (README). It matches the `from` of the deploy-block tx below.

| Contract | Address | Code | Views (read 2026-12-20) |
|---|---|---|---|
| MetaPayGateway | `0xd407227189D8D78E5FcAa61A9B64052A5555DAf6` | 6,786 B | `MAX_BPS` 10000; `wmec()` = WMEC address; `swapRouter()` = router address (both match the README) |
| MetaPaySwapRouter | `0x66b0F06a3960f31B0C6a7132917fF12cD6e37Eb2` | 2,827 B | none called |
| WMEC | `0x73bc53fB104CA39E5FBfaf870ed185C94D81893E` | 2,302 B | "Wrapped MEC" / WMEC / 18 / totalSupply 0.5e18 |
| mUSDT | `0x427C9625E57d6c47d2850a2C5366AB094515C2C3` | 2,543 B | "Meta USDT" / mUSDT / 6 / 1e12 |
| mUSDC | `0x61F2D51798C9644c9A42BD13fa3f13846B53aac8` | 2,543 B | "Meta USDC" / mUSDC / 6 / 1e12 |
| IDRC | `0xb4d995c522e368360613E913160A1ACF5b1bdb1c` | 2,543 B | "Indonesian Rupiah Coin" / IDRC / 2 / 1e12 |

**Transactions:** the README publishes no transaction hashes. We found these read-only:
- **Deployment block:** the first block where WMEC has code is 5,543,382 (2026-11-27 10:38:57 UTC), found by `eth_getCode` bisection (`tools/bisect.mjs`). That block holds tx `0xfe1159e81ca5dd6ecefc85cb83a9e4d97a1bec2bd5e20104dc901bef62c6bb0e` (status 1, gasUsed 607,621), which created WMEC.
- **Logs:** a filtered `eth_getLogs` over the six addresses for 10,000 blocks from deployment returned 15 logs, in blocks 5,543,383–5,543,396. They are deployment and seeding only; we saw no payment calls in that window.
- **Test transactions:**
  - `0xffcbd769df7510d2be6a8cadac83ed2957863591fa641425fca089524da9f9b2`: WMEC `deposit()` of 0.5 MEC by the deployer.
  - `0xc03d68c04137e3219850a6a0c9619207107da14ffa7684ae80afb82fcd9cc493`: router creation.

**Source / ABI:** Solidity in the repo. The WMEC ABI is in `abis/MetaPay-WMEC.abi.json`.

**Note:** our PUSH0 scanner reported one 0x5f byte in MetaPayGateway at offset 6,746. This is inside the CBOR metadata section, which starts at 6,733, not in code. It is a false positive of our scanner, and the contract has no PUSH0 opcode.

### 1.4 AgentProof (no addresses)

- **Source:** https://github.com/tijjania/agentproof. The README describes it as "Meta Earth HARBOR Hackathon 2026 · Track: AI & Trust Infrastructure".
- **Status:** the README publishes no deployed address and no transaction hashes, so nothing could be tested (UNAVAILABLE). No address was guessed.

## 2. Earlier ME ecosystem project

### 2.1 Succession Registrar

- **Source:** https://github.com/zuemen/succession-registrar (MIT licence).
- **Event:** the README describes it as "MetaEarth Hackathon 2026: BEACON 台灣站", submitted 2026-12-06. We could not find an official BEACON page confirming this, so the event label is self-described only.
- **Purpose:** inheritance and succession for ERC-3643-style security tokens, an estate vault, and demo tokens.
- **Deployer:** `0x7f1003bc1b74c5d6e43a75bd490b9708bac3525c` (matches the deploy txs).

| Contract | Address | Code | Notes |
|---|---|---|---|
| SuccessionModule r5b (current) | `0x56b08e67346ccd4383a6e5cd89ed7e57ee34a47b` | 22,229 B | deploy tx `0xef312ea59d9707e7e120ae2a57aec185ce66c78caa3cb30b6b51102706368038`, block 5,282,024; `contractAddress` matches |
| SuccessionModule r5 (superseded) | `0x2c76341dc1c347605226ef7a5d4c4c7f7d8ce694` | 21,780 B | compiling tag `testnet-r5` reproduces this bytecode exactly |
| EstateVault | `0x37cac322c2b83e0fc242413e9b54319420294ae4` | 24,061 B | deploy tx `0x034f83892b28ab13f45b165590fe0ceba361bdf75e5552b2f7017fa0a773ee79`, block 5,283,565 |
| DemoERC20 dUSD | `0x887e364d795ff896ff3cb50f2631b62ef69ccba3` | 1,771 B | name (Chinese, "demo USD, test, not real money"), dUSD, 18 decimals, supply 1,300e18 + 1 wei |
| DemoERC721 dART | `0x8cf78f6c8cb04852901a080fdbe1f8cda0645400` | 2,423 B | `supportsInterface(0x80ac58cd)` true; `ownerOf(1..4)` resolved, tokens 3 and 4 held by the EstateVault |
| SecurityToken DEMO-C | `0x793680f434797ae150f5aaa88072d80bc60129aa` | 5,127 B | decimals 0, supply 9,000; the README calls it a control-group plain ERC-3643 token |
| demo IdentityRegistry | `0xd223cb128ab284aa66ffc308d23aa98e425ae2cf` | 5,887 B | listed in the README; it is the STATICCALL target in the forcedTransfer trace |

**Transactions used:**

| Purpose | Tx | Block | gasUsed |
|---|---|---|---|
| ERC-3643 `forcedTransfer` of 9,000 DEMO-C (control C) | `0x491a46850450f7f0d7c03f0a1c1356b85d714e620fe5d48ab330b721ec27038c` | 5,282,209 | 77,958 |
| EstateVault `setupPlan` | `0x779c76f2bcf2b18e6111acf3f26002a5de02010f326ca7cc69ba45195673dfa4` | 5,283,608 | 269,340 |
| EstateVault `lockOnDeath` | `0xcdee3122c09b6c7d92bc6d37975367a89384afdc1af2562c45f679f5d1792bd6` | 5,283,624 | 65,370 |
| change transfer agent (case S) | `0xbbc849057d8694d636dff2a9aa5a633537a8d3793bc0c20cd02fc1396d17d310` | 5,282,109 | 40,298 |

**Source / ABI:**
- Foundry sources in `contracts/succession-evm`, with git tags for each testnet release.
- We compiled tags `testnet-r5` (`2afdfab`) and `testnet-r5b` (`4f4f6d1`) with the repo's own `foundry.toml` (solc 0.8.24, paris, optimizer 200). The results are in `releaseguard/bytecode-provenance.json`.
- The SecurityToken ABI is in `abis/Succession-SecurityToken-r5b.abi.json`.

**Suitability:**
- It is the strongest external set: cross-contract calls, a published upgrade (r5 → r5b) with reproducible builds, and a large stateful tx (`setupPlan`, 5 accounts / 14 storage slots in its prestate).

## 3. Independent contracts (unattributed)

- **How they were found:** a filtered `eth_getLogs` for the ERC-20 `Transfer` topic over the last 3,000 blocks before 5,947,672. It returned 56 emitting contracts; we picked the busiest and a few distinct ones.
- **Attribution:** we do not know who deployed them and make no attribution. Names are what the contracts report about themselves.
- **ABIs:** none are ABI-confirmed. The metadata reads are standard ERC-20 view selectors.

| Role | Address | Code | Views |
|---|---|---|---|
| token "MetaUSD" mUSD | `0xfd1a0057b21bcb61e9e6d0d3395a93200145937b` | yes | 18 decimals, supply 6,215.048…e18 |
| token "TokenX Beta Test Quote" TXQ | `0x3a614d0a6c8cb66d68c8832f263703d2da3f486a` | yes | 6 decimals, supply 1e12 |
| token "Meta Earth Testnet tETH" tETH | `0xae83ca948eb5c8b743491f4b1f78f91adaa5ae31` | yes | 18 decimals, supply 1,000e18 |
| token "Dusk Quarry" DSQ3KFUB | `0x30e376090917137ff3f7b1fe775991598df8d578` | yes | 18 decimals, supply 1e27 |
| token "ME Testnet Liquidity" MLIQ | `0x516e9f10cec96ff71e37463c489b1fc9a398d63f` | yes | 18 decimals, supply ≈9.467e26 |
| contract called by tx `0x3fcec33a…` and `0x7f96b6e7…` (router-like, unconfirmed) | `0x2fec0b3292750c61128484810695892a41f3c482` | 10,025 B | none called |
| contract called by tx `0x53acf6c2…` (creates a token; factory-like, unconfirmed) | `0xad1db4c17c4f66aab112d727e45da697f698b01e` | 15,312 B | none called |
| contract called by tx `0x2744c8cd…` | `0xe00085886dfc574e60a1e4ce7c88dce5975d2970` | 7,760 B | none called |

**Transactions:**

| Purpose | Tx | Block | gasUsed |
|---|---|---|---|
| two-token transfer via `0x2fec…` (14 trace frames) | `0x3fcec33a0de0da7820b72811abb3b9edacdd425a229240a81684508a5d588fb2` | 5,944,657 | 265,419 |
| TXQ transfer via `0xe000…` | `0x2744c8cd50103c7f3ce0f1f8134f8a7ff042979d5188593aca3059d259f40953` | 5,945,579 | 84,406 |
| tETH + mUSD transfer via `0x2fec…` | `0x7f96b6e7bdc28c686a573ac26bcb64ab60a7f4397d9ba1f8c64d8cab6b2441b9` | 5,944,680 | 227,749 |
| token creation via `0xad1d…` (mints DSQ3KFUB) | `0x53acf6c2d0cbb6c22f499180d3aa94b39852dd4cae10efc5050ff32c468761e1` | 5,944,693 | 702,404 |

## 4. Not external: kept separate

### 4.1 CHAINREPLAY internal contracts (controls only)

These are our own contracts. They are not external evidence. They were checked in the same verification run as a control:

| Contract | Address | Code |
|---|---|---|
| CapsuleRegistry | `0x9085f251f2818af189d99F00891563B43aBaa388` | 879 B |
| ReleaseAttestor | `0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa` | 1,132 B |
| VaultV2Fixed | `0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc` | 794 B |

Control tx `0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f` (our own VaultV2Fixed call, gasUsed 70,379) was replayed again as a known-good baseline.

### 4.2 Official SDK example (not deployed)

- **File:** `examples/react-demo/src/evm/ERC20Token.artifact.json` in the official ME SDK repository. Copied to `artifacts/external-contract-tests/releaseguard/sdk-react-demo-ERC20Token.artifact.json`.
- **Build:** solc 0.8.30, evm `paris`.
- **Deployment:** the example is deploy-it-yourself and has no published address. We deployed nothing.
- **Use here:** only as an artifact-format compatibility test for ReleaseGuard.

## 5. Sources we could not use

| Source | Result |
|---|---|
| X (Twitter) search for ME testnet builders | redirects to a login page; no account used → UNAVAILABLE |
| ME block explorer `https://www.explorer-testnet.me/` | the Ajo Circle README says it does not index EVM txs; we did not depend on it, and all verification is by RPC |
| Official ME docs, network details page | does not state the EVM chain ID 400; we confirmed it from `eth_chainId` |
| AgentProof | no published addresses → UNAVAILABLE |
