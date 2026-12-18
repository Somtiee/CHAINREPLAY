/** Shared UI primitives: badges, hashes, code blocks, states, dialog, tooltip, tree helpers. */

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useClipboard } from "./hooks.js";

// ----------------------------------------------------------- icons (inline SVG, currentColor)

export function Icon({ name, size = 16 }: { name: string; size?: number }): ReactNode {
  const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  switch (name) {
    case "search":
      return (
        <svg {...common}>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.2-3.2" />
        </svg>
      );
    case "replay":
      return (
        <svg {...common}>
          <path d="M3 12a9 9 0 1 0 3-6.7" />
          <path d="M3 4v5h5" />
        </svg>
      );
    case "box":
      return (
        <svg {...common}>
          <path d="M21 8 12 3 3 8v8l9 5 9-5z" />
          <path d="m3 8 9 5 9-5" />
          <path d="M12 13v8" />
        </svg>
      );
    case "shield":
      return (
        <svg {...common}>
          <path d="M12 3 4.5 6v5.5c0 4.4 3.1 8 7.5 9.5 4.4-1.5 7.5-5.1 7.5-9.5V6z" />
          <path d="m9 12 2.2 2.2L15.5 10" />
        </svg>
      );
    case "pulse":
      return (
        <svg {...common}>
          <path d="M3 12h4l2.5-6 4 12 2.5-6h5" />
        </svg>
      );
    case "home":
      return (
        <svg {...common}>
          <path d="M4 11 12 4l8 7" />
          <path d="M6 10v10h12V10" />
        </svg>
      );
    case "copy":
      return (
        <svg {...common}>
          <rect x="8" y="8" width="12" height="12" rx="2" />
          <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
        </svg>
      );
    case "check":
      return (
        <svg {...common}>
          <path d="m5 12 4.5 4.5L19 7" />
        </svg>
      );
    case "sun":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      );
    case "moon":
      return (
        <svg {...common}>
          <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" />
        </svg>
      );
    case "menu":
      return (
        <svg {...common}>
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      );
    case "close":
      return (
        <svg {...common}>
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      );
    case "wallet":
      return (
        <svg {...common}>
          <rect x="3" y="6" width="18" height="13" rx="2" />
          <path d="M3 10h18" />
          <circle cx="17" cy="14.5" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case "arrow-right":
      return (
        <svg {...common}>
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      );
    case "download":
      return (
        <svg {...common}>
          <path d="M12 4v11M7 11l5 5 5-5M5 20h14" />
        </svg>
      );
    case "info":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5M12 8h.01" />
        </svg>
      );
    default:
      return null;
  }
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

export function TierBadge({ tier, label }: { tier: "A" | "B" | "C" | "D"; label?: string }): ReactNode {
  const names: Record<string, string> = {
    A: "A · historical record",
    B: "B · node trace",
    C: "C · local reproduction",
    D: "D · modified-code simulation"
  };
  return (
    <span className={`badge tier tier-${tier}`} title={label ?? names[tier]}>
      {label ?? `Tier ${tier}`}
    </span>
  );
}

export function RecordedBadge({ recorded }: { recorded: boolean }): ReactNode {
  return recorded ? (
    <Badge tone="warning" title="Data came from recorded fixtures, never from the live network">
      RECORDED
    </Badge>
  ) : (
    <Badge tone="info" title="Data came from the live read-only ME network adapter">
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

// ----------------------------------------------------------- hash & copy

export function CopyButton({ text, label, small }: { text: string; label?: string; small?: boolean }): ReactNode {
  const { copied, copy } = useClipboard();
  const isCopied = copied === text;
  return (
    <button
      type="button"
      className={`btn btn-ghost ${small ? "btn-sm" : ""}`}
      onClick={() => void copy(text)}
      aria-label={isCopied ? "Copied" : `Copy ${label ?? "value"} to clipboard`}
      title={isCopied ? "Copied" : `Copy ${label ?? ""}`.trim()}
    >
      <Icon name={isCopied ? "check" : "copy"} size={14} />
      {!small && <span>{isCopied ? "Copied" : label ?? "Copy"}</span>}
    </button>
  );
}

/** Hash with middle ellipsis on narrow screens, full value on wide, and a copy button. */
export function Hash({
  value,
  prefix = 10,
  suffix = 6,
  copyable = true,
  label
}: {
  value: string | null | undefined;
  prefix?: number;
  suffix?: number;
  copyable?: boolean;
  label?: string;
}): ReactNode {
  if (value === null || value === undefined || value === "") return <span className="muted">—</span>;
  const short = value.length > prefix + suffix + 3 ? `${value.slice(0, prefix)}…${value.slice(-suffix)}` : value;
  return (
    <span className="hash">
      <code title={value}>{short}</code>
      {copyable && <CopyButton text={value} label={label ?? "value"} small />}
    </span>
  );
}

// ----------------------------------------------------------- code block

export function CodeBlock({ title, code, wrap = false, maxHeight }: { title?: string; code: string; wrap?: boolean; maxHeight?: number }): ReactNode {
  return (
    <div className="codeblock">
      <div className="codeblock-head">
        <span>{title ?? "output"}</span>
        <CopyButton text={code} label="code" small />
      </div>
      <pre className={wrap ? "wrap" : ""} style={maxHeight === undefined ? undefined : { maxHeight, overflowY: "auto" }} tabIndex={0} aria-label={title ?? "code output"}>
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

export function EmptyState({ title, children }: { title: string; children?: ReactNode }): ReactNode {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children}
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

export function Dialog({
  open,
  onClose,
  title,
  children
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}): ReactNode {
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
    const onKey = (event: KeyboardEvent): void => {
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
      previous?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref} tabIndex={-1}>
        <div className="modal-head">
          <h3 id={titleId}>{title}</h3>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close dialog">
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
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

// ----------------------------------------------------------- tabs

export function Tabs({ tabs, active, onChange }: { tabs: { id: string; label: string }[]; active: string; onChange: (id: string) => void }): ReactNode {
  return (
    <div className="tabs" role="tablist" aria-label="Sections">
      {tabs.map((tab) => (
        <button key={tab.id} type="button" role="tab" aria-selected={active === tab.id} className="tab" onClick={() => onChange(tab.id)}>
          {tab.label}
        </button>
      ))}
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

export function shorten(value: string, max = 42): string {
  return value.length > max ? `${value.slice(0, Math.floor(max / 2))}…${value.slice(-Math.floor(max / 2))}` : value;
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (iso === null || iso === undefined) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

export function jsonPretty(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v), 2);
}

export function weiToMec(wei: string): string {
  try {
    const value = BigInt(wei);
    const whole = value / 10n ** 18n;
    const frac = value % 10n ** 18n;
    if (frac === 0n) return `${whole.toString()} MEC`;
    const fracStr = frac.toString().padStart(18, "0").replace(/0+$/, "");
    return `${whole.toString()}.${fracStr} MEC`;
  } catch {
    return wei;
  }
}

// Keep useState import used for future inline state (avoid unused warning).
export const _useState = useState;
