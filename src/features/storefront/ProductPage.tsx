import { useEffect, useMemo } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowRight, PackageSearch } from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import ProductPanel from "./panels/ProductPanel";
import ProductQa from "./ProductQa";
import { getLenis } from "../../lib/smoothScroll";
import { applySeoHead, setJsonLdBlock } from "../../lib/seoHead";
import { localizePath } from "../../lib/localeUrl";
import { trackMetaEvent } from "../../lib/metaPixel";
import {
  buildProductJsonLd,
  productDisplayTitle,
  productMetaDescription,
} from "../../lib/productSeo";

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
    to,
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
    if (product) {
      const canonicalPath = `/product/${encodeURIComponent(product.slug)}`;
      const origin = window.location.origin;
      const localizedUrl = `${origin}${localizePath(canonicalPath, langKey)}`;
      applySeoHead({
        title: `${productDisplayTitle(product.name, brand)} — ${settings.storeName}`,
        description: productMetaDescription(product, brand, langKey),
        canonicalPath,
        lang: langKey,
        image: product.imageUrl,
        type: "product",
      });
      setJsonLdBlock("product-jsonld", buildProductJsonLd({
        product,
        url: localizedUrl,
        origin,
        brandName: brand,
        rating: reviewCount > 0 ? { avg: avgRating, count: reviewCount } : undefined,
      }));
      document.getElementById("product-robots-meta")?.remove();
    } else {
      applySeoHead({
        title: `${t("Produit introuvable", "Product not found", "المنتج غير موجود")} — ${settings.storeName}`,
        canonicalPath: `/product/${encodeURIComponent(slug)}`,
        lang: langKey,
        noindex: true,
      });
    }
    return () => {
      document.getElementById("product-jsonld")?.remove();
      document.getElementById("product-robots-meta")?.remove();
    };
  }, [product, brand, settings.storeName, langKey, reviewCount, avgRating, t, slug]);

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
          <Link to={to("/")} className="cta">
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
