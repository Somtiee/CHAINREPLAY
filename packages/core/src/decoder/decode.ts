/**
 * Plain-text ABI decoding with viem.
 *
 * Calldata, log events and revert reasons (Error(string), Panic(uint256) and
 * custom errors) are decoded against a validated AbiRegistry. Results contain
 * only JSON-safe strings/numbers/booleans/arrays/objects: bigint becomes a
 * decimal string. Nothing is ever evaluated.
 */

import {
  decodeErrorResult,
  decodeEventLog,
  decodeFunctionData,
  keccak256,
  parseAbi,
  toBytes,
  type Abi,
  type AbiEvent,
  type AbiFunction,
  type AbiParameter,
  type Hex
} from "viem";
import type { AbiRegistry } from "./abi-registry.js";
import { STANDARD_INTERFACES } from "./standard-abis.js";
import { MeAdapterError } from "../me-adapter/errors.js";
import { assertHexData } from "../me-adapter/validation.js";

export type AbiSource = Abi | AbiRegistry;

export interface AbiLikeSource {
  readonly abi?: Abi;
  readonly registry?: AbiRegistry;
  /** Address used to prefer address-specific ABIs. */
  readonly address?: string;
}

export interface DecodedValue {
  readonly name: string;
  readonly type: string;
  readonly value: unknown;
}

export interface DecodedFunction {
  readonly kind: "function";
  readonly selector: string;
  readonly name: string;
  readonly signature: string;
  readonly args: readonly DecodedValue[];
  /**
   * Present only when decoded with a built-in standard signature rather than
   * the contract's own ABI: the standard's label, e.g. "ERC-20".
   */
  readonly standard?: string;
}

export interface DecodedUnknownCalldata {
  readonly kind: "unknown";
  readonly selector: string | null;
  readonly reason: string;
}

export interface DecodedEmpty {
  readonly kind: "empty";
  readonly reason: string;
}

/** A contract-creation transaction: the input is init code, not a function call. */
export interface DecodedCreation {
  readonly kind: "creation";
  /** Length of the init code (constructor bytecode plus encoded arguments). */
  readonly initCodeBytes: number;
  /** Address created, from the receipt; null when the receipt is unavailable. */
  readonly contractAddress: string | null;
}

export type DecodedCalldata = DecodedFunction | DecodedUnknownCalldata | DecodedEmpty | DecodedCreation;

/** Decoding options. */
export interface AbiDecodeOptions {
  /** Address used to prefer address-specific ABIs. */
  readonly address?: string;
  /**
   * When nothing in the supplied ABI matches, try the built-in standard
   * interfaces (ERC-20/721/1155, WETH9, Ownable, EIP-6093 errors). Results are
   * labelled with `standard`. Default false.
   */
  readonly standard?: boolean;
}

export interface DecodedEvent {
  readonly kind: "event";
  readonly address: string;
  readonly topic0: string;
  readonly logIndex: number | null;
  readonly eventName: string;
  readonly signature: string;
  readonly args: readonly DecodedValue[];
  /** Present only when decoded with a built-in standard signature. */
  readonly standard?: string;
}

export interface DecodedUnknownLog {
  readonly kind: "unknown";
  readonly address: string;
  readonly topic0: string | null;
  readonly logIndex: number | null;
  readonly reason: string;
}

export type DecodedLog = DecodedEvent | DecodedUnknownLog;

export interface DecodedErrorString {
  readonly kind: "error-string";
  readonly message: string;
  readonly signature: "Error(string)";
}

export interface DecodedPanic {
  readonly kind: "panic";
  readonly code: number;
  readonly codeHex: string;
  readonly description: string;
  readonly signature: "Panic(uint256)";
}

export interface DecodedCustomError {
  readonly kind: "custom";
  readonly selector: string;
  readonly name: string;
  readonly signature: string;
  readonly args: readonly DecodedValue[];
  /** Present only when decoded with a built-in standard signature. */
  readonly standard?: string;
}

export interface DecodedUnknownRevert {
  readonly kind: "unknown";
  readonly selector: string | null;
  readonly data: string;
  readonly reason: string;
}

export interface DecodedNoRevertData {
  readonly kind: "none";
  readonly reason: string;
}

export type DecodedRevert =
  | DecodedErrorString
  | DecodedPanic
  | DecodedCustomError
  | DecodedUnknownRevert
  | DecodedNoRevertData;

const ERROR_STRING_SELECTOR = "0x08c379a0";
const PANIC_SELECTOR = "0x4e487b71";
const ERROR_STRING_ABI = parseAbi(["error Error(string)"]);
const PANIC_ABI = parseAbi(["error Panic(uint256)"]);

