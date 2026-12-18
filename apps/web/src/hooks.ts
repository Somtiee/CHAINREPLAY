/** Small shared hooks: theme, async resource, clipboard, wallet (EIP-1193). */

import { useCallback, useEffect, useRef, useState } from "react";

export type Theme = "dark" | "light";
const THEME_KEY = "chainreplay.theme";

/** Graphite dark is the documented default; a viewer's explicit choice persists per browser. */
function readTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    // ignore storage errors
  }
  return "dark";
}

// One shared store so every ThemeToggle (sidebar and mobile drawer) stays in sync.
let currentTheme: Theme | null = null;
const themeListeners = new Set<(theme: Theme) => void>();

function setGlobalTheme(theme: Theme): void {
  currentTheme = theme;
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // per-viewer preference only; ignore storage failures
  }
  for (const listener of themeListeners) listener(theme);
}

export function useTheme(): { theme: Theme; toggle: () => void } {
  const [theme, setTheme] = useState<Theme>(() => {
    if (currentTheme === null) currentTheme = readTheme();
    return currentTheme;
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const listener = (next: Theme): void => setTheme(next);
    themeListeners.add(listener);
    return () => {
      themeListeners.delete(listener);
    };
  }, [theme]);
  return { theme, toggle: () => setGlobalTheme(theme === "dark" ? "light" : "dark") };
}

export interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

/** Run an async loader when deps change; keeps the latest result only. */
export function useAsync<T>(loader: () => Promise<T>, deps: readonly unknown[]): AsyncState<T> & { reload: () => void } {
  const [state, setState] = useState<AsyncState<T>>({ data: null, loading: true, error: null });
  const [tick, setTick] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  useEffect(() => {
    let cancelled = false;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    loaderRef
      .current()
      .then((data) => {
        if (!cancelled) setState({ data, loading: false, error: null });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ data: null, loading: false, error: error instanceof Error ? error.message : "Request failed" });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((n) => n + 1) };
}

export function useClipboard(): { copied: string | null; copy: (text: string, key?: string) => Promise<void> } {
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  const copy = useCallback(async (text: string, key?: string) => {
    try {
      if (navigator.clipboard?.writeText !== undefined) await navigator.clipboard.writeText(text);
      else {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        document.body.removeChild(area);
      }
      setCopied(key ?? text);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(null), 1600);
    } catch {
      // clipboard may be unavailable; no-op
    }
  }, []);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    []
  );
  return { copied, copy };
}

// ----------------------------------------------------------- EIP-1193 wallet

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: string, handler: (...args: unknown[]) => void): void;
  removeListener?(event: string, handler: (...args: unknown[]) => void): void;
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
  }
}

export function getProvider(): Eip1193Provider | null {
  return typeof window !== "undefined" && window.ethereum !== undefined ? window.ethereum : null;
}
