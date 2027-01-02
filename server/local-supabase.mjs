// Local development runtime that speaks the subset of the Supabase Auth + PostgREST
// APIs used by NEFPIXEL, backed by real PostgreSQL (PGlite). Production uses hosted
// Supabase with the exact same client code and SQL schema.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { handleNewsletterSendRequest } from "../supabase/functions/_shared/emailCore.mjs";
import { handleCapiRequest } from "../supabase/functions/_shared/capiCore.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

export const LOCAL_ANON_KEY = "nefpixel-local-anon-key";
export const LOCAL_SERVICE_ROLE_KEY = "nefpixel-local-service-role-key";
export const LOCAL_ADMIN_EMAIL = process.env.NEFPIXEL_LOCAL_ADMIN_EMAIL || "admin@nefpixel.dz";
export const LOCAL_ADMIN_PASSWORD = process.env.NEFPIXEL_LOCAL_ADMIN_PASSWORD || "NefpixelAdmin!2026";
const JWT_SECRET = "nefpixel-local-dev-jwt-secret-not-for-production";
const ADMIN_ID = "90000000-0000-4000-8000-000000000001";

const IDENT = /^[a-z_][a-z0-9_]*$/;
const RESERVED_QUERY = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);
const READ_METHODS = new Set(["GET", "HEAD"]);
const LOGIN_MAX_FAILURES = 5;
const LOGIN_MAX_IP_FAILURES = 25;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const loginFailures = new Map();
const CORS_HEADERS = {
  "access-control-allow-headers":
    "authorization, apikey, content-type, prefer, accept, accept-profile, content-profile, x-client-info, x-retry-count, range, x-upsert, cache-control, x-supabase-api-version, x-region, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version, x-internal-secret, x-webhook-secret",
  "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD",
  "access-control-expose-headers": "content-range, content-profile",
  vary: "Origin",
};

function localCorsHeaders(req) {
  const headers = { ...CORS_HEADERS };
  const origin = req.headers.origin;
  if (!origin) return headers;
  try {
    const parsed = new URL(origin);
    const isLoopback = parsed.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) &&
      !parsed.username && !parsed.password && parsed.origin === origin;
    if (!isLoopback) return null;
    headers["access-control-allow-origin"] = origin;
    return headers;
  } catch {
    return null;
  }
}

const b64url = (input) =>
  Buffer.from(input).toString("base64url");
const sign = (data) =>
  crypto.createHmac("sha256", JWT_SECRET).update(data).digest("base64url");

function issueToken(payload, ttlSeconds) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ ...payload, iat: now, exp: now + ttlSeconds }));
  return `${header}.${body}.${sign(`${header}.${body}`)}`;
}

function verifyToken(token) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) return null;
    const [header, body, signature] = parts;
    const expected = sign(`${header}.${body}`);
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  try {
    const [scheme, salt, hash] = String(stored).split("$");
    if (scheme !== "scrypt" || !salt || !hash) return false;
    const actual = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hash, "hex");
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// Used to equalise response time when an email does not exist.
const DUMMY_PASSWORD_HASH = hashPassword("nefpixel-dummy-password-not-used");

function clientIp(req) {
  return String(req.socket?.remoteAddress || "local").replace(/^::ffff:/, "");
}

function loginLockSeconds(key) {
  const record = loginFailures.get(key);
  if (!record) return 0;
  const now = Date.now();
  if (record.lockedUntil > now) return Math.ceil((record.lockedUntil - now) / 1000);
  if (now - record.firstAt > LOGIN_WINDOW_MS) loginFailures.delete(key);
  return 0;
}

function recordLoginFailure(key, maxFailures) {
  const now = Date.now();
  let record = loginFailures.get(key);
  if (!record || now - record.firstAt > LOGIN_WINDOW_MS) {
    record = { count: 0, firstAt: now, lockedUntil: 0 };
  }
  record.count += 1;
  if (record.count >= maxFailures) record.lockedUntil = now + LOGIN_LOCK_MS;
  loginFailures.set(key, record);
  if (loginFailures.size > 5000) {
    for (const [k, value] of loginFailures) {
      if (value.lockedUntil < now && now - value.firstAt > LOGIN_WINDOW_MS) loginFailures.delete(k);
    }
  }
}

function quoteIdent(name) {
  if (!IDENT.test(name)) throw new HttpError(400, "PGRST100", `Invalid identifier: ${name}`);
  return `"${name}"`;
}

class HttpError extends Error {
  constructor(status, code, message, details = null, hint = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.hint = hint;
  }
}

function pgErrorToHttp(error) {
  const code = error?.code || "P0001";
  const statusMap = {
    "42501": 403,
    "23505": 409,
    "23503": 409,
    "23514": 400,
    "23502": 400,
    "22P02": 400,
    "22003": 400,
    "22007": 400,
    "22012": 400,
    "42P01": 404,
    "42883": 404,
    P0001: 400,
  };
  return {
    status: statusMap[code] || 400,
    body: {
      code,
      message: error?.message || "Database error",
      details: error?.detail ?? null,
      hint: error?.hint ?? null,
    },
  };
}

async function jsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 256 * 1024) throw new HttpError(413, "PGRST102", "Request body too large");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "PGRST102", "Invalid JSON body");
  }
}

function sendJson(res, status, body, headers = {}) {
  const text = body === undefined ? "" : JSON.stringify(body);
  res.writeHead(status, {
    ...(res.__corsHeaders || CORS_HEADERS),
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cache-control": "no-store",
    ...headers,
  });
  res.end(text);
}

