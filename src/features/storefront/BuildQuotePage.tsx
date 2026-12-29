import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchSavedCartByToken } from "../../lib/storefrontApi";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, Check, Copy, MessageCircle, Package, ShoppingBag } from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import { ProductImage } from "./parts";
import { buildCompatibility } from "../../lib/productSpecs";
import { parseSharedBuild } from "../../lib/buildShare";
import { unitPriceFor } from "../../lib/pricing";

const SLOT_SLUGS = new Set([
  "processeurs",
  "cartes-meres",
  "memoire-ram",
  "stockage-ssd",
  "alimentations",
  "boitiers",
  "refroidissement",
  "cartes-graphiques",
]);

export default function BuildQuotePage() {
  const [searchParams] = useSearchParams();
  const { products, categories, brandName, money, loadCartItems, t, settings } = useStorefront();
  const [copied, setCopied] = useState(false);

  const parsed = useMemo(() => parseSharedBuild(searchParams), [searchParams]);
  const savedToken = (searchParams.get("saved") || "").trim();
  const savedQuery = useQuery({
    queryKey: ["saved-cart-recovery", savedToken],
    queryFn: () => fetchSavedCartByToken(savedToken),
    enabled: /^[0-9a-f-]{36}$/i.test(savedToken),
    retry: false,
  });
  const effectiveItems = useMemo(() => {
    if (savedToken && savedQuery.data?.found && savedQuery.data.items.length) return savedQuery.data.items;
    return parsed.items;
  }, [savedToken, savedQuery.data, parsed.items]);

  const lines = useMemo(
    () =>
      effectiveItems
        .map((entry) => {
          const product = products.find((p) => p.id === entry.id);
          const variant = entry.variantId ? product?.variants.find((v) => v.id === entry.variantId) || null : null;
          return product ? { product, variant, variantId: variant?.id || null, quantity: entry.quantity, unitPrice: unitPriceFor(product, variant, entry.quantity) } : null;
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x)),
    [effectiveItems, products],
  );

  const total = lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
  const unavailableCount = lines.filter((l) => l.product.stock <= 0).length;
  const missingCount = Math.max(0, effectiveItems.length - lines.length);

  const { warnings, notes } = useMemo(() => {
    const slotParts = lines
      .map((l) => {
        const catSlug = categories.find((c) => c.id === l.product.categoryId)?.slug || "";
        return SLOT_SLUGS.has(catSlug) ? { slotSlug: catSlug, product: l.product } : null;
      })
      .filter((x): x is { slotSlug: string; product: (typeof lines)[number]["product"] } => Boolean(x));
    return buildCompatibility(slotParts, t);
  }, [lines, categories, t]);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = `${t("Configuration PC", "PC Build Quote", "عرض تجميعة PC")} · ${settings.storeName}`;
    let robots = document.getElementById("build-quote-robots") as HTMLMetaElement | null;
    if (!robots) {
      robots = document.createElement("meta");
      robots.setAttribute("name", "robots");
      robots.id = "build-quote-robots";
      document.head.appendChild(robots);
    }
    robots.setAttribute("content", "noindex, follow");
    return () => {
      document.getElementById("build-quote-robots")?.remove();
      document.title = prevTitle;
    };
  }, [settings.storeName, t]);

  const url = typeof window !== "undefined" ? window.location.href : "";

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  function loadBag() {
    loadCartItems(lines.map((l) => ({ id: l.product.id, quantity: l.quantity, ...(l.variantId ? { variantId: l.variantId } : {}) })), true);
  }

  const waText = `${settings.storeName} — ${t("Configuration PC", "PC Build", "تجميعة PC")} (${money(total)})\n${url}`;

  return (
    <main className="shell product-page">
      <div className="product-page-sheet">
        <div className="spread wrap">
          <Link to="/" className="row back-link">
            {t("← Retour à la boutique", "← Back to shop", "→ العودة إلى المتجر")}
          </Link>
          <span className="chip">{lines.length} {t("articles", "items", "قطع")}</span>
        </div>

        <h1>{parsed.mode === "cart" ? t("Panier partagé", "Shared bag", "سلة مشتركة") : t("Configuration PC à partager", "Shared PC Build", "تجميعة PC للمشاركة")}</h1>

        {lines.length === 0 ? (
          <div className="soft legal-missing" style={{ padding: "32px 16px" }}>
            <Package />
            <b>{t("Aucun produit valide dans ce lien.", "No valid products in this link.", "لا توجد منتجات صالحة في هذا الرابط.")}</b>
            <p>{t("Le lien est vide ou les produits ne sont plus disponibles.", "The link is empty or those products are no longer available.", "الرابط فارغ أو المنتجات غير متوفرة حاليا.")}</p>
            <Link to="/" className="cta">{t("Voir le catalogue", "Browse catalog", "تصفح الكتالوج")}</Link>
          </div>
        ) : (
          <>
            <div className="stack" style={{ gap: 10, marginTop: 12 }}>
              {lines.map(({ product, quantity }) => (
                <div key={product.id} className="entry row soft" style={{ padding: 10, borderRadius: 12, gap: 12 }}>
                  <div style={{ width: 64, flexShrink: 0 }}>
                    <ProductImage product={product} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <small>{brandName(product.brandId)}</small>
                    <Link to={`/product/${product.slug}`} style={{ display: "block", fontWeight: 650 }}>
                      {product.name}
                    </Link>
                    <small>{quantity} × {money(product.price)}</small>
                    {product.stock <= 0 && <small className="out"> · {t("Indisponible", "Out of stock", "غير متوفر")}</small>}
                  </div>
                  <strong>{money(product.price * quantity)}</strong>
                </div>
              ))}
            </div>

            <div className="soft build-total" style={{ marginTop: 12 }}>
              <div className="spread">
                <span>{t("Total estimé", "Estimated total", "المجموع التقديري")}</span>
                <strong>{money(total)}</strong>
              </div>
            </div>

            {warnings.map((w) => (
              <p key={w} className="build-warning row">
                <AlertTriangle /> {w}
              </p>
            ))}
            {notes.map((n) => (
              <p key={n} className="soft row build-note">
                <Check /> {n}
              </p>
            ))}
            {missingCount > 0 && (
              <p className="soft-text">
                {t(`${missingCount} produit(s) du lien ne sont plus au catalogue.`, `${missingCount} item(s) in this link are no longer in the catalog.`, `${missingCount} منتج من الرابط لم يعد متوفرا.`)}
              </p>
            )}

            <div className="stack" style={{ gap: 10, marginTop: 14 }}>
              <button type="button" className="cta" onClick={loadBag} disabled={lines.length === 0}>
                <ShoppingBag />
                {t("Charger dans mon panier", "Load into my bag", "إضافة إلى سلتي")}
              </button>
              <div className="row wrap" style={{ gap: 10 }}>
                <button type="button" className="chip" onClick={() => void copyLink()}>
                  {copied ? <Check /> : <Copy />}
                  {copied ? t("Lien copié !", "Link copied!", "تم النسخ!") : t("Copier le lien", "Copy link", "نسخ الرابط")}
                </button>
                <a className="chip" href={`https://wa.me/?text=${encodeURIComponent(waText)}`} target="_blank" rel="noreferrer">
                  <MessageCircle /> WhatsApp
                </a>
              </div>
              {unavailableCount > 0 && (
                <small className="soft-text">
                  {t("Les articles en rupture seront ignorés au chargement du panier.", "Out-of-stock items will be skipped when loading the bag.", "سيتم تجاهل المنتجات غير المتوفرة عند التحميل.")}
                </small>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
