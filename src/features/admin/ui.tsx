import { useEffect, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ChevronLeft, ChevronRight, RefreshCw, Star, X } from "lucide-react";
import type { Tone } from "./status";
import { t, tPlural } from "./i18n";

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="adm-pagehead">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="adm-pagehead-actions">{actions}</div>}
    </div>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`adm-badge tone-${tone}`}>{children}</span>;
}

export function Stars({ rating, size = 14 }: { rating: number; size?: number }) {
  return (
    <span className="adm-stars" aria-label={t("{rating} out of 5", { rating })}>
      {Array.from({ length: 5 }).map((_, index) => (
        <Star key={index} size={size} fill={index < Math.round(rating) ? "currentColor" : "none"} />
      ))}
    </span>
  );
}

export type SkeletonVariant =
  | "dashboard"
  | "table"
  | "kpi-table"
  | "cards"
  | "kpi-cards"
  | "form"
  | "drawer"
  | "team";

function Sk({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return <span className={`adm-sk ${className}`.trim()} style={style} aria-hidden="true" />;
}

function SkKpiStrip() {
  return (
    <div className="adm-sk-kpi-grid" aria-hidden="true">
      {Array.from({ length: 4 }, (_, index) => (
        <div key={index} className="adm-sk-kpi">
          <Sk className="line w40 sm" />
          <Sk className="line w60 xl" />
          <Sk className="line w55 sm" />
        </div>
      ))}
    </div>
  );
}

function SkTable({ rows = 6, compact = false }: { rows?: number; compact?: boolean }) {
  return (
    <div className={`adm-card adm-sk-table ${compact ? "compact" : ""}`} aria-hidden="true">
      <div className="adm-sk-table-head">
        <Sk className="line w20 lg" />
        <div className="adm-sk-row-actions">
          <Sk className="pill" />
          <Sk className="pill" />
        </div>
      </div>
      <div className="adm-sk-tabs">
        {Array.from({ length: 4 }, (_, index) => (
          <Sk key={index} className={"pill" + (index === 0 ? " active" : "")} />
        ))}
      </div>
      <div className="adm-sk-table-body">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="adm-sk-tr">
            <Sk className="line w30" />
            <Sk className="line w15" />
            <Sk className="line w15" />
            <Sk className="line w12" />
            <Sk className="pill sm" />
          </div>
        ))}
      </div>
    </div>
  );
}

