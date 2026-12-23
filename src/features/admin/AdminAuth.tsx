import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { AlertTriangle, ArrowRight, Eye, EyeOff, LockKeyhole } from "lucide-react";
import { requireSupabase, supabase, errorMessage, isLocalRuntime } from "../../lib/supabase";
import { isValidEmail } from "../../lib/security";
import { mapProfile } from "../../lib/mappers";
import type { Profile, StaffRole } from "../../lib/types";
import Logo from "../../components/Logo";
import { useToast } from "../../components/Toast";
import { usePublicSettings } from "../../lib/usePublicSettings";
import { AdminWorkspaceSkeleton } from "./ui";
import { AdminLanguageSwitch } from "./LanguageSwitch";
import { t } from "./i18n";

interface AdminAuthValue {
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  profileError: string | null;
  mfaPending: boolean;
  isStaff: boolean;
  canManage: boolean;
  canAdmin: boolean;
  isOwner: boolean;
  signIn: (email: string, password: string) => Promise<{ mfaRequired: boolean }>;
  verifyMfa: (code: string) => Promise<void>;
  cancelMfa: () => Promise<void>;
  signOut: () => Promise<void>;
  reloadProfile: () => Promise<void>;
}

const AdminAuthContext = createContext<AdminAuthValue | null>(null);

const STAFF_ROLES: StaffRole[] = ["owner", "admin", "manager", "support"];
const IDLE_TIMEOUT_MS = 20 * 60 * 1000;
const ACTIVITY_KEY = "np-admin-last-activity";

function touchStoredActivity() {
  try {
    localStorage.setItem(ACTIVITY_KEY, String(Date.now()));
  } catch {
    /* storage may be blocked in private mode */
  }
}

function readStoredActivity(): number {
  try {
    return Number(localStorage.getItem(ACTIVITY_KEY)) || 0;
  } catch {
    return 0;
  }
}

function clearStoredActivity() {
  try {
    localStorage.removeItem(ACTIVITY_KEY);
  } catch {
    /* ignore */
  }
}

