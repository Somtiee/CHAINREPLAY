/**
 * Creation-only artifacts (issue I-4).
 *
 * Some artifact formats, including the official ME SDK examples, carry `abi`
 * and creation `bytecode` but no `deployedBytecode`. The runtime code cannot
 * be read out of creation code reliably: the constructor builds it, and
 * immutables are patched in at deploy time. So ReleaseGuard runs the
 * constructor, with arguments the caller supplies, on a local NON-FORKED Anvil
 * (chain 400, london rules, loopback only, no network) and reads the code it
 * leaves at the new address.
 *
 * The result is clearly a local derivation: the report records the creation
 * code hash and a warning that names the constructor arguments. It is never
 * presented as code read from a deployment.
 */

import { createHash } from "node:crypto";
import { encodeAbiParameters, keccak256, type AbiParameter, type Hex } from "viem";
import { findFreeLoopbackPort, startAnvilNode, DEFAULT_REPLAY_TIMEOUT_MS, type AnvilProcess } from "../replay/anvil.js";
import { LocalRpcClient } from "../replay/rpc.js";
import { ReleaseGuardError } from "./errors.js";
import type { CandidateArtifact } from "./types.js";

/** Max size of the JSON-encoded constructor arguments. */
export const MAX_CONSTRUCTOR_ARGS_JSON_BYTES = 64 * 1024;
const MAX_CONSTRUCTOR_INPUTS = 64;
/** Fixed local deployer: impersonated on the throwaway Anvil only. */
const LOCAL_DEPLOYER = "0x00000000000000000000000000000000c4a1e401";
const DEPLOY_GAS = 25_000_000n;

/** An artifact that has ABI and creation bytecode but no runtime bytecode. */
export interface CreationOnlyArtifact {
  readonly kind: "creation-only";
  readonly name: string;
  readonly abi: readonly unknown[];
  /** Creation bytecode, 0x-prefixed lowercase hex. */
  readonly bytecode: string;
  readonly evmVersion?: string;
  readonly compilerVersion?: string;
  readonly constructorInputs: readonly AbiParameter[];
}

/** What a runtime derivation produced, for the report. */
export interface DerivedRuntime {
  readonly runtimeCode: string;
  readonly creationCodeHash: `0x${string}`;
  /** keccak256 of the ABI-encoded constructor arguments (0x-prefixed). */
  readonly constructorArgsHash: `0x${string}`;
  /** The arguments as given, JSON text (bounded), for the report warning. */
  readonly constructorArgsJson: string;
  readonly anvilVersion: string | null;
}

export interface DeriveRuntimeOptions {
  readonly anvilBin?: string;
  readonly timeoutMs?: number;
  /** Test seams. */
  readonly startAnvil?: typeof startAnvilNode;
  readonly findPort?: () => Promise<number>;
}

function constructorInputsOf(abi: readonly unknown[]): readonly AbiParameter[] {
  for (const item of abi) {
    if (item !== null && typeof item === "object" && (item as { type?: unknown }).type === "constructor") {
      const inputs = (item as { inputs?: unknown }).inputs;
      return Array.isArray(inputs) ? (inputs as AbiParameter[]) : [];
    }
  }
  return [];
}

/** Build a creation-only artifact record from already-validated parts. */
export function creationOnlyArtifact(parts: {
  readonly name: string;
  readonly abi: readonly unknown[];
  readonly bytecode: string;
  readonly evmVersion?: string;
  readonly compilerVersion?: string;
}): CreationOnlyArtifact {
  return {
    kind: "creation-only",
    name: parts.name,
    abi: parts.abi,
    bytecode: parts.bytecode,
    ...(parts.evmVersion === undefined ? {} : { evmVersion: parts.evmVersion }),
    ...(parts.compilerVersion === undefined ? {} : { compilerVersion: parts.compilerVersion }),
    constructorInputs: constructorInputsOf(parts.abi)
  };
}

/** Human-readable constructor signature, e.g. `(string name_, string symbol_, uint8 decimals_, uint256 initialSupply)`. */
export function constructorSignature(inputs: readonly AbiParameter[]): string {
  return `(${inputs.map((input) => `${input.type}${input.name === undefined || input.name === "" ? "" : ` ${input.name}`}`).join(", ")})`;
}

function invalidArgs(message: string): never {
  throw new ReleaseGuardError("INVALID_INPUT", `Constructor arguments: ${message}`);
}

const INTEGER_TYPE = /^u?int(\d{0,3})$/;
const ARRAY_SUFFIX = /^(.*)\[(\d*)\]$/;