const PANIC_DESCRIPTIONS: Readonly<Record<number, string>> = {
  0x01: "assertion failed",
  0x11: "arithmetic overflow or underflow",
  0x12: "division or modulo by zero",
  0x21: "invalid enum value",
  0x22: "invalid storage byte-array encoding",
  0x31: "pop on an empty array",
  0x32: "array index out of bounds",
  0x41: "out of memory",
  0x51: "call to an uninitialized function"
};

export function describePanicCode(code: number): string {
  return PANIC_DESCRIPTIONS[code] ?? `unknown panic code 0x${code.toString(16)}`;
}

/** Canonical ABI type (expands tuple components). */
export function canonicalParameterType(parameter: AbiParameter): string {
  if (!parameter.type.startsWith("tuple")) return parameter.type;
  const suffix = parameter.type.slice("tuple".length);
  const components = "components" in parameter && Array.isArray(parameter.components) ? parameter.components : [];
  return `(${components.map((component) => canonicalParameterType(component)).join(",")})${suffix}`;
}

export function functionSignature(item: AbiFunction): string {
  return `${item.name}(${item.inputs.map((input) => canonicalParameterType(input)).join(",")})`;
}

export function eventSignature(item: AbiEvent): string {
  return `${item.name}(${item.inputs.map((input) => canonicalParameterType(input)).join(",")})`;
}

export function errorSignature(item: { readonly name: string; readonly inputs: readonly AbiParameter[] }): string {
  return `${item.name}(${item.inputs.map((input) => canonicalParameterType(input)).join(",")})`;
}

export function selectorOfSignature(signature: string): string {
  return keccak256(toBytes(signature)).slice(0, 10).toLowerCase();
}

export function topicOfSignature(signature: string): string {
  return keccak256(toBytes(signature)).toLowerCase();
}

function plainValue(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map((item) => plainValue(item));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = plainValue(item);
    return out;
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value === null) return value;
  return String(value);
}

function decodedArgs(
  inputs: readonly AbiParameter[],
  args: readonly unknown[] | Readonly<Record<string, unknown>> | undefined
): DecodedValue[] {
  if (args === undefined) return [];
  return inputs.map((input, index) => {
    const name = input.name ?? "";
    let value: unknown;
    if (Array.isArray(args)) {
      value = args[index];
    } else {
      const record = args as Readonly<Record<string, unknown>>;
      value = record[name === "" ? String(index) : name];
    }
    return { name, type: canonicalParameterType(input), value: plainValue(value) };
  });
}

function resolveSources(source: AbiSource | AbiLikeSource | undefined, address?: string): {
  functions: AbiFunction[];
  events: AbiEvent[];
  errors: Array<{ name: string; inputs: readonly AbiParameter[] }>;
} {
  if (source === undefined) return { functions: [], events: [], errors: [] };
  if (isRegistry(source)) {
    return {
      functions: source.functionsFor(address),
      events: source.eventsFor(address),
      errors: source.errorsFor(address)
    };
  }
  if (isAbiLike(source)) {
    const effectiveAddress = source.address ?? address;
    const abis = isRegistry(source.registry) ? source.registry.abisForAddress(effectiveAddress) : source.abi === undefined ? [] : [source.abi];
    return {
      functions: collect(abis, "function") as AbiFunction[],
      events: collect(abis, "event") as AbiEvent[],
      errors: collect(abis, "error") as Array<{ name: string; inputs: readonly AbiParameter[] }>
    };
  }
  return {
    functions: collect([source], "function") as AbiFunction[],
    events: collect([source], "event") as AbiEvent[],
    errors: collect([source], "error") as Array<{ name: string; inputs: readonly AbiParameter[] }>
  };
}

function isRegistry(value: unknown): value is AbiRegistry {
  return value !== null && typeof value === "object" && typeof (value as { functionsFor?: unknown }).functionsFor === "function";
}

function isAbiLike(value: unknown): value is AbiLikeSource {
  return value !== null && typeof value === "object" && ("abi" in value || "registry" in value);
}

function collect(abis: readonly Abi[], type: "function" | "event" | "error"): Abi[number][] {
  const out: Abi[number][] = [];
  for (const abi of abis) {
    for (const item of abi) if (item.type === type) out.push(item);
  }
  return out;
}

