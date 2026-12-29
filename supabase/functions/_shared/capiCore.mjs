// Shared Meta Conversions API core — runs identically in Supabase Edge Functions (Deno) and local runtime.
// Browser events are rate-limited + allowlisted in Postgres RPCs and deduplicated with Pixel via event_id.
// Server Purchase events are authenticated with x-internal-secret and enriched server-side from order rows.

function safeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function normalizeDzPhoneDigits(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.startsWith("213")) return digits.slice(0, 12);
  if (digits.startsWith("0") && digits.length === 10) return `213${digits.slice(1)}`;
  return digits.length >= 9 && digits.length <= 15 ? digits : "";
}

async function sha256Hex(value) {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function capiCorsHeaders(req) {
  const origin = req.headers.get("origin") || "";
  const allowed =
    origin === "https://nefpixel.vercel.app" ||
    /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
  return {
    "Access-Control-Allow-Origin": allowed ? origin : "https://nefpixel.vercel.app",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-internal-secret",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Vary": "Origin",
  };
}

function cleanCustomData(input) {
  if (!input || typeof input !== "object") return {};
  const out = {};
  if (input.value !== undefined && input.value !== null && Number.isFinite(Number(input.value))) {
    out.value = Math.round(Math.max(0, Math.min(10000000, Number(input.value))) * 100) / 100;
  }
  out.currency = typeof input.currency === "string" && /^[A-Za-z]{3}$/.test(input.currency) ? input.currency.toUpperCase() : "DZD";
  if (Array.isArray(input.content_ids)) {
    const ids = input.content_ids
      .slice(0, 50)
      .map((s) => String(s || "").trim())
      .filter((s) => /^[A-Za-z0-9_-]{1,64}$/.test(s));
    if (ids.length) out.content_ids = ids;
  }
  if (input.content_type === "product" || input.content_type === "product_group") out.content_type = input.content_type;
  else out.content_type = "product";
  if (input.num_items !== undefined && Number.isFinite(Number(input.num_items))) {
    out.num_items = Math.max(0, Math.min(500, Math.floor(Number(input.num_items))));
  }
  if (typeof input.search_string === "string" && input.search_string.trim()) {
    out.search_string = input.search_string.trim().slice(0, 100);
  }
  return out;
}

async function sendToMetaGraph({ pixelId, accessToken, events, testEventCode }) {
  const body = {
    data: events,
    access_token: accessToken,
    ...(testEventCode ? { test_event_code: testEventCode } : {}),
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(pixelId)}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text.slice(0, 200) };
    }
    if (!res.ok) {
      return { ok: false, error: String(parsed?.error?.message || text).slice(0, 260), code: parsed?.error?.code };
    }
    return { ok: true, received: parsed?.events_received, fbTraceId: parsed?.fb_trace_id };
  } catch (err) {
    return { ok: false, error: String(err?.message || err).slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
}

export async function handleCapiRequest(req, deps) {
  const cors = capiCorsHeaders(req);
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET") return json({ ok: true, function: "capi-events" });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  let body = {};
  try {
    body = (await req.json()) || {};
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }

  const cfg = await deps.rpcService("edge_get_capi_config", {});
  const ip = String(req.headers.get("x-forwarded-for") || "").split(",").pop().trim().slice(0, 64) || "127.0.0.1";

  // Mode 1: server-to-server Purchase from Postgres AFTER INSERT trigger.
  if (body.source === "server_order") {
    const secret = req.headers.get("x-internal-secret") || "";
    if (!cfg.internal_secret || !safeEqual(secret, cfg.internal_secret)) {
      return json({ error: "Unauthorized webhook caller." }, 401);
    }
    const orderId = String(body.order_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: "Invalid order_id." }, 400);
    if (!cfg.enabled || !cfg.access_token || !cfg.pixel_id) {
      return json({ ok: true, skipped: true, reason: "Meta CAPI disabled or token not configured." });
    }
    const order = await deps.rpcService("edge_get_order_for_capi", { p_order_id: orderId });
    if (!order) return json({ ok: false, error: "Order not found." }, 404);

    const userData = {};
    const phoneDigits = normalizeDzPhoneDigits(order.phone);
    if (phoneDigits) userData.ph = [await sha256Hex(phoneDigits)];
    if (order.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(order.email)) {
      userData.em = [await sha256Hex(String(order.email).trim().toLowerCase())];
    }
    if (order.fbp) userData.fbp = order.fbp;
    if (order.fbc) userData.fbc = order.fbc;
    if (ip && ip !== "local" && ip !== "127.0.0.1") userData.client_ip_address = ip;

    const value = Math.max(0, Number(order.total || 0) - Number(order.delivery_fee || 0));
    const event = {
      event_name: "Purchase",
      event_time: Math.floor(Date.now() / 1000),
      event_id: order.event_id,
      action_source: "website",
      user_data: userData,
      custom_data: {
        currency: "DZD",
        value: Math.round(value * 100) / 100,
        content_type: "product",
        content_ids: Array.isArray(order.content_ids) ? order.content_ids.slice(0, 50) : [],
        num_items: Number(order.num_items || 0),
      },
    };
    const r = await sendToMetaGraph({
      pixelId: cfg.pixel_id,
      accessToken: cfg.access_token,
      events: [event],
      testEventCode: deps.testEventCode || "",
    });
    try {
      await deps.rpcService("edge_record_capi_log", {
        p_event_name: "Purchase",
        p_success: r.ok,
        p_detail: r.ok ? `order ${order.order_number} received=${r.received ?? 1}` : r.error || "failed",
      });
    } catch {
      /* logging is non-critical */
    }
    return json({ ok: r.ok, sent: r.ok, error: r.error || undefined }, r.ok ? 200 : 502);
  }

  // Mode 2: browser-initiated event with event_id deduplication against Pixel.
  const eventName = String(body.event_name || "");
  let auth;
  try {
    // Call RPC with the real client IP so Postgres per-IP rate limit applies.
    auth = await deps.rpcAnon("authorize_capi_client_event", { p_event_name: eventName }, ip);
  } catch (err) {
    return json({ error: String(err?.message || "Event rejected.").slice(0, 160) }, 400);
  }
  if (!auth?.enabled) {
    return json({ ok: true, skipped: true, reason: "Meta CAPI disabled or unconfigured." });
  }

  const eventId = typeof body.event_id === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(body.event_id)
    ? body.event_id
    : crypto.randomUUID();

  const userData = {
    client_ip_address: ip && ip !== "local" ? ip : undefined,
    client_user_agent: (req.headers.get("user-agent") || "").slice(0, 300) || undefined,
  };
  if (userData.client_ip_address === undefined) delete userData.client_ip_address;
  if (userData.client_user_agent === undefined) delete userData.client_user_agent;

  const u = body.user && typeof body.user === "object" ? body.user : {};
  if (u.phone) {
    const digits = normalizeDzPhoneDigits(u.phone);
    if (digits) userData.ph = [await sha256Hex(digits)];
  }
  if (u.email && typeof u.email === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(u.email.trim()) && u.email.length < 254) {
    userData.em = [await sha256Hex(u.email.trim().toLowerCase())];
  }
  if (typeof u.fbp === "string" && /^fb\.[0-9]\.[A-Za-z0-9._-]{5,140}$/.test(u.fbp)) userData.fbp = u.fbp;
  if (typeof u.fbc === "string" && /^fb\.[0-9]\.[A-Za-z0-9._-]{5,140}$/.test(u.fbc)) userData.fbc = u.fbc;

  const eventTime = Number.isFinite(Number(body.event_time))
    ? Math.min(Math.floor(Date.now() / 1000), Math.max(Math.floor(Date.now() / 1000) - 900, Math.floor(Number(body.event_time))))
    : Math.floor(Date.now() / 1000);

  const origin = deps.siteOrigin || "https://nefpixel.vercel.app";
  const pagePath = typeof body.event_source_url === "string" && body.event_source_url.startsWith("/")
    ? body.event_source_url.slice(0, 160)
    : "/";

  const event = {
    event_name: eventName,
    event_time: eventTime,
    event_id: eventId,
    action_source: "website",
    event_source_url: `${origin}${pagePath}`,
    user_data: userData,
    custom_data: cleanCustomData(body.custom_data),
  };

  const r = await sendToMetaGraph({
    pixelId: auth.pixel_id || cfg.pixel_id,
    accessToken: cfg.access_token,
    events: [event],
    testEventCode: deps.testEventCode || "",
  });
  return json({ ok: r.ok, sent: r.ok, event_id: eventId, error: r.error || undefined }, r.ok ? 200 : 200);
}