/** Convert JSON values to what viem's encoder expects (integers as bigint), following the ABI types. */
function coerce(value: unknown, parameter: AbiParameter, path: string): unknown {
  const type = parameter.type;
  const array = ARRAY_SUFFIX.exec(type);
  if (array !== null) {
    if (!Array.isArray(value)) invalidArgs(`${path} must be a JSON array for type ${type}`);
    const fixed = array[2];
    if (fixed !== undefined && fixed !== "" && value.length !== Number(fixed)) invalidArgs(`${path} must have ${fixed} elements`);
    const inner = { ...parameter, type: array[1] ?? "" } as AbiParameter;
    return value.map((item, index) => coerce(item, inner, `${path}[${index}]`));
  }
  if (type === "tuple") {
    const components = "components" in parameter && Array.isArray(parameter.components) ? parameter.components : [];
    if (Array.isArray(value)) {
      if (value.length !== components.length) invalidArgs(`${path} must have ${components.length} fields`);
      return value.map((item, index) => coerce(item, components[index] as AbiParameter, `${path}.${index}`));
    }
    if (value === null || typeof value !== "object") invalidArgs(`${path} must be a JSON array or object for a tuple`);
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const component of components) {
      const key = component.name ?? "";
      out[key] = coerce(record[key], component, `${path}.${key}`);
    }
    return out;
  }
  if (INTEGER_TYPE.test(type)) {
    if (typeof value === "number") {
      if (!Number.isSafeInteger(value)) invalidArgs(`${path} is not a safe integer; pass large numbers as decimal strings`);
      return BigInt(value);
    }
    if (typeof value === "string" && /^-?(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(value.trim())) {
      const text = value.trim();
      return text.startsWith("-") ? -BigInt(text.slice(1)) : BigInt(text);
    }
    invalidArgs(`${path} must be an integer (number or decimal string) for type ${type}`);
  }
  if (type === "bool") {
    if (typeof value !== "boolean") invalidArgs(`${path} must be true or false`);
    return value;
  }
  if (type === "string") {
    if (typeof value !== "string") invalidArgs(`${path} must be a string`);
    return value;
  }
  if (type === "address" || type === "bytes" || /^bytes\d{1,2}$/.test(type)) {
    if (typeof value !== "string" || !/^0x[0-9a-fA-F]*$/.test(value)) invalidArgs(`${path} must be 0x-prefixed hex for type ${type}`);
    return value;
  }
  invalidArgs(`${path} has unsupported type ${type}`);
}

/** Validate and ABI-encode constructor arguments (without the creation code). */
export function encodeConstructorArgs(inputs: readonly AbiParameter[], args: unknown): { encoded: Hex; json: string } {
  const list = args === undefined ? [] : args;
  if (!Array.isArray(list)) invalidArgs("must be a JSON array, one entry per constructor input");
  let json: string;
  try {
    json = JSON.stringify(list);
  } catch {
    invalidArgs("are not JSON-serialisable");
  }
  if (Buffer.byteLength(json, "utf8") > MAX_CONSTRUCTOR_ARGS_JSON_BYTES) invalidArgs(`exceed ${MAX_CONSTRUCTOR_ARGS_JSON_BYTES} bytes`);
  if (inputs.length > MAX_CONSTRUCTOR_INPUTS) invalidArgs(`the constructor has more than ${MAX_CONSTRUCTOR_INPUTS} inputs`);
  if (list.length !== inputs.length) {
    invalidArgs(`expected ${inputs.length} value(s) for ${constructorSignature(inputs)}, got ${list.length}`);
  }
  const values = inputs.map((input, index) => coerce(list[index], input, input.name !== undefined && input.name !== "" ? input.name : `arg${index}`));
  try {
    return { encoded: encodeAbiParameters(inputs, values), json };
  } catch (error) {
    invalidArgs(`could not be ABI-encoded: ${error instanceof Error ? error.message.split("\n")[0]?.slice(0, 160) ?? "" : "error"}`);
  }
}

function asHex(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]*$/.test(value)) {
    throw new ReleaseGuardError("REPLAY_FAILED", `Anvil returned an invalid ${field}`);
  }
  return value.toLowerCase();
}

/**
 * Run the creation bytecode with the given constructor arguments on a
 * throwaway, non-forked local Anvil and return the runtime code it deploys.
 */