/** Decode calldata against the registry/ABI, impersonally and without throwing on unknown selectors. */
function tryFunctions(items: readonly AbiFunction[], data: string, selector: string, standard?: string): DecodedFunction | null {
  for (const item of items) {
    if (selectorOfSignature(functionSignature(item)) !== selector) continue;
    try {
      const decoded = decodeFunctionData({ abi: [item] as unknown as Abi, data: data as Hex });
      return {
        kind: "function",
        selector,
        name: item.name,
        signature: functionSignature(item),
        args: decodedArgs(item.inputs, decoded.args as readonly unknown[] | undefined),
        ...(standard === undefined ? {} : { standard })
      };
    } catch {
      // Try the next overload/ABI.
    }
  }
  return null;
}

function standardItems(type: "function" | "event" | "error"): Array<{ label: string; items: Abi[number][] }> {
  return STANDARD_INTERFACES.map((iface) => ({ label: iface.label, items: collect([iface.abi], type) }));
}

export function decodeCalldata(input: string, source?: AbiSource | AbiLikeSource, options: AbiDecodeOptions = {}): DecodedCalldata {
  let data: string;
  try {
    data = assertHexData(input, "calldata");
  } catch (error) {
    throw error instanceof MeAdapterError ? error : new MeAdapterError("DECODE_ERROR", "Invalid calldata", { cause: error });
  }
  if (data === "0x") return { kind: "empty", reason: "No calldata (plain value transfer)" };
  if (data.length < 10) {
    return { kind: "unknown", selector: null, reason: "Calldata is shorter than a 4-byte selector" };
  }
  const selector = data.slice(0, 10);
  const { functions } = resolveSources(source, options.address);
  const candidates = functions.filter((item) => selectorOfSignature(functionSignature(item)) === selector);
  const fromAbi = tryFunctions(candidates, data, selector);
  if (fromAbi !== null) return fromAbi;
  if (options.standard === true) {
    for (const iface of standardItems("function")) {
      const fromStandard = tryFunctions(iface.items as AbiFunction[], data, selector, iface.label);
      if (fromStandard !== null) return fromStandard;
    }
  }
  return {
    kind: "unknown",
    selector,
    reason:
      candidates.length > 0
        ? "selector matched but decoding failed"
        : options.standard === true
          ? "selector is not in the ABI registry or the built-in standard interfaces"
          : "selector is not in the ABI registry"
  };
}

export interface LogLike {
  readonly address: string;
  readonly topics: readonly string[];
  readonly data: string;
  readonly logIndex?: bigint | number | null;
}

function toLogIndex(value: bigint | number | null | undefined): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "bigint") {
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : null;
  }
  return null;
}

/** Decode a log against events in the registry/ABI. Unknown events are labelled, never guessed. */
function tryEvents(
  items: readonly AbiEvent[],
  log: LogLike,
  data: string,
  meta: { address: string; topic0: string; logIndex: number | null },
  standard?: string
): DecodedEvent | null {
  for (const item of items) {
    if (item.anonymous === true || topicOfSignature(eventSignature(item)) !== meta.topic0) continue;
    try {
      const decoded = decodeEventLog({
        abi: [item] as unknown as Abi,
        eventName: item.name,
        topics: log.topics as unknown as [Hex, ...Hex[]],
        data: data as Hex
      }) as unknown as { args: readonly unknown[] | Readonly<Record<string, unknown>> | undefined };
      return {
        kind: "event",
        address: meta.address,
        topic0: meta.topic0,
        logIndex: meta.logIndex,
        eventName: item.name,
        signature: eventSignature(item),
        args: decodedArgs(item.inputs, decoded.args),
        ...(standard === undefined ? {} : { standard })
      };
    } catch {
      // Try the next event with the same topic (e.g. ERC-20 vs ERC-721 Transfer).
    }
  }
  return null;
}

export function decodeLog(log: LogLike, source?: AbiSource | AbiLikeSource, options: AbiDecodeOptions = {}): DecodedLog {
  const address = typeof log.address === "string" ? log.address.toLowerCase() : "";
  const topic0 = log.topics[0]?.toLowerCase();
  const logIndex = toLogIndex(log.logIndex);
  if (topic0 === undefined || !/^0x[0-9a-f]{64}$/.test(topic0)) {
    return { kind: "unknown", address, topic0: topic0 ?? null, logIndex, reason: "log has no valid topic0" };
  }
  let data: string;
  try {
    data = assertHexData(log.data, "log data");
  } catch {
    return { kind: "unknown", address, topic0, logIndex, reason: "log data is not valid hex" };
  }
  const { events } = resolveSources(source, options.address ?? address);
  const candidates = events.filter((item) => item.anonymous !== true && topicOfSignature(eventSignature(item)) === topic0);
  const meta = { address, topic0, logIndex };
  const fromAbi = tryEvents(candidates, log, data, meta);
  if (fromAbi !== null) return fromAbi;
  if (options.standard === true) {
    for (const iface of standardItems("event")) {
      const fromStandard = tryEvents(iface.items as AbiEvent[], log, data, meta, iface.label);
      if (fromStandard !== null) return fromStandard;
    }
  }
  return {
    kind: "unknown",
    address,
    topic0,
    logIndex,
    reason:
      candidates.length > 0
        ? "topic0 matched but decoding failed"
        : options.standard === true
          ? "topic0 is not in the ABI registry or the built-in standard interfaces"
          : "topic0 is not in the ABI registry"
  };
}

