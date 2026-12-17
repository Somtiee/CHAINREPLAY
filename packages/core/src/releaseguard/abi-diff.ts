/**
 * ABI diff between baseline and candidate.
 *
 * Matching is by name + canonical input types (the selector/topic identity),
 * so a changed input type appears as one removal plus one addition, with a
 * selector-collision check. Output types, mutability, event indexed flags and
 * anonymous flags are compared on entries that keep the same signature.
 *
 * Severities are policy-driven (types.ts DEFAULT_POLICY) and mapped to the
 * final verdict by the policy engine.
 */

import type { Abi, AbiEvent, AbiFunction, AbiParameter } from "viem";
import { canonicalParameterType, functionSignature, errorSignature, eventSignature, selectorOfSignature, topicOfSignature } from "../decoder/decode.js";
import type { AbiChangeKind, AbiEntryKind, AbiDiffItem, ReleaseGuardPolicy, SeveritySetting } from "./types.js";

interface NormalizedEntry {
  readonly kind: AbiEntryKind;
  readonly name: string;
  readonly signature: string;
  readonly selector: string;
  readonly inputs: readonly string[];
  readonly outputs: readonly string[] | null;
  readonly stateMutability: string | null;
  readonly indexed: readonly boolean[] | null;
  readonly anonymous: boolean | null;
}

interface AbiLikeEntry {
  readonly type?: unknown;
  readonly name?: unknown;
  readonly inputs?: unknown;
  readonly outputs?: unknown;
  readonly stateMutability?: unknown;
  readonly indexed?: unknown;
  readonly anonymous?: unknown;
}

function paramType(parameter: unknown): string {
  if (parameter === null || typeof parameter !== "object") return "unknown";
  return canonicalParameterType(parameter as AbiParameter);
}

function normalize(abi: readonly unknown[]): NormalizedEntry[] {
  const entries: NormalizedEntry[] = [];
  for (const raw of abi) {
    if (raw === null || typeof raw !== "object") continue;
    const entry = raw as AbiLikeEntry;
    const type = entry.type;
    if (type === "function") {
      const fn = entry as unknown as AbiFunction;
      const signature = functionSignature(fn);
      entries.push({
        kind: "function",
        name: fn.name,
        signature,
        selector: selectorOfSignature(signature),
        inputs: (fn.inputs ?? []).map(paramType),
        outputs: (fn.outputs ?? []).map(paramType),
        stateMutability: typeof fn.stateMutability === "string" ? fn.stateMutability : null,
        indexed: null,
        anonymous: null
      });
    } else if (type === "event") {
      const ev = entry as unknown as AbiEvent;
      const signature = eventSignature(ev);
      entries.push({
        kind: "event",
        name: ev.name,
        signature,
        selector: topicOfSignature(signature),
        inputs: (ev.inputs ?? []).map(paramType),
        outputs: null,
        stateMutability: null,
        indexed: (ev.inputs ?? []).map((input) => input.indexed === true),
        anonymous: ev.anonymous === true
      });
    } else if (type === "error") {
      const signature = errorSignature({
        name: typeof entry.name === "string" ? entry.name : "",
        inputs: Array.isArray(entry.inputs) ? (entry.inputs as AbiParameter[]) : []
      });
      entries.push({
        kind: "error",
        name: typeof entry.name === "string" ? entry.name : "",
        signature,
        selector: selectorOfSignature(signature),
        inputs: Array.isArray(entry.inputs) ? entry.inputs.map(paramType) : [],
        outputs: null,
        stateMutability: null,
        indexed: null,
        anonymous: null
      });
    } else if (type === "constructor") {
      const inputs = Array.isArray(entry.inputs) ? entry.inputs.map(paramType) : [];
      entries.push({
        kind: "constructor",
        name: "constructor",
        signature: `constructor(${inputs.join(",")})`,
        selector: "",
        inputs,
        outputs: null,
        stateMutability: typeof entry.stateMutability === "string" ? entry.stateMutability : null,
        indexed: null,
        anonymous: null
      });
    }
  }
  return entries;
}

