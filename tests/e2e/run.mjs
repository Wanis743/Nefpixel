// In-repository end-to-end browser tests (Puppeteer + system Chrome/Edge).
// Runs fully against an isolated in-memory local Supabase runtime + freshly built Vite SPA.
// Safe for CI: never touches production Supabase and never uses real customer data.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { startLocalSupabase, LOCAL_ANON_KEY, LOCAL_SERVICE_ROLE_KEY } from "../../server/local-supabase.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const outDir = path.join(os.tmpdir(), `nefpixel-e2e-dist-${process.pid}`);

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function findBrowserExecutable() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH && fs.existsSync(process.env.PUPPETEER_EXECUTABLE_PATH)) {
    return process.env.PUPPETEER_EXECUTABLE_PATH;
  }
  const candidates = [
    "C://Program Files (x86)//Microsoft//Edge//Application//msedge.exe",
    "C://Program Files//Microsoft//Edge//Application//msedge.exe",
    "C://Program Files//Google//Chrome//Application//chrome.exe",
    "C://Program Files (x86)//Google//Chrome//Application//chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ];
  for (const p of candidates) if (fs.existsSync(p)) return p;
  throw new Error("No Chrome/Edge executable found. Set PUPPETEER_EXECUTABLE_PATH.");
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

function startStaticServer(distDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url || "/", "http://127.0.0.1");
      let rel = decodeURIComponent(u.pathname).replace(/^\/+/, "");
      if (!rel || rel.endsWith("/")) rel = "index.html";
      let filePath = path.resolve(distDir, rel);
      if (!filePath.startsWith(distDir)) {
        res.writeHead(403).end("Forbidden");
        return;
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, "index.html");
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

async function apiFetch(url, key, token, pathname, method = "GET", body) {
  const res = await fetch(`${url}${pathname}`, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${token || key}`,
      "Content-Type": "application/json",
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${pathname} failed (${res.status}): ${text.slice(0, 300)}`);
  return data;
}

async function clickButtonByText(page, pattern, scope = "button") {
  const found = await page.evaluate((reSrc, flags, sel) => {
    const re = new RegExp(reSrc, flags);
    const els = Array.from(document.querySelectorAll(sel));
    const btn = els.find((b) => re.test((b.textContent || "").trim()) && !b.disabled);
    if (!btn) return false;
    btn.click();
    return true;
  }, pattern.source, pattern.flags, scope);
  if (!found) throw new Error(`Button matching ${pattern} not found in ${scope}`);
}

async function waitForButtonText(page, pattern, timeout = 20000) {
  await page.waitForFunction(
    (reSrc, flags) => {
      const re = new RegExp(reSrc, flags);
      return Array.from(document.querySelectorAll("button")).some((b) => re.test((b.textContent || "").trim()) && !b.disabled);
    },
    { timeout },
    pattern.source,
    pattern.flags,
  );
}

async function run() {
  const startedAt = Date.now();
  const sbPort = await getFreePort();
  const runtime = await startLocalSupabase({ port: sbPort, persistent: false, silent: true });
  let staticSrv = null;
  let browser = null;

  const cleanup = async () => {
    try { if (browser) await browser.close(); } catch { /* ignore */ }
    try { if (staticSrv) staticSrv.server.close(); } catch { /* ignore */ }
    try { await runtime.close(); } catch { /* ignore */ }
  };
  process.on("SIGINT", () => void cleanup().then(() => process.exit(130)));

  try {
    console.log("1/4 Building frontend against isolated local Supabase runtime...");
    await new Promise((resolve, reject) => {
      const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
      const child = spawn(process.execPath, [viteBin, "build", "--mode", "development", "--outDir", outDir], {
        cwd: root,
        env: {
          ...process.env,
          VITE_SUPABASE_URL: runtime.url,
          VITE_SUPABASE_ANON_KEY: LOCAL_ANON_KEY,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let log = "";
      child.stdout.on("data", (d) => { log += d.toString(); });
      child.stderr.on("data", (d) => { log += d.toString(); });
      child.on("exit", (code) => {
        if (code === 0) resolve();
        else reject(new Error("Vite build failed://n" + log.slice(-3000)));
      });
    });

    staticSrv = await startStaticServer(outDir);
    const appUrl = staticSrv.url;
    console.log(`2/4 Static app at ${appUrl}, Supabase runtime at ${runtime.url}`);

    // Prepare deterministic fixtures via manager JWT.
    const login = await apiFetch(runtime.url, LOCAL_ANON_KEY, null, "/auth/v1/token?grant_type=password", "POST", {
      email: "manager@nefpixel.dz",
      password: "NefpixelManager!2026",
    });
    const mgrToken = login.access_token;
    const srHeaders = { key: LOCAL_SERVICE_ROLE_KEY, token: LOCAL_SERVICE_ROLE_KEY };
    // Use authenticated manager session for direct PostgREST table reads/writes (service_role in PGlite has RPC-only grants on column-granted tables).
    const sr = (p, m = "GET", b) => apiFetch(runtime.url, LOCAL_ANON_KEY, mgrToken, p, m, b);

    // Enable double opt-in for newsletter E2E test.
    await apiFetch(runtime.url, LOCAL_ANON_KEY, mgrToken, "/rest/v1/rpc/admin_save_email_settings", "POST", {
      p_settings: { enabled: true, from_email: "news@nefpixel.test", from_name: "NEFPIXEL E2E", double_opt_in: true, site_origin: "https://nefpixel.vercel.app" },
    });

    // Pick clean non-variant products.
    const candidates = await sr("/rest/v1/products?select=id,name,slug,sku,price,stock,category_id,brand_id&status=eq.active&order=price.asc&limit=80");
    const existingVars = await sr("/rest/v1/product_variants?select=product_id");
    const varPidSet = new Set(existingVars.map((v) => v.product_id));
    const clean = candidates.filter((p) => p.stock >= 20 && !varPidSet.has(p.id));
    if (clean.length < 3) throw new Error("Not enough clean products in seed to run E2E fixtures.");

    const variantProd = clean[0];
    const VAR_PRICE_A = Number(variantProd.price) || 10000;
    const VAR_PRICE_B = Math.round(VAR_PRICE_A * 1.12);
    await apiFetch(runtime.url, LOCAL_ANON_KEY, mgrToken, "/rest/v1/rpc/admin_save_product_variants", "POST", {
      p_product_id: variantProd.id,
      p_variants: [
        { label: "AZERTY · Noir", sku: `E2E-${variantProd.sku}-AZ`, price: VAR_PRICE_A, stock: 10, options: { Layout: "AZERTY" }, is_active: true, sort_order: 0 },
        { label: "QWERTY · Blanc", sku: `E2E-${variantProd.sku}-QW`, price: VAR_PRICE_B, stock: 8, options: { Layout: "QWERTY" }, is_active: true, sort_order: 1 },
      ],
    });
    const vRows = await sr(`/rest/v1/product_variants?select=id,label,price,stock&product_id=eq.${variantProd.id}&order=sort_order.asc`);
    const variantB = vRows.find((v) => v.label.includes("QWERTY")) || vRows[1];
    const stockBBefore = Number(variantB.stock);

    const posProd = clean[1];
    const POS_BARCODE = "3760000001234";
    const posStockBefore = Number(posProd.stock);

    // Category with products for landing page test.
    const cats = await sr("/rest/v1/categories?select=id,slug,name&is_active=eq.true&order=sort_order.asc");
    let testCat = null;
    for (const c of cats) {
      const prods = await sr(`/rest/v1/products?select=id,brand_id&status=eq.active&category_id=eq.${c.id}&limit=5`);
      if (prods.length >= 2) {
        testCat = { ...c, sampleBrandId: prods[0].brand_id };
        break;
      }
    }
    const brandRow = (await sr(`/rest/v1/brands?select=slug,name&id=eq.${testCat.sampleBrandId}&limit=1`))[0];

    // Warm up local PostgREST / PGlite catalog queries before first browser cold-start.
    await Promise.all([
      fetch(`${runtime.url}/rest/v1/store_settings?select=id&limit=1`, { headers: { apikey: LOCAL_ANON_KEY, Authorization: `Bearer ${LOCAL_ANON_KEY}` } }),
      fetch(`${runtime.url}/rest/v1/products?select=id&limit=20`, { headers: { apikey: LOCAL_ANON_KEY, Authorization: `Bearer ${LOCAL_ANON_KEY}` } }),
      fetch(`${runtime.url}/rest/v1/categories?select=id&limit=20`, { headers: { apikey: LOCAL_ANON_KEY, Authorization: `Bearer ${LOCAL_ANON_KEY}` } }),
    ]);

    console.log("3/4 Launching headless browser...");
    browser = await puppeteer.launch({
      executablePath: findBrowserExecutable(),
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
    });

    let passed = 0, failed = 0;
    let guestOrderNumber = "";
    const onlyArg = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : "";
    const onlyRe = onlyArg ? new RegExp(onlyArg, "i") : null;
    const results = [];

    async function test(name, fn) {
      if (onlyRe && !onlyRe.test(name)) return;
      const bContext = await browser.createBrowserContext();
      const page = await bContext.newPage();
      await page.setViewport({ width: 1366, height: 900 });
      page.setDefaultTimeout(25000);
      const pageErrors = [];
      const failedMfaSkipCalls = [];
      page.on("pageerror", (err) => {
        const msg = String(err.message || err);
        if (!/ResizeObserver loop/i.test(msg)) pageErrors.push(msg);
      });
      page.on("request", (req) => {
        if (req.url().includes("mfa_skip")) failedMfaSkipCalls.push(req.url());
      });
      // Stub window.open so document printing writes to window.__lastOpenedHtml without popups.
      await page.evaluateOnNewDocument(() => {
        window.__lastOpenedHtml = "";
        window.open = () => {
          const fakeDoc = {
            _html: "",
            open() {},
            write(s) { this._html += String(s); window.__lastOpenedHtml = this._html; },
            close() {},
          };
          return { document: fakeDoc, focus() {}, print() {}, close() {}, opener: null };
        };
      });
      try {
        await fn(page, { appUrl, runtimeUrl: runtime.url, pageErrors, failedMfaSkipCalls });
        if (pageErrors.length) throw new Error("Uncaught page errors: " + pageErrors.join(" | "));
        passed++;
        results.push({ name, ok: true });
        console.log(`  PASS  ${name}`);
      } catch (err) {
        failed++;
        const safe = name.replace(/[^a-z0-9]+/gi, "-").slice(0, 60);
        const dir = path.join(root, ".local-data/e2e-screenshots");
        fs.mkdirSync(dir, { recursive: true });
        try { await page.screenshot({ path: path.join(dir, `${safe}.png`), fullPage: true }); } catch { /* ignore */ }
        results.push({ name, ok: false, error: err.message });
        console.log(`  FAIL  ${name}\n        ${err.message}`);
      } finally {
        try { await bContext.close(); } catch { try { await page.close(); } catch { /* ignore */ } }
      }
    }

    console.log("Running storefront & admin browser scenarios...");
    await test("Storefront home loads DB catalog and SEO canonical + hreflang tags", async (page) => {
      await page.goto(`${appUrl}/`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("article", { timeout: 60000 });
      await page.waitForSelector('link[hreflang="ar"]', { timeout: 30000 });
      const info = await page.evaluate(() => ({
        lang: document.documentElement.lang,
        cards: document.querySelectorAll("article").length,
        canonical: document.querySelector('link[rel="canonical"]')?.href || "",
        fr: document.querySelector('link[hreflang="fr"]')?.href || "",
        ar: document.querySelector('link[hreflang="ar"]')?.href || "",
        xdefault: document.querySelector('link[hreflang="x-default"]')?.href || "",
        title: document.title,
      }));
      if (info.cards < 12) throw new Error(`Expected >=12 product cards, saw ${info.cards}`);
      if (!info.canonical || info.canonical.includes("/fr")) throw new Error("Home canonical should be unprefixed English: " + info.canonical);
      if (!info.fr.endsWith("/fr") || !info.ar.endsWith("/ar") || !info.xdefault.endsWith("/")) {
        throw new Error("hreflang alternates incorrect: " + JSON.stringify(info));
      }
    });

    await test("Localized routes /fr and /ar set html lang, dir, canonical and hreflang", async (page) => {
      await page.goto(`${appUrl}/fr`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.documentElement.lang === "fr" && document.querySelectorAll("article").length > 10, { timeout: 45000 });
      const frHead = await page.evaluate(() => ({
        dir: document.documentElement.dir,
        canonical: new URL(document.querySelector('link[rel="canonical"]').href).pathname,
        ar: new URL(document.querySelector('link[hreflang="ar"]').href).pathname,
      }));
      if (frHead.dir !== "ltr" || frHead.canonical !== "/fr" || frHead.ar !== "/ar") {
        throw new Error("FR head mismatch: " + JSON.stringify(frHead));
      }

      await page.goto(`${appUrl}/ar`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.documentElement.lang === "ar" && document.documentElement.dir === "rtl" && document.querySelectorAll("article").length > 10, { timeout: 45000 });
      const arCanonical = await page.evaluate(() => new URL(document.querySelector('link[rel="canonical"]').href).pathname);
      if (arCanonical !== "/ar") throw new Error("AR canonical mismatch: " + arCanonical);
    });

    await test("Category and brand landing pages render SEO H1, ItemList JSON-LD and canonicals", async (page) => {
      await page.goto(`${appUrl}/c/${encodeURIComponent(testCat.slug)}`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.querySelector("main h1")?.textContent?.trim() && document.querySelectorAll("article").length >= 1, { timeout: 45000 });
      await page.waitForSelector("#catalog-landing-jsonld", { timeout: 15000 });
      const catData = await page.evaluate(() => ({
        h1: document.querySelector("main h1").textContent.trim(),
        canonical: new URL(document.querySelector('link[rel="canonical"]').href).pathname,
        ld: JSON.parse(document.getElementById("catalog-landing-jsonld").textContent),
      }));
      if (catData.canonical !== `/c/${testCat.slug}`) throw new Error("Category canonical wrong: " + catData.canonical);
      const ldStr = JSON.stringify(catData.ld);
      if (!ldStr.includes("ItemList") || !ldStr.includes("BreadcrumbList")) throw new Error("Category JSON-LD missing ItemList/BreadcrumbList");

      await page.goto(`${appUrl}/fr/c/${encodeURIComponent(testCat.slug)}`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.documentElement.lang === "fr" && document.querySelector("main h1")?.textContent?.trim(), { timeout: 45000 });
      const frCatPath = await page.evaluate(() => new URL(document.querySelector('link[rel="canonical"]').href).pathname);
      if (frCatPath !== `/fr/c/${testCat.slug}`) throw new Error("FR category canonical wrong: " + frCatPath);

      await page.goto(`${appUrl}/brand/${encodeURIComponent(brandRow.slug)}`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.querySelector("main h1")?.textContent?.trim() && document.querySelectorAll("article").length >= 1, { timeout: 45000 });
      const bH1 = await page.$eval("main h1", (el) => el.textContent);
      if (!bH1.includes(brandRow.name)) throw new Error(`Brand H1 "${bH1}" does not contain "${brandRow.name}"`);
    });

    await test("Header fuzzy search tolerates typos and ArrowDown+Enter opens the product", async (page) => {
      await page.goto(`${appUrl}/`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('input[aria-autocomplete="list"]', { timeout: 30000 });
      const input = await page.$('input[aria-autocomplete="list"]');
      await input.click();
      await input.type("ryzen procseseur", { delay: 25 });
      await page.waitForSelector('[id^="np-sugg-"]', { timeout: 15000 });
      const count = await page.$$eval('[id^="np-sugg-"]', (els) => els.length);
      if (count < 1) throw new Error("Expected autocomplete suggestions for typo query");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => window.location.pathname.includes("/product/") && Boolean(document.querySelector("h1")), { timeout: 20000 });
    });

    await test("Variant selection stores composite cart key and guest checkout deducts exact variant stock", async (page) => {
      await page.goto(`${appUrl}/product/${encodeURIComponent(variantProd.slug)}`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".variant-selector .chip", { timeout: 30000 });
      await page.waitForFunction(
        (label) => Array.from(document.querySelectorAll(".variant-selector .chip")).some((b) => (b.textContent || "").includes(label)),
        {},
        variantB.label,
      );
      await clickButtonByText(page, new RegExp(variantB.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), ".variant-selector .chip");
      // Click Add to bag CTA inside product panel
      await page.evaluate(() => {
        const btns = Array.from(document.querySelectorAll("button.cta"));
        const btn = btns.find((b) => !b.disabled && /bag|panier|السلة/i.test(b.textContent || ""));
        if (!btn) throw new Error("Add to bag CTA not found");
        btn.click();
      });
      await page.waitForFunction(
        (pid) => {
          try {
            const c = JSON.parse(localStorage.getItem("np-cart") || "{}");
            return Object.keys(c).some((k) => k.startsWith(pid + "__"));
          } catch { return false; }
        },
        {},
        variantProd.id,
      );
      const cart = await page.evaluate(() => JSON.parse(localStorage.getItem("np-cart") || "{}"));
      const key = Object.keys(cart).find((k) => k.startsWith(variantProd.id + "__"));
      if (key !== `${variantProd.id}__${variantB.id}`) {
        throw new Error(`Expected composite cart key ${variantProd.id}__${variantB.id}, got ${key}`);
      }

      // Proceed to checkout from cart drawer.
      await waitForButtonText(page, /Proceed to checkout|Passer commande|إتمام الطلب/);
      await clickButtonByText(page, /Proceed to checkout|Passer commande|إتمام الطلب/);
      await page.waitForSelector('form.checkout-form input[autocomplete="name"]');
      await page.evaluate(() => {
        const sel = Array.from(document.querySelectorAll("form.checkout-form select"));
        // First select = wilaya; choose Algiers (16)
        const wSel = sel.find((s) => Array.from(s.options).some((o) => o.value === "16"));
        if (wSel) {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set;
          setter.call(wSel, "16");
          wSel.dispatchEvent(new Event("change", { bubbles: true }));
        }
      });
      await page.waitForFunction(() => {
        const sels = Array.from(document.querySelectorAll("form.checkout-form select"));
        return sels.some((s) => s.querySelector('option[value=""]') && s.options.length > 2 && s.options[1].value !== "");
      });
      await page.evaluate(() => {
        const sels = Array.from(document.querySelectorAll("form.checkout-form select"));
        const citySel = sels.find((s) => s.querySelector('option[value=""]'));
        if (citySel) {
          const opt = Array.from(citySel.options).find((o) => o.value && /^\d+$/.test(o.value));
          const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set;
          setter.call(citySel, opt.value);
          citySel.dispatchEvent(new Event("change", { bubbles: true }));
        }
      });
      const fill = async (sel, val) => {
        await page.evaluate((s, v) => {
          const el = document.querySelector('form.checkout-form ' + s);
          if (!el) throw new Error("Missing input " + s);
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
          setter.call(el, v);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }, sel, val);
      };
      await fill('input[autocomplete="name"]', "E2E Variant Buyer");
      await fill('input[autocomplete="tel"]', "0551234567");
      await fill('input[autocomplete="street-address"]', "12 Rue Didouche Mourad, Alger Centre");

      await clickButtonByText(page, /./, 'form.checkout-form button[type="submit"].cta');
      await page.waitForSelector(".order-success", { timeout: 45000 });
      const orderNumber = await page.$eval(".order-receipt b[dir='ltr']", (el) => el.textContent.trim());
      if (!orderNumber.startsWith("NP-")) throw new Error("Unexpected order number: " + orderNumber);

      // Verify DB order item has variant_id and variant stock decremented by 1.
      const ordRows = await sr(`/rest/v1/orders?select=id,total,order_number&order_number=eq.${encodeURIComponent(orderNumber)}`);
      if (!ordRows.length) throw new Error("Order not persisted in DB: " + orderNumber);
      const oi = await sr(`/rest/v1/order_items?select=product_id,variant_id,variant_label,quantity&order_id=eq.${ordRows[0].id}`);
      if (oi.length !== 1 || oi[0].variant_id !== variantB.id || oi[0].variant_label !== variantB.label) {
        throw new Error("Order item variant mismatch: " + JSON.stringify(oi));
      }
      guestOrderNumber = orderNumber;
      const afterRow = (await sr(`/rest/v1/product_variants?select=stock&id=eq.${variantB.id}`))[0];
      if (Number(afterRow.stock) !== stockBBefore - 1) {
        throw new Error(`Variant stock expected ${stockBBefore - 1}, got ${afterRow.stock}`);
      }
    });

    await test("Newsletter double opt-in confirmation via /newsletter-confirm token page", async (page) => {
      const email = `e2e-sub-${Date.now()}@nefpixel.test`;
      await page.goto(`${appUrl}/`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("footer input[type='email']", { timeout: 30000 });
      await page.evaluate((em) => {
        const el = document.querySelector("footer input[type='email']");
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
        setter.call(el, em);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }, email);
      await page.evaluate(() => {
        const form = document.querySelector("footer input[type='email']").closest("form");
        form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      await page.waitForFunction(() => {
        const text = document.querySelector("footer")?.innerText || "";
        return /confirmation|confirm|تأكيد/i.test(text);
      }, { timeout: 20000 });

      const subs = await sr(`/rest/v1/newsletter_subscribers?select=confirm_token,confirmed,status&email=eq.${encodeURIComponent(email)}`);
      if (!subs.length || subs[0].confirmed !== false) throw new Error("Subscriber should exist unconfirmed before token click");
      await page.goto(`${appUrl}/newsletter-confirm?token=${subs[0].confirm_token}`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => {
        const h1 = document.querySelector("main h1, h1")?.textContent || "";
        return /confirmée !|Subscription confirmed!|تم تأكيد اشتراكك!/i.test(h1);
      }, { timeout: 20000 });
      const after = await sr(`/rest/v1/newsletter_subscribers?select=confirmed,status&email=eq.${encodeURIComponent(email)}`);
      if (after[0].confirmed !== true || after[0].status !== "subscribed") {
        throw new Error("Subscriber not confirmed in DB after confirm page: " + JSON.stringify(after));
      }
    });

    await test("Track page shows order items with variants and credit-note Avoir tools", async (page) => {
      await page.goto(`${appUrl}/track`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("form.track-search", { timeout: 30000 });
      // Initial page also exposes serial warranty lookup.
      const htmlBefore = await page.content();
      if (!/Serial number|numéro de série|الرقم التسلسلي/.test(htmlBefore)) {
        throw new Error("Serial warranty lookup box missing on track page");
      }
      const ordNo = guestOrderNumber || (await sr("/rest/v1/orders?select=order_number&order=created_at.desc&limit=1"))[0].order_number;
      const phone = guestOrderNumber ? "0551234567" : "";
      if (!phone) throw new Error("Expected guest checkout order to exist before track test (run without --only filter or use checkout first).");
      await page.type('form.track-search input', ordNo);
      const phoneInput = await page.$('form.track-search input[placeholder="0550 12 34 56"], form.track-search input[type="tel"]');
      await phoneInput.type(phone);
      await page.click('form.track-search button[type="submit"]');
      await page.waitForFunction(
        (vLabel) => document.body.innerText.includes(vLabel),
        { timeout: 20000 },
        variantB.label,
      );
      const afterHtml = await page.content();
      if (!/Avoirs|credit notes|الإشعارات الدائنة|Credit notes/i.test(afterHtml)) {
        throw new Error("Credit notes Avoirs section missing after tracking order");
      }
      await clickButtonByText(page, /Load my credit notes|Voir mes avoirs|عرض إشعاراتي الدائنة/);
      await new Promise((r) => setTimeout(r, 1200));
    });

    await test("Admin login -> owner 2FA skip enable/banner/end -> POS shift -> sale -> receipt -> close", async (page, ctx) => {
      await page.goto(`${appUrl}/admin/login`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('form.adm-login-form input[autocomplete="username"]', { timeout: 30000 });
      await page.type('form.adm-login-form input[autocomplete="username"]', "admin@nefpixel.dz");
      await page.type('form.adm-login-form input[autocomplete="current-password"]', "NefpixelAdmin!2026");
      await page.click('form.adm-login-form button[type="submit"].adm-login-submit');
      await page.waitForFunction(() => window.location.pathname.startsWith("/admin") && !window.location.pathname.includes("/login"), { timeout: 30000 });
      await page.waitForSelector(".adm-card, .adm-kpi-grid", { timeout: 30000 });

      await page.goto(`${appUrl}/admin/pos`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('input[aria-label="Opening float"], input[placeholder="Opening float"]', { timeout: 30000 });
      await page.evaluate(() => {
        const el = document.querySelector('input[aria-label="Opening float"], input[placeholder="Opening float"]');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
        setter.call(el, "10000");
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await clickButtonByText(page, /Open shift|Ouvrir une caisse/);
      await page.waitForFunction(() => document.body.innerText.includes("Expected cash") || document.body.innerText.includes("Caisse attendue"));

      const scanInput = await page.$('input[placeholder*="barcode" i], input[placeholder*="باركود"]');
      if (!scanInput) throw new Error("POS barcode input not found");
      await scanInput.click();
      await scanInput.type(posProd.sku, { delay: 20 });
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        (namePart) => document.body.innerText.includes(namePart),
        { timeout: 20000 },
        posProd.name.slice(0, 14),
      );

      // Wait for async scan RPC to add the line (enables Complete sale) before clicking.
      await waitForButtonText(page, /Complete sale \(F9\)|Valider la vente \(F9\)/, 20000);
      await clickButtonByText(page, /Complete sale \(F9\)|Valider la vente \(F9\)/);
      await waitForButtonText(page, /Print 80mm receipt|Imprimer le ticket 80mm/, 45000);
      await clickButtonByText(page, /Print 80mm receipt|Imprimer le ticket 80mm/);
      await page.waitForFunction(() => {
        return typeof window.__lastOpenedHtml === "string" && window.__lastOpenedHtml.includes("size: 80mm auto");
      }, { timeout: 15000 });

      const afterStock = Number((await sr(`/rest/v1/products?select=stock&id=eq.${posProd.id}`))[0].stock);
      if (afterStock !== posStockBefore - 1) {
        throw new Error(`POS sale stock expected ${posStockBefore - 1}, got ${afterStock}`);
      }

      await clickButtonByText(page, /^Close shift$|^Clôturer la caisse$/);
      await waitForButtonText(page, /Confirm close shift|Confirmer la fermeture/);
      await clickButtonByText(page, /Confirm close shift|Confirmer la fermeture/);
      await page.waitForFunction(() => {
        return /Shift closed\.|Caisse fermée\./.test(document.body.innerText);
      }, { timeout: 20000 });

      const ownerLogin = await apiFetch(ctx.runtimeUrl, LOCAL_ANON_KEY, null, "/auth/v1/token?grant_type=password", "POST", {
        email: "admin@nefpixel.dz",
        password: "NefpixelAdmin!2026",
      });
      const expIso = await apiFetch(ctx.runtimeUrl, LOCAL_ANON_KEY, ownerLogin.access_token, "/rest/v1/rpc/set_owner_mfa_skip", "POST", { p_hours: 2 });
      if (!expIso || new Date(expIso).getTime() <= Date.now()) throw new Error("Owner skip did not return future expiry: " + expIso);
      await page.goto(`${appUrl}/admin/orders`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".adm-mfa-skip-banner", { timeout: 20000 });
      await apiFetch(ctx.runtimeUrl, LOCAL_ANON_KEY, ownerLogin.access_token, "/rest/v1/rpc/set_owner_mfa_skip", "POST", { p_hours: 0 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => !document.querySelector(".adm-mfa-skip-banner"), { timeout: 20000 });
    });

    await test("Admin Catalog bulk bar, variant/GTIN editor, Settings marketing & System tabs, Newsletter campaigns", async (page) => {
      await page.goto(`${appUrl}/admin/login`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('form.adm-login-form input[autocomplete="username"]');
      await page.type('form.adm-login-form input[autocomplete="username"]', "manager@nefpixel.dz");
      await page.type('form.adm-login-form input[autocomplete="current-password"]', "NefpixelManager!2026");
      await page.click('form.adm-login-form button[type="submit"].adm-login-submit');
      await page.waitForFunction(() => window.location.pathname.startsWith("/admin") && !window.location.pathname.includes("/login"), { timeout: 30000 });

      await page.goto(`${appUrl}/admin/catalog`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("table tbody tr input[type='checkbox']", { timeout: 30000 });
      await page.click("table tbody tr input[type='checkbox']");
      await page.waitForFunction(() => {
        const boxes = Array.from(document.querySelectorAll("table tbody tr input[type='checkbox']"));
        return boxes.some((b) => b.checked);
      });
      // Open edit drawer for first product (Edit button in row)
      await page.click('table tbody tr:first-child button[aria-label^="Edit"]');
      await page.waitForSelector('input[placeholder="0123456789012"]', { timeout: 20000 });
      const drawerText = await page.evaluate(() => document.body.innerText);
      if (!/Product variants|Variantes produit/.test(drawerText) || !/Quantity price tiers|Paliers de prix/.test(drawerText)) {
        throw new Error("Variant or price-tier editor missing in product drawer");
      }

      await page.goto(`${appUrl}/admin/settings`, { waitUntil: "domcontentloaded" });
      await waitForButtonText(page, /Marketing & tracking|Marketing et suivi/);
      await clickButtonByText(page, /Marketing & tracking|Marketing et suivi/);
      await page.waitForFunction(() => /Meta Pixel ID|ID du Pixel Meta/.test(document.body.innerText), { timeout: 20000 });
      await waitForButtonText(page, /System & backups|Système et sauvegardes/);
      await clickButtonByText(page, /System & backups|Système et sauvegardes/);
      await page.waitForFunction(() => /System health|Santé du système/.test(document.body.innerText), { timeout: 20000 });

      await page.goto(`${appUrl}/admin/newsletter`, { waitUntil: "domcontentloaded" });
      await waitForButtonText(page, /^Campaigns$|^Campagnes$/);
      await clickButtonByText(page, /^Campaigns$|^Campagnes$/);
      await page.waitForFunction(() => /New campaign|Nouvelle campagne/.test(document.body.innerText), { timeout: 20000 });
    });

    let tradeInRef = "";
    await test("Trade-in submit, /alerts lookup, /financement proforma, /compare and /gallery", async (page, ctx) => {
      // 1. Trade-in submission creates a real TRD- reference in local DB
      await page.goto(`${appUrl}/reprise`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('form input[maxlength="80"]', { timeout: 60000 });
      const fillIn = async (sel, val) => {
        await page.evaluate((s, v) => {
          const el = document.querySelector(s);
          if (!el) throw new Error("Missing " + s);
          const proto = el.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }, sel, val);
      };
      await fillIn('form input[maxlength="80"]', "E2E Trade Seller");
      await fillIn('form input[placeholder="0550 12 34 56"]', "0555667788");
      await fillIn('form input[placeholder="ASUS RTX 3060 Ti 8GB"]', "E2E GPU RX 6600 Tradein");
      await page.evaluate(() => {
        const form = document.querySelector('form input[maxlength="80"]').closest("form");
        form.requestSubmit();
      });
      await page.waitForFunction(() => /TRD-\d{6}-[A-F0-9]{6}/.test(document.body.innerText), { timeout: 45000 });
      const refMatch = await page.evaluate(() => (document.body.innerText.match(/TRD-\d{6}-[A-F0-9]{6}/) || [""])[0]);
      if (!refMatch) throw new Error("Trade-in reference missing after submit");
      tradeInRef = refMatch;

      // 2. Subscribe restock alert via RPC and find it immediately on /alerts as available
      await apiFetch(ctx.runtimeUrl, LOCAL_ANON_KEY, null, "/rest/v1/rpc/request_price_alert", "POST", { p_product_id: posProd.id, p_phone: "0555888999", p_target_price: Math.max(100, Number(posProd.price) - 100) });
      await page.goto(`${appUrl}/alerts`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('form input[placeholder="0550 12 34 56"]', { timeout: 45000 });
      await fillIn('form input[placeholder="0550 12 34 56"]', "0555888999");
      await page.evaluate(() => document.querySelector('form input[placeholder="0550 12 34 56"]').closest("form").requestSubmit());
      await page.waitForFunction((name) => document.body.innerText.includes(name) && /Price drop|Baisse de prix/i.test(document.body.innerText), { timeout: 45000 }, posProd.name.slice(0, 14));

      // 3. Finance page proforma PDF print via ?product= prefill
      await page.goto(`${appUrl}/financement?product=${encodeURIComponent(posProd.slug)}`, { waitUntil: "domcontentloaded" });
      await waitForButtonText(page, /Print \/ PDF bank proforma|Imprimer \/ PDF le proforma/, 45000);
      await clickButtonByText(page, /Print \/ PDF bank proforma|Imprimer \/ PDF le proforma/);
      await page.waitForFunction(() => typeof window.__lastOpenedHtml === "string" && window.__lastOpenedHtml.includes("Indicative amortization schedule"), { timeout: 30000 });

      // 4. Shareable compare page renders both product columns
      const p2Slug = variantProd.slug;
      await page.goto(`${appUrl}/compare?items=${encodeURIComponent(posProd.slug)},${encodeURIComponent(p2Slug)}`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.querySelectorAll("table thead th").length >= 3, { timeout: 45000 });

      // 5. Gallery page renders without crashing and has canonical
      await page.goto(`${appUrl}/gallery`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("main h1", { timeout: 45000 });
      const gCanonical = await page.evaluate(() => document.querySelector('link[rel="canonical"]').getAttribute("href"));
      if (!gCanonical.endsWith("/gallery")) throw new Error("Gallery canonical wrong: " + gCanonical);
    });

    await test("Admin trade-in offer promo, barcode sticker & COD manifest print", async (page, ctx) => {
      // Ensure at least one confirmed order exists for manifest printing.
      await apiFetch(ctx.runtimeUrl, LOCAL_ANON_KEY, mgrToken, "/rest/v1/rpc/admin_create_order", "POST", {
        p_order: {
          customer: { full_name: "Manifest Buyer", phone: "0555998877", wilaya_code: "16", address: "9 rue Manifest Alger" },
          delivery: { method: "home" }, items: [{ product_id: posProd.id, quantity: 1 }], payment_method: "cod", status: "confirmed", source: "phone",
        },
      });

      await page.goto(`${appUrl}/admin/login`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('form.adm-login-form input[autocomplete="username"]');
      await page.type('form.adm-login-form input[autocomplete="username"]', "manager@nefpixel.dz");
      await page.type('form.adm-login-form input[autocomplete="current-password"]', "NefpixelManager!2026");
      await page.click('form.adm-login-form button[type="submit"].adm-login-submit');
      await page.waitForFunction(() => window.location.pathname.startsWith("/admin") && !window.location.pathname.includes("/login"), { timeout: 30000 });

      // Trade-ins admin: open row and generate promo offer
      await page.goto(`${appUrl}/admin/trade-ins`, { waitUntil: "domcontentloaded" });
      if (!tradeInRef) throw new Error("Expected tradeInRef from earlier test");
      await page.waitForFunction((ref) => document.body.innerText.includes(ref), { timeout: 20000 }, tradeInRef);
      await clickButtonByText(page, /^Open$/, "table tbody tr:last-child button");
      await page.waitForSelector('input[type="number"]');
      await page.evaluate(() => {
        const inputs = Array.from(document.querySelectorAll('input[type="number"]'));
        const offerInput = inputs[0];
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
        setter.call(offerInput, "25000");
        offerInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await clickButtonByText(page, /Save & generate promo code/);
      await page.waitForFunction(() => !document.querySelector('input[type="number"]'), { timeout: 20000 }).catch(() => undefined);

      const tiRows = await apiFetch(ctx.runtimeUrl, LOCAL_ANON_KEY, mgrToken, `/rest/v1/trade_in_requests?reference=eq.${encodeURIComponent(tradeInRef)}&select=offer_amount,offer_promo_code,status`);
      if (!tiRows.length || !tiRows[0].offer_promo_code) throw new Error("Trade-in promo code not persisted: " + JSON.stringify(tiRows));
      if (Number(tiRows[0].offer_amount) !== 25000) throw new Error("Unexpected offer_amount: " + tiRows[0].offer_amount);
      const promos = await apiFetch(ctx.runtimeUrl, LOCAL_ANON_KEY, mgrToken, `/rest/v1/promotions?code=eq.${encodeURIComponent(tiRows[0].offer_promo_code)}&select=discount_type,discount_value,max_uses`);
      if (!promos.length || promos[0].discount_type !== "fixed" || Number(promos[0].max_uses) !== 1) {
        throw new Error("Promo row invalid for trade-in offer: " + JSON.stringify(promos));
      }

      // Barcode labels print from Catalog bulk bar
      await page.goto(`${appUrl}/admin/catalog`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("table tbody tr input[type='checkbox']", { timeout: 30000 });
      await page.click("table tbody tr input[type='checkbox']");
      await waitForButtonText(page, /Print barcode labels/);
      await clickButtonByText(page, /Print barcode labels/);
      await page.waitForFunction(() => typeof window.__lastOpenedHtml === "string" && window.__lastOpenedHtml.includes("<svg") && window.__lastOpenedHtml.includes("<rect"), { timeout: 15000 });

      // COD manifest print from Delivery page
      await page.goto(`${appUrl}/admin/delivery`, { waitUntil: "domcontentloaded" });
      await waitForButtonText(page, /Print COD manifest/, 30000);
      await clickButtonByText(page, /Print COD manifest/);
      await page.waitForFunction(() => typeof window.__lastOpenedHtml === "string" && window.__lastOpenedHtml.includes("Courier drop-off"), { timeout: 15000 });
    });

    console.log(`\n4/4 E2E summary: ${passed} passed, ${failed} failed (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);
    await cleanup();
    process.exit(failed > 0 ? 1 : 0);
  } catch (err) {
    console.error("E2E runner fatal error:", err);
    await cleanup();
    process.exit(1);
  }
}

run();
