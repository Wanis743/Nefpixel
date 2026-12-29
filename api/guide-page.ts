// Self-contained serverless handler — zero relative imports (Vercel transpiles api/*.ts per file).
export const runtime = "nodejs";

const DEFAULT_ORIGIN = "https://nefpixel.vercel.app";
const DEFAULT_STORE_NAME = "NEFPIXEL";
const SLUG_RE = /^[a-z0-9-]{1,120}$/;

type LocalizedText = { en?: string; fr?: string; ar?: string } | string;

interface GuideRow {
  id: string;
  slug: string;
  title: LocalizedText;
  body: LocalizedText;
  updated_at: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

type Lang = "en" | "fr" | "ar";
function textOf(value: LocalizedText | undefined, lang?: Lang): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (lang === "ar") return (value.ar || value.en || value.fr || "").trim();
  if (lang === "fr") return (value.fr || value.en || value.ar || "").trim();
  return (value.en || value.fr || value.ar || "").trim();
}

function requestOrigin(request: Request): string {
  const h = request.headers;
  const host = h.get("x-forwarded-host") || h.get("host") || new URL(DEFAULT_ORIGIN).host;
  const proto = h.get("x-forwarded-proto") || (host.includes("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

function publicOrigin(request: Request): string {
  const envOrigin = (process.env.PUBLIC_SITE_URL || "").trim();
  if (envOrigin) return envOrigin.replace(/\/+$/, "");
  const host = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "").toLowerCase();
  if (host === "nefpixel.vercel.app" || host.endsWith(".vercel.app")) return `https://${host}`;
  return DEFAULT_ORIGIN;
}

function supabaseConfig(): { url: string; key: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
  return url && key ? { url, key } : null;
}

let shellCache: { html: string; at: number } | null = null;
async function fetchShellHtml(request: Request): Promise<string> {
  if (shellCache && Date.now() - shellCache.at < 5 * 60 * 1000) return shellCache.html;
  const origin = requestOrigin(request);
  const r = await fetch(`${origin}/`, {
    headers: { "User-Agent": "nefpixel-seo-render/1.0", Accept: "text/html" },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error("shell fetch failed");
  const html = await r.text();
  if (!html.includes("<head>")) throw new Error("unexpected shell");
  shellCache = { html, at: Date.now() };
  return html;
}

function injectHead(
  shell: string,
  opts: {
    title: string;
    description: string;
    canonical: string;
    ogImage: string;
    noindex?: boolean;
    status?: number;
    jsonLd?: Record<string, unknown>;
    lang?: Lang;
    hreflangBasePath?: string;
    origin?: string;
    bodyHtml?: string;
  },
): string {
  const t = escapeHtml(opts.title);
  const d = escapeHtml(opts.description);
  const c = escapeHtml(opts.canonical);
  const img = escapeHtml(opts.ogImage);
  const robots = opts.noindex ? '<meta name="robots" content="noindex, nofollow">' : "";
  const jsonScript = opts.jsonLd
    ? `<script type="application/ld+json" id="guide-jsonld">${JSON.stringify(opts.jsonLd).replace(/</g, "\\u003c")}</script>`
    : "";

  let html = shell
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${t}</title>`)
    .replace(/<meta\s+name="description"[^>]*>/i, `<meta name="description" content="${d}">`)
    .replace(/<meta\s+property="og:title"[^>]*>/i, `<meta property="og:title" content="${t}">`)
    .replace(/<meta\s+property="og:description"[^>]*>/i, `<meta property="og:description" content="${d}">`)
    .replace(/<meta\s+property="og:image"[^>]*>/i, `<meta property="og:image" content="${img}">`)
    .replace(/<meta\s+property="og:type"[^>]*>/i, `<meta property="og:type" content="article">`);

  const extra = `${robots}<link rel="canonical" href="${c}"><meta property="og:url" content="${c}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${t}"><meta name="twitter:description" content="${d}"><meta name="twitter:image" content="${img}">${jsonScript}`;
  const lang: Lang = opts.lang || "en";
  const dir = lang === "ar" ? "rtl" : "ltr";
  html = html.replace(/<html\b[^>]*>/i, `<html lang="${lang}" dir="${dir}">`);
  html = html.replace(/<link\s+rel="canonical"[^>]*>/gi, "").replace(/<link\s+rel="alternate"[^>]*>/gi, "");
  if (opts.hreflangBasePath && opts.origin) {
    const lp = (l: Lang) => `${l === "fr" ? "/fr" : l === "ar" ? "/ar" : ""}${opts.hreflangBasePath}`;
    const alts = (["en", "fr", "ar"] as Lang[]).map((l) => `<link rel="alternate" hreflang="${l}" href="${escapeHtml(opts.origin + lp(l))}">`).join("");
    html = html.replace("</head>", `${alts}<link rel="alternate" hreflang="x-default" href="${escapeHtml(opts.origin + opts.hreflangBasePath)}"></head>`);
  }
  html = html.includes("</head>") ? html.replace("</head>", `${extra}</head>`) : `${extra}${html}`;
  if (opts.bodyHtml && html.includes('<div id="root">')) {
    html = html.replace('<div id="root">', `<div id="root">${opts.bodyHtml}`);
  }
  return html;
}

export async function GET(request: Request): Promise<Response> {
  const originPublic = publicOrigin(request);
  let slug = "";
  let lang: Lang = "en";
  try {
    const sp = new URL(request.url, "http://localhost").searchParams;
    slug = (sp.get("slug") || "").trim().toLowerCase();
    const rawLang = sp.get("lang");
    lang = rawLang === "fr" || rawLang === "ar" ? rawLang : "en";
  } catch {
    slug = "";
  }

  const cfg = supabaseConfig();
  let guide: GuideRow | null = null;
  if (slug && SLUG_RE.test(slug) && cfg) {
    try {
      const r = await fetch(
        `${cfg.url}/rest/v1/buying_guides?slug=eq.${encodeURIComponent(slug)}&is_active=eq.true&select=id,slug,title,body,updated_at&limit=1`,
        { headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}` }, signal: AbortSignal.timeout(8000) },
      );
      if (r.ok) {
        const rows = (await r.json()) as GuideRow[];
        guide = rows[0] || null;
      }
    } catch {
      guide = null;
    }
  }

  const commonHeaders = {
    "Content-Type": "text/html; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  };

  if (!guide && cfg) {
    // Only return hard 404 when Supabase was reachable enough to confirm absence; fall back to SPA shell otherwise.
    const canonical = `${originPublic}/guides/${encodeURIComponent(slug)}`;
    try {
      const shell = await fetchShellHtml(request);
      const html = injectHead(shell, {
        title: `Guide introuvable — ${DEFAULT_STORE_NAME}`,
        description: "Ce guide d’achat n’existe pas ou n’est plus disponible.",
        canonical,
        ogImage: `${originPublic}/banner.webp`,
        noindex: true,
      });
      return new Response(html, { status: 404, headers: { ...commonHeaders, "Cache-Control": "public, s-maxage=60" } });
    } catch {
      return new Response(`<!doctype html><html><head><meta name="robots" content="noindex"><title>Guide introuvable</title></head><body><h1>Guide introuvable</h1><p><a href="/guides">Voir les guides</a></p></body></html>`, { status: 404, headers: { ...commonHeaders, "Cache-Control": "no-store" } });
    }
  }

  if (!guide) {
    return new Response(
      `<!doctype html><html><head><meta charset="utf-8"><title>${DEFAULT_STORE_NAME}</title></head><body><div id="root"></div></body></html>`,
      { status: 503, headers: { ...commonHeaders, "Retry-After": "15" } },
    );
  }

  const titleText = textOf(guide.title, lang) || `Guide — ${DEFAULT_STORE_NAME}`;
  const bodyText = textOf(guide.body, lang).replace(/\s+/g, " ").trim();
  const description = bodyText.slice(0, 158) || "Guide d’achat matériel PC par NEFPIXEL Algérie.";
  const basePath = `/guides/${encodeURIComponent(guide.slug)}`;
  const canonical = `${originPublic}${lang === "fr" ? "/fr" : lang === "ar" ? "/ar" : ""}${basePath}`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: titleText.slice(0, 110),
    description,
    inLanguage: lang,
    dateModified: guide.updated_at,
    datePublished: guide.updated_at,
    mainEntityOfPage: canonical,
    author: { "@type": "Organization", name: DEFAULT_STORE_NAME, url: originPublic },
    publisher: { "@type": "Organization", name: DEFAULT_STORE_NAME, url: originPublic },
  };

  let html: string;
  try {
    const shell = await fetchShellHtml(request);
    html = injectHead(shell, {
      title: `${titleText.slice(0, 90)} — ${DEFAULT_STORE_NAME}`,
      description,
      canonical,
      ogImage: `${originPublic}/banner.webp`,
      jsonLd,
      lang,
      hreflangBasePath: basePath,
      origin: originPublic,
      bodyHtml: `<main class="shell product-page" style="max-width:820px;margin:0 auto;padding:24px"><p><a href="${escapeHtml(originPublic + (lang === "fr" ? "/fr/guides" : lang === "ar" ? "/ar/guides" : "/guides"))}">${DEFAULT_STORE_NAME} — Guides</a></p><h1>${escapeHtml(titleText)}</h1><div style="white-space:pre-line;line-height:1.7">${escapeHtml(bodyText.slice(0, 8000))}</div></main>`,
    });
  } catch {
    html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(titleText)}</title><meta name="description" content="${escapeHtml(description)}"><link rel="canonical" href="${escapeHtml(canonical)}"><meta property="og:title" content="${escapeHtml(titleText)}"><meta property="og:description" content="${escapeHtml(description)}"><meta property="og:type" content="article"><script type="application/ld+json" id="guide-jsonld">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script></head><body><h1>${escapeHtml(titleText)}</h1><p>${escapeHtml(bodyText)}</p><script type="module" src="/src/main.tsx"></script></body></html>`;
  }

  return new Response(html, {
    status: 200,
    headers: {
      ...commonHeaders,
      "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
    },
  });
}
