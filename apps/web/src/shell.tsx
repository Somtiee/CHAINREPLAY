/** CHAINREPLAY app shell: sidebar / mobile drawer navigation, topbar with quick lookup, ME status, theme toggle. */

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, normalizeHashInput, type NetworkHealthResponse } from "./api.js";
import { useAsync, useTheme } from "./hooks.js";
import { navigate, Link } from "./router.js";
import { fmtInt, Icon } from "./ui.js";
import { WalletButton } from "./walletui.js";

export function Logo({ size = 28 }: { size?: number }): ReactNode {
  // Original CHAINREPLAY mark: three stacked blocks closed by a replay arc.
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect x="0.75" y="0.75" width="30.5" height="30.5" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" strokeWidth="1.5" />
      <path d="M9 11.2 16 7.7l7 3.5-7 3.5z" fill="var(--accent)" />
      <path d="M9 15.9 16 12.4l7 3.5-7 3.5z" fill="var(--accent)" opacity="0.55" />
      <path d="M9 20.6 16 17.1l7 3.5-7 3.5z" fill="var(--success)" />
    </svg>
  );
}

export function Brand({ sub = "ME testnet · chain 400" }: { sub?: string }): ReactNode {
  return (
    <Link to="/" className="brand" aria-label="CHAINREPLAY home">
      <Logo />
      <span className="brand-word">
        <strong>CHAINREPLAY</strong>
        <span>{sub}</span>
      </span>
    </Link>
  );
}

interface NavItem {
  to: string;
  label: string;
  icon: string;
  match: (path: string) => boolean;
}

const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: "Debug",
    items: [
      { to: "/app", label: "Console", icon: "home", match: (p) => p === "/app" },
      { to: "/inspect", label: "Inspect", icon: "search", match: (p) => p === "/inspect" || p.startsWith("/inspect/") },
      { to: "/replay", label: "Replay Studio", icon: "replay", match: (p) => p === "/replay" || p.startsWith("/replay/") }
    ]
  },
  {
    section: "Evidence",
    items: [
      { to: "/capsules", label: "ReplayCapsules", icon: "box", match: (p) => p === "/capsules" },
      { to: "/guard", label: "ReleaseGuard", icon: "shield", match: (p) => p === "/guard" }
    ]
  },
  {
    section: "Reference",
    items: [
      { to: "/network", label: "ME Network", icon: "globe", match: (p) => p === "/network" },
      { to: "/developers", label: "CLI & API", icon: "terminal", match: (p) => p === "/developers" }
    ]
  }
];

/** Shared one-shot health probe: every MeStatus on a page reuses the same request. */
let healthPromise: Promise<NetworkHealthResponse> | null = null;
let healthAt = 0;
function loadHealth(): Promise<NetworkHealthResponse> {
  if (healthPromise === null || Date.now() - healthAt > 60_000) {
    healthAt = Date.now();
    healthPromise = api.networkHealth();
    healthPromise.catch(() => {
      healthPromise = null;
    });
  }
  return healthPromise;
}

export function useNetworkHealth(): ReturnType<typeof useAsync<NetworkHealthResponse>> {
  return useAsync(() => loadHealth(), []);
}

export function NavList({ path, onNavigate }: { path: string; onNavigate?: () => void }): ReactNode {
  return (
    <>
      {NAV.map((group) => (
        <div key={group.section} role="group" aria-label={group.section}>
          <div className="nav-section" aria-hidden="true">
            {group.section}
          </div>
          {group.items.map((item) => (
            <Link key={item.to} to={item.to} className="nav-link" aria-current={item.match(path) ? "page" : undefined} onClick={onNavigate ?? (() => undefined)}>
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </Link>
          ))}
        </div>
      ))}
    </>
  );
}

export function MeStatus(): ReactNode {
  const health = useNetworkHealth();
  let dot = "wait";
  let text = "Checking ME testnet…";
  if (!health.loading) {
    const checks = health.data?.checks;
    if (health.error !== null || checks === undefined) {
      dot = "bad";
      text = "ME testnet unreachable";
    } else if (checks.chainId === 400 && checks.hub !== null && checks.hub !== undefined) {
      dot = "ok";
      text = `Chain 400 · block ${fmtInt(checks.hub.latestBlockHeight)}`;
    } else if (checks.chainId === 400) {
      dot = "wait";
      text = "Chain 400 · Hub unavailable";
    } else {
      dot = "bad";
      text = "ME testnet unavailable";
    }
  }
  return (
    <Link to="/network" className="me-status" aria-label={`MetaEarth network status: ${text}. Open network page.`}>
      <span className={`dot ${dot}`} aria-hidden="true" />
      <span>{text}</span>
    </Link>
  );
}

