/** Shared UI primitives: icons, badges, hashes, explorer links, code blocks, states, dialog, tabs, formatters. */

import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useClipboard } from "./hooks.js";

// ----------------------------------------------------------- icons (inline SVG, currentColor)

const PATHS: Record<string, ReactNode> = {
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.2-3.2" />
    </>
  ),
  replay: (
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v5h5" />
    </>
  ),
  box: (
    <>
      <path d="M21 8 12 3 3 8v8l9 5 9-5z" />
      <path d="m3 8 9 5 9-5" />
      <path d="M12 13v8" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 4.5 6v5.5c0 4.4 3.1 8 7.5 9.5 4.4-1.5 7.5-5.1 7.5-9.5V6z" />
      <path d="m9 12 2.2 2.2L15.5 10" />
    </>
  ),
  pulse: <path d="M3 12h4l2.5-6 4 12 2.5-6h5" />,
  home: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </>
  ),
  check: <path d="m5 12 4.5 4.5L19 7" />,
  "check-circle": (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12 2.5 2.5 4.5-5" />
    </>
  ),
  "x-circle": (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m9 9 6 6M15 9l-6 6" />
    </>
  ),
  alert: (
    <>
      <path d="M12 3.5 2.5 20h19z" />
      <path d="M12 10v4.5M12 17.5h.01" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  moon: <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  wallet: (
    <>
      <rect x="3" y="6" width="18" height="13" rx="2" />
      <path d="M3 10h18" />
      <circle cx="17" cy="14.5" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  "arrow-right": <path d="M5 12h14M13 6l6 6-6 6" />,
  "arrow-left": <path d="M19 12H5M11 6l-6 6 6 6" />,
  "chevron-right": <path d="m9 6 6 6-6 6" />,
  download: <path d="M12 4v11M7 11l5 5 5-5M5 20h14" />,
  upload: <path d="M12 20V9M7 13l5-5 5 5M5 4h14" />,
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  external: (
    <>
      <path d="M14 4h6v6" />
      <path d="M20 4 11 13" />
      <path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />
    </>
  ),
  terminal: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="m7 9 3 3-3 3M13 15h4" />
    </>
  ),
  layers: (
    <>
      <path d="m12 3 9 5-9 5-9-5z" />
      <path d="m3 13 9 5 9-5" />
    </>
  ),
  link: (
    <>
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    </>
  ),
  book: (
    <>
      <path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z" />
      <path d="M4 19V5M9 7h6" />
    </>
  ),
  github: <path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" />,
  cpu: (
    <>
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  fingerprint: (
    <>
      <path d="M12 11v3a8 8 0 0 1-1.5 4.7" />
      <path d="M8 11a4 4 0 0 1 8 0v1.5c0 2.5-.5 4.5-1.5 6.5" />
      <path d="M5 13v-2a7 7 0 0 1 12.4-4.4" />
      <path d="M19.5 10.5c.3 1 .5 2 .5 3" />
    </>
  ),
  gauge: (
    <>
      <path d="M4 18a9 9 0 1 1 16 0" />
      <path d="m12 14 4-5" />
    </>
  ),
  compare: (
    <>
      <path d="M7 4v16M17 4v16" />
      <path d="m4 8 3-3 3 3M14 16l3 3 3-3" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </>
  ),
  play: <path d="M7 5v14l11-7z" />,
  file: (
    <>
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
      <path d="M14 3v6h6" />
    </>
  ),
  code: <path d="m8 7-5 5 5 5M16 7l5 5-5 5" />,
  lock: (
    <>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  anchor: (
    <>
      <circle cx="12" cy="5" r="2" />
      <path d="M12 7v14M5 13a7 7 0 0 0 14 0M8 11h8" />
    </>
  )
};

export function Icon({ name, size = 16, strokeWidth = 1.8 }: { name: string; size?: number; strokeWidth?: number }): ReactNode {
  const body = PATHS[name];
  if (body === undefined) return null;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {body}
    </svg>
  );
}

// ----------------------------------------------------------- explorer (ME testnet)

/** Public ME testnet explorer. URL shapes /tx/, /address/ and /block/ are the ones recorded in docs/RUN_RECORDS.md. */
export const EXPLORER_BASE = "https://www.explorer-testnet.me";
export type ExplorerKind = "tx" | "address" | "block";

export function explorerUrl(kind: ExplorerKind, id: string | number): string {
  return `${EXPLORER_BASE}/${kind}/${String(id)}`;
}

export function ExplorerLink({ kind, id, children, className }: { kind: ExplorerKind; id: string | number; children?: ReactNode; className?: string }): ReactNode {
  return (
    <a className={className ?? "ext-link"} href={explorerUrl(kind, id)} target="_blank" rel="noopener noreferrer" aria-label={`View ${kind} ${String(id)} on the ME testnet explorer (opens in a new tab)`}>
      {children ?? "Explorer"}
      <Icon name="external" size={13} />
    </a>
  );
}

// ----------------------------------------------------------- badges

export type Tone = "neutral" | "success" | "warning" | "danger" | "accent" | "info";

export function Badge({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }): ReactNode {
  return (
    <span className={`badge${tone === "neutral" ? "" : ` badge-${tone}`}`} title={title}>
      {children}
    </span>
  );
}

const TIER_NAMES: Record<string, string> = {
  A: "Tier A · on-chain record",
  B: "Tier B · node trace",
  C: "Tier C · local reproduction",
  D: "Tier D · modified-code simulation"
};

export function TierBadge({ tier, label }: { tier: "A" | "B" | "C" | "D"; label?: string }): ReactNode {
  return (
    <span className={`badge tier tier-${tier}`} title={TIER_NAMES[tier]}>
      {label ?? `Tier ${tier}`}
    </span>
  );
}

export function RecordedBadge({ recorded }: { recorded: boolean }): ReactNode {
  return recorded ? (
    <Badge tone="warning" title="Read from recorded fixtures captured earlier from ME testnet, not from the live network">
      RECORDED
    </Badge>
  ) : (
    <Badge tone="info" title="Read from the live ME testnet through the read-only adapter">
      LIVE
    </Badge>
  );
}

export function StatusBadge({ status }: { status: string }): ReactNode {
  const s = status.toLowerCase();
  if (s === "success" || s === "pass" || s === "match" || s === "preserved" || s === "valid" || s === "fixed") {
    return <Badge tone="success">{status.toUpperCase()}</Badge>;
  }
  if (s === "warn" || s === "warning" || s === "divergent" || s === "recorded") return <Badge tone="warning">{status.toUpperCase()}</Badge>;
  if (s === "fail" || s === "reverted" || s === "regressed" || s === "bug_not_fixed" || s === "invalid" || s === "error") {
    return <Badge tone="danger">{status.toUpperCase()}</Badge>;
  }
  return <Badge>{status.toUpperCase()}</Badge>;
}

export function Pill({ tone, icon, children }: { tone: "success" | "danger" | "warning" | "accent"; icon?: string; children: ReactNode }): ReactNode {
  return (
    <span className={`pill ${tone}`}>
      {icon !== undefined && <Icon name={icon} size={14} strokeWidth={2.2} />}
      {children}
    </span>
  );
}

// ----------------------------------------------------------- hash & copy

export function CopyButton({ text, label, small }: { text: string; label?: string; small?: boolean }): ReactNode {
  const { copied, copy } = useClipboard();
  const isCopied = copied === text;
  return (
    <button
      type="button"
      className={`btn btn-ghost ${small === true ? "btn-sm btn-icon" : "btn-sm"}`}
      onClick={() => void copy(text)}
      aria-label={isCopied ? "Copied" : `Copy ${label ?? "value"}`}
      title={isCopied ? "Copied" : `Copy ${label ?? ""}`.trim()}
    >
      <Icon name={isCopied ? "check" : "copy"} size={14} />
      {small !== true && <span>{isCopied ? "Copied" : "Copy"}</span>}
      <span className="sr-only" aria-live="polite">
        {isCopied ? "Copied to clipboard" : ""}
      </span>
    </button>
  );
}

export function shortHash(value: string, prefix = 10, suffix = 6): string {
  return value.length > prefix + suffix + 3 ? `${value.slice(0, prefix)}…${value.slice(-suffix)}` : value;
}

/** Hash or address with a middle ellipsis, the full value on hover, copy, and an optional explorer link. */
export function Hash({
  value,
  prefix = 10,
  suffix = 6,
  copyable = true,
  label,
  explorer
}: {
  value: string | null | undefined;
  prefix?: number;
  suffix?: number;
  copyable?: boolean;
  label?: string;
  explorer?: ExplorerKind;
}): ReactNode {
  if (value === null || value === undefined || value === "") return <span className="muted">—</span>;
  return (
    <span className="hash">
      <code title={value}>{shortHash(value, prefix, suffix)}</code>
      {copyable && <CopyButton text={value} label={label ?? "value"} small />}
      {explorer !== undefined && (
        <a className="ext" href={explorerUrl(explorer, value)} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label ?? explorer} on the ME testnet explorer (opens in a new tab)`} title="Open in ME explorer">
          <Icon name="external" size={14} />
        </a>
      )}
    </span>
  );
}

// ----------------------------------------------------------- code block

export function CodeBlock({ title, code, wrap = false, maxHeight }: { title?: string; code: string; wrap?: boolean; maxHeight?: number }): ReactNode {
  return (
    <div className="codeblock">
      <div className="codeblock-head">
        <span>{title ?? "output"}</span>
        <CopyButton text={code} label={title ?? "code"} small />
      </div>
      <pre className={wrap ? "wrap" : ""} style={maxHeight === undefined ? undefined : { maxHeight }} tabIndex={0} aria-label={title ?? "code output"}>
        {code}
      </pre>
    </div>
  );
}

// ----------------------------------------------------------- states

export function Loading({ label = "Loading…" }: { label?: string }): ReactNode {
  return (
    <div className="loading-row" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({ title, icon, children }: { title: string; icon?: string; children?: ReactNode }): ReactNode {
  return (
    <div className="empty">
      {icon !== undefined && (
        <span className="empty-icon">
          <Icon name={icon} size={18} />
        </span>
      )}
      <strong>{title}</strong>
      {children !== undefined && <div>{children}</div>}
    </div>
  );
}

export function ErrorBox({ title = "Request failed", message, onRetry }: { title?: string; message: string; onRetry?: () => void }): ReactNode {
  return (
    <div className="errorbox" role="alert">
      <strong>{title}</strong>
      <div>{message}</div>
      {onRetry !== undefined && (
        <div className="mt-8">
          <button type="button" className="btn btn-sm" onClick={onRetry}>
            Retry
          </button>
        </div>
      )}
    </div>
  );
}

// ----------------------------------------------------------- dialog

export function Dialog({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }): ReactNode {
  const ref = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const focusables = (): HTMLElement[] =>
      node === null ? [] : Array.from(node.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')).filter((el) => !el.hasAttribute("disabled"));
    const first = focusables()[0];
    (first ?? node)?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) return;
      const firstItem = items[0] as HTMLElement;
      const lastItem = items[items.length - 1] as HTMLElement;
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = previousOverflow;
      previous?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  // Rendered into <body> so a dialog opened from a sticky or blurred container (the top bar) still covers the page.
  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref} tabIndex={-1}>
        <div className="modal-head">
          <h3 id={titleId}>{title}</h3>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close dialog">
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}

// ----------------------------------------------------------- tooltip

export function Tooltip({ text, children }: { text: string; children: ReactNode }): ReactNode {
  return (
    <span className="tip" tabIndex={0} aria-label={text}>
      {children}
      <span className="tip-bubble" role="tooltip">
        {text}
      </span>
    </span>
  );
}

// ----------------------------------------------------------- tabs (WAI-ARIA tabs pattern)

export function Tabs({
  tabs,
  active,
  onChange,
  label = "Sections",
  idPrefix = "tab"
}: {
  tabs: { id: string; label: string; count?: number }[];
  active: string;
  onChange: (id: string) => void;
  label?: string;
  idPrefix?: string;
}): ReactNode {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const index = tabs.findIndex((t) => t.id === active);
    let next = -1;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    if (next < 0) return;
    event.preventDefault();
    const target = tabs[next];
    if (target === undefined) return;
    onChange(target.id);
    document.getElementById(`${idPrefix}-${target.id}`)?.focus();
  };
  return (
    <div className="tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          id={`${idPrefix}-${tab.id}`}
          type="button"
          role="tab"
          aria-selected={active === tab.id}
          aria-controls={`${idPrefix}-panel`}
          tabIndex={active === tab.id ? 0 : -1}
          className="tab"
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
          {tab.count !== undefined && <span className="count">{tab.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function TabPanel({ idPrefix = "tab", active, children }: { idPrefix?: string; active: string; children: ReactNode }): ReactNode {
  return (
    <div id={`${idPrefix}-panel`} role="tabpanel" aria-labelledby={`${idPrefix}-${active}`} className="stack" tabIndex={-1}>
      {children}
    </div>
  );
}

// ----------------------------------------------------------- metrics

export function Metric({ k, v, s, title }: { k: string; v: ReactNode; s?: ReactNode; title?: string }): ReactNode {
  return (
    <div className="metric" title={title}>
      <span className="k">{k}</span>
      <span className="v">{v}</span>
      {s !== undefined && <span className="s">{s}</span>}
    </div>
  );
}

export function Bar({ value, max, tone }: { value: number; max: number; tone?: "danger" | "success" | "warning" }): ReactNode {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className={`bar${tone === undefined ? "" : ` ${tone}`}`} role="img" aria-label={`${pct.toFixed(1)} percent`}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

// ----------------------------------------------------------- formatting helpers

export function formatValue(value: unknown): string {
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return String(value);
  if (Array.isArray(value)) return `[${value.map(formatValue).join(", ")}]`;
  if (typeof value === "object") {
    try {
      return JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
    } catch {
      return String(value);
    }
  }
  return String(value);
}

/** Integer with thousands separators; accepts decimal or 0x-hex strings and bigint. */
export function fmtInt(value: string | number | bigint | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  try {
    const big = typeof value === "bigint" ? value : BigInt(typeof value === "number" ? Math.trunc(value) : value);
    const negative = big < 0n;
    const digits = (negative ? -big : big).toString();
    const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return negative ? `-${grouped}` : grouped;
  } catch {
    return String(value);
  }
}

export function toNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  try {
    const n = typeof value === "number" ? value : Number(BigInt(value));
    return Number.isFinite(n) ? n : null;
  } catch {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
}

export function shorten(value: string, max = 42): string {
  return value.length > max ? `${value.slice(0, Math.floor(max / 2))}…${value.slice(-Math.floor(max / 2))}` : value;
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (iso === null || iso === undefined) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

/** Unix seconds (decimal or hex string) → "YYYY-MM-DD HH:MM:SS UTC". */
export function formatUnix(seconds: string | number | null | undefined): string {
  const n = toNumber(seconds ?? null);
  if (n === null) return "—";
  return formatTimestamp(new Date(n * 1000).toISOString());
}

export function jsonPretty(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v), 2);
}

export function weiToMec(wei: string): string {
  try {
    const value = BigInt(wei);
    const whole = value / 10n ** 18n;
    const frac = value % 10n ** 18n;
    if (frac === 0n) return `${fmtInt(whole)} MEC`;
    const fracStr = frac.toString().padStart(18, "0").replace(/0+$/, "");
    return `${fmtInt(whole)}.${fracStr} MEC`;
  } catch {
    return wei;
  }
}

export function pctDelta(base: number, next: number): string {
  if (base === 0) return next === 0 ? "0%" : "n/a";
  const pct = ((next - base) / base) * 100;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(Math.abs(pct) < 10 ? 1 : 0)}%`;
}
