/**
 * Replay corpus construction.
 *
 * Two sources:
 *   1. The built-in vault scenario derived from contracts/test/VaultDifferential.t.sol
 *      and the Task 03 vault records (deposit + partial withdraw + full withdraw
 *      against VaultV1). Every case is tier D (candidate code installed by
 *      `anvil_setCode`). Expectations are checked against a measured baseline
 *      outcome, not assumed.
 *   2. Capsules tagged for the contract (Task 07 store) or supplied directly.
 *      A capsule marked as a bug-fix capsule expects the failing outcome to
 *      change under the candidate; unmarked / expected-behaviour capsules are
 *      `preserve` (outcome must not regress).
 *
 * Capsule transactions replay on a non-forked Anvil seeded from the capsule's
 * validated prestate (Task 06 path, sender nonce adjustment recorded), with
 * the baseline or candidate code installed at the tx target by `anvil_setCode`.
 * That is tier D: supplied state with modified code.
 */

import { createHash } from "node:crypto";
import { listCapsuleFiles, readCapsuleJson } from "../capsule/storage.js";
import { parseCapsuleDocument, type CapsuleDocument } from "../capsule/schema.js";
import { validatePrestate } from "../replay/offline-seed.js";
import { ReleaseGuardError } from "./errors.js";
import type { CapsuleCorpusCase, CaseExpectation, CorpusCase, CorpusStep, ScenarioCorpusCase } from "./types.js";

export const VAULT_CONTRACT_ADDRESS = "0x000000000000000000000000000000000000c0de" as const;
export const VAULT_SENDER_ADDRESS = "0x000000000000000000000000000000000000a11c" as const;
export const VAULT_DEPOSIT_WEI = "1000000000000000000" as const; // 1 ether

export const DEPOSIT_SELECTOR = "0xd0e30db0" as const;
export const WITHDRAW_SELECTOR = "0x2e1a7d4d" as const;
export const ZERO_AMOUNT_SELECTOR = "0x1f2a2005" as const; // ZeroAmount()
export const WITHDRAWAL_NOT_ALLOWED_SELECTOR = "0x37dda784" as const;

export function encodeWithdraw(amountWei: bigint): string {
  if (amountWei < 0n) throw new ReleaseGuardError("INVALID_INPUT", "withdraw amount must not be negative");
  return `${WITHDRAW_SELECTOR}${amountWei.toString(16).padStart(64, "0")}`;
}

export function encodeDeposit(): string {
  return DEPOSIT_SELECTOR;
}

export function scenarioContractAddress(address?: string): string {
  if (address === undefined) return VAULT_CONTRACT_ADDRESS;
  const normalized = address.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(normalized)) {
    throw new ReleaseGuardError("INVALID_INPUT", "Scenario contract address must be a lowercase 0x-prefixed 20-byte address");
  }
  return normalized;
}

/**
 * Built-in vault scenario (tier D). Every case starts from a fresh seeded
 * state: target = scenario contract address, sender impersonated and funded
 * 10 ether, code installed by `anvil_setCode`, chain 400, hardfork london.
 */
export function buildVaultScenarioCorpus(
  options: { readonly contractAddress?: string; readonly sender?: string } = {}
): ScenarioCorpusCase[] {
  const contract = scenarioContractAddress(options.contractAddress);
  const sender = options.sender ?? VAULT_SENDER_ADDRESS;
  const deposit: CorpusStep = { name: "deposit(1 ether)", data: encodeDeposit(), value: VAULT_DEPOSIT_WEI };
  return [
    {
      id: "scenario:partial-withdraw",
      source: "scenario",
      tier: "D",
      description: "deposit 1 ether then withdraw 0.4 ether (must keep working: VaultV1 baseline succeeds)",
      contractAddress: contract,
      sender,
      steps: [deposit, { name: "withdraw(0.4 ether)", data: encodeWithdraw(400_000_000_000_000_000n), value: "0" }],
      expectation: { kind: "preserve" }
    },
    {
      id: "scenario:full-withdraw",
      source: "scenario",
      tier: "D",
      description: "deposit 1 ether then withdraw the full 1 ether (VaultV1 baseline bug reverts; a fix must make it succeed)",
      contractAddress: contract,
      sender,
      steps: [deposit, { name: "withdraw(1 ether)", data: encodeWithdraw(1_000_000_000_000_000_000n), value: "0" }],
      expectation: { kind: "fix", baselineStatus: "reverted" }
    },
    {
      id: "scenario:zero-withdraw",
      source: "scenario",
      tier: "D",
      description: "deposit 1 ether then withdraw(0) must revert with ZeroAmount()",
      contractAddress: contract,
      sender,
      steps: [deposit, { name: "withdraw(0)", data: encodeWithdraw(0n), value: "0" }],
      expectation: { kind: "expect", expectedStatus: "revert", expectedRevertSelector: ZERO_AMOUNT_SELECTOR }
    }
  ];
}

// ----------------------------------------------------------- capsule corpus

/**
 * Determine the expectation for a capsule from its notes. A capsule marked
 * with "bug" plus "fix"/"fixed"/"must succeed" is a bug capsule whose outcome
 * must change; everything else must remain preserved.
 */
export function capsuleExpectation(document: CapsuleDocument): CaseExpectation {
  const text = `${document.notes.title}\n${document.notes.description}\n${document.notes.tags.join(" ")}`.toLowerCase();
  if (/\b(bug|failing|failed)\b/.test(text) && /\b(fix|fixed|must succeed|should succeed)\b/.test(text)) {
    return { kind: "fix", baselineStatus: "reverted" };
  }
  return { kind: "preserve" };
}

