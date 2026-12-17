/**
 * Small zero-dependency argument parser for the CHAINREPLAY CLI.
 *
 * Supports:
 *   --flag value, --flag=value, boolean --flag, repeatable value flags,
 *   --help / -h, and `--` to end option parsing.
 * Unknown options and missing values are usage errors (exit code 2).
 */

import { CliError } from "./errors.js";

export interface ParseSpec {
  /** Option names that take a value (without leading --). May repeat. */
  readonly value?: readonly string[];
  /** Option names that are boolean switches (without leading --). */
  readonly boolean?: readonly string[];
}

export interface ParsedArgs {
  readonly positionals: readonly string[];
  readonly values: ReadonlyMap<string, readonly string[]>;
  readonly booleans: ReadonlySet<string>;
  readonly help: boolean;
}

export function parseArgs(argv: readonly string[], spec: ParseSpec, commandLabel: string): ParsedArgs {
  const valueFlags = new Set(spec.value ?? []);
  const booleanFlags = new Set(spec.boolean ?? []);
  const values = new Map<string, string[]>();
  const booleans = new Set<string>();
  const positionals: string[] = [];
  let help = false;
  let endOfOptions = false;

  const setValue = (name: string, value: string): void => {
    const list = values.get(name);
    if (list === undefined) values.set(name, [value]);
    else list.push(value);
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] as string;
    if (endOfOptions) {
      positionals.push(token);
      continue;
    }
    if (token === "--") {
      endOfOptions = true;
      continue;
    }
    if (token === "--help" || token === "-h") {
      help = true;
      continue;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      const name = eq >= 0 ? token.slice(2, eq) : token.slice(2);
      if (name.length === 0) throw new CliError(2, `Invalid option '${token}'.`);
      if (booleanFlags.has(name)) {
        if (eq >= 0) throw new CliError(2, `Option --${name} does not take a value.`);
        booleans.add(name);
        continue;
      }
      if (!valueFlags.has(name)) {
        throw new CliError(2, `Unknown option --${name} for '${commandLabel}'. Run 'chainreplay ${commandLabel} --help'.`);
      }
      if (eq >= 0) {
        setValue(name, token.slice(eq + 1));
        continue;
      }
      const next = argv[i + 1];
      if (next === undefined || (next.startsWith("--") && next !== "--")) {
        throw new CliError(2, `Option --${name} requires a value.`);
      }
      setValue(name, next);
      i += 1;
      continue;
    }
    if (token.startsWith("-") && token.length > 1) {
      throw new CliError(2, `Unknown option ${token} for '${commandLabel}'. Run 'chainreplay ${commandLabel} --help'.`);
    }
    positionals.push(token);
  }

  return { positionals, values, booleans, help };
}

export function oneValue(parsed: ParsedArgs, name: string): string | undefined {
  const list = parsed.values.get(name);
  if (list === undefined || list.length === 0) return undefined;
  return list[list.length - 1];
}

export function manyValues(parsed: ParsedArgs, name: string): readonly string[] {
  return parsed.values.get(name) ?? [];
}

export function requireOne(parsed: ParsedArgs, name: string, commandLabel: string): string {
  const value = oneValue(parsed, name);
  if (value === undefined || value.trim() === "") {
    throw new CliError(2, `Missing required option --${name}. Run 'chainreplay ${commandLabel} --help'.`);
  }
  return value;
}
