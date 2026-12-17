/**
 * JSON-RPC read-only allowlist (THREAT_MODEL T1/T3).
 *
 * The adapter is an inspector, never a signer or broadcaster. Only methods in
 * this set can ever leave the process. There is deliberately no passthrough.
 */

import { MeAdapterError } from "./errors.js";

export const READ_ONLY_RPC_METHODS: ReadonlySet<string> = new Set([
  "eth_chainId",
  "net_version",
  "web3_clientVersion",
  "rpc_modules",
  "eth_syncing",
  "eth_blockNumber",
  "eth_gasPrice",
  "eth_maxPriorityFeePerGas",
  "eth_feeHistory",
  "eth_getBlockByNumber",
  "eth_getBlockByHash",
  "eth_getTransactionByHash",
  "eth_getTransactionReceipt",
  "eth_getTransactionCount",
  "eth_getBalance",
  "eth_getCode",
  "eth_getStorageAt",
  "eth_getProof",
  "eth_call",
  "eth_estimateGas",
  "eth_getLogs"
]);

export const FORBIDDEN_RPC_EXAMPLES: readonly string[] = [
  "eth_sendRawTransaction",
  "eth_sendTransaction",
  "eth_sign",
  "eth_signTransaction",
  "personal_sign",
  "personal_unlockAccount",
  "wallet_addEthereumChain",
  "wallet_sendCalls"
];

export function assertReadOnlyMethod(method: string): void {
  if (typeof method !== "string" || method.length === 0 || method.length > 64) {
    throw new MeAdapterError("INVALID_INPUT", "JSON-RPC method must be a non-empty string");
  }
  if (!READ_ONLY_RPC_METHODS.has(method)) {
    throw new MeAdapterError("FORBIDDEN_METHOD", `JSON-RPC method ${method} is not on the read-only allowlist`, {
      details: { method, allowed: [...READ_ONLY_RPC_METHODS] }
    });
  }
}

export function isReadOnlyMethod(method: string): boolean {
  return READ_ONLY_RPC_METHODS.has(method);
}
