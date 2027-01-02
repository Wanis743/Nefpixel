import { useEffect, useMemo, useState, type FormEvent } from "react";
import { NavLink, Outlet, useLocation, useNavigate, Link } from "react-router-dom";
import {
  LayoutTemplate,
  Wallet,
  Boxes,
  ExternalLink,
  Factory,
  History,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Package,
  PanelTop,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Store,
  ArrowLeftRight,
  Star,
  Tag,
  Truck,
  UserCog,
  Users,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Logo from "../../components/Logo";
import { initials } from "../../lib/format";
import { errorMessage, isLocalRuntime, requireSupabase } from "../../lib/supabase";
import { usePublicSettings } from "../../lib/usePublicSettings";
import { generateStrongPassword } from "../../lib/image";
import { useToast } from "../../components/Toast";
import { useAdminAuth } from "./AdminAuth";
import { NewOrderAlerts } from "./components/NewOrderAlerts";
import { AdminLanguageSelect } from "./LanguageSwitch";
import { ROLE_LABEL } from "./status";
import { Badge, Drawer } from "./ui";
import { adminLocale, t } from "./i18n";

import OwnerMfaSkipBanner from "./components/OwnerMfaSkipBanner";
interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  min: "staff" | "manager" | "owner";
}

// English labels are the translation keys; they are translated when rendered so
// the navigation follows the active workspace language.
const SECTIONS: { title: string; items: NavItem[] }[] = [
  {
    title: "Overview",
    items: [{ to: "/admin", label: "Dashboard", icon: LayoutDashboard, end: true, min: "manager" }],
  },
  {
    title: "Commerce",
    items: [
      { to: "/admin/orders", label: "Orders", icon: ShoppingCart, min: "staff" },
      { to: "/admin/pos", label: "Point of sale (POS)", icon: Store, min: "staff" },
      { to: "/admin/trade-ins", label: "Trade-ins (reprise)", icon: ArrowLeftRight, min: "staff" },
      { to: "/admin/catalog", label: "Catalog", icon: Package, min: "manager" },
      { to: "/admin/inventory", label: "Inventory", icon: Boxes, min: "manager" },
      { to: "/admin/suppliers", label: "Suppliers", icon: Factory, min: "manager" },
      { to: "/admin/finance", label: "Finance & COD", icon: Wallet, min: "manager" },
      { to: "/admin/promotions", label: "Promotions", icon: Tag, min: "manager" },
      { to: "/admin/delivery", label: "Delivery", icon: Truck, min: "manager" },
      { to: "/admin/landing", label: "Landing page", icon: LayoutTemplate, min: "manager" },
      { to: "/admin/content", label: "Storefront content", icon: PanelTop, min: "manager" },
    ],
  },
  {
    title: "Customers & growth",
    items: [
      { to: "/admin/customers", label: "CRM", icon: Users, min: "staff" },
      { to: "/admin/reviews", label: "Reviews", icon: Star, min: "staff" },
      { to: "/admin/newsletter", label: "Newsletter", icon: Mail, min: "staff" },
    ],
  },
  {
    title: "Workspace",
    items: [
      { to: "/admin/settings", label: "Settings", icon: Settings, min: "manager" },
      { to: "/admin/activity", label: "Activity", icon: History, min: "manager" },
      { to: "/admin/staff", label: "Staff", icon: UserCog, min: "owner" },
    ],
  },
];

