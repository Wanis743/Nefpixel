import type { IncomingMessage, ServerResponse } from "node:http";
import {
  DEFAULT_META_DESCRIPTION,
  buildProductJsonLd,
  escapeHtml,
  jsonForScript,
  productDisplayTitle,
  productMetaDescription,
  toAbsoluteUrl,
} from "../src/lib/productSeo";
import type { Lang, Localized } from "../src/lib/types";

const SLUG_RE = /^[a-zA-Z0-9_-]{1,120}$/;
const CACHE_TTL_MS = 5 * 60 * 1000;

let shellCache: { html: string; at: number } | null = null;
let metaCache: { brands: Map<string, string>; storeName: string; at: number } | null = null;

function firstHeader(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] || "" : value || "";
}

function getSupabaseConfig(): { url: string; anonKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

async function fetchShellHtml(req: IncomingMessage): Promise<string> {
  if (shellCache && Date.now() - shellCache.at < CACHE_TTL_MS) return shellCache.html;
  const proto = firstHeader(req.headers["x-forwarded-proto"]) || "https";
  const host = firstHeader(req.headers["x-forwarded-host"]) || firstHeader(req.headers.host);
  const response = await fetch(`${proto}://${host}/`, {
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

function commonLocaleTags(): string {
  return [
    `<meta property="og:locale" content="en_US" />`,
    `<meta property="og:locale:alternate" content="fr_DZ" />`,
    `<meta property="og:locale:alternate" content="ar_DZ" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
  ].join("\n    ");
}

function buildTagsForProduct(
  row: Record<string, unknown>,
  brandName: string,
  storeName: string,
  canonicalOrigin: string,
): string {
  const slug = String(row.slug || "");
  const canonicalUrl = `${canonicalOrigin}/product/${encodeURIComponent(slug)}`;
  const rawName = String(row.name || slug);
  const productName = productDisplayTitle(rawName, brandName);
  const title = `${productName} — ${storeName}`;

  const shortDescription = (row.short_description || {}) as Partial<Localized>;
  const fullDescription = (row.description || {}) as Partial<Localized>;
  const shortDesc: Localized = {
    en: shortDescription.en || "",
    fr: shortDescription.fr || "",
    ar: shortDescription.ar || "",
  };
  const fullDesc: Localized = {
    en: fullDescription.en || "",
    fr: fullDescription.fr || "",
    ar: fullDescription.ar || "",
  };
  const productShape = {
    name: productName,
    sku: String(row.sku || ""),
    slug,
    shortDescription: shortDesc,
    description: fullDesc,
    specs: Array.isArray(row.specs) ? (row.specs as string[]) : [],
    price: Number(row.price) || 0,
    stock: Number(row.stock) || 0,
    imageUrl: (row.image_url as string | null) ?? null,
    gallery: Array.isArray(row.gallery) ? (row.gallery as string[]) : [],
  };
  const description = productMetaDescription(productShape, brandName, "en" as Lang);
  const imageUrl = toAbsoluteUrl(productShape.imageUrl, canonicalOrigin);

  const jsonLd = buildProductJsonLd({
    product: productShape,
    url: canonicalUrl,
    origin: canonicalOrigin,
    brandName,
  });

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
    `<meta property="og:image:alt" content="${escapeHtml(productName)}" />`,
    `<meta property="product:price:amount" content="${escapeHtml(String(Math.round(productShape.price)))}" />`,
    `<meta property="product:price:currency" content="DZD" />`,
    `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(imageUrl)}" />`,
    commonLocaleTags(),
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
  const cleaned = stripDefaultHeadTags(shell);
  return cleaned.replace(/<\/head>/i, () => `    ${tags}\n  </head>`);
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

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  try {
    const slug = new URL(req.url || "/", "http://localhost").searchParams.get("slug") || "";
    const config = getSupabaseConfig();
    const canonicalOrigin = (process.env.PUBLIC_SITE_URL || "https://nefpixel.vercel.app").replace(/\/+$/, "");

    let shell = "";
    let meta = { brands: new Map<string, string>(), storeName: "NEFPIXEL", at: 0 };
    const [shellResult, metaResult] = await Promise.allSettled([
      fetchShellHtml(req),
      config ? getStoreMeta(config) : Promise.resolve(meta),
    ]);
    if (shellResult.status === "fulfilled") shell = shellResult.value;
    else console.warn("[product-page] shell fetch failed:", shellResult.reason);
    if (metaResult.status === "fulfilled") meta = metaResult.value;
    else console.warn("[product-page] store meta fetch failed:", metaResult.reason);

    if (!SLUG_RE.test(slug) || !config) {
      res.statusCode = 404;
      res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
      res.setHeader("X-Robots-Tag", "noindex, follow");
      const tags = buildNotFoundTags(meta.storeName);
      res.end(shell ? injectTags(shell, tags) : fallbackShellHtml(tags));
      return;
    }

    const headers = { apikey: config.anonKey, Authorization: `Bearer ${config.anonKey}` };
    const fields =
      "name,slug,sku,price,stock,image_url,gallery,short_description,description,specs,brand_id";
    const productRes = await fetch(
      `${config.url}/rest/v1/products?select=${fields}&slug=eq.${encodeURIComponent(slug)}&status=eq.active&limit=1`,
      { headers, signal: AbortSignal.timeout(8000) },
    );

    if (productRes.ok) {
      const rows = (await productRes.json()) as Record<string, unknown>[];
      const row = rows[0];
      if (row) {
        const brandId = String(row.brand_id || "");
        const brandName = meta.brands.get(brandId) || "";
        res.statusCode = 200;
        res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=86400");
        const tags = buildTagsForProduct(row, brandName, meta.storeName, canonicalOrigin);
        res.end(shell ? injectTags(shell, tags) : fallbackShellHtml(tags));
        return;
      }
    }

    res.statusCode = 404;
    res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
    res.setHeader("X-Robots-Tag", "noindex, follow");
    const tags = buildNotFoundTags(meta.storeName);
    res.end(shell ? injectTags(shell, tags) : fallbackShellHtml(tags));
  } catch {
    res.statusCode = 200;
    res.setHeader("Cache-Control", "no-store");
    res.end(
      fallbackShellHtml(
        `<title>NEFPIXEL</title>\n    <meta name="description" content="${escapeHtml(DEFAULT_META_DESCRIPTION)}" />`,
      ),
    );
  }
}
