// Shared newsletter-send core — runs identically in Supabase Edge Functions (Deno) and the local Node runtime.
// Business rules, queues, templates and consent filters live in Postgres RPCs. This module only handles
// HTTP auth, transport to Resend (when live mode is enabled), and reporting results back via RPC.

function safeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function newsletterCorsHeaders(req, allowedExtra = []) {
  const origin = req.headers.get("origin") || "";
  const allowed =
    origin === "https://nefpixel.vercel.app" ||
    /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin) ||
    allowedExtra.includes(origin);
  return {
    "Access-Control-Allow-Origin": allowed ? origin : "https://nefpixel.vercel.app",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-internal-secret",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Vary": "Origin",
  };
}

export async function sendViaResend({ apiKey, fromName, fromEmail, replyTo, to, subject, html }) {
  const fromAddr = fromEmail || "onboarding@resend.dev";
  const unsubMatch = html.match(/href="([^"]*\/unsubscribe\?token=[^"]+)"/);
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  const payload = {
    from: fromName ? `${fromName} <${fromAddr}>` : fromAddr,
    to: [to],
    subject: subject || "(no subject)",
    html,
    ...(replyTo ? { reply_to: replyTo } : {}),
    ...(unsubMatch ? { headers: { "List-Unsubscribe": `<${unsubMatch[1]}>` } } : {}),
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      let message = text;
      try {
        const j = JSON.parse(text);
        message = j.message || j.name || text;
      } catch {
        /* keep raw snippet */
      }
      return { ok: false, error: `Resend ${res.status}: ${String(message).slice(0, 260)}` };
    }
    let id = "";
    try {
      id = String(JSON.parse(text).id || "");
    } catch {
      id = "";
    }
    return { ok: true, providerId: id || `resend-${Date.now()}` };
  } catch (err) {
    return { ok: false, error: `Email transport error: ${String(err?.message || err).slice(0, 200)}` };
  } finally {
    clearTimeout(timer);
  }
}