function SkCards({ count = 4, kpis = false }: { count?: number; kpis?: boolean }) {
  return (
    <>
      {kpis && <SkKpiStrip />}
      <div className="adm-sk-cards" aria-hidden="true">
        {Array.from({ length: count }, (_, index) => (
          <div key={index} className="adm-card adm-sk-card">
            <div className="adm-sk-card-top">
              <Sk className="thumb" />
              <div className="adm-sk-card-lines">
                <Sk className="line w55 lg" />
                <Sk className="line w35 sm" />
              </div>
              <Sk className="pill sm" />
            </div>
            <Sk className="line w85" />
            <Sk className="line w65" />
            <div className="adm-sk-card-foot">
              <Sk className="line w25 sm" />
              <div className="adm-sk-row-actions">
                <Sk className="pill sm" />
                <Sk className="pill sm" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function SkForm() {
  return (
    <div className="adm-sk-form-grid" aria-hidden="true">
      {[0, 1].map((column) => (
        <div key={column} className="adm-stack">
          {Array.from({ length: column === 0 ? 2 : 3 }, (_, index) => (
            <div key={index} className="adm-card adm-sk-form-card">
              <Sk className="line w35 lg" />
              <Sk className="line w65 sm" />
              <div className="adm-sk-form-row">
                <Sk className="field" />
                <Sk className="field" />
              </div>
              <Sk className="field" />
              <Sk className="line w45 sm" />
            </div>
          ))}
          {column === 1 && <Sk className="button" />}
        </div>
      ))}
    </div>
  );
}

function SkDrawer() {
  return (
    <div className="adm-sk-drawer" aria-hidden="true">
      <Sk className="line w45 lg" />
      <Sk className="line w70 sm" />
      <div className="adm-sk-drawer-grid">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="adm-sk-drawer-cell">
            <Sk className="line w45 sm" />
            <Sk className="line w75" />
          </div>
        ))}
      </div>
      <Sk className="block" />
      <Sk className="line w85" />
      <Sk className="line w60" />
    </div>
  );
}

export function LoadingBlock({
  label = t("Loading…"),
  variant = "table",
}: {
  label?: string;
  variant?: SkeletonVariant;
}) {
  return (
    <div className="adm-skeleton" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}</span>
      {variant === "dashboard" && (
        <div className="adm-stack-lg" aria-hidden="true">
          <SkKpiStrip />
          <div className="adm-sk-attention">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="adm-sk-attention-item">
                <Sk className="line w45 sm" />
                <Sk className="line w35 lg" />
                <Sk className="line w55 sm" />
              </div>
            ))}
          </div>
          <div className="adm-grid-2-1">
            <div className="adm-card adm-sk-chart">
              <div className="adm-sk-table-head">
                <div className="adm-sk-card-lines">
                  <Sk className="line w35 lg" />
                  <Sk className="line w55 sm" />
                </div>
                <Sk className="pill sm" />
              </div>
              <div className="adm-sk-bars">
                {[52, 68, 44, 76, 58, 84, 62, 72, 49, 80, 66, 74].map((height, index) => (
                  <Sk key={index} className="bar" style={{ height: `${height}%` }} />
                ))}
              </div>
            </div>
            <div className="adm-card adm-sk-side">
              <Sk className="line w45 lg" />
              <Sk className="line w65 sm" />
              {[0, 1, 2, 3, 4].map((index) => (
                <div key={index} className="adm-sk-side-row">
                  <Sk className="line w35" />
                  <Sk className="line w45" />
                </div>
              ))}
            </div>
          </div>
          <div className="adm-grid-2-1">
            <SkTable rows={5} />
            <div className="adm-card adm-sk-side">
              <Sk className="line w45 lg" />
              {[0, 1, 2, 3].map((index) => (
                <div key={index} className="adm-sk-side-row">
                  <Sk className="line w55" />
                  <Sk className="line w20" />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {variant === "table" && <SkTable rows={7} />}
      {variant === "kpi-table" && (
        <div className="adm-stack-lg">
          <SkKpiStrip />
          <SkTable rows={7} />
        </div>
      )}
      {variant === "cards" && <SkCards count={4} />}
      {variant === "kpi-cards" && <SkCards count={4} kpis />}
      {variant === "form" && <SkForm />}
      {variant === "drawer" && <SkDrawer />}
      {variant === "team" && (
        <div className="adm-stack">
          <div className="adm-sk-role-guide">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="adm-card adm-sk-role">
                <Sk className="pill" />
                <Sk className="line w85 sm" />
                <Sk className="line w60 sm" />
              </div>
            ))}
          </div>
          <SkTable rows={5} />
        </div>
      )}
    </div>
  );
}

/** Full workspace skeleton shown while staff auth / lazy admin routes load. */
export function AdminWorkspaceSkeleton({ label = t("Loading workspace…") }: { label?: string }) {
  return (
    <div className="adm-shell adm-workspace-skeleton" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}</span>
      <aside className="adm-sidebar adm-sk-sidebar" aria-hidden="true">
        <div className="adm-sidebar-head">
          <Sk className="line w45 xl" />
        </div>
        <div className="adm-sk-nav">
          {[3, 6, 3, 1].map((count, group) => (
            <div key={group} className="adm-sk-nav-group">
              <Sk className="line w35 sm" />
              {Array.from({ length: count }, (_, index) => (
                <div key={index} className="adm-sk-nav-item">
                  <Sk className="dot" />
                  <Sk className="line w60" />
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="adm-sk-sidebar-foot">
          <Sk className="line w55" />
          <div className="adm-sk-user">
            <Sk className="avatar" />
            <div className="adm-sk-card-lines">
              <Sk className="line w60" />
              <Sk className="line w35 sm" />
            </div>
          </div>
        </div>
      </aside>
      <div className="adm-main" aria-hidden="true">
        <header className="adm-topbar">
          <div className="row">
            <Sk className="line lg" style={{ width: 176 }} />
          </div>
          <div className="adm-topbar-right">
            <Sk className="line sm" style={{ width: 92 }} />
            <Sk className="pill" />
          </div>
        </header>
        <main className="adm-content">
          <div className="adm-sk-pagehead">
            <div className="adm-stack">
              <Sk className="line w35 xxl" />
              <Sk className="line w70 sm" />
            </div>
            <Sk className="pill lg" />
          </div>
          <SkKpiStrip />
          <div className="adm-sk-attention">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="adm-sk-attention-item">
                <Sk className="line w45 sm" />
                <Sk className="line w35 lg" />
                <Sk className="line w55 sm" />
              </div>
            ))}
          </div>
          <div className="adm-grid-2-1">
            <div className="adm-card adm-sk-chart">
              <div className="adm-sk-table-head">
                <div className="adm-sk-card-lines">
                  <Sk className="line w35 lg" />
                  <Sk className="line w55 sm" />
                </div>
                <Sk className="pill sm" />
              </div>
              <div className="adm-sk-bars">
                {[46, 62, 54, 78, 50, 86, 64, 72, 56, 82, 68, 76].map((height, index) => (
                  <Sk key={index} className="bar" style={{ height: `${height}%` }} />
                ))}
              </div>
            </div>
            <div className="adm-card adm-sk-side">
              <Sk className="line w45 lg" />
              {[0, 1, 2, 3, 4].map((index) => (
                <div key={index} className="adm-sk-side-row">
                  <Sk className="line w45" />
                  <Sk className="line w25" />
                </div>
              ))}
            </div>
          </div>
          <SkTable rows={6} />
        </main>
      </div>
    </div>
  );
}

export function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="adm-error" role="alert">
      <AlertTriangle />
      <div>
        <b>{t("Something went wrong")}</b>
        <p>{message}</p>
      </div>
      {onRetry && (
        <button type="button" className="adm-btn ghost" onClick={onRetry}>
          <RefreshCw /> {t("Retry")}</button>
      )}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  message,
  action,
}: {
  icon?: ReactNode;
  title: string;
  message?: string;
  action?: ReactNode;
}) {
  return (
    <div className="adm-empty">
      {icon && <span className="adm-empty-icon">{icon}</span>}
      <b>{title}</b>
      {message && <p>{message}</p>}
      {action}
    </div>
  );
}

