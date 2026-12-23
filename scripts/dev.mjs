// Starts the local Supabase-compatible PostgreSQL runtime and the Vite dev server.
// If .env.local points at a hosted Supabase project, the local runtime is skipped
// and Vite runs directly against that project instead.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startLocalSupabase } from "../server/local-supabase.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.NEFPIXEL_LOCAL_PORT || 54321);

function readEnvLocal() {
  const file = path.join(root, ".env.local");
  const values = {};
  if (!fs.existsSync(file)) return values;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match) values[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return values;
}

const envLocal = readEnvLocal();
const hostedUrl =
  envLocal.VITE_SUPABASE_URL && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(envLocal.VITE_SUPABASE_URL)
    ? envLocal.VITE_SUPABASE_URL
    : "";

const childEnv = { ...process.env, NEFPIXEL_LOCAL_PORT: String(port) };
let runtime = null;

if (hostedUrl) {
  console.log(`\n  Using hosted Supabase project from .env.local: ${hostedUrl}`);
  console.log("  The local PostgreSQL runtime is not started in this mode.\n");
} else {
  runtime = await startLocalSupabase({ port, reset: process.env.NEFPIXEL_LOCAL_RESET === "1" });
  console.log(`\n  Local Supabase-compatible PostgreSQL ready at ${runtime.url}`);
  console.log(`  Staff demo logins:`);
  console.log(`    Owner    ${runtime.adminEmail} / ${runtime.adminPassword}`);
  console.log(`    Manager  manager@nefpixel.dz / NefpixelManager!2026`);
  console.log(`    Support  support@nefpixel.dz / NefpixelSupport!2026\n`);
  if (!envLocal.VITE_SUPABASE_URL) {
    childEnv.VITE_SUPABASE_URL = runtime.url;
    childEnv.VITE_SUPABASE_ANON_KEY = runtime.anonKey;
  }
}

const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
const child = spawn(process.execPath, [viteBin, ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
  env: childEnv,
});

let stopping = false;
async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  try {
    child.kill();
  } catch {
    /* already stopped */
  }
  try {
    await runtime?.close();
  } catch {
    /* already closed */
  }
  process.exit(code);
}

process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));
child.on("exit", (code) => void shutdown(code ?? 0));
