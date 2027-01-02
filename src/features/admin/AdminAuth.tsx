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
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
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
  mfaSetupRequired: boolean;
  mfaEnrollment: { factorId: string; qrCode: string; secret: string } | null;
  startMfaSetup: () => Promise<void>;
  verifyMfaSetup: (code: string) => Promise<void>;
  isStaff: boolean;
  canManage: boolean;
  canAdmin: boolean;
  isOwner: boolean;
  signIn: (email: string, password: string) => Promise<{ mfaRequired: boolean; mfaSetupRequired: boolean }>;
  verifyMfa: (code: string) => Promise<void>;
  cancelMfa: () => Promise<void>;
  skipOwnerMfa: () => Promise<void>;
  signOut: () => Promise<void>;
  reloadProfile: () => Promise<void>;
}

const AdminAuthContext = createContext<AdminAuthValue | null>(null);

/** Public storefront cache keys that must survive staff auth state transitions. */
const PUBLIC_QUERY_KEYS = new Set(["storefront", "public-settings", "legal-page"]);

/**
 * Purges cached staff/admin data without cancelling or removing in-flight public
 * storefront queries. (A global queryClient.clear() on INITIAL_SESSION used to
 * destroy the anonymous visitor's storefront query mid-fetch, leaving it stuck.)
 */
function clearAdminCache(queryClient: QueryClient): void {
  queryClient.removeQueries({
    predicate: (query) => !PUBLIC_QUERY_KEYS.has(String(query.queryKey[0])),
  });
}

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
  const { data, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw new Error(error.message);
  if (!data || data.nextLevel !== "aal2") {
    throw new Error("Two-step verification status could not be confirmed. Please sign in again.");
  }
  return data.currentLevel !== "aal2";
}

