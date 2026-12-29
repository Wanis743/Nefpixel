// Points Vercel Preview environment variables at a STAGING Supabase project so preview branches
// never write test orders into the production database.
// Does NOT touch Production environment variables.
//
// Usage:
//   node scripts/setup-staging-env.mjs --url https://<staging-ref>.supabase.co --anon <staging-anon-key>
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const argVal = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};

function findVercelToken() {
  if (process.env.VERCEL_TOKEN) return process.env.VERCEL_TOKEN;
  const candidates = [
    process.env.APPDATA ? path.join(process.env.APPDATA, "com.vercel.cli/Data/auth.json") : "",
    path.join(os.homedir(), ".local/share/com.vercel.cli/auth.json"),
    path.join(os.homedir(), "Library/Application Support/com.vercel.cli/auth.json"),
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        const j = JSON.parse(fs.readFileSync(p, "utf8"));
        if (j.token) return j.token;
      } catch { /* ignore */ }
    }
  }
  return "";
}

const stagingUrl = (argVal("--url") || "").replace(/\/$/, "");
const stagingAnon = argVal("--anon") || "";
const projFile = path.join(root, ".vercel/project.json");
const projJson = fs.existsSync(projFile) ? JSON.parse(fs.readFileSync(projFile, "utf8")) : {};
const projectId = argVal("--project") || projJson.projectId || process.env.VERCEL_PROJECT_ID || "";
const teamId = projJson.orgId || process.env.VERCEL_ORG_ID || "";
const token = findVercelToken();

if (!stagingUrl || !stagingAnon || !projectId || !token) {
  console.error("Usage: node scripts/setup-staging-env.mjs --url https://<staging>.supabase.co --anon <anon-key> [--project prj_...]");
  if (!token) console.error("Vercel token not found (set VERCEL_TOKEN or run `npx vercel login`).");
  process.exit(2);
}

// Safety: refuse to set preview URL equal to current production URL.
const qs = teamId ? `?teamId=${encodeURIComponent(teamId)}` : "";
const listRes = await fetch(`https://api.vercel.com/v9/projects/${projectId}/env${qs}`, {
  headers: { Authorization: `Bearer ${token}` },
});
if (!listRes.ok) {
  console.error(`Vercel API error (${listRes.status}):`, await listRes.text());
  process.exit(1);
}
const envList = (await listRes.json()).env || [];
const prodUrlEntry = envList.find((e) => e.key === "VITE_SUPABASE_URL" && (e.target || []).includes("production"));
if (prodUrlEntry && String(prodUrlEntry.value || "").trim() === stagingUrl) {
  console.error("Refusing: staging URL equals the current Production VITE_SUPABASE_URL. Supply a separate staging Supabase project.");
  process.exit(1);
}

for (const [key, value] of [["VITE_SUPABASE_URL", stagingUrl], ["VITE_SUPABASE_ANON_KEY", stagingAnon]]) {
  const existingPreviewOnly = envList.filter((e) => e.key === key && !(e.target || []).includes("production") && (e.target || []).includes("preview"));
  for (const entry of existingPreviewOnly) {
    await fetch(`https://api.vercel.com/v9/projects/${projectId}/env/${entry.id}${qs}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
  }
  const r = await fetch(`https://api.vercel.com/v10/projects/${projectId}/env${qs}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      key,
      value,
      type: key.includes("ANON") ? "encrypted" : "plain",
      target: ["preview"],
      comment: "Staging Supabase for preview deployments (set by setup-staging-env.mjs)",
    }),
  });
  if (!r.ok) {
    console.error(`Failed to set ${key} for preview (${r.status}):`, await r.text());
    process.exit(1);
  }
  console.log(`Updated Vercel Preview env ${key} (Production untouched).`);
}
console.log("\nNote: Preview env vars target-only 'preview'. If an existing env var has target ['production','preview'],");
console.log("split it in Vercel Project Settings -> Environment Variables so Preview uses ONLY the staging project.");
