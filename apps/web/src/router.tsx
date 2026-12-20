/** Tiny history-based router (no external dependency). */

import { useEffect, useState } from "react";

export interface Route {
  readonly path: string;
  readonly params: URLSearchParams;
}

function currentRoute(): Route {
  return { path: window.location.pathname, params: new URLSearchParams(window.location.search) };
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => currentRoute());
  useEffect(() => {
    const onPop = (): void => setRoute(currentRoute());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return route;
}

export function navigate(to: string): void {
  const target = new URL(to, window.location.origin);
  const next = `${target.pathname}${target.search}`;
  if (next === `${window.location.pathname}${window.location.search}`) return;
  window.history.pushState({}, "", next);
  window.dispatchEvent(new PopStateEvent("popstate"));
  if (target.hash === "") window.scrollTo({ top: 0 });
  else document.getElementById(target.hash.slice(1))?.scrollIntoView();
}

export function parseRoute(path: string): { name: "landing" | "dashboard" | "inspect" | "replay" | "capsules" | "guard" | "network" | "developers" | "not-found"; param?: string } {
  if (path === "/" || path === "") return { name: "landing" };
  if (path === "/app" || path === "/app/") return { name: "dashboard" };
  if (path === "/inspect") return { name: "inspect" };
  const inspectMatch = /^\/inspect\/(0x[0-9a-fA-F]{64})$/.exec(path);
  if (inspectMatch?.[1] !== undefined) return { name: "inspect", param: inspectMatch[1] };
  if (path === "/replay") return { name: "replay" };
  const replayMatch = /^\/replay\/(0x[0-9a-fA-F]{64})$/.exec(path);
  if (replayMatch?.[1] !== undefined) return { name: "replay", param: replayMatch[1] };
  if (path === "/capsules") return { name: "capsules" };
  if (path === "/guard") return { name: "guard" };
  if (path === "/network") return { name: "network" };
  if (path === "/developers") return { name: "developers" };
  return { name: "not-found" };
}

export function Link({ to, children, className, onClick, ...rest }: { to: string; children: React.ReactNode; className?: string; onClick?: () => void } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "onClick">): React.ReactNode {
  return (
    <a
      href={to}
      className={className}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        navigate(to);
        onClick?.();
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