/** True when the current session signed in with a password but still needs a TOTP code. */
async function needsMfaChallenge(sb: ReturnType<typeof requireSupabase>): Promise<boolean> {
  try {
    const { data } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    return Boolean(data && data.nextLevel === "aal2" && data.currentLevel !== "aal2");
  } catch {
    return false;
  }
}

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [mfaPending, setMfaPending] = useState(false);
  const signingInRef = useRef(false);
  const lastActivityRef = useRef(0);

  const loadProfile = useCallback(async (userId: string) => {
    try {
      const sb = requireSupabase();
      const { data, error } = await sb.from("profiles").select("*").eq("id", userId).limit(1);
      if (error) throw new Error(error.message);
      const row = data?.[0];
      const nextProfile = row ? mapProfile(row) : null;
      if (!nextProfile || !nextProfile.isActive || !STAFF_ROLES.includes(nextProfile.role)) {
        await sb.auth.signOut();
        setSession(null);
        setProfile(null);
        setProfileError(null);
        return;
      }
      setProfile(nextProfile);
      setProfileError(null);
    } catch (err) {
      setProfile(null);
      setProfileError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    try {
      await requireSupabase().auth.signOut();
    } catch {
      /* still clear local state below */
    }
    clearStoredActivity();
    setSession(null);
    setProfile(null);
    setProfileError(null);
    setMfaPending(false);
    queryClient.clear();
  }, [queryClient]);

  useEffect(() => {
    const sb = supabase;
    if (!sb) {
      setLoading(false);
      return;
    }
    let active = true;
    sb.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      setSession(data.session);
      if (data.session?.user) {
        if (await needsMfaChallenge(sb)) {
          setMfaPending(true);
          setLoading(false);
          return;
        }
        void loadProfile(data.session.user.id);
      } else {
        setProfile(null);
        setLoading(false);
      }
    });
    const { data: listener } = sb.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      if (!nextSession?.user) {
        setProfile(null);
        setProfileError(null);
        setMfaPending(false);
        setLoading(false);
        return;
      }
      // signIn() handles its own profile load; token refresh keeps the current profile.
      if (signingInRef.current) return;
      if (event === "TOKEN_REFRESHED" || event === "USER_UPDATED" || event === "INITIAL_SESSION") return;
      setLoading(true);
      void loadProfile(nextSession.user.id);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [loadProfile]);

  // Automatic idle lock: staff sessions end after 20 minutes without activity
  // in any open tab, and cached admin data is purged from memory.
  useEffect(() => {
    if (!session?.user) return;
    lastActivityRef.current = Date.now();
    touchStoredActivity();

    let lastWrite = Date.now();
    const markActive = () => {
      const now = Date.now();
      lastActivityRef.current = now;
      if (now - lastWrite > 15_000) {
        lastWrite = now;
        touchStoredActivity();
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === ACTIVITY_KEY && event.newValue) {
        const value = Number(event.newValue) || 0;
        if (value > lastActivityRef.current) lastActivityRef.current = value;
      }
    };
    const checkIdle = () => {
      const last = Math.max(lastActivityRef.current, readStoredActivity());
      if (Date.now() - last > IDLE_TIMEOUT_MS) {
        void signOut().then(() => {
          toast.push(t("You were signed out after 20 minutes of inactivity."), "info");
        });
      }
    };
    const onVisibility = () => {
      if (document.hidden) return;
      markActive();
      checkIdle();
    };

    const events: (keyof WindowEventMap)[] = ["pointerdown", "keydown", "touchstart", "focus"];
    events.forEach((name) => window.addEventListener(name, markActive, { passive: true }));
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisibility);
    const timer = window.setInterval(checkIdle, 30_000);
    return () => {
      events.forEach((name) => window.removeEventListener(name, markActive));
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id, signOut]);

  const signIn = useCallback(
    async (email: string, password: string): Promise<{ mfaRequired: boolean }> => {
      const sb = requireSupabase();
      signingInRef.current = true;
      try {
        const { data, error } = await sb.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });
        if (error) throw new Error(error.message);
        if (!data.session?.user) throw new Error(t("Invalid login credentials"));
        if (await needsMfaChallenge(sb)) {
          setMfaPending(true);
          setProfile(null);
          return { mfaRequired: true };
        }
        const { data: rows, error: profileErrorResult } = await sb
          .from("profiles")
          .select("*")
          .eq("id", data.session.user.id)
          .limit(1);
        if (profileErrorResult) {
          await sb.auth.signOut();
          throw new Error(profileErrorResult.message);
        }
        const nextProfile = rows?.[0] ? mapProfile(rows[0]) : null;
        if (!nextProfile || !nextProfile.isActive || !STAFF_ROLES.includes(nextProfile.role)) {
          await sb.auth.signOut();
          throw new Error(t("This account does not have active staff access."));
        }
        queryClient.clear();
        touchStoredActivity();
        lastActivityRef.current = Date.now();
        setSession(data.session);
        setProfile(nextProfile);
        setProfileError(null);
        setMfaPending(false);
        setLoading(false);
        return { mfaRequired: false };
      } finally {
        signingInRef.current = false;
      }
    },
    [queryClient],
  );

  const verifyMfa = useCallback(
    async (code: string) => {
      const sb = requireSupabase();
      const clean = code.replace(/\D/g, "").slice(0, 6);
      if (clean.length !== 6) throw new Error(t("Enter the 6-digit code from your authenticator app."));
      const factors = await sb.auth.mfa.listFactors();
      const factor = factors.data?.totp?.find((f) => f.status === "verified");
      if (!factor) throw new Error(t("No authenticator is enrolled for this account."));
      const { data, error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code: clean });
      if (error) throw new Error(error.message);
      signingInRef.current = true;
      try {
        const sessionData = data ?? (await sb.auth.getSession()).data.session;
        const user = sessionData?.user;
        if (!user) throw new Error(t("Invalid login credentials"));
        const { data: rows, error: profileErrorResult } = await sb
          .from("profiles")
          .select("*")
          .eq("id", user.id)
          .limit(1);
        if (profileErrorResult) throw new Error(profileErrorResult.message);
        const nextProfile = rows?.[0] ? mapProfile(rows[0]) : null;
        if (!nextProfile || !nextProfile.isActive || !STAFF_ROLES.includes(nextProfile.role)) {
          await sb.auth.signOut();
          throw new Error(t("This account does not have active staff access."));
        }
        queryClient.clear();
        touchStoredActivity();
        lastActivityRef.current = Date.now();
        setSession(sessionData);
        setProfile(nextProfile);
        setProfileError(null);
        setMfaPending(false);
        setLoading(false);
      } finally {
        signingInRef.current = false;
      }
    },
    [queryClient],
  );

  const cancelMfa = useCallback(async () => {
    try {
      await requireSupabase().auth.signOut();
    } catch {
      /* ignore */
    }
    setMfaPending(false);
    setSession(null);
    setProfile(null);
  }, []);

  const reloadProfile = useCallback(async () => {
    if (session?.user) await loadProfile(session.user.id);
  }, [loadProfile, session]);

  const value = useMemo<AdminAuthValue>(() => {
    const role = profile?.role;
    const isStaff = Boolean(profile?.isActive && role && STAFF_ROLES.includes(role));
    return {
      session,
      profile,
      loading,
      profileError,
      mfaPending,
      isStaff,
      canManage: isStaff && ["owner", "admin", "manager"].includes(role as string),
      canAdmin: isStaff && ["owner", "admin"].includes(role as string),
      isOwner: isStaff && role === "owner",
      signIn,
      verifyMfa,
      cancelMfa,
      signOut,
      reloadProfile,
    };
  }, [session, profile, loading, profileError, mfaPending, signIn, verifyMfa, cancelMfa, signOut, reloadProfile]);

  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

