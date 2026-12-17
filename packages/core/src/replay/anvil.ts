/**
 * Anvil supervisor for fork replay (THREAT_MODEL T10/T11).
 *
 * - binds to 127.0.0.1 on a random free port, never 0.0.0.0
 * - spawns with an argv array (no shell string) and a minimal environment
 *   that strips secrets (no ME_*, no keys, no tokens)
 * - pipes stderr for diagnostics, bounded in size
 * - waits for readiness with a bounded deadline
 * - always stops the child (and its process tree on Windows if needed)
 */

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { AnvilStartError, ReplayError } from "./errors.js";
import { ANVIL_LOOPBACK_HOST } from "./loopback.js";

export const ANVIL_HARDFORK = "london" as const;
export const DEFAULT_CHAIN_ID = 400 as const;
export const DEFAULT_RETRIES = 3;
export const DEFAULT_COMPUTE_UNITS_PER_SECOND = 50;
export const DEFAULT_READY_TIMEOUT_MS = 25_000;
export const DEFAULT_REPLAY_TIMEOUT_MS = 60_000;

export interface AnvilForkOptions {
  readonly forkUrl: string;
  readonly forkTransactionHash: string;
  readonly port: number;
  readonly chainId?: number;
  readonly hardfork?: string;
  readonly retries?: number;
  readonly computeUnitsPerSecond?: number;
  readonly cachePath?: string;
}

export function buildAnvilArgs(options: AnvilForkOptions): string[] {
  const args = [
    "--host",
    ANVIL_LOOPBACK_HOST,
    "--port",
    String(options.port),
    "--chain-id",
    String(options.chainId ?? DEFAULT_CHAIN_ID),
    "--hardfork",
    options.hardfork ?? ANVIL_HARDFORK,
    "--fork-url",
    options.forkUrl,
    "--fork-transaction-hash",
    options.forkTransactionHash,
    "--no-mining",
    "--silent",
    "--retries",
    String(options.retries ?? DEFAULT_RETRIES),
    "--compute-units-per-second",
    String(options.computeUnitsPerSecond ?? DEFAULT_COMPUTE_UNITS_PER_SECOND)
  ];
  if (options.cachePath !== undefined && options.cachePath !== "") {
    args.push("--cache-path", options.cachePath);
  }
  return args;
}

/** Resolve the anvil binary: explicit override, Foundry user install, then PATH. */
export function resolveAnvilBinary(env: NodeJS.ProcessEnv = process.env): string {
  const override = env["ANVIL_BIN"];
  if (override !== undefined && override.trim() !== "") return override.trim();
  const name = process.platform === "win32" ? "anvil.exe" : "anvil";
  const candidates = [
    join(homedir(), ".foundry", "bin", name),
    join(env["USERPROFILE"] ?? "", ".foundry", "bin", name)
  ];
  for (const candidate of candidates) {
    if (candidate !== "" && existsSync(candidate)) return candidate;
  }
  return name;
}

export function localRpcUrl(port: number): string {
  return `http://${ANVIL_LOOPBACK_HOST}:${port}`;
}

/** Find a free TCP port on 127.0.0.1 by letting the OS choose one. */
export function findFreeLoopbackPort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", (error) => reject(new ReplayError("NO_PORT", `Could not bind a loopback test port: ${String(error)}`, { cause: error })));
    server.listen(0, ANVIL_LOOPBACK_HOST, () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close();
        reject(new ReplayError("NO_PORT", "Could not read the allocated loopback port"));
        return;
      }
      const port = address.port;
      server.close((error) => {
        if (error) {
          reject(new ReplayError("NO_PORT", `Could not release the loopback test port: ${String(error)}`, { cause: error }));
          return;
        }
        resolvePort(port);
      });
    });
  });
}

/**
 * Minimal environment for the Anvil child. Only OS-essential variables are
 * kept; no ME endpoint config, no tokens, no keys, no user profile secrets.
 * HOME/USERPROFILE are redirected to the temp working directory.
 */