export function decodeLogs(
  logs: readonly LogLike[],
  source?: AbiSource | AbiLikeSource,
  options: AbiDecodeOptions = {}
): DecodedLog[] {
  return logs.map((log) => decodeLog(log, source, options));
}

/** Decode revert data: Error(string), Panic(uint256), or a registered custom error. */
export function decodeRevert(dataInput: unknown, source?: AbiSource | AbiLikeSource, options: AbiDecodeOptions = {}): DecodedRevert {
  if (dataInput === undefined || dataInput === null) {
    return { kind: "none", reason: "No revert data was supplied" };
  }
  if (typeof dataInput !== "string") {
    return { kind: "unknown", selector: null, data: "", reason: "Revert data is not a hex string" };
  }
  let data: string;
  try {
    data = assertHexData(dataInput, "revert data");
  } catch {
    return { kind: "unknown", selector: null, data: dataInput.slice(0, 200), reason: "Revert data is not valid hex" };
  }
  if (data === "0x") return { kind: "none", reason: "Execution reverted without data" };
  if (data.length < 10) {
    return { kind: "unknown", selector: null, data, reason: "Revert data is shorter than a 4-byte selector" };
  }
  const selector = data.slice(0, 10);

  if (selector === ERROR_STRING_SELECTOR) {
    try {
      const decoded = decodeErrorResult({ abi: ERROR_STRING_ABI, data: data as Hex });
      const message = decoded.args?.[0];
      return {
        kind: "error-string",
        signature: "Error(string)",
        message: typeof message === "string" ? message : String(message ?? "")
      };
    } catch {
      return { kind: "unknown", selector, data, reason: "Error(string) data could not be decoded" };
    }
  }

  if (selector === PANIC_SELECTOR) {
    try {
      const decoded = decodeErrorResult({ abi: PANIC_ABI, data: data as Hex });
      const raw = decoded.args?.[0];
      const code = typeof raw === "bigint" ? Number(raw) : Number(raw);
      return {
        kind: "panic",
        signature: "Panic(uint256)",
        code,
        codeHex: `0x${Number.isFinite(code) ? code.toString(16) : "?"}`,
        description: Number.isFinite(code) ? describePanicCode(code) : "invalid panic code"
      };
    } catch {
      return { kind: "unknown", selector, data, reason: "Panic(uint256) data could not be decoded" };
    }
  }

  const { errors } = resolveSources(source, options.address);
  const candidates = errors.filter((item) => selectorOfSignature(errorSignature(item)) === selector);
  const tryErrors = (items: ReadonlyArray<{ name: string; inputs: readonly AbiParameter[] }>, standard?: string): DecodedCustomError | null => {
    for (const item of items) {
      if (selectorOfSignature(errorSignature(item)) !== selector) continue;
      try {
        const decoded = decodeErrorResult({ abi: [item] as unknown as Abi, data: data as Hex });
        return {
          kind: "custom",
          selector,
          name: item.name,
          signature: errorSignature(item),
          args: decodedArgs(item.inputs, decoded.args as readonly unknown[] | undefined),
          ...(standard === undefined ? {} : { standard })
        };
      } catch {
        // Try another ABI with the same custom-error selector.
      }
    }
    return null;
  };
  const fromAbi = tryErrors(candidates);
  if (fromAbi !== null) return fromAbi;
  if (options.standard === true) {
    for (const iface of standardItems("error")) {
      const fromStandard = tryErrors(iface.items as unknown as Array<{ name: string; inputs: readonly AbiParameter[] }>, iface.label);
      if (fromStandard !== null) return fromStandard;
    }
  }
  return {
    kind: "unknown",
    selector,
    data,
    reason: candidates.length === 0 ? "selector is not a registered custom error" : "custom error decoding failed"
  };
}
