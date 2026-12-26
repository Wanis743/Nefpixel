// Self-contained serverless function (no relative imports so Vercel's single-file transpiler runs it cleanly).
type Lang = "en" | "fr" | "ar";
type Localized = Record<Lang, string>;

const DEFAULT_SITE_ORIGIN = "https://nefpixel.vercel.app";
const DEFAULT_META_DESCRIPTION =
  "Explore custom gaming PCs, components, monitors and accessories from NEFPIXEL in Algeria. Compare builds and prices in DZD.";
const SLUG_RE = /^[a-zA-Z0-9_-]{1,120}$/;
const CACHE_TTL_MS = 5 * 60 * 1000;
const HTML_HEADERS = { "Content-Type": "text/html; charset=utf-8" };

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

function pickLocalized(value: Localized | undefined, lang: Lang): string {
  if (!value) return "";
  return value[lang] || value.en || value.fr || value.ar || "";
}

function productDisplayTitle(productName: string, brandName: string): string {
  const name = productName.trim();
  const brand = brandName.trim();
  if (!brand || name.toLowerCase().includes(brand.toLowerCase())) return name;
  return `${brand} ${name}`;
}

function productMetaDescription(
  product: { name: string; shortDescription: Localized; description: Localized; specs: string[]; price: number },
  brandName: string,
): string {
  const short = pickLocalized(product.shortDescription, "en");
  const full = pickLocalized(product.description, "en");
  const specs = (product.specs || []).slice(0, 4).join(", ");
  let base = short || full;
  if (base.length < 40 && specs) base = `${base}${base ? " — " : ""}${specs}`;
  if (!base) base = `${brandName ? `${brandName} ` : ""}${product.name}`;
  return truncateMeta(`${base} · ${Math.round(product.price).toLocaleString("en-US")} DZD`, 158);
}

function buildProductJsonLd(input: {
  product: {
    name: string; sku: string; price: number; stock: number; preorder_enabled?: boolean;
    imageUrl: string | null; gallery: string[]; shortDescription: Localized; description: Localized;
  };
  url: string;
  origin: string;
  brandName: string;
}): Record<string, unknown> {
  const { product, url, origin, brandName } = input;
  const rawImages = [product.imageUrl, ...(product.gallery || [])].filter(
    (src): src is string => Boolean(src && src.trim()),
  );
  const images = Array.from(new Set(rawImages.map((src) => toAbsoluteUrl(src, origin))));
  const description = truncateMeta(
    pickLocalized(product.description, "en") || pickLocalized(product.shortDescription, "en") || product.name,
    300,
  );
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    sku: product.sku,
    url,
    description,
    image: images.length ? images : [toAbsoluteUrl(null, origin)],
    ...(brandName ? { brand: { "@type": "Brand", name: brandName } } : {}),
    offers: {
      "@type": "Offer",
      url,
      priceCurrency: "DZD",
      price: String(Math.max(0, Math.round(product.price))),
      availability: product.stock > 0 ? "https://schema.org/InStock" : product.preorder_enabled ? "https://schema.org/PreOrder" : "https://schema.org/OutOfStock",
      itemCondition: "https://schema.org/NewCondition",
    },
  };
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

function stripDefaultHeadTags(html: string): string {
  return html
    .replace(/<title>[\s\S]*?<\/title>/i, "")
    .replace(/\s*<meta\s+name="description"[^>]*>/gi, "")
    .replace(/\s*<link\s+rel="canonical"[^>]*>/gi, "")
    .replace(/\s*<meta\s+property="og:[^"]*"[^>]*>/gi, "")
    .replace(/\s*<meta\s+name="twitter:[^"]*"[^>]*>/gi, "")
    .replace(/\s*<meta\s+name="robots"[^>]*>/gi, "");
}

