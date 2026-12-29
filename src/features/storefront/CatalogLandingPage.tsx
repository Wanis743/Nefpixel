import { useEffect, useMemo } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, PackageSearch, SlidersHorizontal } from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import StorefrontShell from "./StorefrontShell";
import { ProductCard } from "./parts";
import { applySeoHead, setJsonLdBlock } from "../../lib/seoHead";
import { localizePath } from "../../lib/localeUrl";

export default function CatalogLandingPage({ kind }: { kind: "category" | "brand" }) {
  const { slug = "" } = useParams<{ slug: string }>();
  const {
    categories,
    brands,
    products,
    settings,
    brandName,
    catName,
    t,
    langKey,
    money,
    browse,
    to,
  } = useStorefront();

  const decodedSlug = decodeURIComponent(slug);
  const category = kind === "category" ? categories.find((c) => c.slug === decodedSlug) : undefined;
  const brand = kind === "brand" ? brands.find((b) => b.slug === decodedSlug || b.name.toLowerCase() === decodedSlug.toLowerCase()) : undefined;
  const found = kind === "category" ? Boolean(category) : Boolean(brand);

  const items = useMemo(() => {
    if (category) return products.filter((p) => p.categoryId === category.id);
    if (brand) return products.filter((p) => p.brandId === brand.id);
    return [];
  }, [products, category, brand]);

  const label = category ? catName(category) : brand ? brand.name : decodedSlug;
  const prices = items.map((p) => p.price).filter((n) => n > 0);
  const minPrice = prices.length ? Math.min(...prices) : 0;
  const inStockCount = items.filter((p) => p.stock > 0).length;

  const canonicalPath = kind === "category" ? `/c/${encodeURIComponent(decodedSlug)}` : `/brand/${encodeURIComponent(decodedSlug)}`;

  const description = category
    ? t(
        `Découvrez notre sélection ${label} en Algérie : ${items.length} produits disponibles chez ${settings.storeName}, garantie officielle et livraison sur 69 wilayas.`,
        `Shop ${label} in Algeria: ${items.length} products at ${settings.storeName}, official warranty and delivery across 69 wilayas.`,
        `تسوق ${label} في الجزائر: ${items.length} منتج لدى ${settings.storeName} مع ضمان رسمي وتوصيل إلى 69 ولاية.`,
      )
    : t(
        `Tous les produits ${label} en stock et sur commande chez ${settings.storeName} en Algérie : prix en DZD, garantie et livraison 69 wilayas.`,
        `All ${label} products in stock and made-to-order at ${settings.storeName} in Algeria: DZD prices, warranty and delivery to all 69 wilayas.`,
        `جميع منتجات ${label} المتوفر والحسب الطلب لدى ${settings.storeName} في الجزائر: أسعار بالدينار الجزائري وضمان وتوصيل إلى 69 ولاية.`,
      );

  useEffect(() => {
    applySeoHead({
      title: `${label} — ${settings.storeName}`,
      description,
      canonicalPath,
      lang: langKey,
      image: category?.imageUrl || brand?.logoUrl || null,
      type: "website",
      noindex: !found,
    });
    if (!found) {
      setJsonLdBlock("catalog-landing-jsonld", null);
      return;
    }
    const origin = window.location.origin;
    const pageUrl = `${origin}${localizePath(canonicalPath, langKey)}`;
    setJsonLdBlock("catalog-landing-jsonld", {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "CollectionPage",
          name: label,
          description,
          url: pageUrl,
          inLanguage: langKey,
          mainEntity: {
            "@type": "ItemList",
            numberOfItems: items.length,
            itemListElement: items.slice(0, 24).map((p, i) => ({
              "@type": "ListItem",
              position: i + 1,
              url: `${origin}${localizePath(`/product/${encodeURIComponent(p.slug)}`, langKey)}`,
              item: {
                "@type": "Product",
                name: p.name,
                sku: p.sku,
                image: p.imageUrl ? (p.imageUrl.startsWith("http") ? p.imageUrl : `${origin}${p.imageUrl}`) : undefined,
                brand: { "@type": "Brand", name: brandName(p.brandId) },
                offers: {
                  "@type": "Offer",
                  priceCurrency: "DZD",
                  price: String(Math.round(p.price)),
                  availability: p.stock > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
                },
              },
            })),
          },
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: settings.storeName, item: `${origin}${localizePath("/", langKey)}` },
            { "@type": "ListItem", position: 2, name: label, item: pageUrl },
          ],
        },
      ],
    });
    return () => setJsonLdBlock("catalog-landing-jsonld", null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found, label, canonicalPath, langKey, settings.storeName, items.length]);

  if (!found) {
    return (
      <StorefrontShell>
        <main className="shell product-page">
          <div className="legal-missing soft" style={{ padding: 32, borderRadius: 16, textAlign: "center" }}>
            <PackageSearch />
            <h1>{t("Catégorie ou marque introuvable", "Category or brand not found", "الفئة أو العلامة غير موجودة")}</h1>
            <p>
              <Link className="cta" to={to("/")} style={{ display: "inline-block", textDecoration: "none" }}>
                {t("Retour à la boutique", "Back to shop", "العودة إلى المتجر")}
              </Link>
            </p>
          </div>
        </main>
      </StorefrontShell>
    );
  }

  return (
    <StorefrontShell>
      <main className="shell">
        <nav className="row" aria-label={t("Fil d'Ariane", "Breadcrumb", "مسار التنقل")} style={{ gap: 8, fontSize: 13, margin: "18px 0 12px", flexWrap: "wrap" }}>
          <Link to={to("/")} className="link row" style={{ gap: 4 }}>
            <ArrowLeft size={14} className="dir" /> {settings.storeName}
          </Link>
          <span aria-hidden="true">/</span>
          <span>{label}</span>
        </nav>

        <section className="soft" style={{ padding: "22px 24px", borderRadius: 16, marginBottom: 20 }}>
          <h1 style={{ margin: "0 0 8px", fontSize: "clamp(24px, 4vw, 36px)" }}>{label}</h1>
          <p className="soft-text" style={{ margin: "0 0 12px", maxWidth: 760 }}>{description}</p>
          <div className="row wrap" style={{ gap: 8 }}>
            <span className="chip sm">{t(`${items.length} produits`, `${items.length} products`, `${items.length} منتج`)}</span>
            <span className="chip sm">{t(`${inStockCount} en stock`, `${inStockCount} in stock`, `${inStockCount} متوفر`)}</span>
            {minPrice > 0 && <span className="chip sm">{t("À partir de", "From", "ابتداءً من")} {money(minPrice)}</span>}
            {brand && <span className="chip sm">{brandName(brand.id)}</span>}
          </div>
          <div className="row wrap" style={{ gap: 10, marginTop: 16 }}>
            <button
              type="button"
              className="cta"
              onClick={() => {
                if (category) browse({ cats: [category.id] });
                else if (brand) browse({ brand: brand.name });
              }}
            >
              <SlidersHorizontal size={16} />
              {t("Filtrer et trier dans le catalogue", "Filter & sort in full catalog", "تصفية وترتيب في الكتالوج الكامل")}
            </button>
          </div>
        </section>

        {items.length > 0 ? (
          <div className="cards catalog-cards">
            {items.slice(0, 48).map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        ) : (
          <p className="empty soft" style={{ padding: 24, borderRadius: 14 }}>
            {t("Aucun produit actif pour le moment dans cette sélection.", "No active products in this selection yet.", "لا توجد منتجات نشطة في هذا القسم حالياً.")}
          </p>
        )}

        <section style={{ marginTop: 28, marginBottom: 24 }}>
          <b style={{ display: "block", marginBottom: 8, fontSize: 13 }}>
            {kind === "category" ? t("Autres catégories", "Other categories", "فئات أخرى") : t("Autres marques", "Other brands", "علامات أخرى")}
          </b>
          <div className="row wrap" style={{ gap: 6 }}>
            {kind === "category"
              ? categories.filter((c) => c.id !== category?.id).map((c) => (
                  <Link key={c.id} className="chip sm" to={to(`/c/${c.slug}`)}>{catName(c)}</Link>
                ))
              : brands.filter((b) => b.id !== brand?.id).slice(0, 36).map((b) => (
                  <Link key={b.id} className="chip sm" to={to(`/brand/${encodeURIComponent(b.slug)}`)}>{b.name}</Link>
                ))}
          </div>
        </section>
      </main>
    </StorefrontShell>
  );
}
