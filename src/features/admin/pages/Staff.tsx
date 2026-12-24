import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  createStaffAccount,
  deleteStaffAccount,
  fetchStaffAccounts,
  updateStaffAccount,
} from "../../../lib/adminApi";
import { formatDate, formatNumber, initials, timeAgo } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import { generateStrongPassword } from "../../../lib/image";
import { isValidEmail } from "../../../lib/security";
import type { StaffAccount, StaffRole } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import { useAdminAuth } from "../AdminAuth";
import { Badge, ConfirmDialog, Drawer, EmptyState, ErrorBlock, LoadingBlock, PageHeader } from "../ui";
import { ROLE_LABEL, ROLE_TONE } from "../status";
import { adminLang, t } from "../i18n";

// English help copy is the translation key; it is translated when rendered.
const ROLE_HELP: Record<StaffRole, string> = {
  owner: "Full access. The only role that can create, reset, disable or delete staff accounts.",
  admin: "All operations and store settings. Cannot manage staff accounts.",
  manager: "Orders, CRM, catalog, inventory, promotions, delivery, storefront content and settings.",
  support: "Orders, CRM, review moderation and newsletter only.",
};

const ROLE_OPTIONS: StaffRole[] = ["support", "manager", "admin", "owner"];

function passwordProblem(password: string): string {
  if (password.length < 14 || password.length > 128) return t("Staff passwords must be 14–128 characters.");
  if (/^(password|123456|azerty|qwerty|admin|welcome)/i.test(password)) {
    return t("Choose a less predictable password.");
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
    return t("Use upper- and lowercase letters, a number and a symbol in the password.");
  }
  return "";
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

export default function Staff() {
  const { profile } = useAdminAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "disabled">("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [resetTarget, setResetTarget] = useState<StaffAccount | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StaffAccount | null>(null);

  const staffQuery = useQuery({ queryKey: ["admin", "staff"], queryFn: fetchStaffAccounts });
  const accounts = staffQuery.data ?? [];

  const deleteMutation = useMutation({
    mutationFn: (userId: string) => deleteStaffAccount(userId),
    onSuccess: () => {
      toast.push(t("Staff account deleted."));
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (err) => {
      setDeleteTarget(null);
      toast.push(errorMessage(err), "error");
    },
  });

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return accounts.filter((account) => {
      if (statusFilter === "active" && !account.isActive) return false;
      if (statusFilter === "disabled" && account.isActive) return false;
      if (!term) return true;
      return [account.fullName, account.email, ROLE_LABEL[account.role]].join(" ").toLowerCase().includes(term);
    });
  }, [accounts, search, statusFilter]);

  const activeCount = accounts.filter((a) => a.isActive).length;
  const privileged = accounts.filter((a) => a.isActive && (a.role === "owner" || a.role === "admin")).length;
  const lastSignIn = accounts
    .map((a) => a.lastSignInAt)
    .filter(Boolean)
    .sort()
    .reverse()[0];

  const header = (
    <PageHeader
      title={t("Staff")}
      subtitle={t("Staff accounts for the operations system. Only the owner can create accounts, reset passwords, change roles or revoke access.")}
      actions={
        <button type="button" className="adm-btn primary" onClick={() => setCreateOpen(true)}>
          <UserPlus /> {t("Add staff")}</button>
      }
    />
  );

  if (staffQuery.isLoading) {
    return (
      <>
        {header}
        <LoadingBlock label={t("Loading staff accounts…")} variant="team" />
      </>
    );
  }
  if (staffQuery.isError) {
    return (
      <>
        {header}
        <ErrorBlock message={errorMessage(staffQuery.error)} onRetry={() => void staffQuery.refetch()} />
      </>
    );
  }

  return (
    <>
      {header}

      <section className="adm-mini-stats">
        <div>
          <small>{t("Staff accounts")}</small>
          <b>{formatNumber(accounts.length, adminLang())}</b>
        </div>
        <div>
          <small>{t("Active")}</small>
          <b>{formatNumber(activeCount, adminLang())}</b>
        </div>
        <div>
          <small>{t("Owners & admins")}</small>
          <b>{formatNumber(privileged, adminLang())}</b>
        </div>
        <div>
          <small>{t("Last sign-in")}</small>
          <b>{lastSignIn ? timeAgo(lastSignIn, adminLang()) : "—"}</b>
        </div>
      </section>

      <div className="adm-role-guide">
        {ROLE_OPTIONS.map((role) => (
          <div key={role}>
            <Badge tone={ROLE_TONE[role]}>{ROLE_LABEL[role]}</Badge>
            <p>{ROLE_HELP[role]}</p>
          </div>
        ))}
      </div>

      <div className="adm-card adm-table-card">
        <div className="adm-toolbar-card padded">
          <div className="adm-tabs-row">
            {(
              [
                ["all", t("All"), accounts.length],
                ["active", t("Active"), activeCount],
                ["disabled", t("Disabled"), accounts.length - activeCount],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                className={"adm-filter-pill " + (statusFilter === key ? "active" : "")}
                onClick={() => setStatusFilter(key)}
              >
                {label} <i>{count}</i>
              </button>
            ))}
          </div>
          <div className="adm-toolbar">
            <div className="adm-search">
              <Search />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("Search name, email or role…")}
                aria-label={t("Search staff")}
              />
              {search && (
                <button type="button" aria-label={t("Clear search")} onClick={() => setSearch("")}>
                  <X />
                </button>
              )}
            </div>
            <button type="button" className="adm-btn ghost sm" onClick={() => void staffQuery.refetch()}>
              <RefreshCw /> {t("Refresh")}</button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            icon={<Users />}
            title={accounts.length ? t("No staff match these filters") : t("No staff accounts yet")}
            message={
              accounts.length
                ? t("Try another search or status filter.")
                : t("Create the first staff account to give someone access to the operations system.")
            }
            action={
              <button type="button" className="adm-btn primary" onClick={() => setCreateOpen(true)}>
                <Plus /> {t("Add staff")}</button>
            }
          />
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("Member")}</th>
                  <th>{t("Role")}</th>
                  <th>{t("Status")}</th>
                  <th>{t("Last sign-in")}</th>
                  <th>{t("Joined")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filtered.map((account) => (
                  <StaffRow
                    key={`${account.id}-${account.updatedAt}-${account.lastSignInAt ?? ""}`}
                    account={account}
                    isSelf={account.id === profile?.id}
                    onResetPassword={() => setResetTarget(account)}
                    onDelete={() => setDeleteTarget(account)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Drawer
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t("Add staff account")}
        subtitle={t("The account is created confirmed and can sign in immediately. Share the password in person or by a secure channel.")}
      >
        {createOpen && (
          <StaffCreateForm
            onCancel={() => setCreateOpen(false)}
            onCreated={() => {
              setCreateOpen(false);
              void queryClient.invalidateQueries({ queryKey: ["admin"] });
              toast.push(t("Staff account created."));
            }}
          />
        )}
      </Drawer>

      <Drawer
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={t("Reset password")}
        subtitle={resetTarget ? `${resetTarget.fullName || resetTarget.email} · ${resetTarget.email}` : undefined}
      >
        {resetTarget && (
          <ResetPasswordForm
            account={resetTarget}
            onCancel={() => setResetTarget(null)}
            onDone={() => {
              setResetTarget(null);
              void queryClient.invalidateQueries({ queryKey: ["admin", "staff"] });
              toast.push(t("Password reset. Other sessions were signed out."));
            }}
          />
        )}
      </Drawer>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t("Delete staff account?")}
        message={
          deleteTarget
            ? t("{name} ({email}) will lose access immediately and the account will be permanently removed. Historical orders and stock movements stay intact.", {
                name: deleteTarget.fullName || deleteTarget.email,
                email: deleteTarget.email,
              })
            : ""
        }
        confirmLabel={t("Delete account")}
        busy={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
      />
    </>
  );
}

function StaffRow({
  account,
  isSelf,
  onResetPassword,
  onDelete,
}: {
  account: StaffAccount;
  isSelf: boolean;
  onResetPassword: () => void;
  onDelete: () => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [role, setRole] = useState<StaffRole>(account.role);
  const [active, setActive] = useState(account.isActive);
  const [error, setError] = useState("");
  const dirty = role !== account.role || active !== account.isActive;

  const mutation = useMutation({
    mutationFn: () => updateStaffAccount({ userId: account.id, role, isActive: active }),
    onSuccess: () => {
      setError("");
      toast.push(
        active === account.isActive ? t("Staff role updated.") : active ? t("Staff account re-enabled.") : t("Staff account disabled and signed out."),
      );
      void queryClient.invalidateQueries({ queryKey: ["admin", "staff"] });
    },
    onError: (err) => {
      setError(errorMessage(err));
      setRole(account.role);
      setActive(account.isActive);
    },
  });

  const locked = isSelf;

  return (
    <tr>
      <td>
        <div className="adm-person">
          <span className="adm-avatar sm">{initials(account.fullName || account.email)}</span>
          <div>
            <b>
              {account.fullName || t("Unnamed member")} {isSelf && <span className="adm-you">you</span>}
            </b>
            <small>{account.email}</small>
          </div>
        </div>
      </td>
      <td>
        <select
          className="adm-select sm"
          value={role}
          disabled={locked || mutation.isPending}
          aria-label={t("Role for {email}", { email: account.email })}
          onChange={(e) => setRole(e.target.value as StaffRole)}
        >
          {ROLE_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {ROLE_LABEL[option]}
            </option>
          ))}
        </select>
      </td>
      <td>
        <label className="adm-active-toggle">
          <input
            type="checkbox"
            className="adm-switch"
            checked={active}
            disabled={locked || mutation.isPending}
            onChange={() => setActive((v) => !v)}
          />
          <span>{active ? t("Active") : t("Disabled")}</span>
        </label>
      </td>
      <td>
        {account.lastSignInAt ? (
          <>
            <span>{timeAgo(account.lastSignInAt, adminLang())}</span>
            <small>{formatDate(account.lastSignInAt, adminLang())}</small>
          </>
        ) : (
          <span className="adm-muted">{t("Never")}</span>
        )}
      </td>
      <td>{formatDate(account.createdAt, adminLang())}</td>
      <td className="adm-cell-actions">
        {dirty && !isSelf ? (
          <>
            <button
              type="button"
              className="adm-btn primary sm"
              disabled={mutation.isPending}
              onClick={() => mutation.mutate()}
            >
              {mutation.isPending ? t("Saving…") : t("Save")}
            </button>
            <button
              type="button"
              className="adm-icon-btn"
              aria-label={t("Discard changes")}
              title={t("Discard changes")}
              disabled={mutation.isPending}
              onClick={() => {
                setRole(account.role);
                setActive(account.isActive);
                setError("");
              }}
            >
              <X />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="adm-icon-btn"
              aria-label={t("Reset password for {email}", { email: account.email })}
              title={t("Reset password")}
              onClick={onResetPassword}
            >
              <KeyRound />
            </button>
            {!isSelf && (
              <button
                type="button"
                className="adm-icon-btn danger"
                aria-label={`Delete ${account.email}`}
                title={t("Delete account")}
                onClick={onDelete}
              >
                <Trash2 />
              </button>
            )}
          </>
        )}
        {isSelf && <span className="adm-muted">{t("Managed by you")}</span>}
        {error && <small className="adm-inline-error">{error}</small>}
      </td>
    </tr>
  );
}

function PasswordField({
  value,
  onChange,
  label = t("Initial password *"),
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
}) {
  const [show, setShow] = useState(true);
  const [copied, setCopied] = useState(false);
  const toast = useToast();

  async function copy() {
    const ok = await copyText(value);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } else {
      toast.push(t("Copy is not available in this browser."), "error");
    }
  }

  return (
    <label>
      {label}
      <div className="adm-password-row">
        <input
          type={show ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          minLength={14}
          maxLength={128}
          required
          autoComplete="new-password"
          spellCheck={false}
          dir="ltr"
        />
        <button type="button" className="adm-icon-btn" aria-label={show ? t("Hide password") : t("Show password")} onClick={() => setShow((v) => !v)}>
          {show ? <EyeOff /> : <Eye />}
        </button>
        <button type="button" className="adm-icon-btn" aria-label={t("Copy password")} title={t("Copy password")} onClick={() => void copy()}>
          {copied ? <Check /> : <Copy />}
        </button>
        <button
          type="button"
          className="adm-icon-btn"
          aria-label={t("Generate a strong password")}
          title={t("Generate a strong password")}
          onClick={() => {
            onChange(generateStrongPassword(18));
            setShow(true);
          }}
        >
          <RefreshCw />
        </button>
      </div>
      <small className="adm-hint">{t("14–128 characters with upper- and lowercase letters, a number and a symbol. Generate a unique password and share it securely — the staff member can change it from their account menu.")}</small>
    </label>
  );
}

function StaffCreateForm({ onCancel, onCreated }: { onCancel: () => void; onCreated: () => void }) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<StaffRole>("support");
  const [password, setPassword] = useState(() => generateStrongPassword(18));
  const [error, setError] = useState("");

  const mutation = useMutation({
    mutationFn: () => createStaffAccount({ fullName: fullName.trim(), email: email.trim().toLowerCase(), role, password }),
    onSuccess: onCreated,
    onError: (err) => setError(errorMessage(err)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (fullName.trim().length < 2) return setError(t("Enter the staff member's full name."));
    if (!isValidEmail(email.trim())) return setError(t("Enter a valid work email address."));
    const problem = passwordProblem(password);
    if (problem) return setError(problem);
    mutation.mutate();
  }

  return (
    <form className="adm-form" onSubmit={submit}>
      <div className="adm-content-note compact">
        <ShieldCheck />
        <div>
          <b>{t("Owner-only action")}</b>
          <p>{t("New accounts can only sign in to the operations system. Customers still order as guests and never get an account.")}</p>
        </div>
      </div>
      <div className="adm-form-row">
        <label>
          {t("Full name *")}<input value={fullName} onChange={(e) => setFullName(e.target.value)} required maxLength={120} autoFocus autoComplete="off" />
        </label>
        <label>
          {t("Work email *")}<input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            dir="ltr"
            maxLength={254}
            autoComplete="off"
            spellCheck={false}
            placeholder="name@nefpixel.dz"
          />
        </label>
      </div>
      <label>
        {t("Role")}<select className="adm-select" value={role} onChange={(e) => setRole(e.target.value as StaffRole)}>
          {ROLE_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {ROLE_LABEL[option]} — {t(ROLE_HELP[option])}
            </option>
          ))}
        </select>
      </label>
      <PasswordField value={password} onChange={setPassword} />
      {error && (
        <p className="adm-form-error" role="alert">
          {error}
        </p>
      )}
      <div className="adm-form-actions">
        <button type="button" className="adm-btn ghost" onClick={onCancel} disabled={mutation.isPending}>
          {t("Cancel")}</button>
        <button type="submit" className="adm-btn primary" disabled={mutation.isPending}>
          {mutation.isPending ? t("Creating…") : t("Create staff account")}
        </button>
      </div>
    </form>
  );
}

