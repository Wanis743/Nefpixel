// Self-contained serverless function (no relative imports).
// Multilingual XML sitemap with hreflang alternates (EN unprefixed, FR /fr, AR /ar) for static pages,
// legal pages, buying guides, category landing pages, brand landing pages and all active products.
const DEFAULT_SITE_ORIGIN = "https://nefpixel.vercel.app";

type Lang = "en" | "fr" | "ar";

interface PageEntry {
  basePath: string;
  lastmod?: string;
  changefreq: string;
  priority: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function lastModDate(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : undefined;
}

function langPath(basePath: string, lang: Lang): string {
  const clean = basePath === "/" ? "" : basePath;
  const prefix = lang === "fr" ? "/fr" : lang === "ar" ? "/ar" : "";
  return `${prefix}${clean}` || "/";
}

export async function GET(_request: Request): Promise<Response> {
  const origin = (process.env.PUBLIC_SITE_URL || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");
  const xmlHeaders = {
    "Content-Type": "application/xml; charset=utf-8",
    "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
  };

  const entries: PageEntry[] = [
    { basePath: "/", changefreq: "daily", priority: "1.0" },
    { basePath: "/guides", changefreq: "weekly", priority: "0.7" },
    { basePath: "/contact", changefreq: "monthly", priority: "0.5" },
    { basePath: "/track", changefreq: "monthly", priority: "0.3" },
    { basePath: "/reprise", changefreq: "monthly", priority: "0.5" },
    { basePath: "/financement", changefreq: "monthly", priority: "0.5" },
    { basePath: "/gallery", changefreq: "weekly", priority: "0.5" },
  ];

  try {
    const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
    const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";

    if (url && anonKey) {
      const headers = { apikey: anonKey, Authorization: `Bearer ${anonKey}` };

      const fetchAll = async (table: string, query: string, maxPages = 20) => {
        const rows: Record<string, unknown>[] = [];
        for (let page = 0; page < maxPages; page++) {
          const res = await fetch(`${url}/rest/v1/${table}?${query}&limit=1000&offset=${page * 1000}`, {
            headers,
            signal: AbortSignal.timeout(12000),
          }).catch(() => null);
          if (!res || !res.ok) break;
          const batch = (await res.json()) as Record<string, unknown>[];
          rows.push(...batch);
          if (batch.length < 1000) break;
        }
        return rows;
      };

      const [products, legal, guides, categories, brands] = await Promise.all([
        fetchAll("products", "select=slug,updated_at&status=eq.active&order=slug.asc", 20),
        fetchAll("legal_pages", "select=slug,updated_at&is_active=eq.true&order=sort_order.asc", 1),
        fetchAll("buying_guides", "select=slug,updated_at&is_active=eq.true&order=sort_order.asc", 1),
        fetchAll("categories", "select=slug,updated_at&is_active=eq.true&order=sort_order.asc", 1),
        fetchAll("brands", "select=slug,updated_at&is_active=eq.true&order=sort_order.asc", 2),
      ]);

      for (const l of legal) {
        const slug = String(l.slug || "");
        if (/^[a-zA-Z0-9_-]{1,120}$/.test(slug)) {
          entries.push({ basePath: `/legal/${encodeURIComponent(slug)}`, lastmod: lastModDate(l.updated_at), changefreq: "monthly", priority: "0.4" });
        }
      }
      for (const g of guides) {
        const slug = String(g.slug || "");
        if (/^[a-zA-Z0-9_-]{1,120}$/.test(slug)) {
          entries.push({ basePath: `/guides/${encodeURIComponent(slug)}`, lastmod: lastModDate(g.updated_at), changefreq: "monthly", priority: "0.6" });
        }
      }
      for (const c of categories) {
        const slug = String(c.slug || "");
        if (/^[a-zA-Z0-9_-]{1,120}$/.test(slug)) {
          entries.push({ basePath: `/c/${encodeURIComponent(slug)}`, lastmod: lastModDate(c.updated_at), changefreq: "daily", priority: "0.8" });
        }
      }
      for (const b of brands) {
        const slug = String(b.slug || "");
        if (/^[a-zA-Z0-9_-]{1,120}$/.test(slug)) {
          entries.push({ basePath: `/brand/${encodeURIComponent(slug)}`, lastmod: lastModDate(b.updated_at), changefreq: "weekly", priority: "0.7" });
        }
      }
      for (const p of products) {
        const slug = String(p.slug || "");
        if (/^[a-zA-Z0-9_-]{1,120}$/.test(slug)) {
          entries.push({ basePath: `/product/${encodeURIComponent(slug)}`, lastmod: lastModDate(p.updated_at), changefreq: "weekly", priority: "0.8" });
        }
      }
    }
  } catch {
    /* fallback to static entries */
  }

  const capped = entries.slice(0, 15_000);
  const body = capped
    .map((e) => {
      const altLinks = (["en", "fr", "ar"] as Lang[])
        .map((l) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${escapeXml(`${origin}${langPath(e.basePath, l)}`)}" />`)
        .join("\n");
      const defaultAlt = `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(`${origin}${langPath(e.basePath, "en")}`)}" />`;
      return (["en", "fr", "ar"] as Lang[])
        .map((l) =>
          [
            "  <url>",
            `    <loc>${escapeXml(`${origin}${langPath(e.basePath, l)}`)}</loc>`,
            altLinks,
            defaultAlt,
            ...(e.lastmod ? [`    <lastmod>${escapeXml(e.lastmod)}</lastmod>`] : []),
            `    <changefreq>${e.changefreq}</changefreq>`,
            `    <priority>${e.priority}</priority>`,
            "  </url>",
          ].join("\n"),
        )
        .join("\n");
    })
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${body}\n</urlset>\n`;
  return new Response(xml, { status: 200, headers: xmlHeaders });
}
