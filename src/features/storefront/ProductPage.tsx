import { useEffect, useMemo } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowRight, PackageSearch } from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import ProductPanel from "./panels/ProductPanel";
import ProductQa from "./ProductQa";
import { getLenis } from "../../lib/smoothScroll";
import { trackMetaEvent } from "../../lib/metaPixel";
import { localized } from "../../lib/format";
import {
  DEFAULT_META_DESCRIPTION,
  buildProductJsonLd,
  jsonForScript,
  productDisplayTitle,
  productMetaDescription,
} from "../../lib/productSeo";

function upsertMetaDescription(content: string): void {
  let el = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute("name", "description");
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function upsertCanonical(href: string): void {
  let el = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!el) {
    el = document.createElement("link");
    el.setAttribute("rel", "canonical");
    document.head.appendChild(el);
  }
  el.setAttribute("href", href);
}

export default function ProductPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const {
    products,
    settings,
    brandName,
    productReviews,
    markProductViewed,
    t,
    langKey,
  } = useStorefront();

  const product = useMemo(() => products.find((p) => p.slug === slug), [products, slug]);
  const productId = product?.id;

  useEffect(() => {
    getLenis()?.scrollTo(0, { immediate: true });
    window.scrollTo(0, 0);
  }, [slug]);

  useEffect(() => {
    if (productId) markProductViewed(productId);
  }, [productId, markProductViewed]);

  useEffect(() => {
    if (product) {
      trackMetaEvent("ViewContent", {
        content_ids: [product.id],
        content_name: product.name,
        content_type: "product",
        value: product.price,
        currency: "DZD",
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);

  const brand = product ? brandName(product.brandId) : "";
  const reviews = product ? productReviews(product.id) : [];
  const reviewCount = reviews.length;
  const avgRating = reviewCount ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviewCount : 0;

  useEffect(() => {
    const origin = window.location.origin;
    const tagline = localized(settings.tagline, langKey);
    const defaultTitle = tagline ? `${settings.storeName} — ${tagline}` : settings.storeName;

    let jsonLdEl = document.getElementById("product-jsonld") as HTMLScriptElement | null;
    let robotsEl = document.getElementById("product-robots-meta") as HTMLMetaElement | null;

    if (product) {
      const canonicalUrl = `${origin}/product/${encodeURIComponent(product.slug)}`;
      document.title = `${productDisplayTitle(product.name, brand)} — ${settings.storeName}`;
      upsertMetaDescription(productMetaDescription(product, brand, langKey));
      upsertCanonical(canonicalUrl);

      if (!jsonLdEl) {
        jsonLdEl = document.createElement("script");
        jsonLdEl.setAttribute("type", "application/ld+json");
        jsonLdEl.id = "product-jsonld";
        document.head.appendChild(jsonLdEl);
      }
      jsonLdEl.textContent = jsonForScript(
        buildProductJsonLd({
          product,
          url: canonicalUrl,
          origin,
          brandName: brand,
          rating: reviewCount > 0 ? { avg: avgRating, count: reviewCount } : undefined,
        }),
      );
      if (robotsEl) {
        robotsEl.remove();
        robotsEl = null;
      }
    } else {
      document.title = `${t("Produit introuvable", "Product not found", "المنتج غير موجود")} — ${settings.storeName}`;
      if (!robotsEl) {
        robotsEl = document.createElement("meta");
        robotsEl.setAttribute("name", "robots");
        robotsEl.id = "product-robots-meta";
        document.head.appendChild(robotsEl);
      }
      robotsEl.setAttribute("content", "noindex, follow");
    }

    return () => {
      document.getElementById("product-jsonld")?.remove();
      document.getElementById("product-robots-meta")?.remove();
      document.title = defaultTitle;
      upsertMetaDescription(DEFAULT_META_DESCRIPTION);
      upsertCanonical(`${origin}/`);
    };
  }, [product, brand, settings.storeName, settings.tagline, langKey, reviewCount, avgRating, t]);

  if (!product) {
    return (
      <main className="shell product-page">
        <div className="legal-missing">
          <PackageSearch />
          <h1>{t("Produit introuvable", "Product not found", "المنتج غير موجود")}</h1>
          <p>
            {t(
              "Ce produit n’existe pas ou n’est plus disponible à la vente.",
              "This product does not exist or is no longer available.",
              "هذا المنتج غير موجود أو لم يعد متوفرا للبيع.",
            )}
          </p>
          <Link to="/" className="cta">
            {t("Retour à la boutique", "Back to the store", "العودة إلى المتجر")}
            <ArrowRight className="dir" />
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="shell product-page">
      <article className="product-page-sheet">
        <ProductPanel product={product} standalone />
        <ProductQa key={product.id} productId={product.id} />
      </article>
    </main>
  );
}
