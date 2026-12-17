/**
 * CHAINREPLAY CLI entry point.
 *
 *   chainreplay inspect <tx-hash>
 *   chainreplay replay <tx-hash> [--offline <capsule>]
 *   chainreplay capsule create|verify|replay ...
 *   chainreplay guard --baseline <artifact|address> --candidate <artifact>
 *   chainreplay network health
 *
 * Every command is read-only; nothing is signed with wallet keys or broadcast.
 */

import { CliError, EXIT_OK, EXIT_USAGE } from "./errors.js";
import { processIO, type CliIO } from "./io.js";
import { CLI_NAME, CLI_VERSION } from "./version.js";
import { runInspectCommand, INSPECT_USAGE } from "./commands/inspect.js";
import { runReplayCommand, REPLAY_USAGE } from "./commands/replay.js";
import { runCapsuleCommand, CAPSULE_USAGE } from "./commands/capsule.js";
import { runGuardCommand, GUARD_USAGE } from "./commands/guard.js";
import { runNetworkCommand, NETWORK_USAGE } from "./commands/network.js";

export const MAIN_USAGE = `CHAINREPLAY — MetaEarth transaction investigation, replay and release assurance (chain 400)

Usage: ${CLI_NAME} <command> [options]

Commands:
  inspect <tx-hash>          Tier-A transaction inspection (read-only)
  replay <tx-hash>           Fork replay on a local Anvil (tier C)
  capsule create|verify|replay  ReplayCapsule v1 (offline replay, tier C)
  guard --baseline --candidate  ReleaseGuard checks + differential replay + signed verdict
  network health             Read-only ME endpoint/capability status

Global options:
  --version                  Print the CLI version
  -h, --help                 Show this help or a command's help

Evidence tiers are always labelled: A historical record, B node trace,
C local reproduction, D modified-code simulation. Nothing is signed with a
wallet key or broadcast; testnet chain 400 only.

Run '${CLI_NAME} <command> --help' for command options.`;

export interface MainDeps {
  readonly inspect?: Parameters<typeof runInspectCommand>[2];
  readonly replay?: Parameters<typeof runReplayCommand>[2];
  readonly guard?: Parameters<typeof runGuardCommand>[2];
}

export async function runCli(argv: readonly string[], io: CliIO, deps: MainDeps = {}): Promise<number> {
  const [first, ...rest] = argv;
  if (first === undefined || first === "--help" || first === "-h" || first === "help") {
    io.stdout(MAIN_USAGE);
    return first === undefined ? EXIT_USAGE : EXIT_OK;
  }
  if (first === "--version" || first === "-v") {
    io.stdout(`${CLI_NAME} ${CLI_VERSION}`);
    return EXIT_OK;
  }
  try {
    switch (first) {
      case "inspect":
        return await runInspectCommand(rest, io, deps.inspect ?? {});
      case "replay":
        return await runReplayCommand(rest, io, deps.replay ?? {});
      case "capsule":
        return await runCapsuleCommand(rest, io);
      case "guard":
        return await runGuardCommand(rest, io, deps.guard ?? {});
      case "network":
        return await runNetworkCommand(rest, io);
      default:
        throw new CliError(EXIT_USAGE, `Unknown command '${first}'. Run '${CLI_NAME} --help'.`);
    }
  } catch (error) {
    if (error instanceof CliError) {
      io.stderr(`error: ${error.message}`);
      return error.exitCode;
    }
    // Never print stack traces that could include request bodies or key material.
    const message = error instanceof Error ? error.message : "unexpected error";
    io.stderr(`error: ${message.slice(0, 300)}`);
    return 1;
  }
}

async function main(): Promise<void> {
  const io = processIO();
  const code = await runCli(process.argv.slice(2), io);
  process.exitCode = code;
}

const invokedDirectly =
  process.argv[1] !== undefined && /(?:^|[\\/])index\.js$/.test(process.argv[1]);
if (invokedDirectly) {
  void main();
}

export { INSPECT_USAGE, REPLAY_USAGE, CAPSULE_USAGE, GUARD_USAGE, NETWORK_USAGE };
