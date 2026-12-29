// Logical backup of all public.* tables via service_role-only RPCs.
// Produces a checksummed gzip JSONL archive + .sha256 sidecar, optionally GPG-encrypted,
// records the run in private.backup_runs (visible in Admin -> Settings -> System & backups),
// and verifies the archive by restoring it into an in-memory PGlite instance (unless --no-verify).
//
// Usage:
//   npm run backup                     # reads VITE_SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY from env / .env.local
//   node scripts/backup-db.mjs --out .local-data/backups --no-verify
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tableRowsDigest, sha256Hex, BACKUP_FORMAT } from "./lib/backupFormat.mjs";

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

const args = process.argv.slice(2);
const argVal = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/$/, "");
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";
const outDir = path.resolve(root, argVal("--out") || process.env.BACKUP_DIR || ".local-data/backups");
const doVerify = !args.includes("--no-verify");
const gpgPass = process.env.BACKUP_GPG_PASSPHRASE || argVal("--gpg-passphrase") || "";

if (!url || !serviceKey) {
  console.error("Missing SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(2);
}

async function rpc(fn, body = {}) {
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${fn} failed (${res.status}): ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function recordRun(fields) {
  try {
    await rpc("admin_record_backup_run", {
      p_status: fields.status,
      p_file_name: fields.fileName || "",
      p_size_bytes: fields.sizeBytes || 0,
      p_tables_count: fields.tablesCount || 0,
      p_total_rows: fields.totalRows || 0,
      p_sha256: fields.sha256 || "",
      p_error: fields.error || "",
    });
  } catch (err) {
    console.warn("Could not record backup run in database:", err.message);
  }
}

const started = Date.now();
let finalFileName = "";
try {
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
  const baseName = `nefpixel-backup-${stamp}.npbackup.jsonl.gz`;
  const outPath = path.join(outDir, baseName);
  const tmpPayload = path.join(outDir, `.tmp-${baseName}.ndjson`);

  console.log(`Backing up ${url} ...`);
  const manifest = await rpc("admin_backup_manifest", {});
  const tables = manifest?.tables || [];
  console.log(`Manifest: ${tables.length} public tables, ${manifest?.total_rows ?? "?"} total rows.`);

  const ws = fs.createWriteStream(tmpPayload, { encoding: "utf8" });
  const writeLine = (obj) =>
    new Promise((resolve, reject) => {
      const ok = ws.write(JSON.stringify(obj) + "\n", (err) => (err ? reject(err) : undefined));
      if (ok) resolve();
      else ws.once("drain", resolve);
    });

  const tableStats = [];
  for (const t of tables) {
    const allRows = [];
    let offset = 0;
    while (true) {
      const batch = await rpc("admin_backup_export_table", { p_table: t.name, p_offset: offset, p_limit: 1000 });
      const rows = Array.isArray(batch) ? batch : [];
      allRows.push(...rows);
      if (rows.length < 1000) break;
      offset += rows.length;
    }
    for (let i = 0; i < allRows.length; i += 200) {
      await writeLine({ t: t.name, rows: allRows.slice(i, i + 200) });
    }
    tableStats.push({ name: t.name, count: allRows.length, sha256: tableRowsDigest(allRows), pk: t.pk || [] });
    process.stdout.write(`  ${t.name}: ${allRows.length} rows\n`);
  }
  await new Promise((resolve, reject) => ws.end((err) => (err ? reject(err) : resolve())));

  // Prepend header line and gzip into final archive.
  const header = {
    format: BACKUP_FORMAT,
    version: 1,
    created_at: new Date().toISOString(),
    source_host: new URL(url).host,
    table_count: tableStats.length,
    total_rows: tableStats.reduce((s, t) => s + t.count, 0),
    tables: tableStats,
  };
  const headerLine = Buffer.from(JSON.stringify(header) + "\n", "utf8");
  const payloadFd = fs.openSync(tmpPayload, "r");
  const archiveFd = fs.openSync(outPath, "w");
  const gz = zlib.createGzip({ level: 6 });
  const gzChunks = [];
  gz.on("data", (c) => gzChunks.push(c));
  const gzDone = new Promise((resolve, reject) => {
    gz.on("end", resolve);
    gz.on("error", reject);
  });
  gz.write(headerLine);
  const chunkSize = 4 * 1024 * 1024;
  const buf = Buffer.alloc(chunkSize);
  let readBytes;
  while ((readBytes = fs.readSync(payloadFd, buf, 0, chunkSize, null)) > 0) {
    const slice = buf.subarray(0, readBytes);
    if (!gz.write(slice)) {
      await new Promise((r) => gz.once("drain", r));
    }
  }
  gz.end();
  await gzDone;
  const archiveBytes = Buffer.concat(gzChunks);
  fs.writeSync(archiveFd, archiveBytes);
  fs.closeSync(archiveFd);
  fs.closeSync(payloadFd);
  fs.unlinkSync(tmpPayload);

  const archiveSha = sha256Hex(archiveBytes);
  fs.writeFileSync(outPath + ".sha256", `${archiveSha}  ${baseName}\n`, "utf8");

  let deliverablePath = outPath;
  let deliverableName = baseName;
  if (gpgPass) {
    const encPath = outPath + ".gpg";
    const gpg = spawnSync("gpg", [
      "--batch", "--yes", "--quiet", "--pinentry-mode", "loopback",
      "--passphrase", gpgPass, "--symmetric", "--cipher-algo", "AES256",
      "--output", encPath, outPath,
    ], { encoding: "utf8" });
    if (gpg.status !== 0) throw new Error("GPG encryption failed: " + (gpg.stderr || "gpg not available"));
    deliverablePath = encPath;
    deliverableName = path.basename(encPath);
    // Remove unencrypted archive so only encrypted backup remains on disk.
    fs.unlinkSync(outPath);
    fs.writeFileSync(encPath + ".sha256", `${sha256Hex(fs.readFileSync(encPath))}  ${deliverableName}\n`, "utf8");
  }

  const stat = fs.statSync(deliverablePath);
  const sha = sha256Hex(fs.readFileSync(deliverablePath));
  await recordRun({
    status: "success",
    fileName: deliverableName,
    sizeBytes: stat.size,
    tablesCount: tableStats.length,
    totalRows: header.total_rows,
    sha256: sha,
  });

  console.log(`\nBackup written: ${deliverablePath} (${(stat.size / 1024 / 1024).toFixed(2)} MB, sha256=${sha.slice(0, 16)}...)`);

  if (doVerify) {
    console.log("\nVerifying backup by restoring into a fresh in-memory PostgreSQL (PGlite)...");
    const { verifyBackupFile } = await import("./verify-backup.mjs");
    const report = await verifyBackupFile(deliverablePath, { gpgPassphrase: gpgPass, root });
    if (!report.ok) {
      console.error("Backup verification FAILED:/n" + report.errors.join("\n"));
      await recordRun({ status: "failed", fileName: deliverableName, error: "Verification failed: " + report.errors[0] });
      process.exit(1);
    }
    console.log(`Verification PASSED: ${report.tables.length} tables, ${report.totalRows} rows restored with 0 mismatches and 0 FK orphans.`);
  }

  // Keep only the last 14 local backups in the output directory to avoid unbounded disk growth.
  const all = fs.readdirSync(outDir).filter((f) => f.includes(".npbackup.jsonl.gz") && !f.endsWith(".sha256")).sort();
  while (all.length > 14) {
    const oldest = all.shift();
    for (const suffix of ["", ".sha256"]) {
      const p = path.join(outDir, oldest + suffix);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
  }
  console.log(`Completed in ${((Date.now() - started) / 1000).toFixed(1)}s.`);
} catch (err) {
  console.error("BACKUP FAILED:", err.message);
  await recordRun({ status: "failed", fileName: finalFileName, error: String(err.message || err) });
  process.exit(1);
}
