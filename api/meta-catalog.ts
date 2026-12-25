// Self-contained Meta (Facebook / Instagram) product catalog CSV endpoint (no relative imports).
const DEFAULT_SITE_ORIGIN = "https://nefpixel.vercel.app";

function csvCell(value: unknown): string {
  const clean = String(value ?? "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  return `"${clean.replace(/"/g, '""')}"`;
}

export async function GET(_request: Request): Promise<Response> {
  const origin = (process.env.PUBLIC_SITE_URL || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");
  const headersOut = {
    "Content-Type": "text/csv; charset=utf-8",
    "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
  };

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";

  const headerRow = [
    "id",
    "title",
    "description",
    "availability",
    "condition",
    "price",
    "link",
    "image_link",
    "brand",
    "mpn",
  ]
    .map(csvCell)
    .join(",");

  const lines: string[] = [headerRow];

  try {
    if (supabaseUrl && anonKey) {
      const headers = { apikey: anonKey, Authorization: `Bearer ${anonKey}` };
      const brandsRes = await fetch(`${supabaseUrl}/rest/v1/brands?select=id,name&limit=1000`, {
        headers,
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      const brandMap = new Map<string, string>();
      if (brandsRes && brandsRes.ok) {
        const brands = (await brandsRes.json()) as { id: string; name: string }[];
        for (const b of brands) brandMap.set(b.id, b.name);
      }

      for (let offset = 0; offset < 20_000; offset += 1000) {
        const res = await fetch(
          `${supabaseUrl}/rest/v1/products?select=id,sku,name,slug,price,stock,image_url,short_description,brand_id&status=eq.active&order=sort_order.asc&limit=1000&offset=${offset}`,
          { headers, signal: AbortSignal.timeout(12000) },
        ).catch(() => null);
        if (!res || !res.ok) break;
        const page = (await res.json()) as Record<string, unknown>[];
        for (const p of page) {
          const brandName = brandMap.get(String(p.brand_id || "")) || "";
          const rawName = String(p.name || "");
          const title = brandName && !rawName.toLowerCase().includes(brandName.toLowerCase()) ? `${brandName} ${rawName}` : rawName;
          const short = (p.short_description || {}) as Record<string, string>;
          const desc = short.en || short.fr || rawName;
          const stock = Number(p.stock) || 0;
          const rawImg = String(p.image_url || "").trim();
          const img = rawImg.startsWith("https://") ? rawImg : rawImg.startsWith("/") ? `${origin}${rawImg}` : `${origin}/banner.webp`;
          const slug = String(p.slug || "");
          lines.push(
            [
              String(p.id || ""),
              title,
              desc,
              stock > 0 ? "in stock" : "out of stock",
              "new",
              `${(Number(p.price) || 0).toFixed(2)} DZD`,
              `${origin}/product/${encodeURIComponent(slug)}`,
              img,
              brandName,
              String(p.sku || ""),
            ]
              .map(csvCell)
              .join(","),
          );
        }
        if (page.length < 1000) break;
      }
    }
  } catch (error) {
    console.error("[meta-catalog] failed to build catalog:", error);
  }

  return new Response(`﻿${lines.join("\r\n")}\r\n`, { status: 200, headers: headersOut });
}
