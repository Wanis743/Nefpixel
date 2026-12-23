// Typechecks and builds the app against the local Supabase-compatible runtime.
// The resulting dist/ is served by `npm run preview:local`.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LOCAL_ANON_KEY } from "../server/local-supabase.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.NEFPIXEL_LOCAL_PORT || 54321);
const env = {
  ...process.env,
  VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL || `http://127.0.0.1:${port}`,
  VITE_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY || LOCAL_ANON_KEY,
};

function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit", env });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run([path.join(root, "node_modules", "typescript", "bin", "tsc"), "--noEmit"]);
run([path.join(root, "node_modules", "vite", "bin", "vite.js"), "build", "--mode", "development"]);