export default function AdminLayout() {
  const { profile, canManage, isOwner, signOut } = useAdminAuth();
  const settingsQuery = usePublicSettings();
  const storeName = settingsQuery.data?.storeName ?? "NEFPIXEL";
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  const sections = useMemo(
    () =>
      SECTIONS.map((section) => ({
        ...section,
        items: section.items.filter((item) =>
          item.min === "staff" ? true : item.min === "manager" ? canManage : isOwner,
        ),
      })).filter((section) => section.items.length > 0),
    [canManage, isOwner],
  );
  const flat = sections.flatMap((section) => section.items);
  const active =
    [...flat]
      .sort((a, b) => b.to.length - a.to.length)
      .find((item) => (item.end ? location.pathname === item.to : location.pathname.startsWith(item.to))) ??
    flat[0];
  const activeLabel = t(active?.label ?? "Dashboard");

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    document.title = t("{page} · {store} Operations", { page: activeLabel, store: storeName });
  }, [activeLabel, storeName]);

  async function logout() {
    await signOut();
    navigate("/admin/login", { replace: true });
  }

  const today = new Intl.DateTimeFormat(adminLocale(), {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date());

  return (
    <div className="adm-shell">
      {open && <div className="adm-sidebar-backdrop" onClick={() => setOpen(false)} />}
      <aside className={`adm-sidebar ${open ? "open" : ""}`} data-lenis-prevent>
        <div className="adm-sidebar-head">
          <Logo name={storeName} logoUrl={settingsQuery.data?.logoUrl} to="/admin" />
          <button type="button" className="adm-icon-btn adm-sidebar-close" aria-label={t("Close menu")} onClick={() => setOpen(false)}>
            <X />
          </button>
        </div>
        <nav className="adm-nav">
          {sections.map((section) => (
            <div className="adm-nav-section" key={section.title}>
              <span className="adm-nav-title">{t(section.title)}</span>
              {section.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) => "adm-nav-link" + (isActive ? " active" : "")}
                  >
                    <Icon />
                    {t(item.label)}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="adm-sidebar-foot">
          <Link to="/" className="adm-store-link">
            <ExternalLink />
            {t("View storefront")}</Link>
          <div className="adm-user-card">
            <button
              type="button"
              className="adm-user-open"
              onClick={() => setAccountOpen(true)}
              title={t("Login & security")}
              aria-label={t("Login & security")}
            >
              <span className="adm-avatar">{initials(profile?.fullName || profile?.email || "NP")}</span>
              <span className="adm-user-meta">
                <b>{profile?.fullName || t("Staff member")}</b>
                <small>{ROLE_LABEL[profile?.role ?? "support"]}</small>
              </span>
            </button>
            <button type="button" className="adm-icon-btn" aria-label={t("Sign out")} title={t("Sign out")} onClick={() => void logout()}>
              <LogOut />
            </button>
          </div>
        </div>
      </aside>
      <div className="adm-main">
        <header className="adm-topbar">
          <div className="row">
            <button type="button" className="adm-icon-btn adm-menu-btn" aria-label={t("Open menu")} onClick={() => setOpen(true)}>
              <Menu />
            </button>
            <nav className="adm-crumb" aria-label={t("Breadcrumb")}>
              <span>{t("Operations")}</span>
              <i aria-hidden="true">/</i>
              <b>{activeLabel}</b>
            </nav>
          </div>
          <div className="adm-topbar-right">
            <span className="adm-date">{today}</span>
            <AdminLanguageSelect />

            <Link to="/" className="adm-btn ghost sm">
              <ExternalLink /> {t("View storefront")}</Link>
          </div>
        </header>
        <main className="adm-content">
          <NewOrderAlerts />
          <OwnerMfaSkipBanner />
          <Outlet />
        </main>
      </div>

      <AccountDrawer
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        onSignOut={() => {
          setAccountOpen(false);
          void logout();
        }}
        storeName={storeName}
      />
    </div>
  );
}

type EnrollState = { factorId: string; qr: string; secret: string } | null;

function AccountDrawer({
  open,
  onClose,
  onSignOut,
  storeName,
}: {
  open: boolean;
  onClose: () => void;
  onSignOut: () => void;
  storeName: string;
}) {
  const { profile } = useAdminAuth();
  const toast = useToast();
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [factors, setFactors] = useState<{ id: string; status: string; friendlyName?: string }[]>([]);
  const [mfaLoading, setMfaLoading] = useState(false);
  const [mfaError, setMfaError] = useState("");
  const [enroll, setEnroll] = useState<EnrollState>(null);
  const [code, setCode] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);

  const mfaAvailable = !isLocalRuntime;
  const verifiedFactor = factors.find((f) => f.status === "verified");

  const loadFactors = async () => {
    if (!mfaAvailable) return;
    setMfaLoading(true);
    setMfaError("");
    try {
      const { data, error } = await requireSupabase().auth.mfa.listFactors();
      if (error) throw new Error(error.message);
      setFactors((data?.totp ?? []).map((f) => ({ id: f.id, status: f.status, friendlyName: f.friendly_name })));
    } catch (err) {
      setMfaError(errorMessage(err));
    } finally {
      setMfaLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setCurrentPassword("");
    setPassword("");
    setConfirm("");
    setPasswordError("");
    setEnroll(null);
    setCode("");
    setMfaError("");
    void loadFactors();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    setPasswordError("");
    if (!currentPassword) {
      setPasswordError(t("Enter your current password to confirm this change."));
      return;
    }
    if (password.length < 14 || password.length > 128) {
      setPasswordError(t("Use 14–128 characters for the new password."));
      return;
    }
    if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
      setPasswordError(t("Use upper- and lowercase letters, a number and a symbol in the password."));
      return;
    }
    if (password !== confirm) {
      setPasswordError(t("The two passwords do not match."));
      return;
    }
    setPasswordBusy(true);
    try {
      const sb = requireSupabase();
      const { error } = await sb.auth.updateUser({ password, current_password: currentPassword });
      if (error) throw new Error(error.message);
      try {
        await sb.auth.signOut({ scope: "others" });
      } catch {
        /* other sessions will expire on their own */
      }
      setCurrentPassword("");
      setPassword("");
      setConfirm("");
      toast.push(t("Password updated. Other sessions were signed out."));
    } catch (err) {
      setPasswordError(errorMessage(err));
    } finally {
      setPasswordBusy(false);
    }
  }

  async function startEnroll() {
    setMfaError("");
    setMfaBusy(true);
    try {
      const sb = requireSupabase();
      // Remove stale unverified factors first so the QR code always works.
      for (const factor of factors.filter((f) => f.status !== "verified")) {
        await sb.auth.mfa.unenroll({ factorId: factor.id });
      }
      const { data, error } = await sb.auth.mfa.enroll({
        factorType: "totp",
        issuer: storeName,
        friendlyName: `${profile?.email ?? "staff"} · ${storeName}`,
      });
      if (error) throw new Error(error.message);
      setEnroll({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
      setCode("");
    } catch (err) {
      setMfaError(errorMessage(err));
    } finally {
      setMfaBusy(false);
    }
  }

  async function verifyEnroll(e: FormEvent) {
    e.preventDefault();
    if (!enroll) return;
    setMfaError("");
    if (!/^\d{6}$/.test(code)) {
      setMfaError(t("Enter the 6-digit code from your authenticator app."));
      return;
    }
    setMfaBusy(true);
    try {
      const sb = requireSupabase();
      const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: enroll.factorId, code });
      if (error) throw new Error(error.message);
      setEnroll(null);
      setCode("");
      await loadFactors();
      toast.push(t("Two-step verification is now enabled for your account."));
    } catch (err) {
      setMfaError(errorMessage(err));
    } finally {
      setMfaBusy(false);
    }
  }

  async function cancelEnroll() {
    if (enroll) {
      try {
        await requireSupabase().auth.mfa.unenroll({ factorId: enroll.factorId });
      } catch {
        /* ignore */
      }
    }
    setEnroll(null);
    setCode("");
    setMfaError("");
  }

  return (
    <Drawer open={open} onClose={onClose} title={t("Login & security")} subtitle={profile?.email ?? undefined}>
      <div className="adm-detail">
        <div className="adm-detail-badges">
          <Badge tone={profile?.role === "owner" ? "pink" : "neutral"}>{ROLE_LABEL[profile?.role ?? "support"]}</Badge>
          <span className="adm-muted">{t("Display name:")} {profile?.fullName || t("Staff member")}</span>
        </div>
        <p className="adm-hint">{t("This panel only changes your staff login password and two-step verification. Store settings and homepage product choices are under Settings and Landing page.")}</p>

        <section className="adm-panel">
          <h4>{t("Change password")}</h4>
          <form className="adm-form" onSubmit={changePassword}>
            <label>
              {t("Current password")}<input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
                maxLength={128}
                dir="ltr"
                required
              />
            </label>
            <label>
              {t("New password")}<div className="adm-password-row">
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  minLength={14}
                  maxLength={128}
                  dir="ltr"
                  required
                />
                <button
                  type="button"
                  className="adm-icon-btn"
                  title={t("Generate a strong password")}
                  aria-label={t("Generate a strong password")}
                  onClick={() => {
                    const next = generateStrongPassword(18);
                    setPassword(next);
                    setConfirm(next);
                  }}
                >
                  <ShieldCheck />
                </button>
              </div>
            </label>
            <label>
              {t("Confirm new password")}<input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
                minLength={14}
                maxLength={128}
                dir="ltr"
                required
              />
            </label>
            <small className="adm-hint">{t("14–128 characters, including upper- and lowercase letters, a number and a symbol. Changing the password signs out your other sessions.")}</small>
            {passwordError && (
              <p className="adm-form-error" role="alert">
                {passwordError}
              </p>
            )}
            <div className="adm-form-actions">
              <button type="submit" className="adm-btn primary sm" disabled={passwordBusy}>
                {passwordBusy ? t("Updating…") : t("Update password")}
              </button>
            </div>
          </form>
        </section>

        <section className="adm-panel">
          <h4>{t("Two-step verification")}</h4>
          {!mfaAvailable ? (
            <p className="adm-hint">
              {t("Authenticator-app verification is available on the hosted Supabase project. The local development runtime does not include the MFA endpoints.")}</p>
          ) : mfaLoading ? (
            <p className="adm-hint">{t("Checking authenticator status…")}</p>
          ) : enroll ? (
            <form className="adm-form" onSubmit={verifyEnroll}>
              <p className="adm-hint">
                {t("Scan this QR code with Google Authenticator, Authy, Microsoft Authenticator or any TOTP app, then enter the 6-digit code it shows.")}</p>
              <div className="adm-mfa-qr">
                <img src={enroll.qr} alt={t("Authenticator QR code")} />
                <div>
                  <small>{t("Manual setup key")}</small>
                  <code dir="ltr">{enroll.secret}</code>
                </div>
              </div>
              <label>
                {t("Verification code")}<input
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  dir="ltr"
                  required
                />
              </label>
              {mfaError && (
                <p className="adm-form-error" role="alert">
                  {mfaError}
                </p>
              )}
              <div className="adm-form-actions">
                <button type="button" className="adm-btn ghost sm" onClick={() => void cancelEnroll()} disabled={mfaBusy}>
                  {t("Cancel")}</button>
                <button type="submit" className="adm-btn primary sm" disabled={mfaBusy}>
                  {mfaBusy ? t("Verifying…") : t("Enable two-step verification")}
                </button>
              </div>
            </form>
          ) : verifiedFactor ? (
            <div className="adm-stack">
              <p className="adm-hint">
                <Badge tone="green">{t("Enabled")}</Badge>{" "}
                {t("{name} — a 6-digit code is required after your password.", {
                  name: verifiedFactor.friendlyName || t("Authenticator app"),
                })}
              </p>
              {mfaError && (
                <p className="adm-form-error" role="alert">
                  {mfaError}
                </p>
              )}
              <p className="adm-hint">
                {t("For security, an enrolled authenticator cannot be removed from this screen. Contact the account owner if you lose access to your device.")}
              </p>
            </div>
          ) : (
            <div className="adm-stack">
              <p className="adm-hint">
                {t("A verified authenticator app is required for every staff account before accessing the operations workspace.")}</p>
              {mfaError && (
                <p className="adm-form-error" role="alert">
                  {mfaError}
                </p>
              )}
              <div>
                <button type="button" className="adm-btn primary sm" onClick={() => void startEnroll()} disabled={mfaBusy}>
                  {mfaBusy ? t("Preparing…") : t("Set up authenticator app")}
                </button>
              </div>
            </div>
          )}
        </section>

        <section className="adm-panel">
          <h4>{t("Session")}</h4>
          <div>
            <button type="button" className="adm-btn ghost sm" onClick={onSignOut}>
              <LogOut /> {t("Sign out")}</button>
          </div>
        </section>
      </div>
    </Drawer>
  );
}
