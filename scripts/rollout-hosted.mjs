// Applies platform SQL migrations to the hosted Supabase project, deploys new Edge Functions,
// tightens Auth password settings, reloads PostgREST schema cache, and runs a verified production backup.
//
// Requires a valid Supabase Personal Access Token (SUPABASE_ACCESS_TOKEN = sbp_...).
// Get one at https://supabase.com/dashboard/account/tokens, then either:
//   1) Run locally:  SUPABASE_ACCESS_TOKEN=sbp_... npm run rollout:hosted
//      (or add SUPABASE_ACCESS_TOKEN=sbp_... to .env.local and run `npm run rollout:hosted`)
//   2) Or add SUPABASE_ACCESS_TOKEN to GitHub Actions secrets and run the "Deploy hosted backend" workflow.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const v = m[2].replace(/^["']|["']$/g, "");
    if (!(m[1] in process.env)) process.env[m[1]] = v;
  }
}
loadEnvFile(path.join(root, ".env.local"));
loadEnvFile(path.join(root, ".env"));

// Prefer a fresh token placed in .env.local over a stale SUPABASE_ACCESS_TOKEN inherited from the shell environment.
let token = (process.env.SUPABASE_ACCESS_TOKEN || "").trim();
try {
  const envFile = fs.readFileSync(path.join(root, ".env.local"), "utf8");
  const line = envFile.split(/\r?\n/).find((l) => /^\s*SUPABASE_ACCESS_TOKEN\s*=/.test(l));
  if (line) {
    const fileVal = line.replace(/^\s*SUPABASE_ACCESS_TOKEN\s*=\s*/, "").replace(/^["']|["']$/g, "").trim();
    if (fileVal) token = fileVal;
  }
} catch {
  /* no .env.local file */
}
const supabaseUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
const ref = (supabaseUrl ? new URL(supabaseUrl).host.split(".")[0] : "") || process.env.SUPABASE_PROJECT_REF || "";

if (!token || !ref) {
  console.error("Missing SUPABASE_ACCESS_TOKEN (sbp_...) or VITE_SUPABASE_URL/SUPABASE_PROJECT_REF.");
  process.exit(2);
}

const MGMT = "https://api.supabase.com/v1";
async function mgmt(pathname, method = "GET", body) {
  const res = await fetch(`${MGMT}${pathname}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Management API ${method} ${pathname} failed (${res.status}): ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}

console.log(`Checking Management API access for project ${ref}...`);
await mgmt(`/projects/${ref}`);
console.log("Token OK. Applying new SQL migrations...");

const migDir = path.join(root, "supabase/migrations");
const migrations = fs.readdirSync(migDir).filter((f) => f.endsWith(".sql") && f >= "20261227081000").sort();
if (!migrations.length) throw new Error("No platform migrations found.");

for (const file of migrations) {
  process.stdout.write(`  ${file} ... `);
  const sql = fs.readFileSync(path.join(migDir, file), "utf8");
  try {
    await mgmt(`/projects/${ref}/database/query`, "POST", { query: sql });
    console.log("OK");
  } catch (err) {
    console.log("FAILED");
    throw new Error(`Migration ${file} failed on hosted DB. Fix before continuing (frontend is deployed safely in pre-migration fallback mode).\n${err.message}`);
  }
}

await mgmt(`/projects/${ref}/database/query`, "POST", { query: "notify pgrst, 'reload schema';" });
console.log("PostgREST schema cache reload notified.");

// Tighten Auth settings (non-fatal on plan-restricted options).
try {
  await mgmt(`/projects/${ref}/config/auth`, "PATCH", {
    password_min_length: 14,
    jwt_exp: 3600,
    refresh_token_rotation_enabled: true,
    security_refresh_token_reuse_interval: 10,
  });
  console.log("Auth password min length (14), 1h JWT and refresh rotation confirmed.");
} catch (err) {
  console.warn("Auth password/JWT settings update warning:", err.message);
}
try {
  await mgmt(`/projects/${ref}/config/auth`, "PATCH", { password_hibp_enabled: true });
  console.log("Leaked-password protection (HaveIBeenPwned) enabled.");
} catch {
  console.log("Leaked-password protection (HIBP) is a Supabase Pro+ feature — left unchanged on current plan.");
}

// Deploy Edge Functions with Supabase CLI (uses SUPABASE_ACCESS_TOKEN from env).
for (const fn of ["newsletter-send", "capi-events"]) {
  console.log(`Deploying Edge Function ${fn} ...`);
  const cli = path.join(root, "node_modules", ".bin", process.platform === "win32" ? "supabase.cmd" : "supabase");
  const useLocalCli = fs.existsSync(cli);
  const cmd = useLocalCli ? cli : "npx";
  const args = useLocalCli
    ? ["functions", "deploy", fn, "--project-ref", ref, "--no-verify-jwt"]
    : ["--yes", "supabase@2.39.2", "functions", "deploy", fn, "--project-ref", ref, "--no-verify-jwt"];
  const r = spawnSync(cmd, args, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, SUPABASE_ACCESS_TOKEN: token },
    shell: process.platform === "win32" && !useLocalCli,
  });
  if (r.status !== 0) {
    console.warn(`Edge Function ${fn} deploy exited with code ${r.status}. You can deploy manually with: npx supabase functions deploy ${fn} --project-ref ${ref} --no-verify-jwt`);
  }
}

// Run a real hosted backup + full restore verification into PGlite.
if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.log("Running post-migration production backup with restore verification...");
  const b = spawnSync(process.execPath, [path.join(root, "scripts/backup-db.mjs"), "--out", path.join(root, ".local-data/backups")], {
    stdio: "inherit",
    env: { ...process.env, SUPABASE_URL: supabaseUrl },
  });
  if (b.status !== 0) throw new Error("Post-migration backup verification failed — investigate before finishing.");
  console.log("Post-migration backup verified successfully.");
} else {
  console.log("SUPABASE_SERVICE_ROLE_KEY not set — skipping immediate backup (scheduled workflow will run it).");
}

console.log("\nHosted backend rollout complete.");
