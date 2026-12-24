import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { safeErrorMessage } from "./security";

const url = (import.meta.env.VITE_SUPABASE_URL || "").trim();
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || "").trim();

export const isSupabaseConfigured = Boolean(url && anonKey);

function createStaffSessionStorage(): Storage {
  const memory = new Map<string, string>();
  const volatileStorage: Storage = {
    get length() { return memory.size; },
    clear() { memory.clear(); },
    getItem(key) { return memory.get(key) ?? null; },
    key(index) { return Array.from(memory.keys())[index] ?? null; },
    removeItem(key) { memory.delete(key); },
    setItem(key, value) { memory.set(key, String(value)); },
  };
  if (typeof window === "undefined") return volatileStorage;
  try {
    // Remove the previous persistent staff-token slot during the security upgrade.
    try { window.localStorage.removeItem("nefpixel-auth"); } catch { /* storage may be restricted */ }
    return window.sessionStorage;
  } catch {
    // Fail closed to in-memory sessions rather than falling back to persistent storage.
    return volatileStorage;
  }
}

const staffSessionStorage = createStaffSessionStorage();

/** True when the app runs against the bundled offline runtime (no Storage/Functions). */
export const isLocalRuntime = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storage: staffSessionStorage,
        storageKey: "nefpixel-auth",
      },
    })
  : null;

let publicClient: SupabaseClient | null = null;

/**
 * Storefront traffic must stay anonymous even when a staff member is signed in
 * in another part of the same browser session. This client never persists or
 * attaches the staff access token, so public RLS policies and column grants
 * remain the only data surface available to shopper-facing features.
 */
export function requirePublicSupabase(): SupabaseClient {
  if (!isSupabaseConfigured) return requireSupabase();
  if (!publicClient) {
    publicClient = createClient(url, anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: "nefpixel-public",
      },
    });
  }
  return publicClient;
}

export function requireSupabase(): SupabaseClient {
  if (!supabase) {
    throw new Error(
      "Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your environment.",
    );
  }
  return supabase;
}

export function unwrap<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

/**
 * Fetch every row from a table in 1,000-row pages so hosted Supabase's default
 * max-rows limit never silently truncates data (e.g. the 1,541 municipalities).
 */
export async function fetchAllRows<T>(
  table: string,
  build: (query: any) => any,
  pageSize = 1000,
  client: SupabaseClient = requireSupabase(),
): Promise<T[]> {
  const sb = client;
  const size = Math.floor(pageSize);
  if (!Number.isSafeInteger(size) || size < 1 || size > 5_000) {
    throw new Error("Invalid page size for data retrieval.");
  }
  const rows: T[] = [];
  let from = 0;
  const maxPages = 50;
  for (let page = 0; page < maxPages; page++) {
    const { data, error } = await build(sb.from(table)).range(from, from + size - 1);
    if (error) throw new Error(error.message);
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < size) return rows;
    from += size;
  }

  // Probe one final page: the safety cap must never masquerade as a complete result.
  const { data: overflow, error: overflowError } = await build(sb.from(table)).range(from, from + size - 1);
  if (overflowError) throw new Error(overflowError.message);
  if ((overflow ?? []).length > 0) {
    const maxRows = maxPages * size;
    throw new Error(`The ${table} query exceeds the ${maxRows.toLocaleString()}-row safety limit. Narrow the query and try again.`);
  }
  return rows;
}

export function errorMessage(error: unknown): string {
  return safeErrorMessage(error);
}