async function inspectMfaGate(sb: ReturnType<typeof requireSupabase>): Promise<{ setup: boolean; challenge: boolean }> {
  // The local PGlite runtime is isolated from production and carries a local-only AAL2 claim.
  if (isLocalRuntime) return { setup: false, challenge: false };
  const { data, error } = await sb.auth.mfa.listFactors();
  if (error) throw new Error(error.message);
  const verifiedTotp = data?.totp?.some((factor) => factor.status === "verified");
  const needsSetup = !verifiedTotp;
  const needsChallenge = verifiedTotp ? await needsMfaChallenge(sb) : false;
  if (needsSetup || needsChallenge) {
    // Owner-only temporary break-glass window (validated and expired server-side).
    const { data: skipExp } = await sb.rpc("get_owner_mfa_skip");
    if (skipExp && new Date(String(skipExp)).getTime() > Date.now()) {
      return { setup: false, challenge: false };
    }
  }
  if (needsSetup) return { setup: true, challenge: false };
  return { setup: false, challenge: needsChallenge };
}

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [mfaPending, setMfaPending] = useState(false);
  const [mfaSetupRequired, setMfaSetupRequired] = useState(false);
  const [mfaEnrollment, setMfaEnrollment] = useState<{ factorId: string; qrCode: string; secret: string } | null>(null);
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
        clearAdminCache(queryClient);
        await sb.auth.signOut();
        setSession(null);
        setProfile(null);
        setProfileError(null);
        return;
      }
      setProfile(nextProfile);
      setProfileError(null);
    } catch (err) {
      clearAdminCache(queryClient);
      setProfile(null);
      setProfileError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [queryClient]);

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
    setMfaSetupRequired(false);
    setMfaEnrollment(null);
    clearAdminCache(queryClient);
  }, [queryClient]);

  useEffect(() => {
    const sb = supabase;
    if (!sb) {
      setLoading(false);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const { data, error } = await sb.auth.getSession();
        if (error) throw new Error(error.message);
        if (!active) return;
        setSession(data.session);
        setProfileError(null);
        if (data.session?.user) {
          const gate = await inspectMfaGate(sb);
          if (!active) return;
          if (gate.setup) {
            clearAdminCache(queryClient);
            setProfile(null);
            setMfaPending(false);
            setMfaSetupRequired(true);
            setLoading(false);
            return;
          }
          if (gate.challenge) {
            clearAdminCache(queryClient);
            setProfile(null);
            setMfaSetupRequired(false);
            setMfaPending(true);
            setLoading(false);
            return;
          }
          setMfaSetupRequired(false);
          setMfaPending(false);
          if (active) void loadProfile(data.session.user.id);
        } else {
          setProfile(null);
          setLoading(false);
        }
      } catch (err) {
        if (!active) return;
        clearAdminCache(queryClient);
        await sb.auth.signOut().catch(() => undefined);
        setSession(null);
        setProfile(null);
        setMfaPending(false);
        setMfaSetupRequired(false);
        setMfaEnrollment(null);
        setProfileError(errorMessage(err));
        setLoading(false);
      }
    })();
    const { data: listener } = sb.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      if (!nextSession?.user) {
        clearAdminCache(queryClient);
        clearStoredActivity();
        setProfile(null);
        setProfileError(null);
        setMfaPending(false);
        setMfaSetupRequired(false);
        setMfaEnrollment(null);
        setLoading(false);
        return;
      }
      // signIn() handles its own profile load; token refresh keeps the current profile.
      if (signingInRef.current) return;
      if (event === "TOKEN_REFRESHED" || event === "USER_UPDATED" || event === "INITIAL_SESSION") return;
      setLoading(true);
      void (async () => {
        try {
          const gate = await inspectMfaGate(sb);
          if (gate.setup) {
            clearAdminCache(queryClient);
            setProfile(null);
            setMfaPending(false);
            setMfaSetupRequired(true);
            setLoading(false);
            return;
          }
          if (gate.challenge) {
            clearAdminCache(queryClient);
            setProfile(null);
            setMfaSetupRequired(false);
            setMfaPending(true);
            setLoading(false);
            return;
          }
          setMfaPending(false);
          setMfaSetupRequired(false);
          await loadProfile(nextSession.user.id);
        } catch (err) {
          clearAdminCache(queryClient);
          await sb.auth.signOut().catch(() => undefined);
          setSession(null);
          setProfile(null);
          setMfaPending(false);
          setMfaSetupRequired(false);
          setMfaEnrollment(null);
          setProfileError(errorMessage(err));
          setLoading(false);
        }
      })();
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [loadProfile, queryClient]);

  // Automatic idle lock: staff sessions end after 20 minutes without activity
  // in any open tab, and cached admin data is purged from memory.
  useEffect(() => {
    if (!session?.user) return;
    const now = Date.now();
    const storedActivity = readStoredActivity();
    // Preserve the inactivity clock across reloads; do not grant a fresh window just
    // because a staff member refreshes an unattended page.
    lastActivityRef.current = storedActivity > 0 ? storedActivity : now;
    if (!storedActivity) touchStoredActivity();

    let lastWrite = now;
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
      // Returning to a tab is not proof of user activity; check the old timestamp first.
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
    async (email: string, password: string): Promise<{ mfaRequired: boolean; mfaSetupRequired: boolean }> => {
      const sb = requireSupabase();
      signingInRef.current = true;
      try {
        setProfileError(null);
        const { data, error } = await sb.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });
        if (error) throw new Error(error.message);
        if (!data.session?.user) throw new Error(t("Invalid login credentials"));
        const gate = await inspectMfaGate(sb);
        if (gate.setup) {
          clearAdminCache(queryClient);
          setSession(data.session);
          setProfile(null);
          setMfaPending(false);
          setMfaSetupRequired(true);
          setMfaEnrollment(null);
          setLoading(false);
          return { mfaRequired: false, mfaSetupRequired: true };
        }
        if (gate.challenge) {
          setMfaPending(true);
          setMfaSetupRequired(false);
          setMfaEnrollment(null);
          setProfile(null);
          setSession(data.session);
          setLoading(false);
          return { mfaRequired: true, mfaSetupRequired: false };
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
        clearAdminCache(queryClient);
        touchStoredActivity();
        lastActivityRef.current = Date.now();
        setSession(data.session);
        setProfile(nextProfile);
        setProfileError(null);
        setMfaPending(false);
        setMfaSetupRequired(false);
        setMfaEnrollment(null);
        setLoading(false);
        return { mfaRequired: false, mfaSetupRequired: false };
      } catch (err) {
        // Never leave a password-only session active when MFA assurance could not be verified.
        clearAdminCache(queryClient);
        await sb.auth.signOut().catch(() => undefined);
        setSession(null);
        setProfile(null);
        setMfaPending(false);
        setMfaSetupRequired(false);
        setMfaEnrollment(null);
        setLoading(false);
        throw err;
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
      if (factors.error) throw new Error(factors.error.message);
      const factor = factors.data?.totp?.find((f) => f.status === "verified");
      if (!factor) throw new Error(t("No authenticator is enrolled for this account."));
      const { data, error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code: clean });
      if (error) throw new Error(error.message);
      signingInRef.current = true;
      try {
        const sessionData = data ?? (await sb.auth.getSession()).data.session;
        const user = sessionData?.user;
        if (!user) throw new Error(t("Invalid login credentials"));
        const assurance = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
        if (assurance.error || assurance.data?.currentLevel !== "aal2") {
          throw new Error(t("Two-step verification could not be confirmed. Please try again."));
        }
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
        clearAdminCache(queryClient);
        touchStoredActivity();
        lastActivityRef.current = Date.now();
        setSession(sessionData);
        setProfile(nextProfile);
        setProfileError(null);
        setMfaPending(false);
        setMfaSetupRequired(false);
        setMfaEnrollment(null);
        setLoading(false);
      } finally {
        signingInRef.current = false;
      }
    },
    [queryClient],
  );

  const startMfaSetup = useCallback(async () => {
    if (isLocalRuntime) throw new Error(t("Two-step verification is managed by the local development runtime."));
    const sb = requireSupabase();
    const listed = await sb.auth.mfa.listFactors();
    if (listed.error) throw new Error(listed.error.message);
    const verified = listed.data?.totp?.find((factor) => factor.status === "verified");
    if (verified) {
      setMfaSetupRequired(false);
      setMfaPending(true);
      setMfaEnrollment(null);
      return;
    }
    for (const factor of (listed.data?.all ?? []).filter((entry) => entry.status !== "verified")) {
      const removed = await sb.auth.mfa.unenroll({ factorId: factor.id });
      if (removed.error) throw new Error(removed.error.message);
    }
    const { data, error } = await sb.auth.mfa.enroll({
      factorType: "totp",
      issuer: "NEFPIXEL",
      friendlyName: "NEFPIXEL staff authenticator",
    });
    if (error) throw new Error(error.message);
    if (!data?.id || !data.totp?.qr_code || !data.totp?.secret) {
      throw new Error(t("The authenticator setup could not be prepared. Please try again."));
    }
    setMfaEnrollment({ factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
  }, []);

  const verifyMfaSetup = useCallback(async (code: string) => {
    const clean = code.replace(/\D/g, "").slice(0, 6);
    if (clean.length !== 6) throw new Error(t("Enter the 6-digit code from your authenticator app."));
    const enrollment = mfaEnrollment;
    if (!enrollment) throw new Error(t("Start authenticator setup before verifying the code."));
    const sb = requireSupabase();
    signingInRef.current = true;
    try {
      const { data, error } = await sb.auth.mfa.challengeAndVerify({ factorId: enrollment.factorId, code: clean });
      if (error) throw new Error(error.message);
      const sessionData = data ?? (await sb.auth.getSession()).data.session;
      if (!sessionData?.user) throw new Error(t("Invalid login credentials"));
      const assurance = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (assurance.error || assurance.data?.currentLevel !== "aal2") {
        throw new Error(t("Two-step verification could not be confirmed. Please try again."));
      }
      const { data: rows, error: profileErrorResult } = await sb
        .from("profiles")
        .select("*")
        .eq("id", sessionData.user.id)
        .limit(1);
      if (profileErrorResult) throw new Error(profileErrorResult.message);
      const nextProfile = rows?.[0] ? mapProfile(rows[0]) : null;
      if (!nextProfile || !nextProfile.isActive || !STAFF_ROLES.includes(nextProfile.role)) {
        await sb.auth.signOut();
        throw new Error(t("This account does not have active staff access."));
      }
      clearAdminCache(queryClient);
      touchStoredActivity();
      lastActivityRef.current = Date.now();
      setSession(sessionData);
      setProfile(nextProfile);
      setProfileError(null);
      setMfaPending(false);
      setMfaSetupRequired(false);
      setMfaEnrollment(null);
      setLoading(false);
    } catch (err) {
      if (err instanceof Error && err.message.includes("does not have active staff access")) {
        setSession(null);
        setProfile(null);
        setMfaSetupRequired(false);
        setMfaEnrollment(null);
      }
      throw err;
    } finally {
      signingInRef.current = false;
    }
  }, [mfaEnrollment, queryClient]);

  const cancelMfa = useCallback(async () => {
    clearAdminCache(queryClient);
    clearStoredActivity();
    try {
      await requireSupabase().auth.signOut();
    } catch {
      /* ignore */
    }
    setMfaPending(false);
    setMfaSetupRequired(false);
    setMfaEnrollment(null);
    setSession(null);
    setProfile(null);
  }, [queryClient]);

  const skipOwnerMfa = useCallback(async () => {
    const sb = requireSupabase();
    setLoading(true);
    try {
      const { data, error } = await sb.rpc("set_owner_mfa_skip", { p_hours: 24 });
      if (error) throw new Error(error.message);
      if (!data) throw new Error(t("Temporary 2FA skip is restricted to the owner account."));
      clearAdminCache(queryClient);
      const { data: sessionData } = await sb.auth.getSession();
      const userId = sessionData.session?.user?.id || session?.user?.id;
      setMfaPending(false);
      setMfaSetupRequired(false);
      setMfaEnrollment(null);
      setProfile(null);
      setProfileError(null);
      if (userId) {
        await loadProfile(userId);
      } else {
        setLoading(false);
      }
    } catch (err) {
      setLoading(false);
      throw err;
    }
  }, [loadProfile, queryClient, session?.user?.id]);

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
      mfaSetupRequired,
      mfaEnrollment,
      startMfaSetup,
      verifyMfaSetup,
      isStaff,
      canManage: isStaff && ["owner", "admin", "manager"].includes(role as string),
      canAdmin: isStaff && ["owner", "admin"].includes(role as string),
      isOwner: isStaff && role === "owner",
      signIn,
      verifyMfa,
      cancelMfa,
      skipOwnerMfa,
      signOut,
      reloadProfile,
    };
  }, [session, profile, loading, profileError, mfaPending, mfaSetupRequired, mfaEnrollment, signIn, verifyMfa, startMfaSetup, verifyMfaSetup, cancelMfa, skipOwnerMfa, signOut, reloadProfile]);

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
  const { loading, session, profile, isStaff, profileError, mfaPending, mfaSetupRequired, signOut } = useAdminAuth();
  if (loading) return <StaffSplash />;
  if (!session) return <Navigate to="/admin/login" replace />;
  if (mfaPending || mfaSetupRequired) return <Navigate to="/admin/login" replace />;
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
  const { signIn, verifyMfa, cancelMfa, skipOwnerMfa, startMfaSetup, verifyMfaSetup, loading, isStaff, mfaPending, mfaSetupRequired, mfaEnrollment } = useAdminAuth();
  const settingsQuery = usePublicSettings();
  const storeName = settingsQuery.data?.storeName ?? "NEFPIXEL";
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setupStarting, setSetupStarting] = useState(false);
  const [show, setShow] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [skipBusy, setSkipBusy] = useState(false);
  const [error, setError] = useState("");
  const codeRef = useRef<HTMLInputElement>(null);
  const setupAttemptedRef = useRef(false);

  const localDemo = import.meta.env.DEV && isLocalRuntime;

  useEffect(() => {
    document.title = t("Staff sign in · {store} Operations", { store: storeName });
  }, [storeName]);

  useEffect(() => {
    if (mfaPending || mfaSetupRequired) codeRef.current?.focus();
  }, [mfaPending, mfaSetupRequired, mfaEnrollment]);

  useEffect(() => {
    if (!mfaSetupRequired) {
      setupAttemptedRef.current = false;
      return;
    }
    if (mfaEnrollment || setupStarting || setupAttemptedRef.current) return;
    setupAttemptedRef.current = true;
    setSetupStarting(true);
    void startMfaSetup()
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setSetupStarting(false));
  }, [mfaSetupRequired, mfaEnrollment, setupStarting, startMfaSetup]);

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
      if (result.mfaRequired || result.mfaSetupRequired) {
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

  async function submitSetupCode(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (!/^\d{6}$/.test(code)) {
      setError(t("Enter the 6-digit code from your authenticator app."));
      return;
    }
    setBusy(true);
    try {
      await verifyMfaSetup(code);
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

        {mfaSetupRequired ? (
          <>
            <div className="adm-login-heading">
              <h1>{t("Set up an authenticator app")}</h1>
              <p>{t("Your account must have two-step verification before you can access the staff workspace.")}</p>
              <p>{t("Scan this QR code with an authenticator app, then enter the 6-digit code to secure your account.")}</p>
            </div>
            {mfaEnrollment ? (
              <form onSubmit={submitSetupCode} className="adm-form adm-login-form" noValidate>
                <div className="adm-mfa-setup-preview" style={{ display: "grid", justifyItems: "center", gap: 10 }}>
                  <img src={mfaEnrollment.qrCode} alt={t("Authenticator QR code")} width={196} height={196} style={{ maxWidth: "100%", background: "#fff", padding: 8, borderRadius: 10 }} />
                  <div style={{ width: "100%", overflowWrap: "anywhere", textAlign: "center" }}>
                    <small>{t("Manual setup key")}</small>
                    <code style={{ display: "block", userSelect: "all", fontSize: 13 }}>{mfaEnrollment.secret}</code>
                  </div>
                </div>
                <label>
                  {t("Authentication code")}<input
                    ref={codeRef}
                    value={code}
                    onChange={(e) => { setCode(e.target.value.replace(/\D/g, "").slice(0, 6)); setError(""); }}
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
                {error && <div className="adm-login-error" role="alert"><AlertTriangle /><p>{error}</p></div>}
                <button type="submit" className="adm-btn primary lg adm-login-submit" disabled={busy} aria-busy={busy}>
                  {busy ? t("Verifying…") : t("Enable two-step verification and continue")}
                  <ArrowRight className="adm-flip-rtl" />
                </button>
              </form>
            ) : (
              <div className="adm-login-form">
                <p role="status">{setupStarting ? t("Preparing secure setup…") : t("The authenticator setup could not be prepared. Please try again.")}</p>
                {error && <div className="adm-login-error" role="alert"><AlertTriangle /><p>{error}</p></div>}
                <button
                  type="button"
                  className="adm-btn primary"
                  disabled={setupStarting}
                  onClick={() => {
                    setupAttemptedRef.current = true;
                    setError("");
                    setSetupStarting(true);
                    void startMfaSetup()
                      .catch((err) => setError(errorMessage(err)))
                      .finally(() => setSetupStarting(false));
                  }}
                >
                  {t("Try again")}
                </button>
              </div>
            )}
            <div className="adm-mfa-skip-box" style={{ marginTop: 16, display: "grid", gap: 8, justifyItems: "stretch" }}>
              <button
                type="button"
                className="adm-btn ghost adm-mfa-skip-btn"
                disabled={busy || skipBusy}
                onClick={() => {
                  if (skipBusy) return;
                  setError("");
                  setSkipBusy(true);
                  void skipOwnerMfa()
                    .catch((err) => setError(errorMessage(err)))
                    .finally(() => setSkipBusy(false));
                }}
              >
                {skipBusy ? t("Enabling temporary skip…") : t("Skip setup temporarily (24h, owner only)")}
              </button>
              <p className="adm-hint" style={{ textAlign: "center", margin: 0, fontSize: 12 }}>
                {t("Temporary break-glass for the owner account only: bypasses two-step verification for up to 24 hours so you can access the back office now. Logged in the audit trail — you can end it early from the admin banner.")}
              </p>
            </div>
            <button type="button" className="adm-btn ghost" disabled={busy || skipBusy} onClick={() => { setError(""); void cancelMfa(); }}>
              {t("Use another account")}
            </button>
          </>
        ) : mfaPending ? (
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
