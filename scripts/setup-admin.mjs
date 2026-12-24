// Creates (or updates) a hosted Supabase staff account and promotes it to owner.
// Usage:
//   SUPABASE_SERVICE_ROLE_KEY=... npm run setup:admin -- --email you@domain.dz --password "StrongPass!2026" --name "Your Name"
// Reads VITE_SUPABASE_URL / SUPABASE_URL from the environment or .env.local.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    const value = match[2].replace(/^["']|["']$/g, "");
    if (!(match[1] in process.env)) process.env[match[1]] = value;
  }
}
loadEnvFile(path.join(root, ".env.local"));

const args = process.argv.slice(2);
const arg = (name) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};

const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const email = arg("email") || process.env.ADMIN_EMAIL || "";
const password = arg("password") || process.env.ADMIN_PASSWORD || "";
const fullName = arg("name") || process.env.ADMIN_NAME || "Store Owner";
const role = arg("role") || "owner";

if (!url || !serviceKey) {
  console.error("Missing Supabase URL or SUPABASE_SERVICE_ROLE_KEY. Add them to .env.local or the environment.");
  process.exit(1);
}
let hostedUrl;
try {
  hostedUrl = new URL(url);
} catch {
  console.error("VITE_SUPABASE_URL must be a valid hosted project URL.");
  process.exit(1);
}
if (hostedUrl.protocol !== "https:" || !hostedUrl.hostname.endsWith(".supabase.co")) {
  console.error("VITE_SUPABASE_URL must be an HTTPS Supabase hosted project URL (not a local or non-Supabase endpoint).");
  process.exit(1);
}
if (!email || !password) {
  console.error('Usage: npm run setup:admin -- --email you@domain.dz --password "StrongPass!2026" --name "Your Name"');
  process.exit(1);
}
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
  console.error("Enter a valid staff email address.");
  process.exit(1);
}
if (password.length < 14 || password.length > 128) {
  console.error("Staff passwords must be 14–128 characters. Use a unique passphrase or password-manager secret.");
  process.exit(1);
}
if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
  console.error("Use upper- and lowercase letters, a number and a symbol in the password.");
  process.exit(1);
}
if (password.toLowerCase().includes(email.toLowerCase()) || /^(password|123456|azerty|qwerty)/i.test(password)) {
  console.error("Choose a less predictable password (do not reuse the email or a common pattern).");
  process.exit(1);
}
if (!["owner", "admin", "manager", "support"].includes(role)) {
  console.error("Role must be owner, admin, manager or support.");
  process.exit(1);
}

const headers = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  "Content-Type": "application/json",
};

async function api(pathname, options = {}) {
  const res = await fetch(`${url}${pathname}`, { ...options, headers: { ...headers, ...(options.headers || {}) } });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { ok: res.ok, status: res.status, body };
}

let user = null;
const created = await api("/auth/v1/admin/users", {
  method: "POST",
  body: JSON.stringify({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
    // Only the service-role Admin API can set app_metadata. The database sign-up
    // guard requires this marker before any auth user can be created.
    app_metadata: { nefpixel_role: role },
  }),
});
if (created.ok) {
  user = created.body;
  console.log(`Created auth user ${email}`);
} else {
  // The user may already exist: locate them through the admin API.
  const list = await api("/auth/v1/admin/users?page=1&per_page=1000");
  const users = Array.isArray(list.body?.users) ? list.body.users : [];
  user = users.find((u) => (u.email || "").toLowerCase() === email.toLowerCase()) || null;
  if (!user) {
    console.error("Could not create or find the user:", created.body?.msg || created.body?.message || created.status);
    process.exit(1);
  }
  console.log(`Found existing auth user ${email}`);
  const updateBody = {
    app_metadata: { ...(user.app_metadata || {}), nefpixel_role: role },
    user_metadata: { ...(user.user_metadata || {}), full_name: fullName },
  };
  if (arg("password")) updateBody.password = password;
  const updated = await api(`/auth/v1/admin/users/${user.id}`, {
    method: "PUT",
    body: JSON.stringify(updateBody),
  });
  if (!updated.ok) {
    console.error("Could not update the existing user:", updated.body?.msg || updated.body?.message);
    process.exit(1);
  }
  if (arg("password")) console.log("Updated password for existing user.");
  else console.log("Updated staff metadata for existing user.");
}

// The auth trigger creates the profile row; upsert keeps this robust if it has not run yet.
const profile = await api("/rest/v1/profiles?on_conflict=id", {
  method: "POST",
  headers: { Prefer: "resolution=merge-duplicates,return=representation" },
  body: JSON.stringify({ id: user.id, email, full_name: fullName, role, is_active: true }),
});
if (!profile.ok) {
  console.error("Could not update the staff profile:", profile.body?.message || profile.status);
  process.exit(1);
}

console.log(`\nStaff account ready: ${email} (${role}). Sign in at /admin/login.`);
