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

function configuredAllowedOrigins(): Set<string> {
  const raw = (globalThis as { Deno?: { env: { get: (key: string) => string | undefined } } }).Deno?.env.get("STAFF_ADMIN_ALLOWED_ORIGINS") || "";
  const origins = new Set<string>();
  for (const candidate of raw.split(",").map((value) => value.trim()).filter(Boolean)) {
    try {
      const parsed = new URL(candidate);
      const safeProtocol = parsed.protocol === "https:" ||
        (parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname));
      if (safeProtocol && parsed.origin === candidate && !parsed.username && !parsed.password) origins.add(parsed.origin);
    } catch {
      // Invalid origin entries are ignored; an empty allowlist denies browser origins.
    }
  }
  return origins;
}

function requestOriginAllowed(req: Request): boolean {
  const origin = req.headers.get("Origin");
  if (!origin) return true; // Non-browser clients still require a verified owner JWT.
  return configuredAllowedOrigins().has(origin);
}

function corsHeaders(req: Request): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
  };
  const origin = req.headers.get("Origin");
  if (origin && requestOriginAllowed(req)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

const ROLES = ["support", "manager", "admin", "owner"];

function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", Pragma: "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" },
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
  if (typeof pw !== "string" || pw.length < 14 || pw.length > 128) return "Staff passwords must be 14–128 characters.";
  if (/^(password|123456|azerty|qwerty|admin|welcome)/i.test(pw)) return "Choose a less predictable password.";
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/[0-9]/.test(pw) || !/[^A-Za-z0-9]/.test(pw)) {
    return "Use upper- and lowercase letters, a number and a symbol in the password.";
  }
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
  if (!requestOriginAllowed(req)) {
    return new Response(null, { status: 403, headers: { Vary: "Origin", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" } });
  }
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, 405, { error: "Method not allowed." });
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get("Content-Type") || "")) {
    return json(req, 415, { error: "Content-Type must be application/json." });
  }

  const supabaseUrl = env("SUPABASE_URL").replace(/\/$/, "");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = env("SUPABASE_ANON_KEY");

  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return json(req, 401, { error: "Sign in required." });

  // 1. Verify the caller's JWT with GoTrue (never trust unverified claims).
  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: anonKey },
  });
  if (!userRes.ok) return json(req, 401, { error: "Your session has expired. Please sign in again." });
  const caller = (await userRes.json()) as AuthUser;

  // Check role and mandatory AAL2/TOTP assurance using the caller JWT, not service credentials.
  const ownerCheckRes = await fetch(`${supabaseUrl}/rest/v1/rpc/is_owner`, {
    headers: { Authorization: `Bearer ${token}`, apikey: anonKey },
  });
  if (!ownerCheckRes.ok) {
    return json(req, 502, { error: "The owner assurance check could not be completed. Please try again." });
  }
  const ownerCheck = await ownerCheckRes.json().catch(() => false);
  if (ownerCheck !== true) {
    return json(req, 403, { error: "An active owner session with the required verification is needed." });
  }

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
  if (!callerProfileRes.ok) {
    return json(req, 502, { error: "The staff authorization check could not be completed. Please try again." });
  }
  const callerProfiles = (await callerProfileRes.json()) as ProfileRow[];
  const callerProfile = callerProfiles[0];
  if (!callerProfile || !callerProfile.is_active || callerProfile.role !== "owner") {
    return json(req, 403, { error: "Only the owner can manage staff accounts." });
  }

  let body: Record<string, unknown>;
  try {
    const rawBody = await req.text();
    if (new TextEncoder().encode(rawBody).byteLength > 16 * 1024) {
      return json(req, 413, { error: "Request body is too large." });
    }
    const parsed = JSON.parse(rawBody) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return json(req, 400, { error: "Invalid request body." });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return json(req, 400, { error: "Invalid request body." });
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
      if (!res.ok) throw new Error("Auth user listing failed.");
      const data = (await res.json()) as { users?: AuthUser[] };
      if (!Array.isArray(data.users)) throw new Error("Auth user listing returned an invalid response.");
      const users = data.users;
      for (const user of users) map.set(user.id, user);
      if (users.length < 1000) break;
      if (page === 20) throw new Error("Auth user listing exceeded the safe pagination limit.");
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
      if (!profilesRes.ok) {
        return json(req, 502, { error: "Staff profiles could not be loaded. Please try again." });
      }
      const profiles = (await profilesRes.json()) as ProfileRow[];
      return json(req, 200, { accounts: profiles.map((row) => toAccount(row, users.get(row.id))) });
    }

    if (action === "create") {
      const email = clean(body.email, 254).toLowerCase();
      const fullName = clean(body.fullName, 120);
      const role = String(body.role || "");
      const password = body.password;
      if (!emailOk(email)) return json(req, 400, { error: "Enter a valid work email address." });
      if (fullName.length < 2) return json(req, 400, { error: "Enter the staff member’s full name." });
      if (!ROLES.includes(role)) return json(req, 400, { error: "Invalid role." });
      const pwProblem = passwordProblem(password);
      if (pwProblem) return json(req, 400, { error: pwProblem });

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
          return json(req, 409, { error: "A staff account with this email already exists." });
        }
        return json(req, 400, { error: "The staff account could not be created. Check the email and password." });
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
        return json(req, 500, { error: "The staff profile could not be created. Please try again." });
      }
      const profileRows = (await profileRes.json()) as ProfileRow[];
      if (!profileRows[0]) {
        await fetch(`${supabaseUrl}/auth/v1/admin/users/${created.id}`, {
          method: "DELETE",
          headers: serviceHeaders,
        }).catch(() => undefined);
        return json(req, 502, { error: "The staff profile could not be verified. The new sign-in account was rolled back where possible." });
      }
      return json(req, 200, { account: toAccount(profileRows[0], created) });
    }

    if (action === "update") {
      const userId = String(body.userId || "");
      if (!/^[0-9a-f-]{36}$/i.test(userId)) return json(req, 400, { error: "Invalid staff account." });
      const targetRes = await rest(`profiles?id=eq.${encodeURIComponent(userId)}&select=*`);
      if (!targetRes.ok) {
        return json(req, 502, { error: "The target staff profile could not be loaded. Please try again." });
      }
      const target = ((await targetRes.json()) as ProfileRow[])[0];
      if (!target) return json(req, 404, { error: "Profile not found." });

      const nextRole = body.role === undefined ? target.role : String(body.role);
      const nextActive = body.isActive === undefined ? target.is_active : Boolean(body.isActive);
      const nextName = body.fullName === undefined ? target.full_name || "" : clean(body.fullName, 120);
      if (!ROLES.includes(nextRole)) return json(req, 400, { error: "Invalid role." });
      if (nextName.length < 2) return json(req, 400, { error: "Enter the staff member’s full name." });
      if (userId === caller.id && (nextRole !== target.role || !nextActive)) {
        return json(req, 400, { error: "You cannot change your own role or deactivate your own account." });
      }
      if (target.role === "owner" && target.is_active && (nextRole !== "owner" || !nextActive)) {
        if ((await countActiveOwners()) <= 1) {
          return json(req, 400, { error: "The store must keep at least one active owner." });
        }
      }

      let password: string | undefined;
      if (body.password !== undefined && body.password !== null && body.password !== "") {
        const pwProblem = passwordProblem(body.password);
        if (pwProblem) return json(req, 400, { error: pwProblem });
        password = String(body.password);
      }

      const userRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      });
      if (!userRes.ok) {
        return json(req, 502, { error: "The sign-in account could not be loaded. Please try again." });
      }
      const authUser = (await userRes.json()) as AuthUser;
      const appMetadata = { ...(authUser.app_metadata || {}), nefpixel_role: nextRole };

      const authUpdate: Record<string, unknown> = {
        app_metadata: appMetadata,
        user_metadata: { ...(authUser.user_metadata || {}), full_name: nextName },
        ban_duration: nextActive ? "none" : "876000h",
      };
      if (password) authUpdate.password = password;

      // Commit the authoritative profile first. Never report success when this write fails.
      const profileRes = await rest(`profiles?id=eq.${encodeURIComponent(userId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ role: nextRole, is_active: nextActive, full_name: nextName }),
      });
      if (!profileRes.ok) {
        return json(req, 502, { error: "The staff profile could not be updated. No success was reported." });
      }
      const profileRows = (await profileRes.json()) as ProfileRow[];
      if (!profileRows[0]) {
        return json(req, 409, { error: "The staff profile was not updated. Please refresh and try again." });
      }

      const updateRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
        method: "PUT",
        headers: serviceHeaders,
        body: JSON.stringify(authUpdate),
      });
      if (!updateRes.ok) {
        // Compensate the profile write so its role/status does not drift from Auth metadata.
        await rest(`profiles?id=eq.${encodeURIComponent(userId)}`, {
          method: "PATCH",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({
            role: target.role,
            is_active: target.is_active,
            full_name: target.full_name,
          }),
        }).catch(() => undefined);
        return json(req, 502, { error: "The sign-in account could not be updated. The profile change was rolled back where possible." });
      }

      // Revoke active sessions on password reset or deactivation.
      if (password || !nextActive) {
        const logoutRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}/logout`, {
          method: "POST",
          headers: serviceHeaders,
        });
        if (!logoutRes.ok) {
          return json(req, 502, { error: "The account was updated, but active sessions could not be revoked. Please check the account before continuing." });
        }
      }

      const updatedUser = (await updateRes.json().catch(() => authUser)) as AuthUser;
      return json(req, 200, { account: toAccount(profileRows[0], updatedUser) });
    }

    if (action === "delete") {
      const userId = String(body.userId || "");
      if (!/^[0-9a-f-]{36}$/i.test(userId)) return json(req, 400, { error: "Invalid staff account." });
      const targetRes = await rest(`profiles?id=eq.${encodeURIComponent(userId)}&select=*`);
      if (!targetRes.ok) {
        return json(req, 502, { error: "The target staff profile could not be loaded. Please try again." });
      }
      const target = ((await targetRes.json()) as ProfileRow[])[0];
      if (!target) return json(req, 404, { error: "Profile not found." });
      if (userId === caller.id) return json(req, 400, { error: "You cannot delete your own account." });
      if (target.role === "owner" && target.is_active && (await countActiveOwners()) <= 1) {
        return json(req, 400, { error: "The store must keep at least one active owner." });
      }
      const logoutRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}/logout`, {
        method: "POST",
        headers: serviceHeaders,
      });
      if (!logoutRes.ok) {
        return json(req, 502, { error: "The staff sessions could not be revoked. The account was not deleted." });
      }
      const deleteRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
        method: "DELETE",
        headers: serviceHeaders,
      });
      if (!deleteRes.ok) return json(req, 400, { error: "The staff account could not be deleted. Please try again." });
      return json(req, 200, { ok: true });
    }

    return json(req, 400, { error: "Unknown action." });
  } catch (error) {
    console.error("[staff-admin]", error);
    return json(req, 500, { error: "Staff request failed. Please try again." });
  }
});
