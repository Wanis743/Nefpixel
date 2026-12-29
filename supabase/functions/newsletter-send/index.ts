// Supabase Edge Function: newsletter-send
// Modes:
//   - "batch"   : staff manager JWT (or internal secret) pumps a campaign batch via Resend (or logs in log mode)
//   - "test"    : staff manager sends one test delivery created via admin_create_test_delivery
//   - "confirm" : internal (pg_net double opt-in trigger) sends confirmation email for a subscriber
//   - "auto"    : internal (pg_cron every 2 minutes) starts due campaigns and pumps active batches
// Secrets are read from private.* via service_role-only RPCs; the browser never sees them.

// @ts-ignore — shared plain-JS core shared with local runtime
import { handleNewsletterSendRequest } from "../_shared/emailCore.mjs";

declare const Deno: { env: { get(key: string): string | undefined }; serve(handler: (req: Request) => Promise<Response>): void };

Deno.serve((req: Request) => {
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";

  const rpcCall = async (role: "service", name: string, args: Record<string, unknown>, ip?: string) => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
    };
    if (ip) headers["x-forwarded-for"] = ip;
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers,
      body: JSON.stringify(args || {}),
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    if (!res.ok) {
      const msg = (parsed && typeof parsed === "object" && "message" in parsed ? String((parsed as { message: unknown }).message) : text) || `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return parsed;
  };

  return handleNewsletterSendRequest(req, {
    supabaseUrl,
    serviceRoleKey,
    anonKey,
    rpcService: (name: string, args: Record<string, unknown>) => rpcCall("service", name, args),
  });
});
