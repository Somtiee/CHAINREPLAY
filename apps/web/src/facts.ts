/**
 * Verified facts shown in the UI. Every value here comes from a recorded, checked source:
 * docs/RUN_RECORDS.md (deployments, vault txs, §12 registry txs), docs/evidence/* and the recorded fixtures.
 * Nothing here is a live claim: pages that show these values label them "recorded" with their date,
 * and the console re-checks the registry state live through the read-only API.
 */

/** Public repository URL. Left null until the repository is published; the UI hides GitHub links while null. */
export const REPO_URL: string | null = null;

export const CHAIN = {
  evmChainId: 400,
  evmChainIdHex: "0x190",
  hubChainId: "mechain_400-1",
  name: "MetaEarth testnet",
  rpc: "https://beta-hub-8545.explorer-testnet.me",
  symbol: "MEC"
} as const;

export const CONTRACTS = {
  capsuleRegistry: "0x9085f251f2818af189d99F00891563B43aBaa388",
  releaseAttestor: "0x1aC18a16156cAdCD78bf38EDd539bE0d9B0d0Eaa",
  vaultV2Fixed: "0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc"
} as const;

/** Example transactions with recorded fixtures (work with no network). */
export const EXAMPLES = {
  reverted: {
    hash: "0x64606111c2ee2e82b2704e0427263c6f754e7e0bb11da455ce7081f6758b2f34",
    title: "Reverted vault withdrawal",
    call: "withdraw(0)",
    outcome: "Reverted · ZeroAmount()",
    block: 5879289,
    gasLimit: 2000000,
    gasUsed: 1000000
  },
  knownGood: {
    hash: "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f",
    title: "Successful contract call",
    call: "known-good trace target",
    outcome: "Success · replays as exact MATCH",
    gasUsed: 70379
  }
} as const;

/** Registry transactions sent by the owner on 2026-12-20 and verified read-only (RUN_RECORDS.md §12). */
export const ONCHAIN_RECORDS = {
  anchor: {
    kind: "capsule" as const,
    label: "ReplayCapsule anchored",
    detail: "VaultV2Fixed withdraw(0) revert capsule",
    bytes32: "0xa8ea940618d1ce462c25b82315977eee6ceae705fbd5d3b148d754a1b426a46b",
    contentHash: "sha256:a8ea940618d1ce462c25b82315977eee6ceae705fbd5d3b148d754a1b426a46b",
    contract: CONTRACTS.capsuleRegistry,
    tx: "0x30fe2dc2b6b82daa04db315c9f837427bfa121388391b2737b1457bcda0cb0e8",
    block: 5946563,
    time: "2026-12-20 09:28:36 UTC",
    gasUsed: 93817
  },
  attest: {
    kind: "attestation" as const,
    label: "ReleaseGuard PASS attested",
    detail: "VaultV1 → VaultV2Fixed, verdict 0 (PASS)",
    bytes32: "0x913f1c22ba36bc9ad7a72bfae41028af1039805156ec8f19f210a7554c575724",
    contentHash: "sha256:913f1c22ba36bc9ad7a72bfae41028af1039805156ec8f19f210a7554c575724",
    codeHash: "0xf2cf10e8b6b3c3b76499b6fd6f53046bc9515c237fcdc7a0677bb2f4a9db2b39",
    contract: CONTRACTS.releaseAttestor,
    tx: "0x870ca7b8566002a56af889a21d3bb41c7fa35e9ef135f40f423ca14441a76373",
    block: 5946592,
    time: "2026-12-20 09:30:58 UTC",
    gasUsed: 161581
  }
} as const;

/**
 * Plain-language explanations of custom errors, written from the contract source (contracts/src/VaultV2Fixed.sol).
 * Keyed by error signature. Shown only when the decoder matched that exact signature from the ABI.
 */
export const ERROR_EXPLANATIONS: Record<string, { summary: string; source: string; fix: string }> = {
  "ZeroAmount()": {
    summary: "The vault refuses a deposit or withdrawal of zero. The amount checked was 0, so the call reverted before any balance changed.",
    source: "VaultV2Fixed.sol · if (amount == 0) revert ZeroAmount();  (deposit checks msg.value the same way)",
    fix: "Call withdraw with an amount greater than zero and no more than the caller's recorded balance."
  },
  "WithdrawalNotAllowed(uint256,uint256)": {
    summary: "The requested withdrawal is larger than the balance the vault has recorded for the caller.",
    source: "VaultV2Fixed.sol · withdraw(): if (amount > balance) revert WithdrawalNotAllowed(amount, balance);",
    fix: "Withdraw no more than the available amount reported in the error arguments."
  },
  "TransferFailed()": {
    summary: "The native-token transfer to the caller failed, so the whole call reverted, including the balance update made just before it.",
    source: "VaultV2Fixed.sol · withdraw(): if (!ok) revert TransferFailed();",
    fix: "Check that the receiving address can accept MEC (for a contract, that it has a payable receive function)."
  }
};
