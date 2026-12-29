// Synthetic uptime & checkout-critical path checks.
// Verifies storefront home, sitemap -> SSR product page, Supabase REST and Edge Function health.
// Sends a Telegram alert on failure when TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set.
// Usage: npm run uptime:check  (env: PUBLIC_SITE_URL, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY)
const SITE = (process.env.PUBLIC_SITE_URL || process.env.SITE_URL || "https://nefpixel.vercel.app").replace(/\/$/, "");
const SB_URL = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SB_ANON = process.env.VITE_SUPABASE_ANON_KEY || "";
const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const TG_CHAT = process.env.TELEGRAM_CHAT_ID || process.env.TELEGRAM_ALERT_CHAT_ID || "";

async function fetchWithTimeout(url, opts = {}, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal, redirect: "follow" });
  } finally {
    clearTimeout(timer);
  }
}

const checks = [
  {
    name: "Storefront home HTML",
    run: async () => {
      const r = await fetchWithTimeout(`${SITE}/`);
      const html = await r.text();
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      if (!html.includes('id="root"')) throw new Error("Missing #root mount point");
      return `HTTP 200 (${html.length} bytes)`;
    },
  },
  {
    name: "Sitemap XML",
    run: async () => {
      const r = await fetchWithTimeout(`${SITE}/sitemap.xml`);
      const xml = await r.text();
      if (r.status !== 200 || !xml.includes("<urlset")) throw new Error(`HTTP ${r.status}, invalid sitemap`);
      return `HTTP 200 (${(xml.match(/<url>/g) || []).length} URLs)`;
    },
  },
  {
    name: "SSR product page + structured data",
    run: async () => {
      const r = await fetchWithTimeout(`${SITE}/sitemap.xml`);
      const xml = await r.text();
      const m = xml.match(/<loc>(https?:\/\/[^<]*\/product\/[^<]+)<\/loc>/i);
      if (!m) throw new Error("No product URL found in sitemap.xml");
      const url = new URL(m[1]);
      // Same-origin request on our monitored site origin (handles prod domain canonical URLs).
      const target = `${SITE}${url.pathname}`;
      const pr = await fetchWithTimeout(target);
      const html = await pr.text();
      if (pr.status !== 200) throw new Error(`${target} returned HTTP ${pr.status}`);
      if (!html.includes("application/ld+json")) throw new Error("Product JSON-LD missing in SSR HTML");
      return `HTTP 200 on ${url.pathname}`;
    },
  },
];

if (SB_URL && SB_ANON) {
  checks.push({
    name: "Supabase REST (store_settings)",
    run: async () => {
      const r = await fetchWithTimeout(`${SB_URL}/rest/v1/store_settings?select=id&limit=1`, {
        headers: { apikey: SB_ANON, Authorization: `Bearer ${SB_ANON}` },
      });
      if (r.status !== 200) throw new Error(`Supabase REST HTTP ${r.status}`);
      const j = await r.json();
      if (!Array.isArray(j) || !j.length) throw new Error("store_settings row missing");
      return "REST 200, store_settings reachable";
    },
  });
  checks.push({
    name: "Edge Function capi-events health",
    optional: true,
    run: async () => {
      const r = await fetchWithTimeout(`${SB_URL}/functions/v1/capi-events`);
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      if (j.ok !== true) throw new Error("Unexpected health payload");
      return `200 OK (capi enabled=${Boolean(j.enabled)})`;
    },
  });
}

async function runOne(check) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const detail = await check.run();
      return { name: check.name, ok: true, detail, attempts: attempt };
    } catch (err) {
      lastErr = err;
      if (attempt < 3) await new Promise((r) => setTimeout(r, 4000));
    }
  }
  return { name: check.name, ok: false, optional: Boolean(check.optional), detail: String(lastErr?.message || lastErr) };
}

export async function runUptimeChecks() {
  const results = [];
  for (const c of checks) {
    const res = await runOne(c);
    results.push(res);
    console.log(`${res.ok ? "PASS" : res.optional ? "WARN" : "FAIL"}  ${res.name}: ${res.detail}${res.ok && res.attempts > 1 ? ` (succeeded on attempt ${res.attempts})` : ""}`);
  }
  const fatal = results.filter((r) => !r.ok && !r.optional);
  return { ok: fatal.length === 0, results };
}

async function notifyTelegram(text) {
  if (!TG_TOKEN || !TG_CHAT) return;
  try {
    await fetchWithTimeout(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: TG_CHAT, text: text.slice(0, 3900), disable_web_page_preview: true }),
    }, 15000);
  } catch (e) {
    console.warn("Telegram alert failed:", e.message);
  }
}

if (import.meta.url === `file://${process.argv[1]}` || (process.argv[1] || "").endsWith("uptime-check.mjs")) {
  const { ok, results } = await runUptimeChecks();
  if (!ok) {
    const failed = results.filter((r) => !r.ok && !r.optional);
    const msg = `ALERT: NEFPIXEL uptime check failed on ${new Date().toISOString()}\nSite: ${SITE}\n` +
      failed.map((f) => `• ${f.name}: ${f.detail}`).join("\n");
    await notifyTelegram(msg);
    process.exit(1);
  }
  console.log("All critical uptime checks passed.");
}
