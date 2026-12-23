// NEFPIXEL staff-admin Edge Function
// Owner-only staff account management. The service-role key never leaves the
// function: the caller's JWT is verified against GoTrue and their profile must
// be an active owner before any auth.users record is created, changed or removed.
//
// Actions (POST JSON):
//   { action: "list" }
//   { action: "create", email, password, fullName, role }
//   { action: "update", userId, fullName?, role?, isActive?, password? }
//   { action: "delete", userId }

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const ROLES = ["support", "manager", "admin", "owner"];

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

const clean = (value: unknown, max: number): string =>
  String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

const emailOk = (value: string): boolean =>
  value.length <= 254 && /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$/.test(value);

function passwordProblem(pw: unknown): string {
  if (typeof pw !== "string" || pw.length < 12 || pw.length > 128) return "Staff passwords must be 12–128 characters.";
  if (/^(password|123456|azerty|qwerty|admin|welcome)/i.test(pw)) return "Choose a less predictable password.";
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return "Use at least one letter and one number in the password.";
  return "";
}

const env = (name: string): string => {
  const value = (globalThis as { Deno?: { env: { get: (key: string) => string | undefined } } }).Deno?.env.get(name);
  if (!value) throw new Error(`Missing function secret ${name}`);
  return value;
};

interface AuthUser {
  id: string;
  email?: string;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
  last_sign_in_at?: string | null;
  banned_until?: string | null;
  created_at?: string;
}

interface ProfileRow {
  id: string;
  email: string | null;
  full_name: string | null;
  role: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Method not allowed." });

  const supabaseUrl = env("SUPABASE_URL").replace(/\/$/, "");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = env("SUPABASE_ANON_KEY");

  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return json(401, { error: "Sign in required." });

