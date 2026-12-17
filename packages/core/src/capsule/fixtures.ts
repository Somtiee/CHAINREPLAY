// Test fixtures for the capsule module. Public chain data recorded on
// 2026-12-16/17 from ME testnet chain 400 (Task 04/06). Synthetic secrets
// only; never real keys, mnemonics or emails.

import recorded from "./__fixtures__/recorded-0x57a8.json" with { type: "json" };
import type { CapsuleDraft } from "./schema.js";

interface RecordedFixture {
  readonly tx: {
    readonly blockHash: string;
    readonly blockNumber: string;
    readonly from: string;
    readonly gas: string;
    readonly gasPrice: string;
    readonly hash: string;
    readonly input: string;
    readonly nonce: string;
    readonly to: string | null;
    readonly transactionIndex: string;
    readonly value: string;
    readonly type: string;
    readonly chainId: string;
    readonly v: string;
    readonly r: string;
    readonly s: string;
  };
  readonly receipt: { readonly status: string; readonly gasUsed: string; readonly logs: readonly unknown[] };
  readonly block: {
    readonly number: number;
    readonly hash: string;
    readonly timestamp: number;
    readonly baseFeePerGas: string;
    readonly gasLimit: string;
    readonly miner: string;
  };
  readonly prestate: Readonly<Record<string, { balance?: string; nonce?: number; code?: string; storage?: Record<string, string> }>>;
}

const fixture = recorded as unknown as RecordedFixture;

export const RECORDED_TX_HASH = "0x57a8196d66b70fc6deb19595185dc0d04d408ab078bfa06a2cb0b05088209b2f";
export const RECORDED_BLOCK_HASH = "0x618f05f72956137830b690d2b044d82ff832fc18207961e51fdfa7384574eb40";
export const RECORDED_SENDER = "0x496d1b73bf7379cfec8d81480bac7cfc382f83ff";
export const RECORDED_CONTRACT = "0xc87ca3ea25359a3d537326427495876a7a63aab1";

/** Stable synthetic Ed25519 seed for tests only (not a wallet key, no funds). */
export const TEST_SIGNER_SEED = "11".repeat(32);
export const TEST_SIGNER_SEED_2 = "22".repeat(32);

/** Synthetic patterns used only in redaction tests. Not real credentials. */
export const SYNTHETIC = {
  privateKey: "0x" + "4c".repeat(32),
  privateKeyBare: "ab".repeat(32),
  mnemonic12: "abandon ability able about above absent absorb abstract absurd abuse access accident",
  mnemonic24:
    "abandon ability able about above absent absorb abstract absurd abuse access accident " +
    "account accuse achieve acid acoustic acquire across act action actor actress actual",
  awsKey: "AKIA" + "Z7Q3".repeat(4),
  githubToken: "ghp_" + "A1b2C3d4E5".repeat(3) + "f6G7h8",
  openAiKey: "sk-" + "proj-" + "TeStKeY0123456789abcdef".repeat(2),
  email: "alice.synthetic@example.invalid"
} as const;

/** Build a clean capsule draft from the recorded 0x57a8...9b2f transaction. */
export function recordedDraft(overrides: Partial<CapsuleDraft> = {}): CapsuleDraft {
  const tx = fixture.tx;
  const draft: CapsuleDraft = {
    subject: {
      network: { hubChainId: "mechain_400-1", evmChainId: 400 },
      ethTxHash: RECORDED_TX_HASH,
      blockNumber: fixture.block.number,
      blockHash: RECORDED_BLOCK_HASH,
      txIndex: Number.parseInt(tx.transactionIndex, 16)
    },
    environment: {
      hardfork: "london",
      blockContext: {
        timestamp: fixture.block.timestamp,
        baseFee: fixture.block.baseFeePerGas,
        coinbase: fixture.block.miner,
        gasLimit: fixture.block.gasLimit
      },
      tools: { anvil: "anvil/v1.7.1", chainreplay: "0.0.0" }
    },
    inputs: {
      tx: {
        from: tx.from,
        to: tx.to,
        nonce: Number.parseInt(tx.nonce, 16),
        gas: tx.gas,
        gasPrice: tx.gasPrice,
        value: tx.value,
        input: tx.input,
        type: tx.type,
        chainId: tx.chainId,
        v: tx.v,
        r: tx.r,
        s: tx.s
      }
    },
    state: {
      prestate: fixture.prestate,
      source: "B:prestateTracer"
    },
    evidence: [
      {
        tier: "A",
        kind: "receipt",
        source: "RECORDED fixture 2026-12-16 (http://118.175.0.249:8545, read-only)",
        data: { status: fixture.receipt.status, gasUsed: fixture.receipt.gasUsed, logs: fixture.receipt.logs.length },
        blockRef: fixture.block.hash,
        recorded: true,
        label: "RECORDED"
      },
      {
        tier: "B",
        kind: "prestateTracer",
        source: "RECORDED trace fixture 2026-12-17 (http://118.175.0.249:26657, read-only)",
        data: { accounts: Object.keys(fixture.prestate).length },
        recorded: true,
        label: "RECORDED"
      },
      {
        tier: "C",
        kind: "offlineReplay",
        source: "local non-forked Anvil 1.7.1 seeded from prestate",
        data: { comparison: "MATCH", gasUsed: "70379", stateSource: "B:prestateTracer" }
      }
    ],
    artifacts: { abis: {}, sources: null },
    notes: {
      title: "Recorded ME testnet tx 0x57a8...9b2f",
      description: "RECORDED fixture: offline replay MATCH (status success, gasUsed 70,379, 1 log).",
      tags: ["recorded", "offline-replay", "task-06"]
    }
  };
  return { ...draft, ...overrides };
}
