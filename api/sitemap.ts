// Self-contained serverless function (no relative imports so Vercel's single-file transpiler runs it cleanly).
const DEFAULT_SITE_ORIGIN = "https://nefpixel.vercel.app";
const SLUG_RE = /^[a-zA-Z0-9_-]{1,120}$/;

interface SitemapEntry {
  path: string;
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

export async function GET(_request: Request): Promise<Response> {
  const origin = (process.env.PUBLIC_SITE_URL || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");
  const xmlHeaders = {
    "Content-Type": "application/xml; charset=utf-8",
    "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
  };

  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";

  const entries: SitemapEntry[] = [
    { path: "/", changefreq: "daily", priority: "1.0" },
    { path: "/guides", changefreq: "weekly", priority: "0.6" },
    { path: "/contact", changefreq: "monthly", priority: "0.5" },
    { path: "/track", changefreq: "monthly", priority: "0.3" },
  ];

  try {
    if (url && anonKey) {
      const headers = { apikey: anonKey, Authorization: `Bearer ${anonKey}` };

      const fetchProductPages = async () => {
        const products: { slug: string; updated_at: string }[] = [];
        // Supabase max-rows is 1,000 by default; paginate so every product is listed.
        for (let offset = 0; offset < 20_000; offset += 1000) {
          const res = await fetch(
            `${url}/rest/v1/products?select=slug,updated_at&status=eq.active&order=slug.asc&limit=1000&offset=${offset}`,
            { headers, signal: AbortSignal.timeout(12000) },
          ).catch(() => null);
          if (!res || !res.ok) break;
          const page = (await res.json()) as { slug: string; updated_at: string }[];
          products.push(...page);
          if (page.length < 1000) break;
        }
        return products;
      };

      const [products, legalRes, guidesRes] = await Promise.all([
        fetchProductPages(),
        fetch(
          `${url}/rest/v1/legal_pages?select=slug,updated_at&is_active=eq.true&order=sort_order.asc&limit=100`,
          { headers, signal: AbortSignal.timeout(8000) },
        ).catch(() => null),
        fetch(
          `${url}/rest/v1/buying_guides?select=slug,updated_at&is_active=eq.true&order=sort_order.asc&limit=200`,
          { headers, signal: AbortSignal.timeout(8000) },
        ).catch(() => null),
      ]);

      for (const p of products) {
        if (!SLUG_RE.test(p.slug)) continue;
        entries.push({
          path: `/product/${encodeURIComponent(p.slug)}`,
          lastmod: lastModDate(p.updated_at),
          changefreq: "daily",
          priority: "0.8",
        });
      }

      if (guidesRes && guidesRes.ok) {
        const guides = (await guidesRes.json()) as { slug: string; updated_at: string }[];
        for (const g of guides) {
          if (!SLUG_RE.test(g.slug)) continue;
          entries.push({
            path: `/guides/${encodeURIComponent(g.slug)}`,
            lastmod: lastModDate(g.updated_at),
            changefreq: "weekly",
            priority: "0.6",
          });
        }
      }

      if (legalRes && legalRes.ok) {
        const pages = (await legalRes.json()) as { slug: string; updated_at: string }[];
        for (const page of pages) {
          if (!SLUG_RE.test(page.slug)) continue;
          entries.push({
            path: `/legal/${encodeURIComponent(page.slug)}`,
            lastmod: lastModDate(page.updated_at),
            changefreq: "yearly",
            priority: "0.4",
          });
        }
      }
    }
  } catch (error) {
    console.error("[sitemap] failed to fetch dynamic URLs:", error);
  }

  const body = entries
    .map((entry) => {
      const loc = escapeXml(`${origin}${entry.path}`);
      const lastmod = entry.lastmod ? `\n    <lastmod>${entry.lastmod}</lastmod>` : "";
      return `  <url>\n    <loc>${loc}</loc>${lastmod}\n    <changefreq>${entry.changefreq}</changefreq>\n    <priority>${entry.priority}</priority>\n  </url>`;
    })
    .join("\n");

  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`,
    { status: 200, headers: xmlHeaders },
  );
}
