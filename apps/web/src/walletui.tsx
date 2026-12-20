/**
 * Top-bar wallet control. Optional: every debugging feature works without a wallet. A wallet (EIP-1193, e.g. Rabby)
 * is only used to publish a record on ME testnet: anchor a capsule or attest a ReleaseGuard PASS. CHAINREPLAY never
 * signs; each transaction opens in the wallet for the owner's approval.
 */

import { useEffect, useState, type ReactNode } from "react";
import { api } from "./api.js";
import { CHAIN } from "./facts.js";
import { Link } from "./router.js";
import { Badge, Dialog, Hash, Icon, shortHash, weiToMec } from "./ui.js";
import { readWalletBalance, useWallet } from "./wallet.js";

function onMe(chainId: string | null): boolean {
  return chainId !== null && chainId.toLowerCase() === CHAIN.evmChainIdHex;
}

function WalletPanel({ open, onClose }: { open: boolean; onClose: () => void }): ReactNode {
  const wallet = useWallet();
  const [balance, setBalance] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const right = onMe(wallet.chainId);

  useEffect(() => {
    if (!open || wallet.address === null || !right) {
      setBalance(null);
      return;
    }
    let cancelled = false;
    void readWalletBalance(wallet.address).then((value) => {
      if (!cancelled) setBalance(value);
    });
    return () => {
      cancelled = true;
    };
  }, [open, wallet.address, right]);

  const switchToMe = async (): Promise<void> => {
    setSwitching(true);
    setSwitchError(null);
    try {
      const meta = await api.meta();
      await wallet.switchChain(meta.walletChainConfig);
    } catch (error) {
      setSwitchError(error instanceof Error ? error.message : "Could not switch network.");
    } finally {
      setSwitching(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Wallet">
      <div className="wallet-panel">
        {!wallet.available ? (
          <div className="stack-sm">
            <div className="notice small">
              <strong>No browser wallet detected.</strong> Install Rabby or another EIP-1193 browser wallet, add {CHAIN.name} (chain {CHAIN.evmChainId}), then reload this
              page.
            </div>
            <p className="small text-2">You do not need a wallet to inspect, replay, verify capsules or run ReleaseGuard. It is only for publishing a record on ME.</p>
          </div>
        ) : wallet.address === null ? (
          <div className="stack-sm">
            <p className="small text-2">Connect to publish records on ME from your own account. Connecting shares your address with this local app; it does not sign anything.</p>
            <button type="button" className="btn btn-primary" onClick={() => void wallet.connect()} disabled={wallet.connecting}>
              <Icon name="wallet" size={15} /> {wallet.connecting ? "Waiting for wallet…" : "Connect wallet"}
            </button>
          </div>
        ) : (
          <dl className="kv compact">
            <div>
              <dt>Account</dt>
              <dd>
                <Hash value={wallet.address} prefix={10} suffix={6} label="wallet address" explorer="address" />
              </dd>
            </div>
            <div>
              <dt>Network</dt>
              <dd>
                {right ? (
                  <Badge tone="success">ME testnet · chain {CHAIN.evmChainId}</Badge>
                ) : (
                  <>
                    <Badge tone="warning">chain {wallet.chainId === null ? "unknown" : parseInt(wallet.chainId, 16)}</Badge>
                    <button type="button" className="btn btn-sm" onClick={() => void switchToMe()} disabled={switching}>
                      {switching ? "Switching…" : "Switch to ME testnet"}
                    </button>
                  </>
                )}
              </dd>
            </div>
            {right && (
              <div>
                <dt>Balance</dt>
                <dd className="num">{balance === null ? "—" : weiToMec(balance)}</dd>
              </div>
            )}
          </dl>
        )}

        {(wallet.error !== null || switchError !== null) && (
          <div className="errorbox small" role="alert">
            {switchError ?? wallet.error}
          </div>
        )}

        <div className="stack-sm">
          <span className="label-mono">Used for</span>
          <ul className="feature-list small" style={{ margin: 0 }}>
            <li>
              <Icon name="anchor" size={14} />
              <span>
                Anchoring a capsule's content hash in CapsuleRegistry. Open a capsule in{" "}
                <Link to="/capsules" onClick={onClose}>
                  ReplayCapsules
                </Link>
                .
              </span>
            </li>
            <li>
              <Icon name="shield" size={14} />
              <span>
                Attesting a ReleaseGuard PASS in ReleaseAttestor. Run a check in{" "}
                <Link to="/guard" onClick={onClose}>
                  ReleaseGuard
                </Link>
                .
              </span>
            </li>
          </ul>
          <p className="xsmall muted">Only hashes go on-chain. Every transaction opens in your wallet for approval; CHAINREPLAY never signs or sends on its own.</p>
        </div>

        {wallet.address !== null && (
          <div className="row-between">
            <span className="xsmall muted">The wallet keeps its own permission; revoke it in the wallet if you want.</span>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                wallet.disconnectLocal();
                onClose();
              }}
            >
              Disconnect from this app
            </button>
          </div>
        )}
      </div>
    </Dialog>
  );
}

export function WalletButton(): ReactNode {
  const wallet = useWallet();
  const [open, setOpen] = useState(false);
  const connected = wallet.address !== null;
  const right = onMe(wallet.chainId);

  // A rejected or failed connect opens the panel, so the reason is visible next to the button that caused it.
  useEffect(() => {
    if (wallet.error !== null && wallet.address === null) setOpen(true);
  }, [wallet.error, wallet.address]);

  const click = (): void => {
    if (wallet.available && !connected) {
      void wallet.connect();
      return;
    }
    setOpen(true);
  };

  return (
    <>
      <button
        type="button"
        className={`btn btn-sm wallet-btn${connected ? " connected" : ""}`}
        onClick={click}
        disabled={wallet.connecting}
        aria-haspopup={connected || !wallet.available ? "dialog" : undefined}
        aria-label={
          connected ? `Wallet ${wallet.address ?? ""} on ${right ? "ME testnet" : "another network"}. Open wallet details` : wallet.available ? "Connect wallet" : "Wallet: none detected. Open details"
        }
      >
        {connected ? (
          <>
            <span className={`dot ${right ? "ok" : "wait"}`} aria-hidden="true" />
            <span className="mono wallet-addr">{shortHash(wallet.address ?? "", 6, 4)}</span>
            {!right && <span className="wallet-label">Wrong network</span>}
          </>
        ) : (
          <>
            <Icon name="wallet" size={14} />
            <span className="wallet-label">{wallet.connecting ? "Connecting…" : "Connect wallet"}</span>
          </>
        )}
      </button>
      {open && <WalletPanel open={open} onClose={() => setOpen(false)} />}
    </>
  );
}