function ResetPasswordForm({
  account,
  onCancel,
  onDone,
}: {
  account: StaffAccount;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [password, setPassword] = useState(() => generateStrongPassword(18));
  const [error, setError] = useState("");

  const mutation = useMutation({
    mutationFn: () => updateStaffAccount({ userId: account.id, password }),
    onSuccess: onDone,
    onError: (err) => setError(errorMessage(err)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const problem = passwordProblem(password);
    if (problem) return setError(problem);
    mutation.mutate();
  }

  return (
    <form className="adm-form" onSubmit={submit}>
      <p className="adm-hint">
        {t("Set a new password for")}{" "}<b>{account.fullName || account.email}</b>{t(". Existing sessions on their devices are signed out immediately.")}</p>
      <PasswordField value={password} onChange={setPassword} label={t("New password *")} />
      {error && (
        <p className="adm-form-error" role="alert">
          {error}
        </p>
      )}
      <div className="adm-form-actions">
        <button type="button" className="adm-btn ghost" onClick={onCancel} disabled={mutation.isPending}>
          {t("Cancel")}</button>
        <button type="submit" className="adm-btn primary" disabled={mutation.isPending}>
          {mutation.isPending ? t("Updating…") : t("Reset password")}
        </button>
      </div>
    </form>
  );
}