export function minimalAnvilEnv(tempHome: string, extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  const source = process.env;
  const env: Record<string, string> = {};
  const copy = (key: string, value: string | undefined): void => {
    if (value !== undefined && value !== "") env[key] = value;
  };
  const path = source["PATH"] ?? source["Path"];
  copy("PATH", path);
  if (process.platform === "win32") {
    copy("SystemRoot", source["SystemRoot"]);
    copy("SystemDrive", source["SystemDrive"]);
    copy("PATHEXT", source["PATHEXT"]);
    copy("COMSPEC", source["COMSPEC"]);
    copy("WINDIR", source["WINDIR"]);
  }
  env["TEMP"] = tempHome;
  env["TMP"] = tempHome;
  env["HOME"] = tempHome;
  env["USERPROFILE"] = tempHome;
  for (const [key, value] of Object.entries(extra)) env[key] = value;
  return env;
}

export interface AnvilProcessOptions extends AnvilForkOptions {
  readonly anvilBin?: string;
  readonly readyTimeoutMs?: number;
  readonly logs?: (message: string) => void;
  /** Extra environment for the child (should remain minimal; used by tests). */
  readonly envExtra?: Readonly<Record<string, string>>;
  /** Injectable spawn for tests. */
  readonly spawnImpl?: typeof spawn;
  /** Injectable readiness probe. */
  readonly probe?: (url: string) => Promise<boolean>;
  /** Wall-clock timeout applied to the readiness wait. */
  readonly now?: () => number;
}

export interface AnvilProcess {
  readonly port: number;
  readonly url: string;
  readonly pid: number | null;
  readonly args: readonly string[];
  readonly tempDir: string;
  readonly cacheDir: string | null;
  readonly startedAt: number;
  readonly readyMs: number;
  readonly version: string | null;
  readonly stderr: () => string;
  readonly exited: () => boolean;
  /** Stop Anvil and remove the temp directory. Safe to call more than once. */
  stop(): Promise<void>;
}

const STDERR_CAP = 16_384;
const activeChildren = new Set<ChildProcess>();
let exitHookInstalled = false;

function installExitHook(): void {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  const killAll = (): void => {
    for (const child of activeChildren) {
      try {
        child.kill();
      } catch {
        // best effort on exit
      }
      if (process.platform === "win32" && child.pid !== undefined) {
        try {
          spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
        } catch {
          // best effort on exit
        }
      }
    }
    activeChildren.clear();
  };
  process.once("exit", killAll);
}

/** Force-kill a process tree on Windows; plain kill elsewhere. */
export function killProcessTree(child: ChildProcess): void {
  try {
    child.kill();
  } catch {
    // ignore
  }
  if (process.platform === "win32" && child.pid !== undefined) {
    try {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } catch {
      // ignore
    }
  }
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolveExit) => {
    const timer = setTimeout(() => {
      child.removeListener("exit", onExit);
      resolveExit(false);
    }, timeoutMs);
    const onExit = (): void => {
      clearTimeout(timer);
      resolveExit(true);
    };
    child.once("exit", onExit);
  });
}

async function defaultProbe(url: string, fetchImpl: typeof fetch, timeoutMs: number): Promise<boolean> {
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) return false;
    const parsed = (await response.json()) as { result?: unknown };
    return typeof parsed.result === "string";
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

export interface StartAnvilOptions {
  /** Optional cache path. If `cacheDir` is given, Anvil persists state there. */
  readonly cacheDir?: string | null;
  /** Fetch implementation for the readiness probe (tests inject one). */
  readonly fetchImpl?: typeof fetch;
  /** Optional wall-clock deadline for the whole replay (including start). */
  readonly deadline?: number;
}

interface LaunchOptions {
  readonly port: number;
  readonly args: readonly string[];
  readonly anvilBin?: string;
  readonly readyTimeoutMs?: number;
  readonly logs?: (message: string) => void;
  readonly envExtra?: Readonly<Record<string, string>>;
  readonly spawnImpl?: typeof spawn;
  readonly probe?: (url: string) => Promise<boolean>;
  readonly now?: () => number;
}

/**
 * Shared Anvil launcher: argv array, loopback-only, minimal env, bounded
 * readiness wait, reliable kill and temp-dir cleanup. Used by both the forked
 * supervisor (`startAnvilFork`) and the non-forked offline seed node.
 */