export function ThemeToggle(): ReactNode {
  const { theme, toggle } = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button type="button" className="btn btn-ghost btn-icon" onClick={toggle} aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`}>
      <Icon name={theme === "dark" ? "sun" : "moon"} />
    </button>
  );
}

function QuickLookup(): ReactNode {
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const hash = normalizeHashInput(value);
    if (hash === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setValue("");
    navigate(`/inspect/${hash}`);
  };
  return (
    <form className="topbar-search" role="search" onSubmit={submit}>
      <Icon name="search" size={14} />
      <label htmlFor="quick-lookup" className="sr-only">
        Inspect a transaction by hash
      </label>
      <input
        id="quick-lookup"
        placeholder="Inspect tx hash (0x…)"
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          setInvalid(false);
        }}
        aria-invalid={invalid}
        spellCheck={false}
        autoComplete="off"
      />
      {invalid && (
        <span className="xsmall tone-danger" role="alert">
          64 hex chars
        </span>
      )}
    </form>
  );
}

export function AppShell({ path, title, section, children }: { path: string; title: string; section?: string; children: ReactNode }): ReactNode {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setDrawerOpen(false);
        menuButton.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    drawerRef.current?.querySelector<HTMLElement>("a, button")?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [path]);

  const group = section ?? NAV.find((g) => g.items.some((i) => i.match(path)))?.section ?? "Console";

  return (
    <div className="app-shell">
      <a href="#main" className="skip-link">
        Skip to main content
      </a>
      <aside className="sidebar" aria-label="Primary">
        <Brand />
        <nav aria-label="Primary navigation">
          <NavList path={path} />
        </nav>
        <div className="sidebar-foot">
          <MeStatus />
          <div className="sidebar-meta">
            <span className="xsmall muted">Read-only · signs nothing</span>
            <ThemeToggle />
          </div>
        </div>
      </aside>

      <div className={`drawer-backdrop${drawerOpen ? " show" : ""}`} onClick={() => setDrawerOpen(false)} aria-hidden="true" />
      <nav
        ref={drawerRef}
        id="mobile-drawer"
        className={`drawer${drawerOpen ? " show" : ""}`}
        aria-label="Mobile navigation"
        inert={!drawerOpen}
      >
        <div className="drawer-head">
          <Brand />
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => {
              setDrawerOpen(false);
              menuButton.current?.focus();
            }}
            aria-label="Close navigation menu"
          >
            <Icon name="close" />
          </button>
        </div>
        <NavList path={path} onNavigate={() => setDrawerOpen(false)} />
        <div className="sidebar-foot">
          <MeStatus />
          <div className="sidebar-meta">
            <span className="xsmall muted">Read-only · signs nothing</span>
            <ThemeToggle />
          </div>
        </div>
      </nav>

      <div className="main-col">
        <header className="topbar">
          <button
            ref={menuButton}
            type="button"
            className="btn btn-ghost btn-icon menu-btn"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={drawerOpen}
            aria-controls="mobile-drawer"
          >
            <Icon name="menu" />
          </button>
          <div className="crumbs">
            <span className="nowrap">{group}</span>
            <span className="crumb-sep" aria-hidden="true">
              /
            </span>
            <strong>{title}</strong>
          </div>
          <span className="topbar-spacer" />
          <QuickLookup />
          <WalletButton />
          <Link to="/inspect" className="btn btn-sm btn-primary" aria-label="Inspect a transaction">
            <Icon name="search" size={14} />
            <span className="topbar-cta-label">Inspect tx</span>
          </Link>
        </header>
        <main id="main" className="page" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}

/** Page heading used across console pages. */
export function PageHeader({ eyebrow, title, lede, actions }: { eyebrow: string; title: string; lede?: ReactNode; actions?: ReactNode }): ReactNode {
  return (
    <div className="page-header">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        {lede !== undefined && <p className="lede">{lede}</p>}
      </div>
      {actions !== undefined && <div className="row">{actions}</div>}
    </div>
  );
}

export function go(path: string): void {
  navigate(path);
}
