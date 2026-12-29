// Shared streaming reader/writer for NEFPIXEL logical backup archives (.npbackup.jsonl.gz).
// Format (newline-delimited JSON inside gzip):
//   line 1: header { format: 'nefpixel-backup-v1', created_at, source_host, table_count, total_rows, tables: [{ name, count, sha256, pk }] }
//   remaining lines: { t: '<table>', rows: [ ...rows ] }  (chunks of <= 200 rows)
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import readline from "node:readline";

export const BACKUP_FORMAT = "nefpixel-backup-v1";

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const keys = Object.keys(value).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

/** Order-independent multiset digest of rows: SHA-256 over sorted per-row canonical SHA-256 digests. */
export function tableRowsDigest(rows) {
  const digests = rows.map((r) => crypto.createHash("sha256").update(canonicalJson(r)).digest());
  digests.sort((a, b) => Buffer.compare(a, b));
  return crypto.createHash("sha256").update(Buffer.concat(digests)).digest("hex");
}

export function sha256Hex(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

/** Streams a backup archive into per-table row batches via an async callback. */
export async function readBackupArchive(filePath, { onHeader, onBatch } = {}) {
  const gz = fs.createReadStream(filePath).pipe(zlib.createGunzip());
  const rl = readline.createInterface({ input: gz, crlfDelay: Infinity });
  let header = null;
  let headerLineRaw = "";
  for await (const line of rl) {
    if (!line.trim()) continue;
    if (!header) {
      headerLineRaw = line;
      header = JSON.parse(line);
      if (header.format !== BACKUP_FORMAT || !Array.isArray(header.tables)) {
        throw new Error(`Unsupported backup format in ${filePath}`);
      }
      if (onHeader) await onHeader(header, headerLineRaw);
    } else {
      const msg = JSON.parse(line);
      if (!msg.t || !Array.isArray(msg.rows)) throw new Error("Malformed backup batch line.");
      if (onBatch) await onBatch(msg.t, msg.rows);
    }
  }
  if (!header) throw new Error("Backup archive is empty (missing header).");
  return header;
}

/** Restores rows from a verified archive into a fresh PGlite database created with all migrations. */
export async function restoreIntoPGlite(db, filePath, { onProgress } = {}) {
  await db.exec("set session_replication_role = replica");
  // Truncate all public tables so migration-time seed rows do not collide with backup rows.
  const pubTables = await db.query(
    "select tablename from pg_catalog.pg_tables where schemaname = 'public' order by tablename",
  );
  if (pubTables.rows.length) {
    const list = pubTables.rows.map((r) => `public."${String(r.tablename).replace(/"/g, '""')}"`).join(", ");
    await db.exec(`truncate table ${list} restart identity cascade`);
  }

  const metaRows = await db.query(`
    select c.relname as table_name, a.attname as col_name, a.attnum
      from pg_catalog.pg_attribute a
      join pg_catalog.pg_class c on c.oid = a.attrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
     order by c.relname, a.attnum
  `);
  const colsByTable = new Map();
  for (const r of metaRows.rows) {
    const arr = colsByTable.get(r.table_name) || [];
    arr.push(r.col_name);
    colsByTable.set(r.table_name, arr);
  }

  let header = null;
  const seen = new Map();
  await readBackupArchive(filePath, {
    onHeader: async (h) => {
      header = h;
    },
    onBatch: async (t, rows) => {
      const cols = colsByTable.get(t);
      if (!cols || !cols.length) throw new Error(`Table "${t}" in backup does not exist in target schema.`);
      const colList = cols.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(", ");
      const sql = `insert into public."${t.replace(/"/g, '""')}" (${colList}) overriding system value select ${colList} from jsonb_populate_recordset(null::public."${t.replace(/"/g, '""')}", $1::jsonb)`;
      for (let i = 0; i < rows.length; i += 250) {
        const slice = rows.slice(i, i + 250);
        await db.query(sql, [JSON.stringify(slice)]);
      }
      seen.set(t, (seen.get(t) || 0) + rows.length);
      if (onProgress) onProgress(t, seen.get(t));
    },
  });

  await db.exec("set session_replication_role = origin");

  // Reset identity / serial sequences so new rows never collide with restored PKs.
  const seqCols = await db.query(`
    select c.relname as table_name, a.attname as col_name
      from pg_catalog.pg_attribute a
      join pg_catalog.pg_class c on c.oid = a.attrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
       and (a.attidentity <> '' or (d.adbin is not null and pg_get_expr(d.adbin, d.adrelid) like 'nextval(%'))
  `);
  for (const r of seqCols.rows) {
    const t = String(r.table_name).replace(/"/g, '""');
    const col = String(r.col_name).replace(/"/g, '""');
    await db.query(
      `select setval(pg_get_serial_sequence('public.${t}', '${col}'), coalesce(max("${col}"), 1), max("${col}") is not null) from public."${t}"`,
    );
  }

  // Exact row-count, content and referential-integrity verification.
  const report = { tables: [], totalRows: 0, errors: [] };
  for (const t of header.tables) {
    const expected = Number(t.count);
    const actual = await db.query(`select count(*)::int as n from public."${t.name.replace(/"/g, '""')}"`);
    const n = Number(actual.rows[0].n);
    if (n !== expected || (seen.get(t.name) || 0) !== expected) {
      report.errors.push(`Row count mismatch for ${t.name}: header=${expected}, inserted=${seen.get(t.name) || 0}, db=${n}`);
    }
    // Compare canonical row content hashes order-independently.
    const all = await db.query(`select to_jsonb(x) as r from public."${t.name.replace(/"/g, '""')}" x`);
    const dbHash = tableRowsDigest(all.rows.map((r) => r.r));
    if (dbHash !== t.sha256) {
      report.errors.push(`Content hash mismatch for ${t.name} after restore.`);
    }
    report.tables.push({ name: t.name, expected, restored: n, hash_ok: dbHash === t.sha256 });
    report.totalRows += n;
  }

  // Dynamic FK orphan check across every public FK constraint.
  // Only public -> public FKs (auth.users is managed by Supabase Auth, outside public.* exports).
  const fkEdges = await db.query(`
    select conname,
           cl.relname as child_table, pl.relname as parent_table,
           (select array_agg(att.attname order by u.ord) from unnest(c.conkey) with ordinality u(attnum, ord)
              join pg_catalog.pg_attribute att on att.attrelid = c.conrelid and att.attnum = u.attnum) as child_cols,
           (select array_agg(att.attname order by u.ord) from unnest(c.confkey) with ordinality u(attnum, ord)
              join pg_catalog.pg_attribute att on att.attrelid = c.confrelid and att.attnum = u.attnum) as parent_cols
      from pg_catalog.pg_constraint c
      join pg_catalog.pg_class cl on cl.oid = c.conrelid
      join pg_catalog.pg_class pl on pl.oid = c.confrelid
      join pg_catalog.pg_namespace ns on ns.oid = cl.relnamespace and ns.nspname = 'public'
      join pg_catalog.pg_namespace nref on nref.oid = pl.relnamespace and nref.nspname = 'public'
     where c.contype = 'f' and c.connamespace = 'public'::regnamespace
  `);
  for (const fk of fkEdges.rows) {
    const cc = fk.child_cols.map((c) => `c."${c}"`).join(", ");
    const pc = fk.parent_cols.map((p) => `p."${p}"`).join(", ");
    // Ignore rows where all FK columns are NULL (nullable FK).
    const notNullCond = fk.child_cols.map((c) => `c."${c}" is not null`).join(" and ");
    const q = `select count(*)::int as orphans from public."${fk.child_table}" c where ${notNullCond} and not exists (select 1 from public."${fk.parent_table}" p where (${pc}) is not distinct from (${cc}))`;
    const res = await db.query(q);
    const orphans = Number(res.rows[0].orphans);
    if (orphans > 0) report.errors.push(`FK ${fk.conname} (${fk.child_table} -> ${fk.parent_table}) has ${orphans} orphan row(s).`);
  }

  report.ok = report.errors.length === 0;
  return report;
}
