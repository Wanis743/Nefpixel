// Supabase Edge Function: capi-events (Meta Conversions API)
//   - Browser calls: rate-limited in Postgres per IP via authorize_capi_client_event, event allowlist enforced,
//     event_id deduplicated with the Meta Pixel fbq eventID.
//   - Server Purchase webhook: called by Postgres AFTER INSERT trigger via pg_net with x-internal-secret;
//     order value, SKUs and customer identifiers are loaded server-side (never trusted from browser).
// Secret Meta CAPI access token is stored in private.integration_secrets and never leaves the server.

// @ts-ignore — shared plain-JS core shared with local runtime
import { handleCapiRequest } from "../_shared/capiCore.mjs";

declare const Deno: { env: { get(key: string): string | undefined }; serve(handler: (req: Request) => Promise<Response>): void };

Deno.serve((req: Request) => {
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const edgeIp = (req.headers.get("x-forwarded-for") || "").split(",").pop()?.trim() || "";

  const callRpc = async (isService: boolean, name: string, args: Record<string, unknown>, ip?: string) => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      apikey: isService ? serviceRoleKey : anonKey,
      Authorization: `Bearer ${isService ? serviceRoleKey : anonKey}`,
    };
    const fwd = ip || edgeIp;
    if (fwd) headers["x-forwarded-for"] = fwd;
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

  return handleCapiRequest(req, {
    siteOrigin: "https://nefpixel.vercel.app",
    testEventCode: Deno.env.get("META_CAPI_TEST_EVENT_CODE") || "",
    rpcService: (name: string, args: Record<string, unknown>) => callRpc(true, name, args),
    rpcAnon: (name: string, args: Record<string, unknown>, ip: string) => callRpc(false, name, args, ip),
  });
});
