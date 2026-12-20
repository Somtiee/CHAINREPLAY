/** App root: router switch, error boundary. */

import { Component, useEffect, type ErrorInfo, type ReactNode } from "react";
import { parseRoute, useRoute } from "./router.js";
import { LandingPage } from "./pages/Landing.js";
import { DashboardPage } from "./pages/Dashboard.js";
import { InspectPage } from "./pages/Inspect.js";
import { ReplayPage } from "./pages/Replay.js";
import { CapsulesPage } from "./pages/Capsules.js";
import { GuardPage } from "./pages/Guard.js";
import { NetworkPage } from "./pages/Network.js";
import { DevelopersPage } from "./pages/Developers.js";
import { AppShell } from "./shell.js";
import { EmptyState } from "./ui.js";

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // Log the component stack only (no user data or secrets).
    console.error("UI error:", error.message, info.componentStack);
  }

  override render(): ReactNode {
    if (this.state.error !== null) {
      return (
        <div style={{ padding: 24, maxWidth: 720, margin: "0 auto" }}>
          <div className="section-error" role="alert">
            <h2>Something went wrong in the interface</h2>
            <p className="text-2">{this.state.error.message}</p>
            <div>
              <button type="button" className="btn btn-primary" onClick={() => { window.location.href = "/app"; }}>
                Reload the console
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function Routed(): ReactNode {
  const route = useRoute();
  useEffect(() => {
    const parsed = parseRoute(route.path);
    const titles: Record<string, string> = {
      landing: "CHAINREPLAY — Inspect. Replay. Resolve. Ship with confidence.",
      dashboard: "Console — CHAINREPLAY",
      inspect: "Inspect — CHAINREPLAY",
      replay: "Replay Studio — CHAINREPLAY",
      capsules: "ReplayCapsules — CHAINREPLAY",
      guard: "ReleaseGuard — CHAINREPLAY",
      network: "ME Network — CHAINREPLAY",
      developers: "CLI & API — CHAINREPLAY",
      "not-found": "Not found — CHAINREPLAY"
    };
    document.title = titles[parsed.name] ?? "CHAINREPLAY";
  }, [route.path]);

  const parsed = parseRoute(route.path);
  switch (parsed.name) {
    case "landing":
      return <LandingPage />;
    case "dashboard":
      return <DashboardPage />;
    case "inspect":
      return <InspectPage {...(parsed.param === undefined ? {} : { param: parsed.param })} recordedParam={route.params.get("recorded") === "1"} />;
    case "replay":
      return <ReplayPage {...(parsed.param === undefined ? {} : { param: parsed.param })} />;
    case "capsules":
      return <CapsulesPage {...(route.params.get("tx") === null ? {} : { initialTx: route.params.get("tx") as string })} />;
    case "guard":
      return <GuardPage />;
    case "network":
      return <NetworkPage />;
    case "developers":
      return <DevelopersPage />;
    default:
      return (
        <AppShell path="/not-found" title="Not found">
          <EmptyState title="Page not found" icon="alert">
            <span>That route does not exist.</span>
            <span className="row mt-12" style={{ justifyContent: "center" }}>
              <a href="/app" className="btn btn-primary">
                Return to the console
              </a>
            </span>
          </EmptyState>
        </AppShell>
      );
  }
}

export function App(): ReactNode {
  return (
    <ErrorBoundary>
      <Routed />
    </ErrorBoundary>
  );
}
