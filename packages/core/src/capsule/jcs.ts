/**
 * RFC 8785 JSON Canonicalization Scheme (JCS).
 *
 * Rules implemented:
 * - no whitespace;
 * - object members sorted recursively by property name in raw UTF-16 code
 *   unit order (JavaScript string comparison);
 * - array order preserved;
 * - strings serialized like ECMAScript `JSON.stringify` (control characters
 *   U+0000..U+001F escaped with lowercase \uhhhh except the short forms
 *   \b \t \n \f \r; everything else literal except `"` and `\`);
 * - lone surrogates are rejected (RFC 8785 §3.2.2.2);
 * - numbers are IEEE 754 doubles serialized like ECMAScript (V8) including
 *   the "Note 2" shortest-round-trip rule; NaN and Infinity are rejected;
 * - only JSON data is accepted: undefined, functions, symbols, bigint and
 *   non-plain objects are rejected.
 *
 * Safety extensions for CHAINREPLAY capsules: prototype-pollution keys
 * (`__proto__`, `constructor`, `prototype`), symbol keys, cycles and
 * excessive nesting are rejected.
 */

export class JcsError extends Error {
  readonly reason: string;

  constructor(reason: string, message: string) {
    super(message);
    this.name = "JcsError";
    this.reason = reason;
  }
}

export const JCS_MAX_DEPTH = 256;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function hasLoneSurrogate(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function serializeString(value: string): string {
  if (hasLoneSurrogate(value)) {
    throw new JcsError("lone-surrogate", "JCS string contains a lone UTF-16 surrogate");
  }
  return JSON.stringify(value);
}

function serializeNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new JcsError("non-finite-number", "JCS numbers must be finite (NaN and Infinity are not JSON)");
  }
  const text = JSON.stringify(value);
  if (text === undefined) {
    throw new JcsError("invalid-number", "JCS number serialization failed");
  }
  return text;
}

function serialize(value: unknown, depth: number, seen: Set<object>): string {
  if (depth > JCS_MAX_DEPTH) {
    throw new JcsError("depth-limit", `JCS value exceeds the maximum nesting depth of ${JCS_MAX_DEPTH}`);
  }
  if (value === null) return "null";
  const kind = typeof value;
  if (kind === "boolean") return value === true ? "true" : "false";
  if (kind === "string") return serializeString(value as string);
  if (kind === "number") return serializeNumber(value as number);
  if (kind === "undefined" || kind === "function" || kind === "symbol" || kind === "bigint") {
    throw new JcsError("unsupported-type", `JCS does not support values of type ${kind}`);
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) throw new JcsError("cycle", "JCS value contains a cycle");
    seen.add(value);
    const parts: string[] = [];
    for (let i = 0; i < value.length; i += 1) {
      if (!(i in value)) {
        seen.delete(value);
        throw new JcsError("sparse-array", "JCS arrays must not be sparse");
      }
      parts.push(serialize(value[i], depth + 1, seen));
    }
    seen.delete(value);
    return `[${parts.join(",")}]`;
  }
  if (kind === "object") {
    const object = value as Record<string, unknown>;
    const proto = Object.getPrototypeOf(object) as unknown;
    if (proto !== Object.prototype && proto !== null) {
      throw new JcsError("non-plain-object", "JCS only supports plain objects");
    }
    if (Object.getOwnPropertySymbols(object).length > 0) {
      throw new JcsError("symbol-key", "JCS objects must not have symbol keys");
    }
    if (seen.has(object)) throw new JcsError("cycle", "JCS value contains a cycle");
    seen.add(object);
    const keys = Object.keys(object).sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
    const parts: string[] = [];
    for (const key of keys) {
      if (FORBIDDEN_KEYS.has(key)) {
        seen.delete(object);
        throw new JcsError("forbidden-key", "JCS object contains a forbidden prototype-pollution key");
      }
      const child = object[key];
      if (child === undefined) {
        seen.delete(object);
        throw new JcsError("undefined-member", "JCS object members must not be undefined");
      }
      parts.push(`${serializeString(key)}:${serialize(child, depth + 1, seen)}`);
    }
    seen.delete(object);
    return `{${parts.join(",")}}`;
  }
  throw new JcsError("unsupported-type", "JCS does not support this value");
}

/** Serialize JSON data to its RFC 8785 canonical string form. */
export function canonicalize(value: unknown): string {
  return serialize(value, 0, new Set<object>());
}

/** Parse JSON text and return its RFC 8785 canonical form. */
export function canonicalizeJsonText(text: string): string {
  return canonicalize(JSON.parse(text) as unknown);
}
