/**
 * Wallet anchor flow through the user's own EIP-1193 wallet (e.g. Rabby).
 * The server never signs or broadcasts: this builds the transaction from the
 * API's prepared calldata and asks the wallet to send it only after the user
 * has seen the exact destination, calldata and value.
 */

import { useCallback, useState, useSyncExternalStore } from "react";
import type { AnchorPrepared, AnchorStateResponse } from "./api.js";
import { api } from "./api.js";
import { getProvider, type Eip1193Provider } from "./hooks.js";

export interface WalletState {
  readonly available: boolean;
  readonly address: string | null;
  readonly chainId: string | null;
  readonly connecting: boolean;
  readonly error: string | null;
}

interface ProviderError {
  code?: number;
  message?: string;
}

function errorMessage(error: unknown): string {
  const err = error as ProviderError;
  if (err?.code === 4001) return "Request rejected in the wallet.";
  if (err?.code === -32002) return "A wallet request is already pending; open your wallet to continue.";
  if (err?.message !== undefined) return err.message.slice(0, 220);
  return "Wallet request failed.";
}

// ------------------------------------------------------------------ shared wallet store
// One store for the whole app, so the top-bar wallet button and the anchor / attest dialogs always agree.
// Nothing here prompts the wallet on page load: the initial read uses eth_accounts (no popup); only an explicit
// click on "Connect wallet" calls eth_requestAccounts.

const FORGET_KEY = "chainreplay.wallet.forget";
let snapshot: WalletState = { available: false, address: null, chainId: null, connecting: false, error: null };
const subscribers = new Set<() => void>();
let started = false;

function forgotten(): boolean {
  try {
    return window.localStorage.getItem(FORGET_KEY) === "1";
  } catch {
    return false;
  }
}

function setForgotten(value: boolean): void {
  try {
    if (value) window.localStorage.setItem(FORGET_KEY, "1");
    else window.localStorage.removeItem(FORGET_KEY);
  } catch {
    // storage unavailable: the choice lasts for this page only
  }
}

function update(patch: Partial<WalletState>): void {
  snapshot = { ...snapshot, ...patch };
  for (const fn of subscribers) fn();
}

function start(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const provider = getProvider();
  if (provider === null) {
    update({ available: false });
    return;
  }
  update({ available: true });
  provider.on?.("accountsChanged", (accounts: unknown) => {
    const list = Array.isArray(accounts) ? (accounts as string[]) : [];
    update({ address: forgotten() ? null : (list[0] ?? null) });
  });
  provider.on?.("chainChanged", (chainId: unknown) => {
    update({ chainId: typeof chainId === "string" ? chainId : null });
  });
  void (async () => {
    try {
      const accounts = (await provider.request({ method: "eth_accounts" })) as string[];
      const chainId = (await provider.request({ method: "eth_chainId" })) as string;
      update({ address: forgotten() ? null : (accounts[0] ?? null), chainId: typeof chainId === "string" ? chainId : null });
    } catch {
      // wallet locked or unavailable; stay disconnected
    }
  })();
}

function subscribe(fn: () => void): () => void {
  start();
  subscribers.add(fn);
  return () => {
    subscribers.delete(fn);
  };
}

async function connect(): Promise<void> {
  const provider = getProvider();
  if (provider === null) {
    update({ error: "No browser wallet detected. Install Rabby or another EIP-1193 browser wallet to publish records on ME." });
    return;
  }
  update({ connecting: true, error: null });
  try {
    const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
    const chainId = (await provider.request({ method: "eth_chainId" })) as string;
    setForgotten(false);
    update({ connecting: false, address: accounts[0] ?? null, chainId: typeof chainId === "string" ? chainId : null });
  } catch (error) {
    update({ connecting: false, error: errorMessage(error) });
  }
}

function disconnectLocal(): void {
  // EIP-1193 has no disconnect: the wallet keeps its permission until revoked there. This app stops using the account.
  setForgotten(true);
  update({ address: null, error: null });
}

async function switchChain(chainConfig: AnchorPrepared["chainConfig"]): Promise<void> {
  const provider: Eip1193Provider | null = getProvider();
  if (provider === null) throw new Error("No browser wallet detected.");
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chainConfig.chainId }] });
  } catch (error) {
    const err = error as ProviderError;
    if (err?.code === 4902 || err?.code === -32603) {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: chainConfig.chainId,
            chainName: chainConfig.chainName,
            nativeCurrency: chainConfig.nativeCurrency,
            rpcUrls: chainConfig.rpcUrls,
            blockExplorerUrls: chainConfig.blockExplorerUrls
          }
        ]
      });
    } else {
      throw error;
    }
  }
  const chainId = (await provider.request({ method: "eth_chainId" })) as string;
  if (chainId.toLowerCase() !== chainConfig.chainId.toLowerCase()) {
    throw new Error(`Wallet is on chain ${chainId}; switch to MetaEarth Testnet (${chainConfig.chainId}) to continue.`);
  }
  update({ chainId });
}

async function sendAnchor(prepared: AnchorPrepared, chainConfig: AnchorPrepared["chainConfig"]): Promise<string> {
  const provider = getProvider();
  if (provider === null) throw new Error("No browser wallet detected.");
  const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
  const from = accounts[0];
  if (from === undefined) throw new Error("Wallet returned no account.");
  setForgotten(false);
  update({ address: from });
  const chainId = (await provider.request({ method: "eth_chainId" })) as string;
  if (chainId.toLowerCase() !== chainConfig.chainId.toLowerCase()) {
    await switchChain(chainConfig);
  }
  return (await provider.request({
    method: "eth_sendTransaction",
    params: [{ from, to: prepared.contract, value: "0x0", data: prepared.calldata }]
  })) as string;
}

/** Native balance of the connected account, read through the user's own wallet provider (one call, on demand). */
export async function readWalletBalance(address: string): Promise<string | null> {
  const provider = getProvider();
  if (provider === null) return null;
  try {
    const hex = (await provider.request({ method: "eth_getBalance", params: [address, "latest"] })) as string;
    return typeof hex === "string" ? BigInt(hex).toString() : null;
  } catch {
    return null;
  }
}

export function useWallet(): WalletState & {
  connect: () => Promise<void>;
  disconnectLocal: () => void;
  sendAnchor: (prepared: AnchorPrepared, ensureChainConfig: AnchorPrepared["chainConfig"]) => Promise<string>;
  switchChain: (chainConfig: AnchorPrepared["chainConfig"]) => Promise<void>;
} {
  const state = useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
  return { ...state, connect, disconnectLocal, sendAnchor, switchChain };
}

/** Read the on-chain anchored/attested state through the API (read-only RPC). */
export function useAnchorState(): {
  state: AnchorStateResponse | null;
  loading: boolean;
  error: string | null;
  check: (kind: "capsule" | "attestation", bytes32: string) => Promise<void>;
} {
  const [state, setState] = useState<AnchorStateResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = useCallback(async (kind: "capsule" | "attestation", bytes32: string) => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.anchorState(kind, bytes32);
      setState(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read on-chain state.");
    } finally {
      setLoading(false);
    }
  }, []);
  return { state, loading, error, check };
}