async function launchAnvil(options: LaunchOptions, startOptions: StartAnvilOptions = {}): Promise<AnvilProcess> {
  const startedAt = Date.now();
  const readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
  const tempDir = mkdtempSync(join(tmpdir(), "chainreplay-anvil-"));
  const cacheDir = startOptions.cacheDir ?? null;
  const args = [...options.args];
  const url = localRpcUrl(options.port);
  const anvilBin = options.anvilBin ?? resolveAnvilBinary();
  const spawnImpl = options.spawnImpl ?? spawn;
  const fetchImpl = startOptions.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? Date.now;

  let stderr = "";
  let child: ChildProcess;
  try {
    child = spawnImpl(anvilBin, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: false,
      env: minimalAnvilEnv(tempDir, options.envExtra ?? {})
    });
  } catch (error) {
    rmSync(tempDir, { recursive: true, force: true });
    throw new AnvilStartError(`Could not spawn Anvil: ${error instanceof Error ? error.message : String(error)}`, "", { args });
  }
  activeChildren.add(child);
  installExitHook();

  let exited = false;
  child.once("exit", () => {
    exited = true;
    activeChildren.delete(child);
  });
  child.stderr?.on("data", (chunk: Buffer | string) => {
    if (stderr.length >= STDERR_CAP) return;
    stderr += chunk.toString().slice(0, STDERR_CAP - stderr.length);
  });
  child.stdout?.on("data", () => {
    // drained, not logged: Anvil can be noisy and its stdout is not evidence
  });
  child.once("error", (error) => {
    exited = true;
    activeChildren.delete(child);
    stderr += `\nspawn error: ${error.message}`;
  });

  const cleanup = async (): Promise<void> => {
    if (!exited) {
      killProcessTree(child);
      const gone = await waitForExit(child, 3_000);
      if (!gone) killProcessTree(child);
    }
    activeChildren.delete(child);
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // temp cleanup is best effort
    }
  };

  const deadline = Math.min(startedAt + readyTimeoutMs, startOptions.deadline ?? Number.POSITIVE_INFINITY);
  let ready = false;
  while (now() < deadline) {
    if (exited) break;
    if (options.probe !== undefined) {
      ready = await options.probe(url);
    } else {
      ready = await defaultProbe(url, fetchImpl, Math.max(500, Math.min(2_000, deadline - now())));
    }
    if (ready) break;
    await sleep(150);
  }

  if (!ready) {
    await cleanup();
    const reason = exited ? "Anvil exited before becoming ready" : `Anvil did not become ready within ${readyTimeoutMs} ms`;
    throw new AnvilStartError(reason, stderr, { args, port: options.port });
  }

  let version: string | null = null;
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "web3_clientVersion", params: [] }),
      signal: AbortSignal.timeout(3_000)
    });
    const parsed = (await response.json()) as { result?: unknown };
    if (typeof parsed.result === "string") version = parsed.result;
  } catch {
    version = null;
  }

  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    await cleanup();
  };

  options.logs?.(`anvil ready on ${url} in ${Date.now() - startedAt} ms (pid ${child.pid ?? "unknown"})`);

  return {
    port: options.port,
    url,
    pid: child.pid ?? null,
    args: [...args],
    tempDir,
    cacheDir,
    startedAt,
    readyMs: Date.now() - startedAt,
    version,
    stderr: () => stderr,
    exited: () => exited,
    stop
  };
}

/**
 * Start Anvil forked at a transaction. Resolves only after the loopback RPC
 * answers `eth_chainId`; rejects with the captured stderr otherwise and always
 * cleans up the child and temp directory on failure.
 */
export async function startAnvilFork(options: AnvilProcessOptions, startOptions: StartAnvilOptions = {}): Promise<AnvilProcess> {
  return launchAnvil(
    {
      port: options.port,
      args: buildAnvilArgs(options),
      ...(options.anvilBin === undefined ? {} : { anvilBin: options.anvilBin }),
      ...(options.readyTimeoutMs === undefined ? {} : { readyTimeoutMs: options.readyTimeoutMs }),
      ...(options.logs === undefined ? {} : { logs: options.logs }),
      ...(options.envExtra === undefined ? {} : { envExtra: options.envExtra }),
      ...(options.spawnImpl === undefined ? {} : { spawnImpl: options.spawnImpl }),
      ...(options.probe === undefined ? {} : { probe: options.probe }),
      ...(options.now === undefined ? {} : { now: options.now })
    },
    startOptions
  );
}