export interface CapsuleCorpusOptions {
  readonly contractAddress?: string;
}

/** Build a capsule corpus case from a validated document (null when not applicable). */
export function buildCapsuleCase(document: CapsuleDocument, options: CapsuleCorpusOptions = {}): CapsuleCorpusCase | null {
  const tx = document.inputs.tx;
  if (tx.to === null) return null; // contract creation capsules are not replayed by the differential runner
  const target = options.contractAddress?.toLowerCase() ?? tx.to.toLowerCase();
  if (tx.to.toLowerCase() !== target) return null;
  // Validate the capsule prestate before accepting the case (capsule is untrusted, T8).
  const prestate = document.state.prestate;
  validatePrestate(prestate);
  const senderAccount = prestate[tx.from] as { nonce?: number } | undefined;
  const prestateNonceAdjustment = senderAccount?.nonce !== undefined && senderAccount.nonce !== tx.nonce;
  return {
    id: `capsule:${document.subject.ethTxHash.slice(0, 10)}:${document.integrity.contentHash.slice(7, 15)}`,
    source: "capsule",
    tier: "D",
    description: document.notes.title,
    contractAddress: target,
    capsuleId: document.subject.ethTxHash,
    capsuleContentHash: document.integrity.contentHash,
    transaction: {
      from: tx.from,
      to: tx.to,
      nonce: tx.nonce,
      gas: tx.gas,
      gasPrice: tx.gasPrice ?? "0x0",
      value: tx.value,
      input: tx.input
    },
    prestate,
    expectation: capsuleExpectation(document),
    prestateNonceAdjustment
  };
}

export interface LoadedCapsules {
  readonly documents: readonly CapsuleDocument[];
  readonly skipped: readonly string[];
}

/** Does a capsule belong to the contract or carry every requested tag? */
export function capsuleMatchesFilter(document: CapsuleDocument, contractAddress: string | undefined, tags: readonly string[]): boolean {
  if (contractAddress !== undefined) {
    const target = contractAddress.toLowerCase();
    if ((document.inputs.tx.to?.toLowerCase() ?? null) !== target) return false;
  }
  if (tags.length > 0) {
    const docTags = document.notes.tags.map((tag) => tag.toLowerCase());
    if (!tags.every((tag) => docTags.includes(tag.toLowerCase()))) return false;
  }
  return true;
}

/**
 * Load capsule documents from (a) supplied documents and/or (b) the Task 07
 * capsule store. Invalid stored capsules are skipped with a reason and never
 * executed. Store capsules are filtered by tags and/or target contract.
 */
export function loadCapsuleDocuments(
  options: {
    readonly documents?: readonly unknown[];
    readonly store?: { readonly dataDir?: string; readonly tags?: readonly string[]; readonly all?: boolean };
    readonly contractAddress?: string;
  } = {}
): LoadedCapsules {
  const documents: CapsuleDocument[] = [];
  const skipped: string[] = [];
  for (const [index, raw] of (options.documents ?? []).entries()) {
    try {
      documents.push(parseCapsuleDocument(raw));
    } catch {
      skipped.push(`supplied document ${index}: invalid capsule schema`);
    }
  }
  if (options.store !== undefined) {
    const storeOptions = options.store.dataDir === undefined ? {} : { dataDir: options.store.dataDir };
    for (const entry of listCapsuleFiles(storeOptions)) {
      try {
        const { document } = readCapsuleJson(entry.contentHash, storeOptions);
        const wantsFilter = options.contractAddress !== undefined || (options.store.tags !== undefined && options.store.tags.length > 0);
        if (wantsFilter && options.store.all !== true && !capsuleMatchesFilter(document, options.contractAddress, options.store.tags ?? [])) continue;
        documents.push(document);
      } catch {
        skipped.push(`store ${entry.contentHash.slice(0, 15)}…: invalid capsule`);
      }
    }
  }
  return { documents, skipped };
}

/** Combine the scenario corpus and capsule-derived cases (deduplicated by id). */
export function buildCorpus(options: {
  readonly includeVaultScenario?: boolean;
  readonly capsuleDocuments?: readonly CapsuleDocument[];
  readonly scenario?: { readonly contractAddress?: string; readonly sender?: string };
}): CorpusCase[] {
  const cases: CorpusCase[] = [];
  const seen = new Set<string>();
  if (options.includeVaultScenario !== false) {
    for (const item of buildVaultScenarioCorpus(options.scenario ?? {})) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      cases.push(item);
    }
  }
  for (const document of options.capsuleDocuments ?? []) {
    const item = buildCapsuleCase(document, options.scenario?.contractAddress === undefined ? {} : { contractAddress: options.scenario.contractAddress });
    if (item === null || seen.has(item.id)) continue;
    seen.add(item.id);
    cases.push(item);
  }
  return cases;
}

/** SHA-256 hex digest of normalized logs (order-sensitive) for compact reports. */
export function logsDigest(logs: readonly { readonly address: string; readonly topics: readonly string[]; readonly data: string }[]): string {
  const normalized = logs.map((log) => ({
    address: log.address.toLowerCase(),
    topics: log.topics.map((topic) => topic.toLowerCase()),
    data: log.data.toLowerCase()
  }));
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}
