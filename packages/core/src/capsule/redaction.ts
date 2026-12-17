/**
 * Redaction pipeline (THREAT_MODEL T7).
 *
 * Scans user-authored text and attached source files for high-confidence
 * secrets before hashing/export:
 *   - 64-hex private-key-like strings (`pattern:private-key`)
 *   - BIP-39 English mnemonic runs of 12+ wordlist words (`pattern:bip39-mnemonic`)
 *   - common API-key / token formats (`pattern:api-key`)
 *   - email addresses (`pattern:email`)
 *
 * Behaviour:
 *   - `redactCapsule()` returns a sanitized copy of the body where every
 *     detected span is replaced with `[REDACTED:<kind>]`, the recorded
 *     `redactions[]` entries (path + reason, never the secret), and
 *     `blocked: true` when any non-allowlisted finding exists.
 *   - `previewExport()` returns the sanitized document that would be shared,
 *     the redaction log and the blocked flag. It never exposes secret bytes.
 *   - `exportCapsule()` refuses to emit a capsule that still contains any
 *     non-allowlisted finding (`CapsuleRedactionBlockedError`).
 *   - An explicit `allowlist` of `{path, reason}` entries lets a caller
 *     accept a finding; it is still recorded as `allowlisted:<reason>`.
 *
 * Chain-derived evidence (`evidence[].data`, tx input, state prestate) is not
 * scanned: it legitimately contains 32-byte hashes and storage slots. User
 * fields that are scanned: `notes.title`, `notes.description`, `notes.tags[]`,
 * `evidence[].note`, `artifacts.sources[*]`, and `redactions[]` is never
 * re-scanned.
 */

import { english } from "viem/accounts";
import {
  MAX_REDACTIONS,
  parseCapsuleBody,
  CAPSULE_FORMAT,
  type CapsuleBody,
  type CapsuleDraft,
  type RedactionEntry
} from "./schema.js";
import { CapsuleError, CapsuleRedactionBlockedError } from "./errors.js";

const BIP39_WORDS: ReadonlySet<string> = new Set(english);
const MNEMONIC_MIN_WORDS = 12;

export type RedactionKind = "private-key" | "bip39-mnemonic" | "api-key" | "email";

const REASON_FOR_KIND: Readonly<Record<RedactionKind, string>> = {
  "private-key": "pattern:private-key",
  "bip39-mnemonic": "pattern:bip39-mnemonic",
  "api-key": "pattern:api-key",
  email: "pattern:email"
};

interface SecretPattern {
  readonly kind: RedactionKind;
  readonly regex: RegExp;
}

// Each regex is non-global (created per call with the `g` flag as needed) and
// linear-time: bounded quantifiers, no nested catastrophic backtracking.
const API_KEY_PATTERNS: readonly SecretPattern[] = [
  { kind: "api-key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { kind: "api-key", regex: /\bASIA[0-9A-Z]{16}\b/ },
  { kind: "api-key", regex: /\bgh[pousr]_[A-Za-z0-9]{36,255}\b/ },
  { kind: "api-key", regex: /\bgithub_pat_[A-Za-z0-9_]{22,255}\b/ },
  { kind: "api-key", regex: /\bxox[abprs]-[A-Za-z0-9-]{10,255}\b/ },
  { kind: "api-key", regex: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,255}\b/ },
  { kind: "api-key", regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { kind: "api-key", regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,255}\b/ },
  { kind: "api-key", regex: /\bglpat-[A-Za-z0-9_-]{20,255}\b/ },
  { kind: "api-key", regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  {
    kind: "api-key",
    // key = <long value> assignments in text / .env-style files.
    regex: /\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)\b\s*[:=]\s*["']?[A-Za-z0-9_\-./+]{16,255}["']?/i
  }
];

const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})+\b/;

interface Span {
  readonly start: number;
  readonly end: number;
  readonly kind: RedactionKind;
}

function isHexChar(code: number): boolean {
  return (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x46) || (code >= 0x61 && code <= 0x66);
}

/** Find 64-hex private-key-like runs with an optional 0x prefix, bounded by non-hex chars. */
function findPrivateKeySpans(text: string, exemptHex?: ReadonlySet<string>): Span[] {
  const spans: Span[] = [];
  // Greedy {64,}: longer hex runs are not key candidates and are skipped whole.
  const runRegex = /[0-9a-fA-F]{64,}/g;
  let match: RegExpExecArray | null;
  while ((match = runRegex.exec(text)) !== null) {
    if (match[0].length !== 64) continue;
    // A capsule's own public subject hashes (tx hash, block hash) are 64 hex
    // chars by nature and must not be flagged as private-key-like.
    if (exemptHex !== undefined && exemptHex.has(match[0].toLowerCase())) continue;
    const start = match.index;
    const end = start + 64;
    let tokenStart = start;
    if (start >= 2 && (text[start - 1] === "x" || text[start - 1] === "X") && text[start - 2] === "0") {
      tokenStart = start - 2;
      if (tokenStart > 0 && isHexChar(text.charCodeAt(tokenStart - 1))) continue;
    } else if (start > 0 && isHexChar(text.charCodeAt(start - 1))) {
      continue;
    }
    spans.push({ start: tokenStart, end, kind: "private-key" });
  }
  return spans;
}