export interface AnvilNodeOptions {
  readonly port: number;
  readonly chainId?: number;
  readonly hardfork?: string;
  /** Genesis block number (Anvil `--number`). Default 0. */
  readonly blockNumber?: number;
  /** Genesis block timestamp (Anvil `--timestamp`). */
  readonly timestamp?: number;
  /** Base fee per gas for blocks (Anvil `--block-base-fee-per-gas`). */
  readonly baseFeePerGas?: bigint;
  /** Block gas limit (Anvil `--gas-limit`). */
  readonly gasLimit?: bigint;
  /** Keep the deterministic dev accounts. Default false (none funded). */
  readonly devAccounts?: number;
  readonly anvilBin?: string;
  readonly readyTimeoutMs?: number;
  readonly logs?: (message: string) => void;
  readonly envExtra?: Readonly<Record<string, string>>;
  readonly spawnImpl?: typeof spawn;
  readonly probe?: (url: string) => Promise<boolean>;
  readonly now?: () => number;
}

/**
 * Build argv for a NON-FORKED Anvil node. There is deliberately no `--fork-url`
 * (and no fork-only flags such as `--retries`/`--compute-units-per-second`,
 * which Anvil 1.7.1 rejects without a fork URL).
 */
export function buildNonForkedAnvilArgs(options: AnvilNodeOptions): string[] {
  const args = [
    "--host",
    ANVIL_LOOPBACK_HOST,
    "--port",
    String(options.port),
    "--chain-id",
    String(options.chainId ?? DEFAULT_CHAIN_ID),
    "--hardfork",
    options.hardfork ?? ANVIL_HARDFORK,
    "--no-mining",
    "--silent",
    "--accounts",
    String(options.devAccounts ?? 0)
  ];
  if (options.blockNumber !== undefined) {
    if (!Number.isSafeInteger(options.blockNumber) || options.blockNumber < 0) {
      throw new ReplayError("INVALID_INPUT", "blockNumber must be a non-negative safe integer");
    }
    args.push("--number", String(options.blockNumber));
  }
  if (options.timestamp !== undefined) {
    if (!Number.isSafeInteger(options.timestamp) || options.timestamp < 0) {
      throw new ReplayError("INVALID_INPUT", "timestamp must be a non-negative safe integer");
    }
    args.push("--timestamp", String(options.timestamp));
  }
  if (options.baseFeePerGas !== undefined) {
    args.push("--block-base-fee-per-gas", options.baseFeePerGas.toString());
  }
  if (options.gasLimit !== undefined) {
    args.push("--gas-limit", options.gasLimit.toString());
  }
  return args;
}

/** Start a non-forked Anvil node (offline replay). Never passes a fork URL. */
export async function startAnvilNode(options: AnvilNodeOptions, startOptions: StartAnvilOptions = {}): Promise<AnvilProcess> {
  return launchAnvil(
    {
      port: options.port,
      args: buildNonForkedAnvilArgs(options),
      ...(options.anvilBin === undefined ? {} : { anvilBin: options.anvilBin }),
      ...(options.readyTimeoutMs === undefined ? {} : { readyTimeoutMs: options.readyTimeoutMs }),
      ...(options.logs === undefined ? {} : { logs: options.logs }),
      ...(options.envExtra === undefined ? {} : { envExtra: options.envExtra }),
      ...(options.spawnImpl === undefined ? {} : { spawnImpl: options.spawnImpl }),
      ...(options.probe === undefined ? {} : { probe: options.probe }),
      ...(options.now === undefined ? {} : { now: options.now })
    },
    startOptions
  );
}

export interface AnvilVersionInfo {
  readonly version: string | null;
  readonly raw: string;
}

/** Read `anvil --version` without starting a node. */
export function readAnvilVersion(anvilBin: string = resolveAnvilBinary()): AnvilVersionInfo {
  try {
    const result = spawnSync(anvilBin, ["--version"], { encoding: "utf8", timeout: 5_000, windowsHide: true, shell: false });
    const raw = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
    const match = /Version:\s*([0-9A-Za-z.\-+]+)/.exec(raw);
    return { version: match?.[1] ?? null, raw: raw.slice(0, 300) };
  } catch {
    return { version: null, raw: "" };
  }
}