async function resolveCallerIsManager(req, deps) {
  const auth = req.headers.get("authorization") || "";
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  if (!token) return { ok: false, token };
  if (deps.serviceRoleKey && safeEqual(token, deps.serviceRoleKey)) return { ok: true, token, isService: true };
  if (deps.verifyLocalToken) {
    const localUser = await deps.verifyLocalToken(token);
    if (localUser && (localUser.role === "manager" || localUser.role === "admin" || localUser.role === "owner")) {
      return { ok: Boolean(localUser.isActive !== false), token, isService: false };
    }
    return { ok: false, token };
  }
  try {
    const userRes = await fetch(`${deps.supabaseUrl}/auth/v1/user`, {
      headers: { apikey: deps.anonKey, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!userRes.ok) return { ok: false, token };
    const user = await userRes.json();
    if (!user?.id) return { ok: false, token };
    const profRes = await fetch(`${deps.supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role,is_active`, {
      headers: { apikey: deps.serviceRoleKey, Authorization: `Bearer ${deps.serviceRoleKey}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!profRes.ok) return { ok: false, token };
    const rows = await profRes.json();
    const p = Array.isArray(rows) ? rows[0] : null;
    return { ok: Boolean(p && p.is_active && ["owner", "admin", "manager"].includes(p.role)), token };
  } catch {
    return { ok: false, token };
  }
}

async function deliverSingleEmail(emailCfg, item) {
  const isLive = Boolean(emailCfg.enabled && emailCfg.resend_api_key);
  if (!isLive) {
    return { ok: true, providerId: `LOG-${crypto.randomUUID().slice(0, 8)}`, mode: "log" };
  }
  const r = await sendViaResend({
    apiKey: emailCfg.resend_api_key,
    fromName: emailCfg.from_name,
    fromEmail: emailCfg.from_email,
    replyTo: emailCfg.reply_to,
    to: item.email,
    subject: item.subject,
    html: item.body_html,
  });
  return { ...r, mode: "live" };
}

export async function handleNewsletterSendRequest(req, deps) {
  const cors = newsletterCorsHeaders(req);
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET") return json({ ok: true, function: "newsletter-send" });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  let body = {};
  try {
    body = (await req.json()) || {};
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }

  const mode = String(body.mode || (body.campaign_id ? "batch" : body.delivery_id ? "test" : "auto"));
  const caller = await resolveCallerIsManager(req, deps);
  const internalHeader = req.headers.get("x-internal-secret") || "";
  let emailCfg;
  try {
    emailCfg = await deps.rpcService("edge_get_email_config", {});
  } catch (err) {
    return json({ error: `Failed to load email configuration: ${String(err?.message || err).slice(0, 120)}` }, 500);
  }
  const isInternal = safeEqual(internalHeader, emailCfg.internal_secret || "") || Boolean(caller.isService);
  const isManager = Boolean(caller.ok) || isInternal;

  try {
    if (mode === "auto") {
      if (!isInternal) return json({ error: "Unauthorized internal caller." }, 401);
      const started = Date.now();
      const pump = await deps.rpcService("admin_pump_tick", { p_limit: 25 });
      const batches = Array.isArray(pump?.batches) ? pump.batches : [];
      let processed = 0;
      let sent = 0;
      let failed = 0;
      for (const b of batches) {
        const deliveries = Array.isArray(b?.deliveries) ? b.deliveries : [];
        for (const d of deliveries) {
          if (Date.now() - started > 45000) break;
          const r = await deliverSingleEmail(emailCfg, d);
          await deps.rpcService("admin_complete_campaign_delivery", {
            p_delivery_id: d.id,
            p_success: r.ok,
            p_provider_id: r.providerId || "",
            p_error: r.error || "",
            p_body_html: d.body_html || "",
          });
          processed++;
          if (r.ok) sent++;
          else failed++;
        }
      }
      return json({ ok: true, processed, sent, failed, remaining_hint: batches.reduce((s, b) => s + Number(b.remaining || 0), 0) });
    }

    if (mode === "confirm") {
      if (!isInternal) return json({ error: "Unauthorized internal caller." }, 401);
      const email = String(body.email || "").trim().toLowerCase();
      if (!email || email.length > 254) return json({ ok: true, skipped: true });
      const prep = await deps.rpcService("admin_prepare_confirm_delivery", { p_email: email });
      if (!prep || prep.skip) return json({ ok: true, skipped: true, reason: prep?.reason });
      const r = await deliverSingleEmail(emailCfg, prep);
      await deps.rpcService("admin_complete_campaign_delivery", {
        p_delivery_id: prep.id,
        p_success: r.ok,
        p_provider_id: r.providerId || "",
        p_error: r.error || "",
        p_body_html: prep.body_html || "",
      });
      return json({ ok: r.ok, mode: r.mode, skipped: false, delivery_id: prep.id, error: r.error || undefined });
    }

    if (mode === "test") {
      if (!isManager) return json({ error: "Manager permission required." }, 403);
      const deliveryId = String(body.delivery_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(deliveryId)) return json({ error: "Invalid delivery_id." }, 400);
      const item = await deps.rpcService("admin_get_delivery_payload", { p_delivery_id: deliveryId });
      const r = await deliverSingleEmail(emailCfg, item);
      await deps.rpcService("admin_complete_campaign_delivery", {
        p_delivery_id: item.id,
        p_success: r.ok,
        p_provider_id: r.providerId || "",
        p_error: r.error || "",
        p_body_html: item.body_html || "",
      });
      return json({ ok: r.ok, mode: r.mode, delivery_id: item.id, error: r.error || undefined });
    }

    if (mode === "batch") {
      if (!isManager) return json({ error: "Manager permission required." }, 403);
      const campaignId = String(body.campaign_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(campaignId)) return json({ error: "Invalid campaign_id." }, 400);
      const batchSize = Math.min(50, Math.max(1, Number(body.limit) || 25));
      const started = Date.now();
      let processed = 0;
      let sent = 0;
      let failed = 0;
      let remaining = 0;
      let status = "sending";
      let lastMode = emailCfg.enabled && emailCfg.resend_api_key ? "live" : "log";

      while (Date.now() - started < 20000) {
        const batch = await deps.rpcService("admin_claim_campaign_batch", {
          p_campaign_id: campaignId,
          p_limit: batchSize,
        });
        status = batch.status || "sending";
        remaining = Number(batch.remaining || 0);
        const list = Array.isArray(batch.deliveries) ? batch.deliveries : [];
        if (!list.length) break;
        for (const d of list) {
          const r = await deliverSingleEmail(emailCfg, d);
          lastMode = r.mode;
          await deps.rpcService("admin_complete_campaign_delivery", {
            p_delivery_id: d.id,
            p_success: r.ok,
            p_provider_id: r.providerId || "",
            p_error: r.error || "",
            p_body_html: d.body_html || "",
          });
          processed++;
          if (r.ok) sent++;
          else failed++;
        }
      }

      return json({
        ok: true,
        mode: lastMode,
        campaign_id: campaignId,
        processed,
        sent,
        failed,
        remaining,
        done: remaining === 0,
        status,
      });
    }

    return json({ error: `Unknown mode: ${mode}` }, 400);
  } catch (err) {
    return json({ error: String(err?.message || err || "Newsletter worker failed.").slice(0, 240) }, 500);
  }
}
