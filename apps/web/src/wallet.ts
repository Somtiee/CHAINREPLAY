/**
 * Wallet anchor flow through the user's own EIP-1193 wallet (e.g. Rabby).
 * The server never signs or broadcasts: this builds the transaction from the
 * API's prepared calldata and asks the wallet to send it only after the user
 * has seen the exact destination, calldata and value.
 */

import { useCallback, useEffect, useState } from "react";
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

export function useWallet(): WalletState & {
  connect: () => Promise<void>;
  disconnectLocal: () => void;
  sendAnchor: (prepared: AnchorPrepared, ensureChainConfig: AnchorPrepared["chainConfig"]) => Promise<string>;
  switchChain: (chainConfig: AnchorPrepared["chainConfig"]) => Promise<void>;
} {
  const [state, setState] = useState<WalletState>({ available: false, address: null, chainId: null, connecting: false, error: null });

  useEffect(() => {
    const provider = getProvider();
    if (provider === null) {
      setState((s) => ({ ...s, available: false }));
      return;
    }
    setState((s) => ({ ...s, available: true }));
    const onAccounts = (accounts: unknown): void => {
      const list = Array.isArray(accounts) ? (accounts as string[]) : [];
      setState((s) => ({ ...s, address: list[0] ?? null }));
    };
    const onChain = (chainId: unknown): void => {
      setState((s) => ({ ...s, chainId: typeof chainId === "string" ? chainId : null }));
    };
    provider.on?.("accountsChanged", onAccounts);
    provider.on?.("chainChanged", onChain);
    void (async () => {
      try {
        const accounts = (await provider.request({ method: "eth_accounts" })) as string[];
        const chainId = (await provider.request({ method: "eth_chainId" })) as string;
        setState((s) => ({ ...s, address: accounts[0] ?? null, chainId: typeof chainId === "string" ? chainId : null }));
      } catch {
        // wallet locked or unavailable; stay disconnected
      }
    })();
    return () => {
      provider.removeListener?.("accountsChanged", onAccounts);
      provider.removeListener?.("chainChanged", onChain);
    };
  }, []);

  const connect = useCallback(async () => {
    const provider = getProvider();
    if (provider === null) {
      setState((s) => ({ ...s, error: "No browser wallet detected. Install Rabby or a compatible EIP-1193 wallet to anchor on-chain." }));
      return;
    }
    setState((s) => ({ ...s, connecting: true, error: null }));
    try {
      const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
      const chainId = (await provider.request({ method: "eth_chainId" })) as string;
      setState((s) => ({ ...s, connecting: false, address: accounts[0] ?? null, chainId: typeof chainId === "string" ? chainId : null }));
    } catch (error) {
      setState((s) => ({ ...s, connecting: false, error: errorMessage(error) }));
    }
  }, []);

  const disconnectLocal = useCallback(() => {
    // The wallet keeps its own connection; we only clear local display state.
    setState((s) => ({ ...s, address: null, error: null }));
  }, []);

  const switchChain = useCallback(async (chainConfig: AnchorPrepared["chainConfig"]) => {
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
    setState((s) => ({ ...s, chainId }));
  }, []);

  const sendAnchor = useCallback(async (prepared: AnchorPrepared, chainConfig: AnchorPrepared["chainConfig"]): Promise<string> => {
    const provider = getProvider();
    if (provider === null) throw new Error("No browser wallet detected.");
    const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
    const from = accounts[0];
    if (from === undefined) throw new Error("Wallet returned no account.");
    const chainId = (await provider.request({ method: "eth_chainId" })) as string;
    if (chainId.toLowerCase() !== chainConfig.chainId.toLowerCase()) {
      await switchChain(chainConfig);
    }
    const txHash = (await provider.request({
      method: "eth_sendTransaction",
      params: [{ from, to: prepared.contract, value: "0x0", data: prepared.calldata }]
    })) as string;
    return txHash;
  }, [switchChain]);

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
