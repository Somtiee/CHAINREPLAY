/** CHAINREPLAY shell: sidebar/drawer navigation, topbar, ME status, theme toggle. */

import { useEffect, useState, type ReactNode } from "react";
import { api, type NetworkHealthResponse } from "./api.js";
import { useAsync, useTheme } from "./hooks.js";
import { navigate, Link } from "./router.js";
import { Icon } from "./ui.js";

export function Logo({ size = 30 }: { size?: number }): ReactNode {
  // Original CHAINREPLAY mark: stacked blocks linked in a replay loop.
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect x="1" y="1" width="30" height="30" rx="8" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1.4" />
      <path d="M9 11.5 16 8l7 3.5v0L16 15l-7-3.5Z" fill="var(--accent)" opacity="0.95" />
      <path d="M9 16.2 16 12.7l7 3.5v0L16 19.7l-7-3.5Z" fill="var(--accent)" opacity="0.55" />
      <path d="M9 20.9 16 17.4l7 3.5v0L16 24.4l-7-3.5Z" fill="var(--success)" opacity="0.9" />
    </svg>
  );
}

export function Brand(): ReactNode {
  return (
    <Link to="/" className="brand" aria-label="CHAINREPLAY home">
      <Logo />
      <span className="brand-word">
        <strong>CHAINREPLAY</strong>
        <span>ME testnet · chain 400</span>
      </span>
    </Link>
  );
}

const NAV: { section: string; items: { to: string; label: string; icon: string; match: (path: string) => boolean }[] }[] = [
  {
    section: "Workspace",
    items: [
      { to: "/app", label: "Console", icon: "home", match: (p) => p === "/app" },
      { to: "/inspect", label: "Inspect", icon: "search", match: (p) => p === "/inspect" || p.startsWith("/inspect/") },
      { to: "/replay", label: "Replay Studio", icon: "replay", match: (p) => p === "/replay" || p.startsWith("/replay/") },
      { to: "/capsules", label: "ReplayCapsules", icon: "box", match: (p) => p === "/capsules" },
      { to: "/guard", label: "ReleaseGuard", icon: "shield", match: (p) => p === "/guard" },
      { to: "/network", label: "Network", icon: "pulse", match: (p) => p === "/network" }
    ]
  }
];

export function useNetworkHealth(): ReturnType<typeof useAsync<NetworkHealthResponse>> {
  return useAsync(() => api.networkHealth(), []);
}

export function NavList({ path, onNavigate }: { path: string; onNavigate?: () => void }): ReactNode {
  return (
    <>
      {NAV.map((group) => (
        <div key={group.section}>
          <div className="nav-section">{group.section}</div>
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

export function MeStatus({ compact = false }: { compact?: boolean }): ReactNode {
  const health = useNetworkHealth();
  let dot = "wait";
  let text = "Checking ME network…";
  if (!health.loading) {
    const checks = health.data?.checks;
    if (health.error !== null || checks === undefined) {
      dot = "bad";
      text = "ME network unreachable";
    } else if (checks.chainId === 400 && checks.hub !== null && checks.hub !== undefined) {
      dot = "ok";
      text = `ME testnet · block ${checks.hub.latestBlockHeight}`;
    } else if (checks.chainId === 400) {
      dot = "wait";
      text = "ME EVM up · Hub unavailable";
    } else {
      dot = "bad";
      text = "ME network unavailable";
    }
  }
  return (
    <Link to="/network" className="me-status" title="Open Network status" aria-label={`MetaEarth network status: ${text}`}>
      <span className={`dot ${dot}`} aria-hidden="true" />
      <span>{compact ? text.replace("ME testnet · ", "") : text}</span>
    </Link>
  );
}

export function ThemeToggle(): ReactNode {
  const { theme, toggle } = useTheme();
  return (
    <button type="button" className="btn btn-ghost btn-icon" onClick={toggle} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`} title={`Theme: ${theme}`}>
      <Icon name={theme === "dark" ? "sun" : "moon"} />
    </button>
  );
}

export function AppShell({ path, title, children }: { path: string; title: string; children: ReactNode }): ReactNode {
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);
  // Close the drawer whenever the route changes.
  useEffect(() => {
    setDrawerOpen(false);
  }, [path]);

  return (
    <div className="app-shell">
      <a href="#main" className="skip-link">
        Skip to main content
      </a>
      <aside className="sidebar" aria-label="Primary navigation">
        <Brand />
        <NavList path={path} />
        <div className="sidebar-foot">
          <MeStatus />
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="small muted">Read-only · no signing</span>
            <ThemeToggle />
          </div>
        </div>
      </aside>

      <div className={`drawer-backdrop${drawerOpen ? " show" : ""}`} onClick={() => setDrawerOpen(false)} aria-hidden="true" />
      <nav className={`drawer${drawerOpen ? " show" : ""}`} aria-label="Mobile navigation" aria-hidden={!drawerOpen}>
        <Brand />
        <NavList path={path} onNavigate={() => setDrawerOpen(false)} />
        <div className="sidebar-foot">
          <MeStatus />
          <ThemeToggle />
        </div>
      </nav>

      <div className="main-col">
        <header className="topbar">
          <button type="button" className="btn btn-ghost btn-icon menu-btn" onClick={() => setDrawerOpen(true)} aria-label="Open navigation menu" aria-expanded={drawerOpen}>
            <Icon name="menu" />
          </button>
          <span className="topbar-title">{title}</span>
          <span className="topbar-spacer" />
          <Link to="/inspect" className="btn btn-sm btn-primary" aria-label="Inspect a transaction">
            <Icon name="search" size={14} />
            <span>Inspect tx</span>
          </Link>
        </header>
        <main id="main" className="page" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}

/** Landing page shell: minimal top navigation and footer. */
export function LandingChrome({ children }: { children: ReactNode }): ReactNode {
  return (
    <div>
      <a href="#main" className="skip-link">
        Skip to main content
      </a>
      <header className="landing-nav">
        <Brand />
        <div className="row">
          <ThemeToggle />
          <Link to="/app" className="btn btn-primary btn-sm">
            Open console
            <Icon name="arrow-right" size={14} />
          </Link>
        </div>
      </header>
      <main id="main">{children}</main>
      <footer className="landing-footer">
        <span>CHAINREPLAY · HARBOR 2026 · MetaEarth testnet chain 400</span>
        <span>Read-only inspection and local replay. Signing happens only in your own wallet.</span>
      </footer>
    </div>
  );
}

export function go(path: string): void {
  navigate(path);
}