function buildTagsForProduct(
  row: Record<string, unknown>,
  brandName: string,
  storeName: string,
  canonicalOrigin: string,
): string {
  const slug = String(row.slug || "");
  const canonicalUrl = `${canonicalOrigin}/product/${encodeURIComponent(slug)}`;
  const name = productDisplayTitle(String(row.name || slug), brandName);
  const title = `${name} — ${storeName}`;

  const toL = (raw: unknown): Localized => {
    const obj = (raw || {}) as Partial<Localized>;
    return { en: obj.en || "", fr: obj.fr || "", ar: obj.ar || "" };
  };

  const productShape = {
    name,
    sku: String(row.sku || ""),
    shortDescription: toL(row.short_description),
    description: toL(row.description),
    specs: Array.isArray(row.specs) ? (row.specs as string[]) : [],
    price: Number(row.price) || 0,
    stock: Number(row.stock) || 0,
    preorder_enabled: Boolean(row.preorder_enabled),
    imageUrl: (row.image_url as string | null) ?? null,
    gallery: Array.isArray(row.gallery) ? (row.gallery as string[]) : [],
  };
  const description = productMetaDescription(productShape, brandName);
  const imageUrl = toAbsoluteUrl(productShape.imageUrl, canonicalOrigin);

  const jsonLd = buildProductJsonLd({ product: productShape, url: canonicalUrl, origin: canonicalOrigin, brandName });

  const meta = [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}" />`,
    `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`,
    `<meta property="og:site_name" content="${escapeHtml(storeName)}" />`,
    `<meta property="og:type" content="product" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`,
    `<meta property="og:image" content="${escapeHtml(imageUrl)}" />`,
    `<meta property="og:image:alt" content="${escapeHtml(name)}" />`,
    `<meta property="product:price:amount" content="${escapeHtml(String(Math.round(productShape.price)))}" />`,
    `<meta property="product:price:currency" content="DZD" />`,
    `<meta property="og:locale" content="en_US" />`,
    `<meta property="og:locale:alternate" content="fr_DZ" />`,
    `<meta property="og:locale:alternate" content="ar_DZ" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(imageUrl)}" />`,
  ];
  return `${meta.join("\n    ")}\n    <script type="application/ld+json">${jsonForScript(jsonLd)}</script>`;
}

function buildNotFoundTags(storeName: string): string {
  const title = `Product not found — ${storeName}`;
  return [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(DEFAULT_META_DESCRIPTION)}" />`,
    `<meta name="robots" content="noindex, follow" />`,
    `<meta property="og:site_name" content="${escapeHtml(storeName)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
  ].join("\n    ");
}

function injectTags(shell: string, tags: string): string {
  return stripDefaultHeadTags(shell).replace(/<\/head>/i, () => `    ${tags}\n  </head>`);
}

function fallbackShellHtml(tags: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    ${tags}
  </head>
  <body>
    <p><a href="/">Continue to NEFPIXEL store</a></p>
  </body>
</html>`;
}

function htmlResponse(html: string, status: number, cacheControl: string, noindex = false): Response {
  const headers: Record<string, string> = { ...HTML_HEADERS, "Cache-Control": cacheControl };
  if (noindex) headers["X-Robots-Tag"] = "noindex, follow";
  return new Response(html, { status, headers });
}

export async function GET(request: Request): Promise<Response> {
  try {
    const slug = new URL(request.url, "http://localhost").searchParams.get("slug") || "";
    const config = getSupabaseConfig();
    const canonicalOrigin = (process.env.PUBLIC_SITE_URL || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");

    const defaultMeta = { brands: new Map<string, string>(), storeName: "NEFPIXEL", at: 0 };
    const [shellResult, metaResult] = await Promise.allSettled([
      fetchShellHtml(request),
      config ? getStoreMeta(config) : Promise.resolve(defaultMeta),
    ]);
    const shell = shellResult.status === "fulfilled" ? shellResult.value : "";
    const meta = metaResult.status === "fulfilled" ? metaResult.value : defaultMeta;

    if (!SLUG_RE.test(slug) || !config) {
      const tags = buildNotFoundTags(meta.storeName);
      return htmlResponse(shell ? injectTags(shell, tags) : fallbackShellHtml(tags), 404, "public, s-maxage=60", true);
    }

    const headers = { apikey: config.anonKey, Authorization: `Bearer ${config.anonKey}` };
    const productRes = await fetch(
      `${config.url}/rest/v1/products?select=name,slug,sku,price,stock,image_url,gallery,short_description,description,specs,brand_id,preorder_enabled&slug=eq.${encodeURIComponent(slug)}&status=eq.active&limit=1`,
      { headers, signal: AbortSignal.timeout(8000) },
    );

    if (productRes.ok) {
      const rows = (await productRes.json()) as Record<string, unknown>[];
      const row = rows[0];
      if (row) {
        const brandName = meta.brands.get(String(row.brand_id || "")) || "";
        const tags = buildTagsForProduct(row, brandName, meta.storeName, canonicalOrigin);
        return htmlResponse(
          shell ? injectTags(shell, tags) : fallbackShellHtml(tags),
          200,
          "public, s-maxage=300, stale-while-revalidate=86400",
        );
      }
    }

    const tags = buildNotFoundTags(meta.storeName);
    return htmlResponse(shell ? injectTags(shell, tags) : fallbackShellHtml(tags), 404, "public, s-maxage=60", true);
  } catch (error) {
    console.error("[product-page] handler error:", error);
    const fallback = fallbackShellHtml(
      `<title>NEFPIXEL</title>\n    <meta name="description" content="${escapeHtml(DEFAULT_META_DESCRIPTION)}" />`,
    );
    return htmlResponse(fallback, 200, "no-store");
  }
}
