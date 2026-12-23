import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { safeErrorMessage } from "./security";

const url = (import.meta.env.VITE_SUPABASE_URL || "").trim();
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || "").trim();

export const isSupabaseConfigured = Boolean(url && anonKey);

/** True when the app runs against the bundled offline runtime (no Storage/Functions). */
export const isLocalRuntime = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: "nefpixel-auth",
      },
    })
  : null;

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
): Promise<T[]> {
  const sb = requireSupabase();
  const rows: T[] = [];
  let from = 0;
  // Hard safety cap so a broken query can never loop forever.
  for (let page = 0; page < 50; page++) {
    const { data, error } = await build(sb.from(table)).range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }
  return rows;
}

export function errorMessage(error: unknown): string {
  return safeErrorMessage(error);
}
