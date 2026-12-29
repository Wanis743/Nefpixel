// Verifies a backup archive: checksums, row hashes, full SQL restore into fresh PGlite,
// identity sequence reset and foreign-key referential integrity.
// Usage:
//   npm run backup:verify -- --file .local-data/backups/<name>.npbackup.jsonl.gz
//   npm run backup:verify            # picks the newest archive in .local-data/backups (or --dir)
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { readBackupArchive, restoreIntoPGlite, sha256Hex } from "./lib/backupFormat.mjs";

export async function verifyBackupFile(inputPath, { gpgPassphrase = "", root = process.cwd() } = {}) {
  let fileToRead = inputPath;
  let tmpDecrypted = null;
  if (inputPath.endsWith(".gpg")) {
    const pass = gpgPassphrase || process.env.BACKUP_GPG_PASSPHRASE || "";
    if (!pass) throw new Error("Encrypted .gpg backup requires BACKUP_GPG_PASSPHRASE.");
    tmpDecrypted = path.join(os.tmpdir(), `np-verify-${Date.now()}.jsonl.gz`);
    const gpg = spawnSync("gpg", [
      "--batch", "--yes", "--quiet", "--pinentry-mode", "loopback",
      "--passphrase", pass, "--decrypt", "--output", tmpDecrypted, inputPath,
    ], { encoding: "utf8" });
    if (gpg.status !== 0) throw new Error("GPG decryption failed: " + (gpg.stderr || ""));
    fileToRead = tmpDecrypted;
  } else {
    // Verify sidecar .sha256 when present.
    const sidecar = inputPath + ".sha256";
    if (fs.existsSync(sidecar)) {
      const expectedSha = fs.readFileSync(sidecar, "utf8").trim().split(/\s+/)[0];
      const actualSha = sha256Hex(fs.readFileSync(inputPath));
      if (expectedSha !== actualSha) throw new Error(`Archive SHA-256 mismatch! expected=${expectedSha} actual=${actualSha}`);
    }
  }

  try {
    const db = new PGlite();
    await db.exec(fs.readFileSync(path.join(root, "supabase/local/auth_bootstrap.sql"), "utf8"));
    const migDir = path.join(root, "supabase/migrations");
    const files = fs.readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort();
    for (const f of files) {
      await db.exec(fs.readFileSync(path.join(migDir, f), "utf8"));
    }
    // Note: MFA-skip migration (20261227089000) is included like any other so final schema is exact.
    const report = await restoreIntoPGlite(db, fileToRead);
    await db.close();
    return report;
  } finally {
    if (tmpDecrypted && fs.existsSync(tmpDecrypted)) fs.unlinkSync(tmpDecrypted);
  }
}

// CLI entry point (when executed directly, not imported)
const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  const args = process.argv[2] ? process.argv.slice(2) : [];
  const dirFlag = args.indexOf("--dir");
  const fileFlag = args.indexOf("--file");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const dir = dirFlag >= 0 ? path.resolve(args[dirFlag + 1]) : path.join(root, ".local-data/backups");
  let file = fileFlag >= 0 ? path.resolve(args[fileFlag + 1]) : null;
  if (!file) {
    if (!fs.existsSync(dir)) {
      console.error("No backup directory found at " + dir);
      process.exit(2);
    }
    const candidates = fs
      .readdirSync(dir)
      .filter((f) => (f.includes(".npbackup.jsonl.gz") || f.endsWith(".gpg")) && !f.endsWith(".sha256"))
      .map((f) => path.join(dir, f))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    file = candidates[0];
  }
  if (!file || !fs.existsSync(file)) {
    console.error("No backup archive found to verify.");
    process.exit(2);
  }
  console.log(`Verifying ${file} ...`);
  verifyBackupFile(file, { root })
    .then((r) => {
      if (!r.ok) {
        console.error("FAILED:/n" + r.errors.join("\n"));
        process.exit(1);
      }
      console.log(`OK — ${r.tables.length} tables, ${r.totalRows} rows verified via full restore (counts, hashes & FKs all match).`);
    })
    .catch((err) => {
      console.error("Verification error:", err.message);
      process.exit(1);
    });
}
