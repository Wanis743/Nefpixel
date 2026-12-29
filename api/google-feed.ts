// Self-contained serverless function (no relative imports).
// Serves a Google Merchant Center RSS 2.0 product feed at /google-merchant.xml (and /google-feed.xml).
// Expands variants with item_group_id, includes GTIN/MPN, sale_price and correct availability.

const DEFAULT_SITE_ORIGIN = "https://nefpixel.vercel.app";

function escapeXml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function plainText(value: unknown, max: number): string {
  const text = String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trim()}…`;
}

function absUrl(raw: unknown, origin: string): string {
  const s = String(raw || "").trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith("/")) return `${origin}${s}`;
  return `${origin}/banner.webp`;
}

function priceStr(n: number): string {
  return `${(Math.round(n * 100) / 100).toFixed(2).replace(/\.00$/, "")} DZD`;
}

function googleCategory(categorySlug: string): string {
  const map: Record<string, string> = {
    "cartes-graphiques": "Electronics > Computers & Tablets > Computer Components > Computer Graphics Cards",
    processeurs: "Electronics > Computers & Tablets > Computer Components > Computer Processors",
    "cartes-meres": "Electronics > Computers & Tablets > Computer Components > Motherboards",
    "memoire-ram": "Electronics > Computers & Tablets > Computer Components > Computer Memory",
    "stockage-ssd": "Electronics > Computers & Tablets > Data Storage > Hard Drives & Solid State Drives",
    alimentations: "Electronics > Electronics Accessories > Power > Power Supplies",
    boitiers: "Electronics > Computers & Tablets > Computer Components > Computer Cases",
    refroidissement: "Electronics > Computers & Tablets > Computer Components > Computer Cooling",
    ecrans: "Electronics > Computers & Tablets > Computer Monitors",
    claviers: "Electronics > Computers & Tablets > Computer Peripherals > Keyboards & Keypads",
    souris: "Electronics > Computers & Tablets > Computer Peripherals > Mice & Trackballs",
    casques: "Electronics > Audio > Audio Players & Recorders > Headphones",
    onduleurs: "Electronics > Electronics Accessories > Power > Uninterruptible Power Supplies",
    "pc-gamer": "Electronics > Computers & Tablets > Computers > Desktop Computers",
    "pc-portables": "Electronics > Computers & Tablets > Computers > Laptops",
    reseau: "Electronics > Networking",
    accessoires: "Electronics > Computers & Tablets > Computer Accessories",
  };
  return map[categorySlug] || "Electronics > Computers & Tablets";
}

export async function GET(_request: Request): Promise<Response> {
  const origin = (process.env.PUBLIC_SITE_URL || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");
  const headersOut = {
    "Content-Type": "application/xml; charset=utf-8",
    "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
    "X-Content-Type-Options": "nosniff",
  };

  const base = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";

  const itemsXml: string[] = [];
  if (base && key) {
    try {
      const headers = { apikey: key, Authorization: `Bearer ${key}` };
      const [brandsRes, catsRes] = await Promise.all([
        fetch(`${base}/rest/v1/brands?select=id,name&limit=1000`, { headers, signal: AbortSignal.timeout(8000) }),
        fetch(`${base}/rest/v1/categories?select=id,slug,name&limit=200`, { headers, signal: AbortSignal.timeout(8000) }),
      ]);
      const brandMap = new Map<string, string>();
      if (brandsRes.ok) for (const b of (await brandsRes.json()) as { id: string; name: string }[]) brandMap.set(b.id, b.name);
      const catMap = new Map<string, { slug: string; label: string }>();
      if (catsRes.ok) {
        for (const c of (await catsRes.json()) as { id: string; slug: string; name: { en?: string; fr?: string } }[]) {
          catMap.set(c.id, { slug: c.slug, label: c.name?.en || c.name?.fr || c.slug });
        }
      }

      // Optional variants table (graceful fallback before migration).
      const variantsByProduct = new Map<string, { id: string; label: string; sku: string; price: number; stock: number; gtin?: string; image_url?: string | null }[]>();
      try {
        const vr = await fetch(`${base}/rest/v1/product_variants?select=id,product_id,label,sku,price,stock,gtin,image_url&is_active=eq.true&limit=10000`, {
          headers,
          signal: AbortSignal.timeout(12000),
        });
        if (vr.ok) {
          for (const v of (await vr.json()) as { id: string; product_id: string; label: string; sku: string; price: number; stock: number; gtin: string; image_url: string | null }[]) {
            const list = variantsByProduct.get(v.product_id) || [];
            list.push({ id: v.id, label: v.label, sku: v.sku, price: Number(v.price), stock: Number(v.stock), gtin: v.gtin, image_url: v.image_url });
            variantsByProduct.set(v.product_id, list);
          }
        }
      } catch {
        /* optional */
      }

      const selectWithIds = "id,sku,slug,name,description,short_description,price,compare_at_price,stock,image_url,gallery,brand_id,category_id,preorder_enabled,gtin,mpn";
      const selectBase = "id,sku,slug,name,description,short_description,price,compare_at_price,stock,image_url,gallery,brand_id,category_id,preorder_enabled";

      const allProducts: Record<string, unknown>[] = [];
      let activeSelect = selectWithIds;
      for (let offset = 0; offset < 30_000; offset += 1000) {
        let res = await fetch(`${base}/rest/v1/products?select=${activeSelect}&status=eq.active&order=sort_order.asc&limit=1000&offset=${offset}`, {
          headers,
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok && activeSelect === selectWithIds) {
          activeSelect = selectBase;
          res = await fetch(`${base}/rest/v1/products?select=${activeSelect}&status=eq.active&order=sort_order.asc&limit=1000&offset=${offset}`, {
            headers,
            signal: AbortSignal.timeout(15000),
          });
        }
        if (!res.ok) break;
        const page = (await res.json()) as Record<string, unknown>[];
        allProducts.push(...page);
        if (page.length < 1000) break;
      }

      for (const p of allProducts.slice(0, 20_000)) {
        const id = String(p.id);
        const sku = String(p.sku || "");
        const slug = String(p.slug || "");
        const name = String(p.name || "");
        const price = Number(p.price) || 0;
        const cmp = p.compare_at_price !== null && p.compare_at_price !== undefined ? Number(p.compare_at_price) : null;
        const stock = Number(p.stock) || 0;
        const preorder = Boolean(p.preorder_enabled);
        const brand = brandMap.get(String(p.brand_id || "")) || "NEFPIXEL";
        const cat = catMap.get(String(p.category_id || ""));
        const gtin = String(p.gtin || "").trim();
        const mpn = String(p.mpn || "").trim();
        const gallery = Array.isArray(p.gallery) ? (p.gallery as string[]).slice(0, 5) : [];
        const descObj = (p.short_description || p.description || {}) as { fr?: string; en?: string };
        const desc = plainText(descObj.fr || descObj.en || name, 4800);
        const imgUrl = absUrl(p.image_url, origin);
        const productUrl = `${origin}/product/${encodeURIComponent(slug)}`;

        const variants = variantsByProduct.get(id) || [];
        const renderItem = (opts: {
          itemId: string;
          title: string;
          link: string;
          image: string;
          skuLabel: string;
          itemPrice: number;
          cmpPrice: number | null;
          stock: number;
          gtinVal: string;
          mpnVal: string;
          groupId?: string;
        }) => {
          const avail = opts.stock > 0 ? "in_stock" : preorder ? "preorder" : "out_of_stock";
          const hasIds = Boolean(opts.gtinVal || opts.mpnVal);
          const lines = [
            "    <item>",
            `      <g:id>${escapeXml(opts.itemId)}</g:id>`,
            `      <title>${escapeXml(opts.title)}</title>`,
            `      <g:title>${escapeXml(opts.title)}</g:title>`,
            `      <description>${escapeXml(desc)}</description>`,
            `      <g:description>${escapeXml(desc)}</g:description>`,
            `      <link>${escapeXml(opts.link)}</link>`,
            `      <g:link>${escapeXml(opts.link)}</g:link>`,
            `      <g:image_link>${escapeXml(opts.image)}</g:image_link>`,
            ...gallery.map((g) => `      <g:additional_image_link>${escapeXml(absUrl(g, origin))}</g:additional_image_link>`),
            `      <g:availability>${avail}</g:availability>`,
            opts.cmpPrice && opts.cmpPrice > opts.itemPrice
              ? `      <g:price>${priceStr(opts.cmpPrice)}</g:price>\n      <g:sale_price>${priceStr(opts.itemPrice)}</g:sale_price>`
              : `      <g:price>${priceStr(opts.itemPrice)}</g:price>`,
            `      <g:condition>new</g:condition>`,
            `      <g:brand>${escapeXml(brand)}</g:brand>`,
            opts.gtinVal ? `      <g:gtin>${escapeXml(opts.gtinVal)}</g:gtin>` : "",
            opts.mpnVal ? `      <g:mpn>${escapeXml(opts.mpnVal)}</g:mpn>` : "",
            hasIds ? "" : `      <g:identifier_exists>no</g:identifier_exists>`,
            opts.groupId ? `      <g:item_group_id>${escapeXml(opts.groupId)}</g:item_group_id>` : "",
            cat ? `      <g:google_product_category>${escapeXml(googleCategory(cat.slug))}</g:google_product_category>` : "",
            `      <g:product_type>${escapeXml(cat ? cat.label : "Hardware")}</g:product_type>`,
            "    </item>",
          ].filter(Boolean);
          itemsXml.push(lines.join("\n"));
          void opts.skuLabel;
        };

        if (variants.length > 0) {
          for (const v of variants) {
            renderItem({
              itemId: v.sku || v.id,
              title: `${brand} ${name} — ${v.label}`.slice(0, 150),
              link: `${productUrl}?variant=${encodeURIComponent(v.id)}`,
              image: v.image_url ? absUrl(v.image_url, origin) : imgUrl,
              skuLabel: v.sku,
              itemPrice: v.price,
              cmpPrice: null,
              stock: v.stock,
              gtinVal: v.gtin || gtin,
              mpnVal: mpn,
              groupId: sku || id,
            });
          }
        } else {
          renderItem({
            itemId: sku || id,
            title: `${name.toLowerCase().includes(brand.toLowerCase()) ? "" : `${brand} `}${name}`.slice(0, 150),
            link: productUrl,
            image: imgUrl,
            skuLabel: sku,
            itemPrice: price,
            cmpPrice: cmp,
            stock,
            gtinVal: gtin,
            mpnVal: mpn,
          });
        }
      }
    } catch (error) {
      console.error("[google-feed] error:", error);
    }
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>NEFPIXEL — Catalog Feed</title>
    <link>${escapeXml(origin)}</link>
    <description>Google Merchant Center product feed for NEFPIXEL (DZD)</description>
${itemsXml.join("\n")}
  </channel>
</rss>
`;
  return new Response(xml, { status: 200, headers: headersOut });
}
