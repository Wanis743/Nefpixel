// Serves a locally built bundle (npm run build:local) with the local PostgreSQL runtime.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startLocalSupabase } from "../server/local-supabase.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.NEFPIXEL_LOCAL_PORT || 54321);
const runtime = await startLocalSupabase({ port });

const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
const child = spawn(process.execPath, [viteBin, "preview", ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, NEFPIXEL_LOCAL_PORT: String(port) },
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
    await runtime.close();
  } catch {
    /* already closed */
  }
  process.exit(code);
}
process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));
child.on("exit", (code) => void shutdown(code ?? 0));