export function Pagination({
  page,
  pageCount,
  total,
  onChange,
}: {
  page: number;
  pageCount: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const results = tPlural(total, "{n} result", "{n} results", { n: total });
  if (pageCount <= 1) return <div className="adm-pagination"><span>{results}</span></div>;
  return (
    <div className="adm-pagination">
      <span>{t("Page {page} of {pageCount} · {results}", { page, pageCount, results })}</span>
      <div className="row">
        <button type="button" className="adm-btn ghost sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>
          <ChevronLeft className="adm-flip-rtl" /> {t("Prev")}
        </button>
        <button type="button" className="adm-btn ghost sm" disabled={page >= pageCount} onClick={() => onChange(page + 1)}>
          {t("Next")} <ChevronRight className="adm-flip-rtl" />
        </button>
      </div>
    </div>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        const target = e.target as HTMLElement | null;
        if (target?.closest(".adm-confirm")) return;
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="adm-drawer-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className={`adm-drawer ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="adm-drawer-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="adm-icon-btn" aria-label={t("Close panel")} onClick={onClose}>
            <X />
          </button>
        </header>
        <div className="adm-drawer-body">{children}</div>
        {footer && <footer className="adm-drawer-foot">{footer}</footer>}
      </aside>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = t("Confirm"),
  tone = "danger",
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  tone?: "danger" | "primary";
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!open) return null;
  return createPortal(
    <div
      className="adm-confirm-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="adm-confirm" role="alertdialog" aria-modal="true" aria-label={title}>
        <h3>{title}</h3>
        <p>{message}</p>
        <div className="adm-confirm-actions">
          <button type="button" className="adm-btn ghost" onClick={onCancel} disabled={busy}>
            {t("Cancel")}</button>
          <button type="button" className={`adm-btn ${tone}`} onClick={onConfirm} disabled={busy} aria-busy={busy}>
            {busy && <span className="adm-dots" aria-hidden="true"><i /><i /><i /></span>}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function KpiCard({
  label,
  value,
  hint,
  delta,
}: {
  label: string;
  value: string;
  hint?: string;
  delta?: number | null;
}) {
  return (
    <article className="adm-kpi">
      <span className="adm-kpi-label">{label}</span>
      <strong className="adm-kpi-value">{value}</strong>
      <div className="adm-kpi-foot">
        {delta !== undefined && delta !== null && (
          <span className={`adm-delta ${delta >= 0 ? "up" : "down"}`}>
            {delta >= 0 ? "▲" : "▼"} {Math.abs(delta).toFixed(1)}%
          </span>
        )}
        {hint && <span>{hint}</span>}
      </div>
    </article>
  );
}
