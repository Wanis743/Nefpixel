// Edge Function: order-notify
// Triggered by a Postgres AFTER INSERT webhook on public.orders (authenticated via x-webhook-secret).
// Sends a formatted Telegram message to the store owner when TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID secrets are set.
// Without those secrets it returns { ok: true, skipped: true } so orders are never affected.

function env(name: string): string {
  const deno = (globalThis as { Deno?: { env: { get: (k: string) => string | undefined } } }).Deno;
  return (deno?.env.get(name) || "").trim();
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function formatMoney(n: unknown): string {
  const value = Number(n);
  if (!Number.isFinite(value)) return String(n ?? "0");
  return value.toLocaleString("fr-DZ", { maximumFractionDigits: 0 }) + " DZD";
}

function buildMessage(r: Record<string, unknown>, isTest: boolean): string {
  if (isTest) {
    return "NEFPIXEL notifications connected — Telegram alerts are working.";
  }
  const num = String(r.order_number || "?");
  const source = r.source === "admin" ? "Manual order (staff)" : "Storefront order";
  const lines = [
    `New order ${num}`,
    `${source}`,
    `Total: ${formatMoney(r.total)} (${String(r.payment_method || "cod")}, ${String(r.payment_status || "unpaid")})`,
    `Customer: ${String(r.customer_name || "")} · ${String(r.customer_phone || "")}`,
    `Delivery: ${String(r.wilaya_name || "")} · ${String(r.delivery_method || "home")}`,
  ];
  const risk = String(r.cod_risk_level || "normal");
  if (risk === "high") {
    lines.push(`WARNING: HIGH COD RISK (${Number(r.cod_prior_cancelled || 0)} previous cancellations/returns) — confirm before dispatch.`);
  } else if (risk === "watch") {
    lines.push(`COD watch (${Number(r.cod_prior_cancelled || 0)} previous cancellations/returns).`);
  }
  if (r.notes) lines.push(`Note: ${String(r.notes).slice(0, 200)}`);
  return lines.join("\n");
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed." }), { status: 405, headers: { "Content-Type": "application/json" } });
  }
  const expectedSecret = env("ORDER_NOTIFY_WEBHOOK_SECRET");
  if (!expectedSecret || !safeEqual(req.headers.get("x-webhook-secret") || "", expectedSecret)) {
    return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: { "Content-Type": "application/json" } });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON." }), { status: 400, headers: { "Content-Type": "application/json" } });
  }

  const isTest = body.test === true;
  const record = (body.record && typeof body.record === "object" ? body.record : null) as Record<string, unknown> | null;
  if (!isTest && (body.table !== "orders" || (body.type && body.type !== "INSERT") || !record)) {
    return new Response(JSON.stringify({ ok: true, ignored: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  }

  const token = env("TELEGRAM_BOT_TOKEN");
  const chatId = env("TELEGRAM_CHAT_ID");
  if (!token || !chatId) {
    return new Response(JSON.stringify({ ok: true, skipped: true, reason: "Telegram secrets not configured." }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  const text = buildMessage(record || {}, isTest);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || (payload as Record<string, unknown>).ok === false) {
      return new Response(JSON.stringify({ ok: false, error: "Telegram API rejected the message." }), {
        status: 502,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ ok: true, sent: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "Telegram request failed." }), {
      status: 502,
      headers: { "Content-Type": "application/json" },
    });
  }
});
