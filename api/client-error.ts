// Self-contained serverless function: receives browser error reports and stores them via
// the rate-limited, PII-redacting report_client_error RPC using only the public anon key.

const MAX_BODY = 12_000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export async function GET(): Promise<Response> {
  return json({ ok: true, endpoint: "client-error" });
}

export async function POST(request: Request): Promise<Response> {
  const lengthHeader = Number(request.headers.get("content-length") || 0);
  if (lengthHeader > MAX_BODY) return json({ ok: false }, 413);

  let payload: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ ok: false }, 413);
    payload = JSON.parse(text || "{}") as Record<string, unknown>;
  } catch {
    return json({ ok: false }, 400);
  }

  const base = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
  if (!base || !anonKey) return json({ ok: true, skipped: true });

  const clientIp = (request.headers.get("x-forwarded-for") || "").split(",").pop()?.trim() || "";
  const userAgent = (request.headers.get("user-agent") || "").slice(0, 200);

  try {
    const res = await fetch(`${base}/rest/v1/rpc/report_client_error`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        ...(clientIp ? { "x-forwarded-for": clientIp } : {}),
      },
      body: JSON.stringify({
        p_payload: {
          message: String(payload.message || "").slice(0, 300),
          stack: String(payload.stack || "").slice(0, 1500),
          route: String(payload.route || "").slice(0, 120),
          release: String(payload.release || "").slice(0, 40),
          kind: String(payload.kind || "error").slice(0, 30),
          user_agent: userAgent,
        },
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      // Rate-limited or pre-migration: acknowledge quietly without retry storms.
      return json({ ok: true, recorded: false }, 200);
    }
    return json({ ok: true });
  } catch {
    return json({ ok: true, recorded: false }, 200);
  }
}