/**
 * Find whitespace-separated runs of 12 or more BIP-39 English words. A
 * 12-word or 24-word mnemonic phrase is a single contiguous run; longer runs
 * are flagged as one span (fail-closed).
 */
function findMnemonicSpans(text: string): Span[] {
  const spans: Span[] = [];
  const wordRegex = /[A-Za-z]+/g;
  interface Word {
    readonly start: number;
    readonly end: number;
    readonly isWord: boolean;
  }
  const tokens: Word[] = [];
  let match: RegExpExecArray | null;
  while ((match = wordRegex.exec(text)) !== null) {
    tokens.push({ start: match.index, end: match.index + match[0].length, isWord: BIP39_WORDS.has(match[0].toLowerCase()) });
  }
  let runStart = 0;
  let runLength = 0;
  const flush = (endIndex: number): void => {
    if (runLength >= MNEMONIC_MIN_WORDS) {
      const first = tokens[runStart];
      const last = tokens[endIndex - 1];
      if (first !== undefined && last !== undefined) {
        spans.push({ start: first.start, end: last.end, kind: "bip39-mnemonic" });
      }
    }
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token !== undefined && token.isWord) {
      const previous = i > 0 ? tokens[i - 1] : undefined;
      // A run continues only across whitespace (a comma or period breaks it).
      const contiguous = previous !== undefined && /^\s+$/.test(text.slice(previous.end, token.start));
      if (contiguous && runLength > 0) runLength += 1;
      else {
        if (runLength > 0) flush(i);
        runStart = i;
        runLength = 1;
      }
    } else if (runLength > 0) {
      flush(i);
      runLength = 0;
    }
  }
  if (runLength > 0) flush(tokens.length);
  return spans;
}

