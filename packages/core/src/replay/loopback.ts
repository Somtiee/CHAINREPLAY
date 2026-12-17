/**
 * Loopback guard for local Anvil JSON-RPC (THREAT_MODEL T10/T11).
 *
 * Every state-changing request from the replay engine targets Anvil on
 * 127.0.0.1 only. The check is the same pattern the Phase 01 probe used:
 * `^http://127.0.0.1:\d+$`. Nothing else can pass, and a transaction is never
 * sent to a remote ME endpoint from here.
 */

import { ReplayError } from "./errors.js";

export const LOOPBACK_URL_PATTERN = /^http:\/\/127\.0\.0\.1:\d+$/;

export function isLoopbackRpcUrl(url: string): boolean {
  return LOOPBACK_URL_PATTERN.test(url);
}

export function assertLoopbackRpcUrl(url: string): string {
  if (!isLoopbackRpcUrl(url)) {
    throw new ReplayError("LOOPBACK_ONLY", `Local replay RPC must be http://127.0.0.1:<port>, refused: ${url.slice(0, 120)}`);
  }
  return url;
}

/** First line of defence: the spawn host is hard-coded to loopback. */
export const ANVIL_LOOPBACK_HOST = "127.0.0.1" as const;