export function useAdminAuth(): AdminAuthValue {
  const context = useContext(AdminAuthContext);
  if (!context) throw new Error(t("useAdminAuth must be used inside AdminAuthProvider"));
  return context;
}

/** Full-workspace skeleton used while staff auth or lazy admin routes load. */
export function StaffSplash({ label = t("Loading workspace…") }: { label?: string }) {
  return <AdminWorkspaceSkeleton label={label} />;
}

export function RequireStaff({ children }: { children: ReactNode }) {
  const { loading, session, profile, isStaff, profileError, mfaPending, signOut } = useAdminAuth();
  if (loading) return <StaffSplash />;
  if (!session) return <Navigate to="/admin/login" replace />;
  if (mfaPending) return <Navigate to="/admin/login" replace />;
  if (profileError) {
    return (
      <div className="adm-splash">
        <Logo />
        <h2>{t("We could not load your staff profile")}</h2>
        <p>{profileError}</p>
        <button type="button" className="adm-btn primary" onClick={() => void signOut()}>
          {t("Sign out")}</button>
      </div>
    );
  }
  if (!profile || !isStaff) {
    return (
      <div className="adm-splash">
        <span className="adm-access-icon">
          <LockKeyhole />
        </span>
        <h2>{t("Staff access required")}</h2>
        <p>{t("This account does not have permission to open the operations system.")}</p>
        <div className="row">
          <button type="button" className="adm-btn ghost" onClick={() => void signOut()}>
            {t("Sign out")}</button>
          <Link className="adm-btn primary" to="/">
            {t("Back to store")}</Link>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

export function RoleGate({ min, children }: { min: "manager" | "admin" | "owner"; children: ReactNode }) {
  const { canManage, canAdmin, isOwner } = useAdminAuth();
  const allowed = min === "owner" ? isOwner : min === "admin" ? canAdmin : canManage;
  if (!allowed) {
    return (
      <div className="adm-card adm-denied">
        <span className="adm-access-icon">
          <LockKeyhole />
        </span>
        <h2>{t("You do not have access to this section")}</h2>
        <p>
          {min === "owner"
            ? t("Only the store owner can manage staff accounts.")
            : t("Your role does not include this permission. Ask the owner if you need access.")}
        </p>
        <Link to="/admin" className="adm-btn primary">
          {t("Back to dashboard")}</Link>
      </div>
    );
  }
  return <>{children}</>;
}

// Labels are English keys translated when rendered.
const DEMO_ACCOUNTS = [
  { label: "Owner", email: "admin@nefpixel.dz", password: "NefpixelAdmin!2026" },
  { label: "Manager", email: "manager@nefpixel.dz", password: "NefpixelManager!2026" },
  { label: "Support", email: "support@nefpixel.dz", password: "NefpixelSupport!2026" },
];

export function AdminLogin() {
  const { signIn, verifyMfa, cancelMfa, loading, isStaff, mfaPending } = useAdminAuth();
  const settingsQuery = usePublicSettings();
  const storeName = settingsQuery.data?.storeName ?? "NEFPIXEL";
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [show, setShow] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const codeRef = useRef<HTMLInputElement>(null);

  const localDemo = import.meta.env.DEV && isLocalRuntime;

  useEffect(() => {
    document.title = t("Staff sign in · {store} Operations", { store: storeName });
  }, [storeName]);

  useEffect(() => {
    if (mfaPending) codeRef.current?.focus();
  }, [mfaPending]);

  if (isStaff) return <Navigate to="/admin" replace />;

  function trackCapsLock(event: KeyboardEvent<HTMLInputElement>) {
    try {
      setCapsLock(event.getModifierState("CapsLock"));
    } catch {
      /* older browsers */
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || loading) return;
    setError("");
    const cleanEmail = email.trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      setError(t("Enter a valid work email address."));
      return;
    }
    if (!password || password.length > 128) {
      setError(t("Enter your password."));
      return;
    }
    setBusy(true);
    try {
      const result = await signIn(cleanEmail, password);
      if (result.mfaRequired) {
        setPassword("");
        setCode("");
        return;
      }
      navigate("/admin", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (!/^\d{6}$/.test(code)) {
      setError(t("Enter the 6-digit code from your authenticator app."));
      return;
    }
    setBusy(true);
    try {
      await verifyMfa(code);
      navigate("/admin", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="adm-login">
      <div className="adm-login-card">
        <div className="adm-login-brand">
          <Logo name={storeName} logoUrl={settingsQuery.data?.logoUrl} />
          <div className="adm-login-brand-side">
            <span>{t("Staff")}</span>
            <AdminLanguageSwitch />
          </div>
        </div>

        {mfaPending ? (
          <>
            <div className="adm-login-heading">
              <h1>{t("Two-step verification")}</h1>
              <p>{t("Enter the 6-digit code from your authenticator app to finish signing in.")}</p>
            </div>
            <form onSubmit={submitCode} className="adm-form adm-login-form" noValidate>
              <label>
                {t("Authentication code")}<input
                  ref={codeRef}
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                    setError("");
                  }}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  dir="ltr"
                  className="adm-code-input"
                  disabled={busy}
                  aria-invalid={Boolean(error)}
                />
              </label>
              {error && (
                <div className="adm-login-error" role="alert">
                  <AlertTriangle />
                  <p>{error}</p>
                </div>
              )}
              <button type="submit" className="adm-btn primary lg adm-login-submit" disabled={busy} aria-busy={busy}>
                {busy ? t("Verifying…") : t("Verify and sign in")}
                <ArrowRight className="adm-flip-rtl" />
              </button>
              <button
                type="button"
                className="adm-btn ghost"
                disabled={busy}
                onClick={() => {
                  setError("");
                  void cancelMfa();
                }}
              >
                {t("Use another account")}</button>
            </form>
          </>
        ) : (
          <>
            <div className="adm-login-heading">
              <h1>{t("Sign in")}</h1>
              <p>{t("Use the staff account the store owner created for you.")}</p>
            </div>

            <form onSubmit={submit} className="adm-form adm-login-form" noValidate>
              <label>
                {t("Work email")}<input
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError("");
                  }}
                  required
                  autoComplete="username"
                  inputMode="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={254}
                  placeholder="you@nefpixel.dz"
                  autoFocus
                  disabled={loading || busy}
                  aria-invalid={Boolean(error)}
                />
              </label>
              <label>
                {t("Password")}<span className="adm-password">
                  <input
                    type={show ? "text" : "password"}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError("");
                    }}
                    onKeyDown={trackCapsLock}
                    onKeyUp={trackCapsLock}
                    onBlur={() => setCapsLock(false)}
                    required
                    autoComplete="current-password"
                    maxLength={128}
                    placeholder={t("Your password")}
                    disabled={loading || busy}
                    aria-invalid={Boolean(error)}
                  />
                  <button
                    type="button"
                    aria-label={show ? t("Hide password") : t("Show password")}
                    aria-pressed={show}
                    title={show ? t("Hide password") : t("Show password")}
                    onClick={() => setShow((value) => !value)}
                  >
                    {show ? <EyeOff /> : <Eye />}
                  </button>
                </span>
                {capsLock && (
                  <small className="adm-caps-warning" role="status">
                    {t("Caps Lock is on.")}</small>
                )}
              </label>

              {error && (
                <div className="adm-login-error" role="alert">
                  <AlertTriangle />
                  <p>{error}</p>
                </div>
              )}

              <button
                type="submit"
                className="adm-btn primary lg adm-login-submit"
                disabled={loading || busy}
                aria-busy={loading || busy}
              >
                {loading ? t("Checking session…") : busy ? t("Signing in…") : t("Sign in")}
                <ArrowRight className="adm-flip-rtl" />
              </button>
            </form>

            <p className="adm-login-guest">
              {t("Shopping as a customer? No account is needed.")}{" "}
              <Link to="/">{t("Browse the store")}</Link> {t("or")} <Link to="/track">{t("track an order")}</Link>.
            </p>

            {localDemo && (
              <div className="adm-demo">
                <b>{t("Local demo accounts")}</b>
                <div className="adm-demo-list">
                  {DEMO_ACCOUNTS.map((account) => (
                    <button
                      key={account.email}
                      type="button"
                      onClick={() => {
                        setEmail(account.email);
                        setPassword(account.password);
                        setError("");
                      }}
                    >
                      <span>{t(account.label)}</span>
                      <small>{account.email}</small>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        <div className="adm-login-foot">
          <Link to="/">{t("← Back to store")}</Link>
          <span>{t("Staff only · Accounts are created by the owner")}</span>
        </div>
      </div>
    </div>
  );
}