function findRegexSpans(text: string, kind: RedactionKind, regex: RegExp): Span[] {
  const spans: Span[] = [];
  const global = new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`);
  let match: RegExpExecArray | null;
  let guard = 0;
  while ((match = global.exec(text)) !== null) {
    guard += 1;
    if (guard > 10_000) break;
    if (match[0].length === 0) {
      global.lastIndex += 1;
      continue;
    }
    spans.push({ start: match.index, end: match.index + match[0].length, kind });
  }
  return spans;
}

/** Find all high-confidence secret spans in a text. Never returns the text itself. */
export function scanTextForSecrets(
  text: string,
  options: { readonly exemptHex?: ReadonlySet<string> } = {}
): { readonly kind: RedactionKind; readonly start: number; readonly end: number }[] {
  if (text.length === 0) return [];
  const spans: Span[] = [];
  spans.push(...findPrivateKeySpans(text, options.exemptHex));
  spans.push(...findMnemonicSpans(text));
  for (const pattern of API_KEY_PATTERNS) spans.push(...findRegexSpans(text, pattern.kind, pattern.regex));
  spans.push(...findRegexSpans(text, "email", EMAIL_REGEX));
  spans.sort((left, right) => left.start - right.start || left.end - right.end);
  // Merge overlapping spans (keep the earliest, widest kind).
  const merged: Span[] = [];
  for (const span of spans) {
    const previous = merged[merged.length - 1];
    if (previous !== undefined && span.start < previous.end) {
      if (span.end > previous.end) {
        merged[merged.length - 1] = { start: previous.start, end: span.end, kind: previous.kind };
      }
      continue;
    }
    merged.push(span);
  }
  return merged;
}

function replaceSpans(text: string, spans: readonly Span[]): string {
  if (spans.length === 0) return text;
  let out = "";
  let cursor = 0;
  for (const span of spans) {
    out += text.slice(cursor, span.start);
    out += `[REDACTED:${span.kind}]`;
    cursor = span.end;
  }
  out += text.slice(cursor);
  return out;
}

export interface RedactionFinding {
  readonly path: string;
  readonly reason: string;
  readonly kind: RedactionKind;
}

export interface RedactOptions {
  /** Explicit allowlist: findings matching path and reason are recorded but not blocked or replaced. */
  readonly allowlist?: readonly { readonly path: string; readonly reason: string }[];
}

export interface RedactionResult {
  /** Sanitized body without `integrity`. */
  readonly body: CapsuleBody;
  /** Redaction log to place in the body's `redactions[]` (path + reason). */
  readonly redactions: readonly RedactionEntry[];
  /** Non-secret findings (path + reason + kind). */
  readonly findings: readonly RedactionFinding[];
  /** True when any non-allowlisted high-confidence secret was found. */
  readonly blocked: boolean;
}

export type RedactionInput = CapsuleBody | CapsuleDraft;

function normalizeBodyInput(input: RedactionInput): CapsuleBody {
  const candidate: Record<string, unknown> = { ...(input as Record<string, unknown>), format: CAPSULE_FORMAT };
  if (!Object.prototype.hasOwnProperty.call(candidate, "redactions")) candidate["redactions"] = [];
  return parseCapsuleBody(candidate);
}

function isAllowlisted(path: string, reason: string, allowlist: RedactOptions["allowlist"]): boolean {
  if (allowlist === undefined) return false;
  return allowlist.some((entry) => entry.path === path && entry.reason === reason);
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Scan, sanitize and record. Pure: returns a new body. `blocked` is true when
 * any non-allowlisted secret remains detected in the input (the returned body
 * has those spans replaced by `[REDACTED:<kind>]` placeholders).
 */
export function redactCapsule(input: RedactionInput, options: RedactOptions = {}): RedactionResult {
  const parsed = normalizeBodyInput(input);
  const body = cloneJson(parsed);
  const findings: RedactionFinding[] = [];
  const redactionMap = new Map<string, string>();
  // Public hashes that belong to the capsule itself are not secrets.
  const exemptHex = new Set<string>();
  const subject = parsed.subject;
  for (const hash of [subject.ethTxHash, subject.blockHash, subject.cosmosTxHash]) {
    if (typeof hash === "string") {
      const stripped = hash.startsWith("0x") || hash.startsWith("0X") ? hash.slice(2) : hash;
      if (stripped.length === 64) exemptHex.add(stripped.toLowerCase());
    }
  }

  const scan = (path: string, text: string): string => {
    const spans = scanTextForSecrets(text, { exemptHex });
    if (spans.length === 0) return text;
    const replacedSpans: Span[] = [];
    for (const span of spans) {
      const reason = REASON_FOR_KIND[span.kind];
      const key = `${path}\u0000${reason}`;
      if (isAllowlisted(path, reason, options.allowlist)) {
        redactionMap.set(key, `allowlisted:${reason}`);
      } else {
        findings.push({ path, reason, kind: span.kind });
        redactionMap.set(key, reason);
        replacedSpans.push(span);
      }
    }
    return replaceSpans(text, replacedSpans);
  };

  // notes
  const notes = body.notes as { title: string; description: string; tags: string[] };
  notes.title = scan("notes.title", notes.title);
  notes.description = scan("notes.description", notes.description);
  notes.tags = notes.tags.map((tag, index) => scan(`notes.tags[${index}]`, tag));

  // evidence notes (free text only; evidence data is chain-derived and not scanned)
  const evidence = body.evidence as { note?: string }[];
  for (let index = 0; index < evidence.length; index += 1) {
    const item = evidence[index];
    if (item !== undefined && typeof item.note === "string") {
      const cleaned = scan(`evidence[${index}].note`, item.note);
      item.note = cleaned;
    }
  }

  // attached sources (excluded by default at creation; scanned if present)
  const artifacts = body.artifacts as { abis: Record<string, unknown[]>; sources: Record<string, string> | null };
  if (artifacts.sources !== null) {
    for (const name of Object.keys(artifacts.sources)) {
      const content = artifacts.sources[name];
      if (typeof content === "string") {
        artifacts.sources[name] = scan(`artifacts.sources[${JSON.stringify(name)}]`, content);
      }
    }
  }

  // Existing redaction entries from the input are preserved and merged.
  const mergedEntries = new Map<string, string>();
  for (const entry of parsed.redactions) mergedEntries.set(`${entry.path}\u0000${entry.reason}`, entry.reason);
  for (const [key, reason] of redactionMap) {
    const [path] = key.split("\u0000");
    const entryKey = `${path}\u0000${reason}`;
    if (!mergedEntries.has(entryKey)) mergedEntries.set(entryKey, reason);
  }
  const redactions: RedactionEntry[] = [...mergedEntries.entries()]
    .map(([key, reason]) => {
      const [path] = key.split("\u0000");
      return { path: path ?? "", reason };
    })
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : left.reason < right.reason ? -1 : left.reason > right.reason ? 1 : 0));

  if (redactions.length > MAX_REDACTIONS) {
    throw new CapsuleError("INVALID_INPUT", `Too many redaction entries (limit ${MAX_REDACTIONS})`);
  }
  (body as { redactions: RedactionEntry[] }).redactions = redactions;
  return { body: parseCapsuleBody(body), redactions, findings, blocked: findings.length > 0 };
}

/** Scan without returning a body (used by export and verify guards). */
export function collectRedactionFindings(
  input: RedactionInput,
  options: RedactOptions = {}
): { readonly findings: readonly RedactionFinding[]; readonly blocked: boolean } {
  const result = redactCapsule(input, options);
  return { findings: result.findings, blocked: result.blocked };
}

/** Throw CapsuleRedactionBlockedError when non-allowlisted findings exist. */
export function assertExportable(input: RedactionInput, options: RedactOptions = {}): void {
  const { findings } = collectRedactionFindings(input, options);
  if (findings.length > 0) {
    throw new CapsuleRedactionBlockedError(findings.map((finding) => ({ path: finding.path, reason: finding.reason })));
  }
}
