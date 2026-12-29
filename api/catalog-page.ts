// Self-contained serverless function (no relative imports).
// Serves SEO landing HTML + JSON-LD + hreflang for /c/:slug (category), /brand/:slug and /fr|/ar home pages.
type Lang = "en" | "fr" | "ar";
type Localized = Record<Lang, string>;

const DEFAULT_SITE_ORIGIN = "https://nefpixel.vercel.app";
const SLUG_RE = /^[a-zA-Z0-9_-]{1,120}$/;
const HTML_HEADERS = { "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff" };

let shellCache: { html: string; at: number } | null = null;

function escapeHtml(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function jsonForScript(v: unknown): string {
  return JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

function parseLang(raw: string | null): Lang {
  return raw === "fr" || raw === "ar" ? raw : "en";
}

function langPrefix(lang: Lang): string {
  return lang === "fr" ? "/fr" : lang === "ar" ? "/ar" : "";
}

function localizedPath(base: string, lang: Lang): string {
  const clean = base === "/" ? "" : base;
  return `${langPrefix(lang)}${clean}` || "/";
}

function pickLoc(v: Partial<Localized> | undefined, lang: Lang): string {
  if (!v) return "";
  return v[lang] || v.en || v.fr || v.ar || "";
}

function truncateMeta(text: string, max = 158): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trim()}…`;
}

function getSupabaseConfig(): { url: string; anonKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
  return url && anonKey ? { url, anonKey } : null;
}

async function fetchShellHtml(request: Request): Promise<string> {
  if (shellCache && Date.now() - shellCache.at < 5 * 60 * 1000) return shellCache.html;
  const proto = request.headers.get("x-forwarded-proto") || "https";
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  // Fetch "/" (SPA fallback) — never the current SSR route (avoids recursion).
  const shellOrigin = host ? `${proto}://${host}` : DEFAULT_SITE_ORIGIN;
  const r = await fetch(`${shellOrigin}/`, { headers: { accept: "text/html" }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error("shell failed");
  const html = await r.text();
  shellCache = { html, at: Date.now() };
  return html;
}

function composeHtml(shell: string, lang: Lang, headTags: string, bodyMarkup: string): string {
  let html = shell
    .replace(/<title>[\s\S]*?<\/title>/i, "")
    .replace(/\s*<meta\s+name="description"[^>]*>/gi, "")
    .replace(/\s*<link\s+rel="canonical"[^>]*>/gi, "")
    .replace(/\s*<link\s+rel="alternate"[^>]*>/gi, "")
    .replace(/\s*<meta\s+property="og:[^"]*"[^>]*>/gi, "")
    .replace(/\s*<meta\s+name="robots"[^>]*>/gi, "");
  const dir = lang === "ar" ? "rtl" : "ltr";
  html = html.replace(/<html\b[^>]*>/i, `<html lang="${lang}" dir="${dir}">`);
  html = html.replace(/<\/head>/i, `    ${headTags}\n  </head>`);
  if (bodyMarkup && html.includes('<div id="root">')) {
    html = html.replace('<div id="root">', `<div id="root">${bodyMarkup}`);
  }
  return html;
}

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url, "http://localhost").searchParams;
    const type = params.get("type") || "home";
    const slug = params.get("slug") || "";
    const lang = parseLang(params.get("lang"));
    const origin = (process.env.PUBLIC_SITE_URL || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");
    const cfg = getSupabaseConfig();

    let shell = "";
    try {
      shell = await fetchShellHtml(request);
    } catch {
      shell = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0" /></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>`;
    }

    const storeName = "NEFPIXEL";

    if (type === "home") {
      const title = lang === "fr" ? `${storeName} — Matériel PC & configurations gaming en Algérie` : lang === "ar" ? `${storeName} — قطع الكمبيوتر والتجميعات في الجزائر` : `${storeName} — PC Hardware & Custom Builds in Algeria`;
      const desc = lang === "fr"
        ? "Processeurs, cartes graphiques, RAM, SSD, écrans et PC sur mesure en Algérie. Prix en DZD, garantie et livraison sur les 69 wilayas."
        : lang === "ar"
          ? "معالجات، كروت شاشة، رام، تخزين SSD، شاشات وحواسيب مخصصة في الجزائر. أسعار بالدينار وضمان وتوصيل إلى 69 ولاية."
          : "Processors, graphics cards, RAM, SSDs, monitors and custom PCs in Algeria. DZD prices, warranty and delivery across 69 wilayas.";
      const canonical = `${origin}${localizedPath("/", lang)}`;
      const alts = (["en", "fr", "ar"] as Lang[]).map((l) => `<link rel="alternate" hreflang="${l}" href="${escapeHtml(`${origin}${localizedPath("/", l)}`)}" />`).join("\n");
      const tags = [
        `<title>${escapeHtml(title)}</title>`,
        `<meta name="description" content="${escapeHtml(desc)}" />`,
        `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
        alts,
        `<link rel="alternate" hreflang="x-default" href="${escapeHtml(`${origin}/`)}" />`,
        `<meta property="og:title" content="${escapeHtml(title)}" />`,
        `<meta property="og:description" content="${escapeHtml(desc)}" />`,
        `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
        `<meta property="og:type" content="website" />`,
      ].join("\n");
      return new Response(composeHtml(shell, lang, tags, ""), { status: 200, headers: { ...HTML_HEADERS, "Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400" } });
    }

    if (!SLUG_RE.test(slug) || !cfg || (type !== "category" && type !== "brand")) {
      const tags = `<title>${escapeHtml(`${storeName}`)}</title><meta name="robots" content="noindex, follow" />`;
      return new Response(composeHtml(shell, lang, tags, ""), { status: 404, headers: { ...HTML_HEADERS, "X-Robots-Tag": "noindex, follow" } });
    }

    const headers = { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}` };
    let titleText = "";
    let description = "";
    let imageUrl = "";
    let items: { name: string; slug: string; price: number; stock: number; image_url: string | null }[] = [];
    let countTotal = 0;

    if (type === "category") {
      const cr = await fetch(
        `${cfg.url}/rest/v1/categories?slug=eq.${encodeURIComponent(slug)}&is_active=eq.true&select=id,slug,name,image_url&limit=1`,
        { headers, signal: AbortSignal.timeout(8000) },
      );
      const cats = cr.ok ? ((await cr.json()) as { id: string; slug: string; name: Partial<Localized>; image_url: string | null }[]) : [];
      const cat = cats[0];
      if (!cat) {
        const tags = `<title>${escapeHtml(`Category not found — ${storeName}`)}</title><meta name="robots" content="noindex, follow" />`;
        return new Response(composeHtml(shell, lang, tags, ""), { status: 404, headers: { ...HTML_HEADERS, "X-Robots-Tag": "noindex, follow", "Cache-Control": "public, s-maxage=120" } });
      }
      titleText = pickLoc(cat.name, lang) || slug;
      imageUrl = cat.image_url ? (cat.image_url.startsWith("http") ? cat.image_url : `${origin}${cat.image_url}`) : "";
      description = lang === "fr"
        ? `Découvrez notre sélection ${titleText} chez ${storeName} en Algérie : prix en DZD, garantie officielle et livraison sur 69 wilayas.`
        : lang === "ar"
          ? `تسوق ${titleText} لدى ${storeName} في الجزائر: أسعار بالدينار الجزائري وضمان رسمي وتوصيل إلى 69 ولاية.`
          : `Shop ${titleText} at ${storeName} in Algeria: DZD prices, official warranty and delivery across all 69 wilayas.`;
      const pr = await fetch(
        `${cfg.url}/rest/v1/products?select=name,slug,price,stock,image_url&status=eq.active&category_id=eq.${encodeURIComponent(cat.id)}&order=sort_order.asc&limit=48`,
        { headers, signal: AbortSignal.timeout(8000) },
      );
      items = pr.ok ? ((await pr.json()) as typeof items) : [];
      const countRes = await fetch(
        `${cfg.url}/rest/v1/products?select=id&status=eq.active&category_id=eq.${encodeURIComponent(cat.id)}&limit=1`,
        { headers: { ...headers, Prefer: "count=exact", Range: "0-0" }, signal: AbortSignal.timeout(6000) },
      );
      const crange = countRes.headers.get("content-range");
      countTotal = crange && crange.includes("/") ? Number(crange.split("/")[1]) || items.length : items.length;
    } else {
      const br = await fetch(
        `${cfg.url}/rest/v1/brands?slug=eq.${encodeURIComponent(slug)}&is_active=eq.true&select=id,slug,name,logo_url&limit=1`,
        { headers, signal: AbortSignal.timeout(8000) },
      );
      const brands = br.ok ? ((await br.json()) as { id: string; slug: string; name: string; logo_url: string | null }[]) : [];
      const b = brands[0];
      if (!b) {
        const tags = `<title>${escapeHtml(`Brand not found — ${storeName}`)}</title><meta name="robots" content="noindex, follow" />`;
        return new Response(composeHtml(shell, lang, tags, ""), { status: 404, headers: { ...HTML_HEADERS, "X-Robots-Tag": "noindex, follow", "Cache-Control": "public, s-maxage=120" } });
      }
      titleText = b.name;
      imageUrl = b.logo_url ? (b.logo_url.startsWith("http") ? b.logo_url : `${origin}${b.logo_url}`) : "";
      description = lang === "fr"
        ? `Tous les produits ${b.name} disponibles chez ${storeName} en Algérie : prix en DZD, garantie et livraison sur 69 wilayas.`
        : lang === "ar"
          ? `جميع منتجات ${b.name} المتوفرة لدى ${storeName} في الجزائر: أسعار بالدينار وضمان وتوصيل إلى 69 ولاية.`
          : `All ${b.name} products available at ${storeName} in Algeria: DZD prices, warranty and delivery to all 69 wilayas.`;
      const pr = await fetch(
        `${cfg.url}/rest/v1/products?select=name,slug,price,stock,image_url&status=eq.active&brand_id=eq.${encodeURIComponent(b.id)}&order=sort_order.asc&limit=48`,
        { headers, signal: AbortSignal.timeout(8000) },
      );
      items = pr.ok ? ((await pr.json()) as typeof items) : [];
      countTotal = items.length;
    }

    const basePath = type === "category" ? `/c/${encodeURIComponent(slug)}` : `/brand/${encodeURIComponent(slug)}`;
    const canonical = `${origin}${localizedPath(basePath, lang)}`;
    const title = `${titleText} — ${storeName}`;
    const desc = truncateMeta(`${description} (${countTotal} products)`, 158);

    const itemList = items.slice(0, 24).map((p, i) => ({
      "@type": "ListItem",
      position: i + 1,
      url: `${origin}${localizedPath(`/product/${encodeURIComponent(p.slug)}`, lang)}`,
      item: {
        "@type": "Product",
        name: p.name,
        url: `${origin}${localizedPath(`/product/${encodeURIComponent(p.slug)}`, lang)}`,
        ...(p.image_url ? { image: p.image_url.startsWith("http") ? p.image_url : `${origin}${p.image_url}` } : {}),
        offers: {
          "@type": "Offer",
          priceCurrency: "DZD",
          price: String(Math.round(Number(p.price) || 0)),
          availability: Number(p.stock) > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
        },
      },
    }));

    const jsonLd = {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "CollectionPage",
          name: titleText,
          description: desc,
          url: canonical,
          inLanguage: lang,
          mainEntity: { "@type": "ItemList", numberOfItems: countTotal, itemListElement: itemList },
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: storeName, item: `${origin}${localizedPath("/", lang)}` },
            { "@type": "ListItem", position: 2, name: titleText, item: canonical },
          ],
        },
      ],
    };

    const alts = (["en", "fr", "ar"] as Lang[]).map((l) => `<link rel="alternate" hreflang="${l}" href="${escapeHtml(`${origin}${localizedPath(basePath, l)}`)}" />`).join("\n");
    const headTags = [
      `<title>${escapeHtml(title)}</title>`,
      `<meta name="description" content="${escapeHtml(desc)}" />`,
      `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
      alts,
      `<link rel="alternate" hreflang="x-default" href="${escapeHtml(`${origin}${localizedPath(basePath, "en")}`)}" />`,
      `<meta property="og:title" content="${escapeHtml(title)}" />`,
      `<meta property="og:description" content="${escapeHtml(desc)}" />`,
      `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
      `<meta property="og:type" content="website" />`,
      ...(imageUrl ? [`<meta property="og:image" content="${escapeHtml(imageUrl)}" />`] : []),
      `<script type="application/ld+json">${jsonForScript(jsonLd)}</script>`,
    ].join("\n");

    const cards = items.map((p) => {
      const href = `${origin}${localizedPath(`/product/${encodeURIComponent(p.slug)}`, lang)}`;
      const img = p.image_url ? (p.image_url.startsWith("http") ? p.image_url : `${origin}${p.image_url}`) : "";
      return `<li style="list-style:none;border:1px solid #e5e5e8;border-radius:10px;padding:12px;width:210px">
          ${img ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(p.name)}" loading="lazy" style="width:100%;height:140px;object-fit:contain" />` : ""}
          <p style="font-size:14px;font-weight:600;margin:8px 0 4px"><a href="${escapeHtml(href)}" style="color:#101014;text-decoration:none">${escapeHtml(p.name)}</a></p>
          <strong>${Math.round(Number(p.price) || 0).toLocaleString("en-US")} DZD</strong>
        </li>`;
    }).join("\n");

    const ssrBody = `<main class="shell" dir="${lang === "ar" ? "rtl" : "ltr"}" style="max-width:1100px;margin:0 auto;padding:24px">
      <p><a href="${escapeHtml(`${origin}${localizedPath("/", lang)}`)}">${escapeHtml(storeName)}</a></p>
      <h1>${escapeHtml(titleText)}</h1>
      <p>${escapeHtml(description)}</p>
      <ul style="display:flex;flex-wrap:wrap;gap:16px;padding:0">${cards}</ul>
    </main>`;

    return new Response(composeHtml(shell, lang, headTags, ssrBody), {
      status: 200,
      headers: { ...HTML_HEADERS, "Cache-Control": "public, s-maxage=600, stale-while-revalidate=86400" },
    });
  } catch (error) {
    console.error("[catalog-page] handler error:", error);
    return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>NEFPIXEL</title></head><body><p><a href="/">NEFPIXEL</a></p></body></html>`, { status: 200, headers: HTML_HEADERS });
  }
}
