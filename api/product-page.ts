// Self-contained serverless function (no relative imports so Vercel's single-file transpiler runs it cleanly).
// Localized <head>, canonical/hreflang, JSON-LD and SSR body fallback for /product/:slug and /fr|/ar/product/:slug.
type Lang = "en" | "fr" | "ar";
type Localized = Record<Lang, string>;

const DEFAULT_SITE_ORIGIN = "https://nefpixel.vercel.app";
const DEFAULT_META_DESCRIPTION =
  "Explore custom gaming PCs, components, monitors and accessories from NEFPIXEL in Algeria. Compare builds and prices in DZD.";
const SLUG_RE = /^[a-zA-Z0-9_-]{1,120}$/;
const CACHE_TTL_MS = 5 * 60 * 1000;
const HTML_HEADERS = { "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff" };

let shellCache: { html: string; at: number } | null = null;
let metaCache: { brands: Map<string, string>; storeName: string; at: number } | null = null;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function toAbsoluteUrl(value: string | null | undefined, origin: string): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const raw = (value || "").trim();
  if (/^https:\/\//i.test(raw)) return raw;
  if (raw.startsWith("/")) return `${cleanOrigin}${raw}`;
  return `${cleanOrigin}/banner.webp`;
}

function truncateMeta(text: string, maxLength = 158): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLength) return clean;
  const slice = clean.slice(0, maxLength - 1);
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > maxLength * 0.6 ? slice.slice(0, lastSpace) : slice).trim()}…`;
}

function pickLocalized(value: Partial<Localized> | undefined, lang: Lang): string {
  if (!value) return "";
  return value[lang] || value.en || value.fr || value.ar || "";
}

function parseLang(raw: string | null): Lang {
  return raw === "fr" || raw === "ar" ? raw : "en";
}

function langPrefix(lang: Lang): string {
  return lang === "fr" ? "/fr" : lang === "ar" ? "/ar" : "";
}

function langHref(origin: string, slug: string, lang: Lang): string {
  return `${origin}${langPrefix(lang)}/product/${encodeURIComponent(slug)}`;
}

function productDisplayTitle(productName: string, brandName: string): string {
  const name = productName.trim();
  const brand = brandName.trim();
  if (!brand || name.toLowerCase().includes(brand.toLowerCase())) return name;
  return `${brand} ${name}`;
}

function getSupabaseConfig(): { url: string; anonKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

async function fetchShellHtml(request: Request): Promise<string> {
  if (shellCache && Date.now() - shellCache.at < CACHE_TTL_MS) return shellCache.html;
  const proto = request.headers.get("x-forwarded-proto") || "https";
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  // Always fetch root "/" (SPA fallback), never /product/... (would recurse).
  const shellOrigin = host ? `${proto}://${host}` : DEFAULT_SITE_ORIGIN;
  const response = await fetch(`${shellOrigin}/`, {
    headers: { accept: "text/html" },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Shell fetch failed (${response.status})`);
  const html = await response.text();
  shellCache = { html, at: Date.now() };
  return html;
}

async function getStoreMeta(config: { url: string; anonKey: string }) {
  if (metaCache && Date.now() - metaCache.at < CACHE_TTL_MS) return metaCache;
  const headers = { apikey: config.anonKey, Authorization: `Bearer ${config.anonKey}` };
  const [brandsRes, settingsRes] = await Promise.all([
    fetch(`${config.url}/rest/v1/brands?select=id,name&limit=1000`, { headers, signal: AbortSignal.timeout(8000) }),
    fetch(`${config.url}/rest/v1/store_settings?id=eq.1&select=store_name&limit=1`, {
      headers,
      signal: AbortSignal.timeout(8000),
    }),
  ]);
  const brands = new Map<string, string>();
  if (brandsRes.ok) {
    const rows = (await brandsRes.json()) as { id: string; name: string }[];
    for (const b of rows) brands.set(b.id, b.name);
  }
  let storeName = "NEFPIXEL";
  if (settingsRes.ok) {
    const rows = (await settingsRes.json()) as { store_name: string }[];
    if (rows[0]?.store_name) storeName = rows[0].store_name;
  }
  metaCache = { brands, storeName, at: Date.now() };
  return metaCache;
}

function applyHtmlLangDir(html: string, lang: Lang): string {
  const dir = lang === "ar" ? "rtl" : "ltr";
  return html.replace(/<html\b[^>]*>/i, `<html lang="${lang}" dir="${dir}">`);
}

function injectHeadAndBody(shell: string, lang: Lang, tags: string, bodyMarkup: string): string {
  let html = shell
    .replace(/<title>[\s\S]*?<\/title>/i, "")
    .replace(/\s*<meta\s+name="description"[^>]*>/gi, "")
    .replace(/\s*<link\s+rel="canonical"[^>]*>/gi, "")
    .replace(/\s*<link\s+rel="alternate"[^>]*>/gi, "")
    .replace(/\s*<meta\s+property="og:[^"]*"[^>]*>/gi, "")
    .replace(/\s*<meta\s+name="twitter:[^"]*"[^>]*>/gi, "")
    .replace(/\s*<meta\s+name="robots"[^>]*>/gi, "");
  html = applyHtmlLangDir(html, lang);
  html = html.replace(/<\/head>/i, () => `    ${tags}\n  </head>`);
  if (bodyMarkup && html.includes('<div id="root">')) {
    html = html.replace('<div id="root">', () => `<div id="root">${bodyMarkup}`);
  } else if (bodyMarkup) {
    html = html.replace(/<div id="root"\s*><\/div>/i, () => `<div id="root">${bodyMarkup}</div>`);
  }
  return html;
}

function buildSsrBody(
  input: { name: string; skuLabel: string; brandName: string; price: number; stock: number; preorder: boolean; imageUrl: string; description: string; specs: string[] },
  origin: string,
  lang: Lang,
): string {
  const labels = {
    en: { back: "Back to store", sku: "SKU", inStock: "In stock", out: "Out of stock", pre: "Available on pre-order", price: "Price" },
    fr: { back: "Retour à la boutique", sku: "Référence", inStock: "En stock", out: "Indisponible", pre: "Disponible sur commande", price: "Prix" },
    ar: { back: "العودة إلى المتجر", sku: "المرجع", inStock: "متوفر", out: "غير متوفر", pre: "متاح بالطلب المسبق", price: "السعر" },
  }[lang];
  const status = input.stock > 0 ? labels.inStock : input.preorder ? labels.pre : labels.out;
  const specs = input.specs.length ? `<ul>${input.specs.slice(0, 12).map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ul>` : "";
  const homeUrl = `${origin}${langPrefix(lang) || "/"}`;
  return `<main class="shell product-page" dir="${lang === "ar" ? "rtl" : "ltr"}" style="padding:24px;max-width:960px;margin:0 auto">
      <p><a href="${escapeHtml(homeUrl)}">${escapeHtml(labels.back)}</a></p>
      <h1>${escapeHtml(input.name)}</h1>
      <p><strong>${escapeHtml(input.brandName)}</strong> · ${escapeHtml(labels.sku)}: ${escapeHtml(input.skuLabel)}</p>
      ${input.imageUrl ? `<img src="${escapeHtml(input.imageUrl)}" alt="${escapeHtml(input.name)}" style="max-width:360px;height:auto" />` : ""}
      <p><strong>${escapeHtml(labels.price)}: ${Math.round(input.price).toLocaleString("en-US")} DZD</strong> — ${escapeHtml(status)}</p>
      ${input.description ? `<p>${escapeHtml(input.description)}</p>` : ""}
      ${specs}
    </main>`;
}

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url, "http://localhost").searchParams;
    const slug = params.get("slug") || "";
    const lang = parseLang(params.get("lang"));
    const config = getSupabaseConfig();
    const canonicalOrigin = (process.env.PUBLIC_SITE_URL || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");

    const [shellResult, metaResult] = await Promise.allSettled([
      fetchShellHtml(request),
      config ? getStoreMeta(config) : Promise.resolve({ brands: new Map<string, string>(), storeName: "NEFPIXEL", at: 0 }),
    ]);
    const shell = shellResult.status === "fulfilled" ? shellResult.value : "";
    const meta = metaResult.status === "fulfilled" ? metaResult.value : { brands: new Map<string, string>(), storeName: "NEFPIXEL", at: 0 };

    if (!SLUG_RE.test(slug) || !config) {
      const title = lang === "fr" ? `Produit introuvable — ${meta.storeName}` : lang === "ar" ? `المنتج غير موجود — ${meta.storeName}` : `Product not found — ${meta.storeName}`;
      const tags = `<title>${escapeHtml(title)}</title>\n<meta name="robots" content="noindex, follow" />\n<meta name="description" content="${escapeHtml(DEFAULT_META_DESCRIPTION)}" />`;
      const html = shell ? injectHeadAndBody(shell, lang, tags, "") : fallbackHtml(lang, tags, "");
      return new Response(html, { status: 404, headers: { ...HTML_HEADERS, "Cache-Control": "public, s-maxage=60", "X-Robots-Tag": "noindex, follow" } });
    }

    const headers = { apikey: config.anonKey, Authorization: `Bearer ${config.anonKey}` };
    const fetchProduct = (cols: string) =>
      fetch(`${config.url}/rest/v1/products?select=${cols}&slug=eq.${encodeURIComponent(slug)}&status=eq.active&limit=1`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });

    let productRes = await fetchProduct("name,slug,sku,price,stock,image_url,gallery,short_description,description,specs,brand_id,preorder_enabled,gtin,mpn");
    if (!productRes.ok) {
      productRes = await fetchProduct("name,slug,sku,price,stock,image_url,gallery,short_description,description,specs,brand_id,preorder_enabled");
    }

    if (productRes.ok) {
      const rows = (await productRes.json()) as Record<string, unknown>[];
      const row = rows[0];
      if (row) {
        const brandName = meta.brands.get(String(row.brand_id || "")) || "";
        const shortDesc = { en: "", fr: "", ar: "", ...((row.short_description as Partial<Localized>) || {}) };
        const fullDesc = { en: "", fr: "", ar: "", ...((row.description as Partial<Localized>) || {}) };
        const specs = Array.isArray(row.specs) ? (row.specs as string[]) : [];
        const price = Number(row.price) || 0;
        const stock = Number(row.stock) || 0;
        const preorder = Boolean(row.preorder_enabled);
        const name = productDisplayTitle(String(row.name || slug), brandName);
        const canonicalUrl = langHref(canonicalOrigin, slug, lang);
        const imageUrl = toAbsoluteUrl((row.image_url as string | null) ?? null, canonicalOrigin);

        let descBase = pickLocalized(shortDesc, lang) || pickLocalized(fullDesc, lang);
        if (descBase.length < 40 && specs.length) descBase = `${descBase}${descBase ? " — " : ""}${specs.slice(0, 4).join(", ")}`;
        if (!descBase) descBase = `${brandName ? `${brandName} ` : ""}${String(row.name || slug)}`;
        const description = truncateMeta(`${descBase} · ${Math.round(price).toLocaleString("en-US")} DZD`, 158);

        let offers: Record<string, unknown> = {
          "@type": "Offer",
          url: canonicalUrl,
          priceCurrency: "DZD",
          price: String(Math.max(0, Math.round(price))),
          availability: stock > 0 ? "https://schema.org/InStock" : preorder ? "https://schema.org/PreOrder" : "https://schema.org/OutOfStock",
          itemCondition: "https://schema.org/NewCondition",
        };
        try {
          const vr = await fetch(
            `${config.url}/rest/v1/product_variants?select=price,stock&product_id=eq.${encodeURIComponent(String(row.id || ""))}&is_active=eq.true&limit=100`,
            { headers, signal: AbortSignal.timeout(4000) },
          );
          if (vr.ok) {
            const vrows = (await vr.json()) as { price: number; stock: number }[];
            if (vrows.length > 1) {
              const prices = vrows.map((v) => Number(v.price) || 0);
              const anyStock = vrows.some((v) => Number(v.stock) > 0) || stock > 0;
              offers = {
                "@type": "AggregateOffer",
                lowPrice: String(Math.round(Math.min(...prices))),
                highPrice: String(Math.round(Math.max(...prices))),
                offerCount: String(vrows.length),
                priceCurrency: "DZD",
                url: canonicalUrl,
                availability: anyStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
              };
            } else if (vrows.length === 1) {
              offers = { ...offers, price: String(Math.max(0, Math.round(Number(vrows[0].price) || price))), availability: Number(vrows[0].stock) > 0 ? "https://schema.org/InStock" : preorder ? "https://schema.org/PreOrder" : "https://schema.org/OutOfStock" };
            }
          }
        } catch {
          /* optional variants */
        }

        const gtinRaw = String(row.gtin || "").trim();
        const rawGallery = Array.isArray(row.gallery) ? (row.gallery as string[]) : [];
        const extraImgs = Array.from(new Set([row.image_url, ...rawGallery].filter((x): x is string => Boolean(x)).map((s) => toAbsoluteUrl(s, canonicalOrigin))));
        const jsonLd: Record<string, unknown> = {
          "@context": "https://schema.org",
          "@type": "Product",
          name: String(row.name || slug),
          sku: String(row.sku || ""),
          url: canonicalUrl,
          description: truncateMeta(descBase, 300),
          image: extraImgs.length ? extraImgs : [imageUrl],
          inLanguage: lang,
          ...(brandName ? { brand: { "@type": "Brand", name: brandName } } : {}),
          offers,
        };
        if (/^\d{13}$/.test(gtinRaw)) jsonLd.gtin13 = gtinRaw;
        else if (/^\d{12}$/.test(gtinRaw)) jsonLd.gtin12 = gtinRaw;
        else if (/^\d{8}$/.test(gtinRaw)) jsonLd.gtin8 = gtinRaw;
        else if (/^\d{14}$/.test(gtinRaw)) jsonLd.gtin14 = gtinRaw;
        if (row.mpn && String(row.mpn).trim()) jsonLd.mpn = String(row.mpn).trim();

        const alternateLinks = (["en", "fr", "ar"] as Lang[])
          .map((l) => `<link rel="alternate" hreflang="${l}" href="${escapeHtml(langHref(canonicalOrigin, slug, l))}" />`)
          .join("\n    ");
        const metaTags = [
          `<title>${escapeHtml(`${name} — ${meta.storeName}`)}</title>`,
          `<meta name="description" content="${escapeHtml(description)}" />`,
          `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`,
          alternateLinks,
          `<link rel="alternate" hreflang="x-default" href="${escapeHtml(langHref(canonicalOrigin, slug, "en"))}" />`,
          `<meta property="og:site_name" content="${escapeHtml(meta.storeName)}" />`,
          `<meta property="og:type" content="product" />`,
          `<meta property="og:title" content="${escapeHtml(name)}" />`,
          `<meta property="og:description" content="${escapeHtml(description)}" />`,
          `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`,
          `<meta property="og:image" content="${escapeHtml(imageUrl)}" />`,
          `<meta property="og:image:alt" content="${escapeHtml(name)}" />`,
          `<meta property="product:price:amount" content="${escapeHtml(String(Math.round(price)))}" />`,
          `<meta property="product:price:currency" content="DZD" />`,
          `<meta property="og:locale" content="${lang === "ar" ? "ar_DZ" : lang === "fr" ? "fr_DZ" : "en_US"}" />`,
          `<meta name="twitter:card" content="summary_large_image" />`,
          `<meta name="twitter:title" content="${escapeHtml(name)}" />`,
          `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
          `<meta name="twitter:image" content="${escapeHtml(imageUrl)}" />`,
          `<script type="application/ld+json">${jsonForScript(jsonLd)}</script>`,
        ].join("\n    ");

        const ssrBody = buildSsrBody(
          {
            name: String(row.name || slug),
            skuLabel: String(row.sku || slug),
            brandName,
            price,
            stock,
            preorder,
            imageUrl,
            description: pickLocalized(fullDesc, lang) || pickLocalized(shortDesc, lang),
            specs,
          },
          canonicalOrigin,
          lang,
        );

        const html = shell ? injectHeadAndBody(shell, lang, metaTags, ssrBody) : fallbackHtml(lang, metaTags, ssrBody);
        return new Response(html, {
          status: 200,
          headers: { ...HTML_HEADERS, "Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400" },
        });
      }
    }

    const title = `Product not found — ${meta.storeName}`;
    const tags = `<title>${escapeHtml(title)}</title>\n<meta name="robots" content="noindex, follow" />`;
    return new Response(shell ? injectHeadAndBody(shell, lang, tags, "") : fallbackHtml(lang, tags, ""), {
      status: 404,
      headers: { ...HTML_HEADERS, "Cache-Control": "public, s-maxage=60", "X-Robots-Tag": "noindex, follow" },
    });
  } catch (error) {
    console.error("[product-page] handler error:", error);
    return new Response(fallbackHtml("en", `<title>NEFPIXEL</title>`, `<p><a href="/">Continue to NEFPIXEL</a></p>`), {
      status: 200,
      headers: { ...HTML_HEADERS, "Cache-Control": "no-store" },
    });
  }
}

function fallbackHtml(lang: Lang, tags: string, body: string): string {
  return `<!doctype html>
<html lang="${lang}" dir="${lang === "ar" ? "rtl" : "ltr"}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    ${tags}
  </head>
  <body>
    <div id="root">${body}</div>
  </body>
</html>`;
}
