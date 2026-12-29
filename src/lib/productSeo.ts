import type { Lang, Localized, Product } from "./types";

export const DEFAULT_SITE_ORIGIN = "https://nefpixel.vercel.app";
export const DEFAULT_OG_IMAGE_PATH = "/banner.webp";
export const DEFAULT_META_DESCRIPTION =
  "Explore custom gaming PCs, components, monitors and accessories from NEFPIXEL in Algeria. Compare builds and prices in DZD.";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Serializes JSON safely for an inline <script type="application/ld+json"> block. */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function toAbsoluteUrl(
  value: string | null | undefined,
  origin: string,
  fallbackPath = DEFAULT_OG_IMAGE_PATH,
): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const raw = (value || "").trim();
  if (/^https:\/\//i.test(raw)) return raw;
  if (raw.startsWith("/")) return `${cleanOrigin}${raw}`;
  return `${cleanOrigin}${fallbackPath}`;
}

export function truncateMeta(text: string, maxLength = 158): string {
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

export function productDisplayTitle(productName: string, brandName: string): string {
  const name = productName.trim();
  const brand = brandName.trim();
  if (!brand || name.toLowerCase().includes(brand.toLowerCase())) return name;
  return `${brand} ${name}`;
}

export function productMetaDescription(
  product: Pick<Product, "name" | "shortDescription" | "description" | "specs" | "price">,
  brandName: string,
  lang: Lang = "en",
): string {
  const short = pickLocalized(product.shortDescription, lang);
  const full = pickLocalized(product.description, lang);
  const specs = (product.specs || []).slice(0, 4).join(", ");
  let base = short || full;
  if (base.length < 40 && specs) base = `${base}${base ? " — " : ""}${specs}`;
  if (!base) base = `${brandName ? `${brandName} ` : ""}${product.name}`;
  const priceTag = `${Math.round(product.price).toLocaleString("en-US")} DZD`;
  return truncateMeta(`${base} · ${priceTag}`, 158);
}

export interface ProductSeoInput {
  product: Pick<
    Product,
    | "name"
    | "sku"
    | "slug"
    | "description"
    | "shortDescription"
    | "price"
    | "stock"
    | "imageUrl"
    | "gallery"
    | "gtin"
    | "mpn"
    | "preorderEnabled"
  >;
  url: string;
  origin: string;
  brandName: string;
  rating?: { avg: number; count: number };
}

export function buildProductJsonLd({ product, url, origin, brandName, rating }: ProductSeoInput): Record<string, unknown> {
  const rawImages = [product.imageUrl, ...(product.gallery || [])].filter(
    (src): src is string => Boolean(src && src.trim()),
  );
  const images = Array.from(new Set(rawImages.map((src) => toAbsoluteUrl(src, origin))));
  const description = truncateMeta(
    pickLocalized(product.description, "en") || pickLocalized(product.shortDescription, "en") || product.name,
    300,
  );

  const jsonLd: Record<string, unknown> = {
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
      availability: product.stock > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
      itemCondition: "https://schema.org/NewCondition",
    },
  };

  if (product.gtin) {
    const g = String(product.gtin).trim();
    if (/^\d{13}$/.test(g)) jsonLd.gtin13 = g;
    else if (/^\d{12}$/.test(g)) jsonLd.gtin12 = g;
    else if (/^\d{8}$/.test(g)) jsonLd.gtin8 = g;
    else if (/^\d{14}$/.test(g)) jsonLd.gtin14 = g;
  }
  if (product.mpn && product.mpn.trim()) jsonLd.mpn = product.mpn.trim();
  if (product.preorderEnabled && product.stock <= 0 && jsonLd.offers && typeof jsonLd.offers === "object") {
    (jsonLd.offers as Record<string, unknown>).availability = "https://schema.org/PreOrder";
  }

  // Only include aggregateRating when the product has real approved reviews.
  if (rating && rating.count > 0 && rating.avg > 0) {
    jsonLd.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: Number(rating.avg.toFixed(1)),
      reviewCount: rating.count,
      bestRating: 5,
      worstRating: 1,
    };
  }

  return jsonLd;
}