function keyOf(entry: NormalizedEntry): string {
  return `${entry.kind}:${entry.signature}`;
}

function severityOf(policy: ReleaseGuardPolicy, change: AbiChangeKind): SeveritySetting {
  switch (change) {
    case "removed":
      return policy.abiRemoval;
    case "added":
      return policy.abiAddition;
    case "output-changed":
      return policy.outputChange;
    case "mutability-changed":
      return policy.mutabilityChange;
    case "event-indexed-changed":
    case "event-anonymous-changed":
      return policy.eventShapeChange;
    case "selector-collision":
      return policy.selectorCollision;
    case "input-changed":
    case "constructor-changed":
      return policy.abiChange;
  }
}

/**
 * Diff two validated ABIs. Output is deterministic: sorted by change category
 * order then signature.
 */
export function diffAbis(baselineAbi: readonly unknown[], candidateAbi: readonly unknown[], policy: ReleaseGuardPolicy): AbiDiffItem[] {
  const baseline = normalize(baselineAbi as Abi);
  const candidate = normalize(candidateAbi as Abi);
  const baselineMap = new Map<string, NormalizedEntry>();
  for (const entry of baseline) baselineMap.set(keyOf(entry), entry);
  const candidateMap = new Map<string, NormalizedEntry>();
  for (const entry of candidate) candidateMap.set(keyOf(entry), entry);

  const items: AbiDiffItem[] = [];
  let counter = 0;
  const nextId = (): string => `abi-${String(++counter).padStart(3, "0")}`;

  for (const [key, base] of baselineMap) {
    const cand = candidateMap.get(key);
    if (cand === undefined) {
      items.push({
        id: nextId(),
        kind: base.kind,
        change: "removed",
        severity: severityOf(policy, "removed"),
        baselineSignature: base.signature,
        ...(base.selector !== "" ? { selector: base.selector } : {}),
        message: `${base.kind} ${base.signature} was removed`
      });
      continue;
    }
    if (base.kind === "function") {
      const baseOutputs = (base.outputs ?? []).join(",");
      const candOutputs = (cand.outputs ?? []).join(",");
      if (baseOutputs !== candOutputs) {
        items.push({
          id: nextId(),
          kind: "function",
          change: "output-changed",
          severity: severityOf(policy, "output-changed"),
          baselineSignature: base.signature,
          candidateSignature: cand.signature,
          selector: base.selector,
          message: `function ${base.signature} return types changed: (${baseOutputs}) -> (${candOutputs})`
        });
      }
      if (base.stateMutability !== cand.stateMutability) {
        items.push({
          id: nextId(),
          kind: "function",
          change: "mutability-changed",
          severity: severityOf(policy, "mutability-changed"),
          baselineSignature: base.signature,
          candidateSignature: cand.signature,
          selector: base.selector,
          message: `function ${base.signature} mutability changed: ${base.stateMutability ?? "unknown"} -> ${cand.stateMutability ?? "unknown"}`
        });
      }
    } else if (base.kind === "event") {
      if ((base.indexed ?? []).join(",") !== (cand.indexed ?? []).join(",")) {
        items.push({
          id: nextId(),
          kind: "event",
          change: "event-indexed-changed",
          severity: severityOf(policy, "event-indexed-changed"),
          baselineSignature: base.signature,
          candidateSignature: cand.signature,
          selector: base.selector,
          message: `event ${base.signature} indexed layout changed: [${(base.indexed ?? []).join(",")}] -> [${(cand.indexed ?? []).join(",")}]`
        });
      }
      if (base.anonymous !== cand.anonymous) {
        items.push({
          id: nextId(),
          kind: "event",
          change: "event-anonymous-changed",
          severity: severityOf(policy, "event-anonymous-changed"),
          baselineSignature: base.signature,
          candidateSignature: cand.signature,
          selector: base.selector,
          message: `event ${base.signature} anonymous flag changed: ${String(base.anonymous)} -> ${String(cand.anonymous)}`
        });
      }
    }
  }

  for (const [key, cand] of candidateMap) {
    if (baselineMap.has(key)) continue;
    items.push({
      id: nextId(),
      kind: cand.kind,
      change: "added",
      severity: severityOf(policy, "added"),
      candidateSignature: cand.signature,
      ...(cand.selector !== "" ? { selector: cand.selector } : {}),
      message: `${cand.kind} ${cand.signature} was added`
    });
  }

  // Constructor change: at most one constructor each.
  const baseCtor = baseline.find((entry) => entry.kind === "constructor");
  const candCtor = candidate.find((entry) => entry.kind === "constructor");
  if (baseCtor !== undefined && candCtor !== undefined && baseCtor.signature !== candCtor.signature) {
    items.push({
      id: nextId(),
      kind: "constructor",
      change: "constructor-changed",
      severity: severityOf(policy, "constructor-changed"),
      baselineSignature: baseCtor.signature,
      candidateSignature: candCtor.signature,
      message: `constructor inputs changed: ${baseCtor.signature} -> ${candCtor.signature}`
    });
  }

  // Selector/topic collisions within either ABI, or across a removed entry
  // and a different added entry (the classic accidental-reuse hazard).
  const collisions = new Set<string>();
  const removedBySelector = new Map<string, NormalizedEntry>();
  for (const item of items) {
    if (item.change === "removed" && item.selector !== undefined && item.baselineSignature !== undefined) {
      removedBySelector.set(item.selector, baselineMap.get(`${item.kind}:${item.baselineSignature}`) as NormalizedEntry);
    }
  }
  for (const item of items) {
    if (item.change !== "added" || item.selector === undefined || item.candidateSignature === undefined) continue;
    const base = removedBySelector.get(item.selector);
    if (base !== undefined) {
      const collisionKey = `${base.kind}:${item.selector}`;
      if (collisions.has(collisionKey)) continue;
      collisions.add(collisionKey);
      items.push({
        id: nextId(),
        kind: item.kind,
        change: "selector-collision",
        severity: severityOf(policy, "selector-collision"),
        baselineSignature: base.signature,
        candidateSignature: item.candidateSignature,
        selector: item.selector,
        message: `selector ${item.selector} of removed ${base.kind} ${base.signature} is reused by added ${item.candidateSignature}`
      });
    }
  }
  for (const [label, entries] of [["baseline", baseline], ["candidate", candidate]] as const) {
    const seen = new Map<string, string>();
    for (const entry of entries) {
      if (entry.selector === "" || entry.kind === "event") continue;
      const key = `${entry.kind}:${entry.selector}`;
      const previous = seen.get(key);
      if (previous !== undefined && previous !== entry.signature) {
        if (collisions.has(`${key}:${label}`)) continue;
        collisions.add(`${key}:${label}`);
        items.push({
          id: nextId(),
          kind: entry.kind,
          change: "selector-collision",
          severity: severityOf(policy, "selector-collision"),
          ...(label === "baseline" ? { baselineSignature: previous } : { candidateSignature: entry.signature }),
          selector: entry.selector,
          message: `${label} ABI selector collision ${entry.selector}: ${previous} vs ${entry.signature}`
        });
      }
      seen.set(key, entry.signature);
    }
  }

  const order: Record<AbiChangeKind, number> = {
    "selector-collision": 0,
    removed: 1,
    "input-changed": 2,
    "output-changed": 3,
    "event-indexed-changed": 4,
    "event-anonymous-changed": 5,
    "mutability-changed": 6,
    "constructor-changed": 7,
    added: 8
  };
  items.sort((left, right) => {
    const byChange = order[left.change] - order[right.change];
    if (byChange !== 0) return byChange;
    const leftSig = left.candidateSignature ?? left.baselineSignature ?? "";
    const rightSig = right.candidateSignature ?? right.baselineSignature ?? "";
    if (leftSig < rightSig) return -1;
    if (leftSig > rightSig) return 1;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  // Re-number ids deterministically after sorting.
  return items.map((item, index) => ({ ...item, id: `abi-${String(index + 1).padStart(3, "0")}` }));
}

/** Selector helper exported for callers that only need a function selector. */
export function functionSelectorOf(signature: string): string {
  return selectorOfSignature(signature);
}