  // 1. Verify the caller's JWT with GoTrue (never trust unverified claims).
  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: anonKey },
  });
  if (!userRes.ok) return json(401, { error: "Your session has expired. Please sign in again." });
  const caller = (await userRes.json()) as AuthUser;

  const serviceHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
  };

  async function rest(path: string, init: RequestInit = {}): Promise<Response> {
    return fetch(`${supabaseUrl}/rest/v1/${path}`, {
      ...init,
      headers: { ...serviceHeaders, ...(init.headers || {}) },
    });
  }

  // 2. The caller must be an active owner.
  const callerProfileRes = await rest(`profiles?id=eq.${encodeURIComponent(caller.id)}&select=*`);
  const callerProfiles = callerProfileRes.ok ? ((await callerProfileRes.json()) as ProfileRow[]) : [];
  const callerProfile = callerProfiles[0];
  if (!callerProfile || !callerProfile.is_active || callerProfile.role !== "owner") {
    return json(403, { error: "Only the owner can manage staff accounts." });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json(400, { error: "Invalid request body." });
  }
  const action = String(body.action || "");

  const toAccount = (row: ProfileRow, auth?: AuthUser | null) => ({
    id: row.id,
    email: row.email || auth?.email || "",
    fullName: row.full_name || "",
    role: row.role,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastSignInAt: auth?.last_sign_in_at ?? null,
    locked: Boolean(auth?.banned_until && new Date(auth.banned_until).getTime() > Date.now()),
  });

  async function listAuthUsers(): Promise<Map<string, AuthUser>> {
    const map = new Map<string, AuthUser>();
    for (let page = 1; page <= 20; page++) {
      const res = await fetch(`${supabaseUrl}/auth/v1/admin/users?page=${page}&per_page=1000`, {
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      });
      if (!res.ok) break;
      const data = (await res.json()) as { users?: AuthUser[] };
      const users = data.users || [];
      for (const user of users) map.set(user.id, user);
      if (users.length < 1000) break;
    }
    return map;
  }

  async function countActiveOwners(): Promise<number> {
    const res = await rest("profiles?role=eq.owner&is_active=eq.true&select=id");
    if (!res.ok) return 0;
    return ((await res.json()) as unknown[]).length;
  }

  try {
    if (action === "list") {
      const [profilesRes, users] = await Promise.all([
        rest("profiles?select=*&order=created_at.asc"),
        listAuthUsers(),
      ]);
      const profiles = profilesRes.ok ? ((await profilesRes.json()) as ProfileRow[]) : [];
      return json(200, { accounts: profiles.map((row) => toAccount(row, users.get(row.id))) });
    }

    if (action === "create") {
      const email = clean(body.email, 254).toLowerCase();
      const fullName = clean(body.fullName, 120);
      const role = String(body.role || "");
      const password = body.password;
      if (!emailOk(email)) return json(400, { error: "Enter a valid work email address." });
      if (fullName.length < 2) return json(400, { error: "Enter the staff member’s full name." });
      if (!ROLES.includes(role)) return json(400, { error: "Invalid role." });
      const pwProblem = passwordProblem(password);
      if (pwProblem) return json(400, { error: pwProblem });

      const createRes = await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
        method: "POST",
        headers: serviceHeaders,
        body: JSON.stringify({
          email,
          password,
          email_confirm: true,
          user_metadata: { full_name: fullName },
          app_metadata: { nefpixel_role: role },
        }),
      });
      const created = (await createRes.json().catch(() => ({}))) as AuthUser & { msg?: string; message?: string; code?: string };
      if (!createRes.ok || !created.id) {
        const msg = String(created.msg || created.message || "");
        if (/already|registered|exists/i.test(msg)) {
          return json(409, { error: "A staff account with this email already exists." });
        }
        return json(400, { error: "The staff account could not be created. Check the email and password." });
      }

      // The auth trigger normally creates the profile; upsert keeps it robust.
      const profileRes = await rest("profiles?on_conflict=id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify({ id: created.id, email, full_name: fullName, role, is_active: true }),
      });
      if (!profileRes.ok) {
        await fetch(`${supabaseUrl}/auth/v1/admin/users/${created.id}`, {
          method: "DELETE",
          headers: serviceHeaders,
        }).catch(() => undefined);
        return json(500, { error: "The staff profile could not be created. Please try again." });
      }
      const profileRows = (await profileRes.json()) as ProfileRow[];
      return json(200, { account: toAccount(profileRows[0], created) });
    }

    if (action === "update") {
      const userId = String(body.userId || "");
      if (!/^[0-9a-f-]{36}$/i.test(userId)) return json(400, { error: "Invalid staff account." });
      const targetRes = await rest(`profiles?id=eq.${encodeURIComponent(userId)}&select=*`);
      const target = targetRes.ok ? ((await targetRes.json()) as ProfileRow[])[0] : undefined;
      if (!target) return json(404, { error: "Profile not found." });

      const nextRole = body.role === undefined ? target.role : String(body.role);
      const nextActive = body.isActive === undefined ? target.is_active : Boolean(body.isActive);
      const nextName = body.fullName === undefined ? target.full_name || "" : clean(body.fullName, 120);
      if (!ROLES.includes(nextRole)) return json(400, { error: "Invalid role." });
      if (nextName.length < 2) return json(400, { error: "Enter the staff member’s full name." });
      if (userId === caller.id && (nextRole !== target.role || !nextActive)) {
        return json(400, { error: "You cannot change your own role or deactivate your own account." });
      }
      if (target.role === "owner" && target.is_active && (nextRole !== "owner" || !nextActive)) {
        if ((await countActiveOwners()) <= 1) {
          return json(400, { error: "The store must keep at least one active owner." });
        }
      }

      let password: string | undefined;
      if (body.password !== undefined && body.password !== null && body.password !== "") {
        const pwProblem = passwordProblem(body.password);
        if (pwProblem) return json(400, { error: pwProblem });
        password = String(body.password);
      }

      const userRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      });
      const authUser = userRes.ok ? ((await userRes.json()) as AuthUser) : null;
      const appMetadata = { ...(authUser?.app_metadata || {}), nefpixel_role: nextRole };

      const authUpdate: Record<string, unknown> = {
        app_metadata: appMetadata,
        user_metadata: { ...(authUser?.user_metadata || {}), full_name: nextName },
        ban_duration: nextActive ? "none" : "876000h",
      };
      if (password) authUpdate.password = password;

      const updateRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
        method: "PUT",
        headers: serviceHeaders,
        body: JSON.stringify(authUpdate),
      });
      if (!updateRes.ok) {
        return json(400, { error: "The sign-in credentials could not be updated. Please try again." });
      }

      // Revoke active sessions on password reset or deactivation.
      if (password || !nextActive) {
        await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}/logout`, {
          method: "POST",
          headers: serviceHeaders,
        }).catch(() => undefined);
      }

      const profileRes = await rest(`profiles?id=eq.${encodeURIComponent(userId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ role: nextRole, is_active: nextActive, full_name: nextName }),
      });
      const profileRows = profileRes.ok ? ((await profileRes.json()) as ProfileRow[]) : [];
      const updatedUser = (await updateRes.json().catch(() => authUser)) as AuthUser;
      return json(200, { account: toAccount(profileRows[0] || { ...target, role: nextRole, is_active: nextActive, full_name: nextName }, updatedUser) });
    }

    if (action === "delete") {
      const userId = String(body.userId || "");
      if (!/^[0-9a-f-]{36}$/i.test(userId)) return json(400, { error: "Invalid staff account." });
      const targetRes = await rest(`profiles?id=eq.${encodeURIComponent(userId)}&select=*`);
      const target = targetRes.ok ? ((await targetRes.json()) as ProfileRow[])[0] : undefined;
      if (!target) return json(404, { error: "Profile not found." });
      if (userId === caller.id) return json(400, { error: "You cannot delete your own account." });
      if (target.role === "owner" && target.is_active && (await countActiveOwners()) <= 1) {
        return json(400, { error: "The store must keep at least one active owner." });
      }
      const deleteRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
        method: "DELETE",
        headers: serviceHeaders,
      });
      if (!deleteRes.ok) return json(400, { error: "The staff account could not be deleted. Please try again." });
      return json(200, { ok: true });
    }

    return json(400, { error: "Unknown action." });
  } catch (error) {
    console.error("[staff-admin]", error);
    return json(500, { error: "Staff request failed. Please try again." });
  }
});