export async function deriveRuntimeFromCreation(
  artifact: CreationOnlyArtifact,
  constructorArgs: unknown,
  options: DeriveRuntimeOptions = {}
): Promise<DerivedRuntime> {
  const { encoded, json } = encodeConstructorArgs(artifact.constructorInputs, constructorArgs);
  const initCode = `${artifact.bytecode}${encoded.slice(2)}`;
  const timeoutMs = Math.max(1_000, options.timeoutMs ?? DEFAULT_REPLAY_TIMEOUT_MS);
  const start = options.startAnvil ?? startAnvilNode;
  const port = await (options.findPort ?? findFreeLoopbackPort)();
  let proc: AnvilProcess | null = null;
  let timer: NodeJS.Timeout | null = null;
  try {
    const run = async (): Promise<DerivedRuntime> => {
      try {
        proc = await start({
          port,
          chainId: 400,
          hardfork: "london",
          blockNumber: 1,
          timestamp: 1_800_000_000,
          baseFeePerGas: 7n,
          gasLimit: DEPLOY_GAS + 5_000_000n,
          devAccounts: 0,
          ...(options.anvilBin === undefined ? {} : { anvilBin: options.anvilBin })
        });
      } catch (error) {
        throw new ReleaseGuardError(
          "ANVIL_UNAVAILABLE",
          `Deriving runtime code from creation bytecode needs a local Anvil: ${error instanceof Error ? error.message.slice(0, 160) : "start failed"}`
        );
      }
      const rpc = new LocalRpcClient({ url: proc.url, timeoutMs: Math.min(15_000, timeoutMs) });
      await rpc.request("anvil_setBalance", [LOCAL_DEPLOYER, "0x21e19e0c9bab2400000"]);
      await rpc.request("anvil_impersonateAccount", [LOCAL_DEPLOYER]);
      const hash = asHex(
        await rpc.request("eth_sendTransaction", [{ from: LOCAL_DEPLOYER, data: initCode, gas: `0x${DEPLOY_GAS.toString(16)}`, gasPrice: "0x10", value: "0x0" }]),
        "transaction hash"
      );
      await rpc.request("evm_mine", []);
      const receipt = (await rpc.request("eth_getTransactionReceipt", [hash])) as { status?: unknown; contractAddress?: unknown } | null;
      if (receipt === null || typeof receipt !== "object") throw new ReleaseGuardError("REPLAY_FAILED", "Anvil returned no receipt for the local deployment");
      if (receipt.status !== "0x1") {
        throw new ReleaseGuardError(
          "INVALID_ARTIFACT",
          `The constructor reverted on local Anvil with these arguments ${constructorSignature(artifact.constructorInputs)}; check the constructor arguments`
        );
      }
      const address = asHex(receipt.contractAddress, "contract address");
      const runtimeCode = asHex(await rpc.request("eth_getCode", [address, "latest"]), "runtime code");
      if (runtimeCode.length <= 2) throw new ReleaseGuardError("INVALID_ARTIFACT", "The constructor ran but left no runtime code");
      return {
        runtimeCode,
        creationCodeHash: keccak256(artifact.bytecode as Hex),
        constructorArgsHash: keccak256(encoded),
        constructorArgsJson: json,
        anvilVersion: (proc as AnvilProcess).version
      };
    };
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new ReleaseGuardError("REPLAY_TIMEOUT", `Deriving runtime code exceeded the wall-clock timeout of ${timeoutMs} ms`)),
        timeoutMs
      );
    });
    return await Promise.race([run(), timeout]);
  } catch (error) {
    if (error instanceof ReleaseGuardError) throw error;
    throw new ReleaseGuardError("REPLAY_FAILED", `Deriving runtime code failed: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`);
  } finally {
    if (timer !== null) clearTimeout(timer);
    const running = proc as AnvilProcess | null;
    if (running !== null) {
      try {
        await running.stop();
      } catch {
        // stop is idempotent
      }
    }
  }
}

/** Build the CandidateArtifact used by the rest of ReleaseGuard from a derivation. */
export function artifactFromDerivation(artifact: CreationOnlyArtifact, derived: DerivedRuntime): CandidateArtifact {
  const runtimeBytes = Buffer.from(derived.runtimeCode.slice(2), "hex");
  return {
    name: artifact.name,
    abi: artifact.abi,
    deployedBytecode: derived.runtimeCode,
    bytecode: artifact.bytecode,
    ...(artifact.evmVersion === undefined ? {} : { evmVersion: artifact.evmVersion }),
    ...(artifact.compilerVersion === undefined ? {} : { compilerVersion: artifact.compilerVersion }),
    codeHash: keccak256(derived.runtimeCode as Hex),
    deployedBytecodeSha256: createHash("sha256").update(runtimeBytes).digest("hex"),
    deployedBytecodeBytes: runtimeBytes.length
  };
}

/** The report warning that discloses a derivation. */
export function derivationWarning(role: "Candidate" | "Baseline", artifact: CreationOnlyArtifact, derived: DerivedRuntime): string {
  const args = derived.constructorArgsJson.length > 300 ? `${derived.constructorArgsJson.slice(0, 300)}…` : derived.constructorArgsJson;
  return (
    `${role} "${artifact.name}" had no deployedBytecode. Its runtime code was derived by running its creation bytecode ` +
    `(${derived.creationCodeHash}) on a local non-forked Anvil (chain 400, london) with constructor arguments ` +
    `${constructorSignature(artifact.constructorInputs)} = ${args}. It was not read from a deployment.`
  );
}