function parseInList(expr) {
  const inner = expr.slice(4, -1);
  if (!inner.trim()) return [];
  return inner
    .split(",")
    .map((part) => part.trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1"));
}

function buildWhere(searchParams, params) {
  const clauses = [];
  for (const [key, raw] of searchParams.entries()) {
    if (RESERVED_QUERY.has(key)) continue;
    const col = quoteIdent(key);
    let expr = raw;
    let negate = false;
    if (expr.startsWith("not.")) {
      negate = true;
      expr = expr.slice(4);
    }
    let clause;
    if (expr === "is.null") clause = `${col} is null`;
    else if (expr === "is.true") clause = `${col} is true`;
    else if (expr === "is.false") clause = `${col} is false`;
    else if (expr.startsWith("in.(")) {
      const values = parseInList(expr);
      if (!values.length) clause = "false";
      else {
        const placeholders = values.map((value) => {
          params.push(value);
          return `$${params.length}`;
        });
        clause = `${col} in (${placeholders.join(", ")})`;
      }
    } else {
      const dot = expr.indexOf(".");
      const op = dot >= 0 ? expr.slice(0, dot) : expr;
      const value = dot >= 0 ? expr.slice(dot + 1) : "";
      const operators = {
        eq: "=",
        neq: "<>",
        gt: ">",
        gte: ">=",
        lt: "<",
        lte: "<=",
        like: "like",
        ilike: "ilike",
      };
      if (op === "cs") {
        params.push(value);
        clause = `${col} @> $${params.length}`;
      } else if (operators[op]) {
        params.push(value);
        clause = `${col} ${operators[op]} $${params.length}`;
      } else {
        throw new HttpError(400, "PGRST100", `Unsupported filter: ${key}=${raw}`);
      }
    }
    clauses.push(negate ? `not (${clause})` : clause);
  }
  return clauses.length ? ` where ${clauses.join(" and ")}` : "";
}

function buildOrder(searchParams) {
  const order = searchParams.get("order");
  if (!order) return "";
  const parts = order.split(",").map((entry) => {
    const [col, dir = "asc", nulls] = entry.trim().split(".");
    const direction = dir.toLowerCase() === "desc" ? "desc" : "asc";
    let sql = `${quoteIdent(col)} ${direction}`;
    if (nulls === "nullsfirst") sql += " nulls first";
    if (nulls === "nullslast") sql += " nulls last";
    return sql;
  });
  return parts.length ? ` order by ${parts.join(", ")}` : "";
}

function pagination(searchParams) {
  let limit = searchParams.get("limit");
  let offset = searchParams.get("offset");
  if (!limit && !offset) return "";
  const l = limit ? Math.max(0, Math.min(5000, parseInt(limit, 10) || 0)) : 5000;
  const o = offset ? Math.max(0, parseInt(offset, 10) || 0) : 0;
  return ` limit ${l} offset ${o}`;
}

function selectClause(searchParams) {
  const select = (searchParams.get("select") || "*").trim();
  if (select === "*" || select === "") return "*";
  if (select.includes("(") || select.includes(":")) {
    throw new HttpError(400, "PGRST100", "Embedded selects are not supported by the local runtime.");
  }
  const cols = select.split(",").map((c) => c.trim().replace(/^"(.*)"$/, "$1"));
  if (cols.includes("*")) return "*";
  return cols.map(quoteIdent).join(", ");
}

function projectRow(row, searchParams) {
  // PostgREST returns only selected columns; our client mostly uses *.
  return row;
}

export async function startLocalSupabase(options = {}) {
  const port = Number(options.port ?? process.env.NEFPIXEL_LOCAL_PORT ?? 54321);
  const persistent = options.persistent ?? process.env.NEFPIXEL_LOCAL_MEMORY !== "1";
  const dataDir = options.dataDir || path.join(ROOT, ".local-data", "nefpixel-pg");
  if (persistent && options.reset && fs.existsSync(dataDir)) {
    // Move the old database aside first (works even if files are briefly locked),
    // then make a best-effort removal of the stale copy.
    const stale = `${dataDir}.old-${Date.now()}`;
    fs.renameSync(dataDir, stale);
    try {
      fs.rmSync(stale, { recursive: true, force: true });
    } catch {
      console.warn(`[nefpixel] Previous local database moved to ${stale} (could not delete it automatically).`);
    }
  }
  if (persistent) fs.mkdirSync(dataDir, { recursive: true });

  const db = new PGlite(persistent ? dataDir : undefined, persistent ? {} : {});
  await db.waitReady;

  const readSql = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
  const migrationsDir = path.join(ROOT, "supabase/migrations");
  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  const existing = await db.query("select to_regclass('public.store_settings') as name");
  const fresh = !existing.rows[0]?.name;

  const ensureMigrationTable = async () => {
    await db.exec(
      "create schema if not exists local_runtime; create table if not exists local_runtime.schema_migrations (filename text primary key, applied_at timestamptz not null default now());",
    );
  };
  const applyMigration = async (file) => {
    await db.exec(readSql(`supabase/migrations/${file}`));
    await db.query(
      "insert into local_runtime.schema_migrations (filename) values ($1) on conflict (filename) do nothing",
      [file],
    );
  };

  if (fresh) {
    await db.exec(readSql("supabase/local/auth_bootstrap.sql"));
    await ensureMigrationTable();
    for (const file of migrationFiles) await applyMigration(file);
    await db.exec(readSql("supabase/seed.sql"));
    const demoStaff = [
      { id: ADMIN_ID, email: LOCAL_ADMIN_EMAIL, password: LOCAL_ADMIN_PASSWORD, role: "owner", name: "NEFPIXEL Admin" },
      { id: "90000000-0000-4000-8000-000000000002", email: "manager@nefpixel.dz", password: "NefpixelManager!2026", role: "manager", name: "Nadia Benamar" },
      { id: "90000000-0000-4000-8000-000000000003", email: "support@nefpixel.dz", password: "NefpixelSupport!2026", role: "support", name: "Sofiane Kaci" },
    ];
    for (const staff of demoStaff) {
      await db.query(
        `insert into auth.users (id, email, encrypted_password, raw_user_meta_data, raw_app_meta_data)
         values ($1, $2, $3, $4, $5)
         on conflict (email) do update set
           encrypted_password = excluded.encrypted_password,
           raw_app_meta_data = excluded.raw_app_meta_data`,
        [
          staff.id,
          staff.email,
          hashPassword(staff.password),
          JSON.stringify({ full_name: staff.name }),
          JSON.stringify({ nefpixel_role: staff.role }),
        ],
      );
      await db.query(
        "update public.profiles set role = $2, full_name = $3, is_active = true where id = $1",
        [staff.id, staff.role, staff.name],
      );
    }
    await db.query(
      `insert into auth.mfa_factors (user_id, factor_type, status)
       select p.id, 'totp', 'verified'
         from public.profiles p
        where p.is_active and p.role in ('owner', 'admin', 'manager', 'support')
          and not exists (select 1 from auth.mfa_factors f where f.user_id = p.id and f.factor_type = 'totp' and f.status = 'verified')`,
    );
  } else {
    // Existing local database: keep data, apply only new migrations.
    await db.exec(
      "alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb; alter table auth.mfa_factors add column if not exists factor_type text not null default 'totp';",
    );
    await ensureMigrationTable();
    const appliedRows = await db.query("select filename from local_runtime.schema_migrations");
    const applied = new Set(appliedRows.rows.map((row) => row.filename));
    const coreFile = "20261221000000_nefpixel_core.sql";
    if (applied.size === 0 && migrationFiles.includes(coreFile)) {
      // Databases created before migration tracking already contain the core schema.
      await db.query(
        "insert into local_runtime.schema_migrations (filename) values ($1) on conflict (filename) do nothing",
        [coreFile],
      );
      applied.add(coreFile);
    }
    for (const file of migrationFiles) {
      if (applied.has(file)) continue;
      console.log(`[nefpixel] Applying database migration ${file}…`);
      await applyMigration(file);
    }
    // Tag existing local demo staff so future guard triggers recognise them.
    await db.query(
      `insert into auth.mfa_factors (user_id, factor_type, status)
       select p.id, 'totp', 'verified'
         from public.profiles p
        where p.is_active and p.role in ('owner', 'admin', 'manager', 'support')
          and not exists (select 1 from auth.mfa_factors f where f.user_id = p.id and f.factor_type = 'totp' and f.status = 'verified')`,
    );
    await db.query(
      `update auth.users u
          set raw_app_meta_data = jsonb_build_object('nefpixel_role', p.role)
         from public.profiles p
        where p.id = u.id
          and p.role in ('owner', 'admin', 'manager', 'support')
          and coalesce(u.raw_app_meta_data ->> 'nefpixel_role', '') = ''`,
    );
  }

  const fnCache = new Map();
  const pkCache = new Map();
  const columnTypeCache = new Map();

  function toPgArray(values) {
    if (!values.length) return "{}";
    return `{${values
      .map((value) => {
        if (value === null || value === undefined) return "NULL";
        return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
      })
      .join(",")}}`;
  }

  async function getColumnTypes(table) {
    if (columnTypeCache.has(table)) return columnTypeCache.get(table);
    const res = await db.query(
      `select a.attname, format_type(a.atttypid, a.atttypmod) as type
         from pg_attribute a
        where a.attrelid = ('public.' || $1)::regclass and a.attnum > 0 and not a.attisdropped`,
      [table],
    );
    const map = Object.fromEntries(res.rows.map((r) => [r.attname, r.type]));
    columnTypeCache.set(table, map);
    return map;
  }

  function bindValue(value, columnType, params) {
    if (value === null || value === undefined) return "null";
    if (Array.isArray(value)) {
      if (columnType && columnType.endsWith("[]")) {
        params.push(toPgArray(value));
        return `$${params.length}::${columnType}`;
      }
      params.push(JSON.stringify(value));
      return `$${params.length}::jsonb`;
    }
    if (typeof value === "object") {
      params.push(JSON.stringify(value));
      return `$${params.length}::jsonb`;
    }
    params.push(value);
    return `$${params.length}`;
  }

  async function getFunctionMeta(name) {
    if (fnCache.has(name)) return fnCache.get(name);
    const res = await db.query(
      `select p.proname, p.proargnames,
              array(select format_type(t, null) from unnest(p.proargtypes::oid[]) t) as types
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = $1
        order by p.oid limit 1`,
      [name],
    );
    const meta = res.rows[0] || null;
    fnCache.set(name, meta);
    return meta;
  }

  async function getPrimaryKeys(table) {
    if (pkCache.has(table)) return pkCache.get(table);
    const res = await db.query(
      `select a.attname
         from pg_index i
         join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
        where i.indrelid = ('public.' || $1)::regclass and i.indisprimary
        order by array_position(i.indkey, a.attnum)`,
      [table],
    );
    const keys = res.rows.map((r) => r.attname);
    pkCache.set(table, keys);
    return keys;
  }

  async function userFromId(id) {
    const res = await db.query(
      "select id, email, raw_user_meta_data, created_at, updated_at from auth.users where id = $1",
      [id],
    );
    const row = res.rows[0];
    if (!row) return null;
    const now = new Date().toISOString();
    return {
      id: row.id,
      aud: "authenticated",
      role: "authenticated",
      email: row.email,
      email_confirmed_at: row.created_at,
      phone: "",
      confirmed_at: row.created_at,
      last_sign_in_at: now,
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: row.raw_user_meta_data || {},
      identities: [],
      created_at: row.created_at,
      updated_at: row.updated_at,
      is_anonymous: false,
    };
  }

  async function sessionForUser(user) {
    const expiresIn = 3600;
    const accessToken = issueToken(
      { sub: user.id, email: user.email, role: "authenticated", aud: "authenticated", typ: "access", iss: "nefpixel-local-dev", aal: "aal2" },
      expiresIn,
    );
    const refreshToken = issueToken(
      { sub: user.id, email: user.email, role: "authenticated", aud: "authenticated", typ: "refresh" },
      60 * 60 * 24 * 30,
    );
    return {
      access_token: accessToken,
      token_type: "bearer",
      expires_in: expiresIn,
      expires_at: Math.floor(Date.now() / 1000) + expiresIn,
      refresh_token: refreshToken,
      user,
    };
  }

  function authContext(req, url) {
    const ip = clientIp(req);
    const header = req.headers.authorization || "";
    const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
    if (token === LOCAL_SERVICE_ROLE_KEY || req.headers.apikey === LOCAL_SERVICE_ROLE_KEY) {
      return { role: "service_role", sub: null, email: null, aal: "aal2", ip };
    }
    if (!token || token === LOCAL_ANON_KEY) return { role: "anon", sub: null, email: null, ip };
    const payload = verifyToken(token);
    if (!payload || payload.typ !== "access") {
      throw new HttpError(401, "PGRST301", "JWT expired or invalid");
    }
    return { role: "authenticated", sub: payload.sub, email: payload.email || null, aal: payload.aal || "aal1", ip };
  }

  async function withRole(ctx, fn) {
    const pgRole = ctx.role === "service_role" ? "service_role" : ctx.role === "authenticated" ? "authenticated" : "anon";
    return db.transaction(async (tx) => {
      await tx.exec(`set local role ${pgRole}`);
      await tx.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: ctx.sub, email: ctx.email, role: ctx.role, aud: ctx.role, aal: ctx.aal || "aal1" }),
      ]);
      // Mirrors the request.headers GUC that PostgREST exposes on hosted Supabase,
      // so database rate limits key on the caller's IP.
      await tx.query("select set_config('request.headers', $1, true)", [
        JSON.stringify({ "x-forwarded-for": ctx.ip || "local" }),
      ]);
      return fn(tx);
    });
  }

  async function handleAuth(req, res, url) {
    const pathname = url.pathname.replace(/^\/auth\/v1/, "");
    // No customer accounts: public sign-up and passwordless account creation are disabled.
    if (
      req.method === "POST" &&
      ["/signup", "/otp", "/magiclink", "/recover", "/invite"].includes(pathname)
    ) {
      const message = "Public account creation is disabled. Customers order as guests.";
      return sendJson(res, 403, {
        code: 403,
        error: "signup_disabled",
        msg: message,
        message,
        error_description: message,
      });
    }
    if (req.method === "POST" && pathname === "/token") {
      const grant = url.searchParams.get("grant_type");
      const body = await jsonBody(req);
      if (grant === "password") {
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        const ip = clientIp(req);
        const accountKey = `${ip}|${email.slice(0, 254)}`;
        const ipKey = `${ip}|*`;
        const lockSeconds = Math.max(loginLockSeconds(accountKey), loginLockSeconds(ipKey));
        if (lockSeconds > 0) {
          const message = `Too many sign-in attempts. Try again in ${lockSeconds} seconds.`;
          return sendJson(res, 429, {
            code: 429,
            error: "over_request_rate_limit",
            msg: message,
            message,
            error_description: message,
          });
        }
        const invalid = () =>
          sendJson(res, 400, {
            error: "invalid_grant",
            error_description: "Invalid login credentials",
            msg: "Invalid login credentials",
            message: "Invalid login credentials",
          });

        if (!email || !password || password.length > 128) {
          recordLoginFailure(accountKey, LOGIN_MAX_FAILURES);
          recordLoginFailure(ipKey, LOGIN_MAX_IP_FAILURES);
          return invalid();
        }

        const found = await db.query(
          `select u.id, u.encrypted_password, p.role, p.is_active
             from auth.users u
             left join public.profiles p on p.id = u.id
            where lower(u.email) = $1`,
          [email],
        );
        const row = found.rows[0];
        const staffRole = ["owner", "admin", "manager", "support"].includes(row?.role);
        if (!row) {
          // Equalise timing so unknown emails cannot be enumerated.
          verifyPassword(password, DUMMY_PASSWORD_HASH);
          recordLoginFailure(accountKey, LOGIN_MAX_FAILURES);
          recordLoginFailure(ipKey, LOGIN_MAX_IP_FAILURES);
          return invalid();
        }
        const passwordOk = row.encrypted_password
          ? verifyPassword(password, row.encrypted_password)
          : (verifyPassword(password, DUMMY_PASSWORD_HASH), false);
        if (!passwordOk || !row.is_active || !staffRole) {
          recordLoginFailure(accountKey, LOGIN_MAX_FAILURES);
          recordLoginFailure(ipKey, LOGIN_MAX_IP_FAILURES);
          return invalid();
        }

        loginFailures.delete(accountKey);
        const user = await userFromId(row.id);
        return sendJson(res, 200, await sessionForUser(user));
      }
      if (grant === "refresh_token") {
        const payload = verifyToken(body.refresh_token);
        if (!payload || payload.typ !== "refresh") {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "Invalid Refresh Token" });
        }
        const user = await userFromId(payload.sub);
        if (!user) return sendJson(res, 400, { error: "invalid_grant", error_description: "User not found" });
        return sendJson(res, 200, await sessionForUser(user));
      }
      return sendJson(res, 400, { error: "unsupported_grant_type", error_description: "Unsupported grant type" });
    }
    if (req.method === "POST" && pathname === "/logout") {
      res.writeHead(204, { ...(res.__corsHeaders || CORS_HEADERS), "cache-control": "no-store" });
      return res.end();
    }
    if (req.method === "PUT" && pathname === "/user") {
      const header = req.headers.authorization || "";
      const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
      const payload = verifyToken(token);
      if (!payload || payload.typ !== "access" || !payload.sub) {
        return sendJson(res, 401, { code: 401, message: "Invalid JWT", error: "invalid_token" });
      }
      const body = await jsonBody(req);
      const currentPassword = String(body.current_password ?? body.currentPassword ?? "");
      const nextPassword = body.password;
      if (!currentPassword || typeof nextPassword !== "string" || nextPassword.length < 14 || nextPassword.length > 128) {
        return sendJson(res, 400, { code: 400, message: "Current password and a 14–128 character password are required." });
      }
      if (!/[a-z]/.test(nextPassword) || !/[A-Z]/.test(nextPassword) || !/[0-9]/.test(nextPassword) || !/[^A-Za-z0-9]/.test(nextPassword)) {
        return sendJson(res, 400, { code: 400, message: "Use upper- and lowercase letters, a number and a symbol in the password." });
      }
      const account = await db.query("select encrypted_password from auth.users where id = $1", [payload.sub]);
      const row = account.rows[0];
      if (!row?.encrypted_password || !verifyPassword(currentPassword, row.encrypted_password)) {
        return sendJson(res, 400, { code: 400, message: "Current password is incorrect." });
      }
      await db.query("update auth.users set encrypted_password = $2, updated_at = now() where id = $1", [payload.sub, hashPassword(nextPassword)]);
      return sendJson(res, 200, { user: await userFromId(payload.sub) });
    }
    if (req.method === "GET" && pathname === "/user") {
      const header = req.headers.authorization || "";
      const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
      const payload = verifyToken(token);
      if (!payload || payload.typ !== "access") {
        return sendJson(res, 401, { code: 401, message: "Invalid JWT", error: "invalid_token" });
      }
      const user = await userFromId(payload.sub);
      if (!user) return sendJson(res, 404, { code: 404, message: "User not found", error: "user_not_found" });
      return sendJson(res, 200, user);
    }
    if (req.method === "GET" && pathname === "/settings") {
      return sendJson(res, 200, {
        external: {},
        disable_signup: true,
        mailer_autoconfirm: true,
        phone_autoconfirm: false,
        sms_provider: "",
      });
    }
    return sendJson(res, 404, { code: 404, message: "Auth endpoint not found" });
  }

  async function runRpcDirect(ctx, name, body = {}) {
    const meta = await getFunctionMeta(name);
    if (!meta) throw new HttpError(404, "PGRST202", `Could not find the function public.${name}`);
    const params = [];
    const args = [];
    (meta.proargnames || []).forEach((argName, index) => {
      if (!(argName in body) || body[argName] === undefined) return;
      args.push(`${quoteIdent(argName)} => ${bindValue(body[argName], meta.types[index], params)}`);
    });
    const rpcSql = `select public.${quoteIdent(name)}(${args.join(", ")}) as result`;
    return withRole(ctx, async (tx) => {
      const result = await tx.query(rpcSql, params);
      return result.rows[0]?.result ?? null;
    });
  }

  async function handleRpc(req, res, url, name) {
    const ctx = authContext(req, url);
    const body = (await jsonBody(req)) || {};
    if (process.env.DEBUG_LOCAL) console.log("[rpc]", name, "arguments:", Object.keys(body).sort().join(", "));
    const data = await runRpcDirect(ctx, name, body);
    if (name === "subscribe_newsletter" && data && typeof data === "object" && data.requires_confirmation === true) {
      // Local equivalent of the hosted pg_net double opt-in trigger (best-effort, log mode by default).
      try {
        await handleNewsletterSendRequest(
          new Request(`http://127.0.0.1:${port}/functions/v1/newsletter-send`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-internal-secret": await getInternalSecret(),
            },
            body: JSON.stringify({ mode: "confirm", email: body.p_email }),
          }),
          makeEmailDeps(),
        );
        const tokenRow = await db.query("select confirm_token from public.newsletter_subscribers where lower(email) = lower($1) limit 1", [String(body.p_email || "")]);
        if (tokenRow.rows[0]?.confirm_token) {
          return sendJson(res, 200, { ...data, confirm_path: `/newsletter-confirm?token=${tokenRow.rows[0].confirm_token}` });
        }
      } catch (err) {
        if (!options.silent) console.warn("[local-newsletter-confirm]", err?.message || err);
      }
    }
    return sendJson(res, 200, data);
  }

  async function getInternalSecret() {
    const r = await db.query("select value from private.integration_secrets where key = 'internal_secret' limit 1");
    return r.rows[0]?.value || "";
  }

  function makeEmailDeps() {
    return {
      supabaseUrl: `http://127.0.0.1:${port}`,
      anonKey: LOCAL_ANON_KEY,
      serviceRoleKey: LOCAL_SERVICE_ROLE_KEY,
      rpcService: (fnName, args) => runRpcDirect({ role: "service_role", sub: null, email: null, ip: "127.0.0.1" }, fnName, args),
      verifyLocalToken: async (token) => {
        const payload = verifyToken(token);
        if (!payload || payload.typ !== "access") return null;
        const r = await db.query("select role, is_active from public.profiles where id = $1", [payload.sub]);
        const p = r.rows[0];
        return p ? { role: p.role, isActive: Boolean(p.is_active) } : null;
      },
    };
  }

  function makeCapiDeps() {
    return {
      siteOrigin: "http://127.0.0.1:5173",
      rpcService: (fnName, args) => runRpcDirect({ role: "service_role", sub: null, email: null, ip: "127.0.0.1" }, fnName, args),
      rpcAnon: (fnName, args, ip) => runRpcDirect({ role: "anon", sub: null, email: null, ip: ip || "127.0.0.1" }, fnName, args),
    };
  }

  async function forwardWebEdge(req, res, handler, deps, label) {
    let raw = null;
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
      raw = await rawBody(req, 2 * 1024 * 1024);
    }
    const headers = new Headers();
    for (const h of ["authorization", "apikey", "content-type", "x-internal-secret", "origin"]) {
      if (req.headers[h]) headers.set(h, String(req.headers[h]));
    }
    headers.set("x-forwarded-for", clientIp(req));
    const webReq = new Request(`http://127.0.0.1:${port}${label}`, {
      method: req.method,
      headers,
      body: raw && raw.length ? new Uint8Array(raw) : undefined,
    });
    const webRes = await handler(webReq, deps);
    const buf = Buffer.from(await webRes.arrayBuffer());
    const outHeaders = { ...(res.__corsHeaders || CORS_HEADERS) };
    webRes.headers.forEach((v, k) => {
      if (k.toLowerCase() !== "content-length") outHeaders[k] = v;
    });
    res.writeHead(webRes.status, outHeaders);
    res.end(buf);
  }

  async function handleTable(req, res, url, table) {
    if (!IDENT.test(table)) throw new HttpError(400, "PGRST100", "Invalid table name");
    const ctx = authContext(req, url);
    const method = req.method;
    const prefer = String(req.headers.prefer || "").toLowerCase();
    const wantsRepresentation = prefer.includes("return=representation");
    const wantsCount = prefer.includes("count=exact");
    const select = selectClause(url.searchParams);
    const query = url.searchParams;

    if (READ_METHODS.has(method)) {
      const params = [];
      const where = buildWhere(query, params);
      const order = buildOrder(query);
      const page = pagination(query);
      const data = await withRole(ctx, async (tx) => {
        const result = await tx.query(
          `select ${select} from public.${quoteIdent(table)}${where}${order}${page}`,
          params,
        );
        return result.rows.map((row) => projectRow(row, query));
      });
      const headers = {};
      if (wantsCount) {
        const countParams = [];
        const countWhere = buildWhere(query, countParams);
        const count = await withRole(ctx, async (tx) => {
          const r = await tx.query(
            `select count(*)::int as count from public.${quoteIdent(table)}${countWhere}`,
            countParams,
          );
          return r.rows[0].count;
        });
        const from = data.length ? Number(query.get("offset") || 0) : 0;
        const to = data.length ? from + data.length - 1 : 0;
        headers["content-range"] = data.length ? `${from}-${to}/${count}` : `*/${count}`;
      }
      return sendJson(res, 200, data, headers);
    }

    if (method === "POST") {
      const body = await jsonBody(req);
      const rows = Array.isArray(body) ? body : [body];
      if (!rows.length) return sendJson(res, 201, wantsRepresentation ? [] : undefined);
      const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
      if (!columns.length) throw new HttpError(400, "PGRST102", "Empty insert payload");
      columns.forEach(quoteIdent);
      const columnTypes = await getColumnTypes(table);
      const params = [];
      const valuesSql = rows
        .map((row) => {
          const cells = columns.map((col) => bindValue(row[col], columnTypes[col], params));
          return `(${cells.join(", ")})`;
        })
        .join(", ");
      let conflictSql = "";
      if (prefer.includes("resolution=merge-duplicates")) {
        const conflictCols = (query.get("on_conflict") || (await getPrimaryKeys(table)).join(","))
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean);
        if (conflictCols.length) {
          conflictCols.forEach(quoteIdent);
          const updates = columns
            .filter((c) => !conflictCols.includes(c))
            .map((c) => `${quoteIdent(c)} = excluded.${quoteIdent(c)}`);
          conflictSql = updates.length
            ? ` on conflict (${conflictCols.map(quoteIdent).join(", ")}) do update set ${updates.join(", ")}`
            : ` on conflict (${conflictCols.map(quoteIdent).join(", ")}) do nothing`;
        }
      }
      const data = await withRole(ctx, async (tx) => {
        const sql = `insert into public.${quoteIdent(table)} (${columns.map(quoteIdent).join(", ")}) values ${valuesSql}${conflictSql}${wantsRepresentation ? " returning " + select : ""}`;
        const result = await tx.query(sql, params);
        return result.rows;
      });
      if (!wantsRepresentation) {
        res.writeHead(201, res.__corsHeaders || CORS_HEADERS);
        return res.end();
      }
      return sendJson(res, 201, data);
    }

    if (method === "PATCH") {
      const body = await jsonBody(req);
      const columns = Object.keys(body || {});
      if (!columns.length) throw new HttpError(400, "PGRST102", "Empty update payload");
      columns.forEach(quoteIdent);
      const columnTypes = await getColumnTypes(table);
      const params = [];
      const sets = columns.map(
        (col) => `${quoteIdent(col)} = ${bindValue(body[col], columnTypes[col], params)}`,
      );
      const where = buildWhere(query, params);
      const data = await withRole(ctx, async (tx) => {
        const result = await tx.query(
          `update public.${quoteIdent(table)} set ${sets.join(", ")}${where}${wantsRepresentation ? " returning " + select : ""}`,
          params,
        );
        return result.rows;
      });
      if (!wantsRepresentation) {
        res.writeHead(204, res.__corsHeaders || CORS_HEADERS);
        return res.end();
      }
      return sendJson(res, 200, data);
    }

    if (method === "DELETE") {
      const params = [];
      const where = buildWhere(query, params);
      const data = await withRole(ctx, async (tx) => {
        const result = await tx.query(
          `delete from public.${quoteIdent(table)}${where}${wantsRepresentation ? " returning " + select : ""}`,
          params,
        );
        return result.rows;
      });
      if (!wantsRepresentation) {
        res.writeHead(204, res.__corsHeaders || CORS_HEADERS);
        return res.end();
      }
      return sendJson(res, 200, data);
    }

    throw new HttpError(405, "PGRST105", `Method ${method} not allowed`);
  }

  // -------------------------------------------------------------------------
  // Storage emulation (/storage/v1) — public media bucket, manager-only writes
  // -------------------------------------------------------------------------
  const storageRoot = options.storageDir || path.join(ROOT, ".local-data", "storage");
  const STORAGE_BUCKET = "media";
  const MIME_BY_EXT = { ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".avif": "image/avif" };

  function storagePath(bucket, objectPath) {
    const decoded = decodeURIComponent(objectPath || "");
    if (bucket !== STORAGE_BUCKET) throw new HttpError(404, "NotFound", "Bucket not found");
    if (!decoded || decoded.includes("..") || decoded.includes("\\") || !/^[A-Za-z0-9._\-/]+$/.test(decoded)) {
      throw new HttpError(400, "InvalidKey", "Invalid object key");
    }
    const full = path.resolve(storageRoot, bucket, decoded);
    const base = path.resolve(storageRoot, bucket);
    if (!full.startsWith(base + path.sep)) throw new HttpError(400, "InvalidKey", "Invalid object key");
    return full;
  }

  async function requireManager(req, url) {
    const ctx = authContext(req, url);
    if (ctx.role !== "authenticated" || !ctx.sub) throw new HttpError(401, "Unauthorized", "Sign in required");
    const res = await db.query("select role, is_active from public.profiles where id = $1", [ctx.sub]);
    const row = res.rows[0];
    if (!row || !row.is_active || !["owner", "admin", "manager"].includes(row.role)) {
      throw new HttpError(403, "Unauthorized", "You do not have permission to upload media.");
    }
    return ctx;
  }

  async function rawBody(req, limit) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw new HttpError(413, "PayloadTooLarge", "File is too large");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  async function handleStorage(req, res, url) {
    const pathname = url.pathname;
    const pub = pathname.match(/^\/storage\/v1\/object\/public\/([a-z0-9-]+)\/(.+)$/);
    if (pub && READ_METHODS.has(req.method)) {
      const full = storagePath(pub[1], pub[2]);
      if (!fs.existsSync(full)) return sendJson(res, 404, { statusCode: "404", error: "not_found", message: "Object not found" });
      const data = fs.readFileSync(full);
      res.writeHead(200, {
        ...(res.__corsHeaders || CORS_HEADERS),
        "content-type": MIME_BY_EXT[path.extname(full).toLowerCase()] || "application/octet-stream",
        "content-length": data.length,
        "cache-control": "public, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
      });
      return res.end(req.method === "HEAD" ? undefined : data);
    }
    const obj = pathname.match(/^\/storage\/v1\/object\/([a-z0-9-]+)\/(.+)$/);
    if (obj) {
      let isManagerUploader = false;
      try {
        await requireManager(req, url);
        isManagerUploader = true;
      } catch {
        isManagerUploader = false;
      }
      const decodedObjectName = decodeURIComponent(obj[2]);
      if (!isManagerUploader) {
        const isReviewUpload = obj[1] === "media" && (decodedObjectName.startsWith("reviews/") || decodedObjectName.startsWith("tradein/")) && (req.method === "POST" || req.method === "PUT");
        if (!isReviewUpload) throw new HttpError(401, "Unauthorized", "Sign in required");
      }
      const full = storagePath(obj[1], obj[2]);
      if (req.method === "DELETE") {
        if (fs.existsSync(full)) fs.rmSync(full, { force: true });
        return sendJson(res, 200, { message: "Successfully deleted" });
      }
      if (req.method === "POST" || req.method === "PUT") {
        const rawType = String(req.headers["content-type"] || "");
        let type = rawType.split(";")[0].trim().toLowerCase();
        let data = null;
        if (rawType.toLowerCase().startsWith("multipart/form-data")) {
          // storage-js wraps Blob uploads in FormData (cacheControl field + file part).
          const boundaryMatch = rawType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
          if (!boundaryMatch) throw new HttpError(400, "InvalidBody", "Missing multipart boundary");
          const boundary = boundaryMatch[1] || boundaryMatch[2];
          const buf = await rawBody(req, 3 * 1024 * 1024 + 128 * 1024);
          const text = buf.toString("latin1");
          const parts = text.split(`--${boundary}`).slice(1, -1);
          for (const part of parts) {
            const headerEnd = part.indexOf("\r\n\r\n");
            if (headerEnd < 0) continue;
            const headerText = part.slice(0, headerEnd);
            const ctMatch = headerText.match(/content-type:\s*([^\r\n;]+)/i);
            const filenameMatch = headerText.match(/filename="([^"]*)"/i);
            if (!ctMatch && !filenameMatch) continue;
            let content = part.slice(headerEnd + 4);
            if (content.endsWith("\r\n")) content = content.slice(0, -2);
            data = Buffer.from(content, "latin1");
            type = ctMatch ? ctMatch[1].trim().toLowerCase() : "application/octet-stream";
            break;
          }
          if (!data) throw new HttpError(400, "EmptyBody", "Empty upload");
        } else {
          data = await rawBody(req, 3 * 1024 * 1024);
        }
        if (!Object.values(MIME_BY_EXT).includes(type)) {
          throw new HttpError(400, "InvalidMimeType", "Only WebP, PNG, JPEG or AVIF images are accepted.");
        }
        if (!data.length) throw new HttpError(400, "EmptyBody", "Empty upload");
        if (data.length > 2 * 1024 * 1024) throw new HttpError(413, "PayloadTooLarge", "Image exceeds the 2 MB limit");
        if (!isManagerUploader && obj[1] === "media" && decodedObjectName.startsWith("assembly/")) {
          const ctx = authContext(req, url);
          if (ctx.role === "authenticated") {
            const staffOk = await withRole(ctx, async (tx) => (await tx.query("select public.is_staff() as ok")).rows[0]?.ok === true);
            if (staffOk) isManagerUploader = true;
          }
        }
        if (!isManagerUploader) {
          const ticketOk = await withRole({ role: "anon", sub: null, email: null, ip: clientIp(req) }, (tx) =>
            tx.query("select public.consume_upload_ticket($1, $2) as ok", ["media", decodedObjectName]).then((r) => r.rows[0]?.ok === true),
          );
          if (!ticketOk) {
            throw new HttpError(403, "Unauthorized", "Upload ticket is invalid, already used or expired.");
          }
        }
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, data);
        return sendJson(res, 200, { Key: `${obj[1]}/${decodeURIComponent(obj[2])}`, Id: crypto.randomUUID() });
      }
      throw new HttpError(405, "MethodNotAllowed", "Method not allowed");
    }
    return sendJson(res, 404, { statusCode: "404", error: "not_found", message: "Storage endpoint not found" });
  }

  // -------------------------------------------------------------------------
  // Edge Function emulation: /functions/v1/staff-admin (owner-only staff CRUD)
  // -------------------------------------------------------------------------
  async function handleStaffFunction(req, res, url) {
    const ctx = authContext(req, url);
    if (ctx.role !== "authenticated" || !ctx.sub) return sendJson(res, 401, { error: "Sign in required." });
    const ownerCheck = await withRole(ctx, (tx) => tx.query("select public.is_owner() as allowed"));
    if (ownerCheck.rows[0]?.allowed !== true) {
      return sendJson(res, 403, { error: "An active owner session with verified staff assurance is required." });
    }
    const callerRes = await withRole(ctx, (tx) =>
      tx.query("select id, role, is_active from public.profiles where id = $1", [ctx.sub]),
    );
    const caller = callerRes.rows[0];
    if (!caller || !caller.is_active || caller.role !== "owner") {
      return sendJson(res, 403, { error: "Only the verified owner can manage staff accounts." });
    }
    if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed." });
    const body = await jsonBody(req);
    const action = String(body.action || "");
    const ROLES = ["support", "manager", "admin", "owner"];
    const clean = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
    const emailOk = (value) => value.length <= 254 && /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$/.test(value);
    const passwordProblem = (pw) => {
      if (typeof pw !== "string" || pw.length < 14 || pw.length > 128) return "Staff passwords must be 14–128 characters.";
      if (/^(password|123456|azerty|qwerty|admin|welcome)/i.test(pw)) return "Choose a less predictable password.";
      if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/[0-9]/.test(pw) || !/[^A-Za-z0-9]/.test(pw)) {
        return "Use upper- and lowercase letters, a number and a symbol in the password.";
      }
      return "";
    };
    const toAccount = (row) => ({
      id: row.id,
      email: row.email || "",
      fullName: row.full_name || "",
      role: row.role,
      isActive: Boolean(row.is_active),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastSignInAt: null,
      locked: false,
    });
    const fail = (status, message) => sendJson(res, status, { error: message });

    try {
      if (action === "list") {
        const rows = await db.query("select * from public.profiles order by created_at asc");
        return sendJson(res, 200, { accounts: rows.rows.map(toAccount) });
      }
      if (action === "create") {
        const email = clean(body.email, 254).toLowerCase();
        const fullName = clean(body.fullName, 120);
        const role = String(body.role || "");
        const password = body.password;
        if (!emailOk(email)) return fail(400, "Enter a valid work email address.");
        if (fullName.length < 2) return fail(400, "Enter the staff member’s full name.");
        if (!ROLES.includes(role)) return fail(400, "Invalid role.");
        const pwProblem = passwordProblem(password);
        if (pwProblem) return fail(400, pwProblem);
        const existing = await db.query("select 1 from auth.users where lower(email) = $1", [email]);
        if (existing.rows.length) return fail(409, "A staff account with this email already exists.");
        const inserted = await db.query(
          `insert into auth.users (id, email, encrypted_password, raw_user_meta_data, raw_app_meta_data)
           values (gen_random_uuid(), $1, $2, $3, $4) returning id`,
          [email, hashPassword(password), JSON.stringify({ full_name: fullName }), JSON.stringify({ nefpixel_role: role })],
        );
        const id = inserted.rows[0].id;
        const updated = await db.query(
          "update public.profiles set full_name = $2, role = $3, is_active = true, updated_at = now() where id = $1 returning *",
          [id, fullName, role],
        );
        if (!updated.rows[0]) throw new Error("The new staff profile could not be verified.");
        // The offline runtime emulates a locally verified factor; production uses real TOTP.
        await db.query(
          "insert into auth.mfa_factors (user_id, factor_type, status) values ($1, 'totp', 'verified') on conflict do nothing",
          [id],
        );
        return sendJson(res, 200, { account: toAccount(updated.rows[0]) });
      }
      if (action === "update") {
        const userId = String(body.userId || "");
        const targetRes = await db.query("select * from public.profiles where id = $1", [userId]);
        const target = targetRes.rows[0];
        if (!target) return fail(404, "Profile not found.");
        const nextRole = body.role === undefined ? target.role : String(body.role);
        const nextActive = body.isActive === undefined ? target.is_active : Boolean(body.isActive);
        const nextName = body.fullName === undefined ? target.full_name : clean(body.fullName, 120);
        if (!ROLES.includes(nextRole)) return fail(400, "Invalid role.");
        if (nextName.length < 2) return fail(400, "Enter the staff member’s full name.");
        if (userId === caller.id && (nextRole !== target.role || !nextActive)) {
          return fail(400, "You cannot change your own role or deactivate your own account.");
        }
        if (target.role === "owner" && target.is_active && (nextRole !== "owner" || !nextActive)) {
          const owners = await db.query("select count(*)::int as n from public.profiles where role = 'owner' and is_active");
          if ((owners.rows[0]?.n ?? 0) <= 1) return fail(400, "The store must keep at least one active owner.");
        }
        let passwordHash = null;
        if (body.password !== undefined && body.password !== null && body.password !== "") {
          const pwProblem = passwordProblem(body.password);
          if (pwProblem) return fail(400, pwProblem);
          passwordHash = hashPassword(body.password);
        }
        const updated = await db.query(
          `update public.profiles set role = $2, is_active = $3, full_name = $4, updated_at = now()
           where id = $1 returning *`,
          [userId, nextRole, nextActive, nextName],
        );
        if (passwordHash) {
          await db.query("update auth.users set encrypted_password = $2, updated_at = now() where id = $1", [userId, passwordHash]);
        }
        await db.query(
          "update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('nefpixel_role', $2::text) where id = $1",
          [userId, nextRole],
        );
        return sendJson(res, 200, { account: toAccount(updated.rows[0]) });
      }
      if (action === "delete") {
        const userId = String(body.userId || "");
        const targetRes = await db.query("select * from public.profiles where id = $1", [userId]);
        const target = targetRes.rows[0];
        if (!target) return fail(404, "Profile not found.");
        if (userId === caller.id) return fail(400, "You cannot delete your own account.");
        if (target.role === "owner" && target.is_active) {
          const owners = await db.query("select count(*)::int as n from public.profiles where role = 'owner' and is_active");
          if ((owners.rows[0]?.n ?? 0) <= 1) return fail(400, "The store must keep at least one active owner.");
        }
        await db.query("delete from auth.users where id = $1", [userId]);
        return sendJson(res, 200, { ok: true });
      }
      return fail(400, "Unknown action.");
    } catch (error) {
      if (error instanceof HttpError) return fail(error.status, error.message);
      const mapped = pgErrorToHttp(error);
      return fail(mapped.status, mapped.body?.message || "Staff request failed.");
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      res.__corsHeaders = localCorsHeaders(req);
      if (!res.__corsHeaders) {
        return sendJson(res, 403, { error: "This local development endpoint only accepts loopback browser origins." });
      }
      if (req.method === "OPTIONS") {
        res.writeHead(204, { ...res.__corsHeaders, "cache-control": "no-store" });
        return res.end();
      }
      const url = new URL(req.url || "/", `http://127.0.0.1:${port}`);
      if (url.pathname === "/health") return sendJson(res, 200, { ok: true, runtime: "local-supabase" });
      if (url.pathname.startsWith("/auth/v1")) return await handleAuth(req, res, url);
      if (url.pathname.startsWith("/storage/v1/")) return await handleStorage(req, res, url);
      if (url.pathname === "/functions/v1/staff-admin") return await handleStaffFunction(req, res, url);
      if (url.pathname === "/functions/v1/newsletter-send") {
        return await forwardWebEdge(req, res, handleNewsletterSendRequest, makeEmailDeps(), "/functions/v1/newsletter-send");
      }
      if (url.pathname === "/functions/v1/capi-events") {
        return await forwardWebEdge(req, res, handleCapiRequest, makeCapiDeps(), "/functions/v1/capi-events");
      }
      if (url.pathname.startsWith("/rest/v1/rpc/")) {
        const name = decodeURIComponent(url.pathname.slice("/rest/v1/rpc/".length));
        if (!IDENT.test(name)) throw new HttpError(400, "PGRST100", "Invalid function name");
        return await handleRpc(req, res, url, name);
      }
      if (url.pathname.startsWith("/rest/v1/")) {
        const table = decodeURIComponent(url.pathname.slice("/rest/v1/".length));
        return await handleTable(req, res, url, table);
      }
      return sendJson(res, 404, { code: 404, message: "Not found" });
    } catch (error) {
      if (error instanceof HttpError) {
        return sendJson(res, error.status, {
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
        });
      }
      const mapped = pgErrorToHttp(error);
      if (!options.silent) console.error("[local-supabase]", error?.message || error);
      return sendJson(res, mapped.status, mapped.body);
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });

  return {
    url: `http://127.0.0.1:${port}`,
    anonKey: LOCAL_ANON_KEY,
    adminEmail: LOCAL_ADMIN_EMAIL,
    adminPassword: LOCAL_ADMIN_PASSWORD,
    db,
    server,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await db.close();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const runtime = await startLocalSupabase({ reset: process.env.NEFPIXEL_LOCAL_RESET === "1" });
  console.log(`Local Supabase-compatible runtime ready at ${runtime.url}`);
  console.log(`Admin login: ${runtime.adminEmail} / ${runtime.adminPassword}`);
}
