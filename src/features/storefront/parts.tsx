import { useEffect, useState } from "react";
import { ChevronRight, Heart, ImageOff, Scale, ShoppingCart, Star } from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import { unitPriceFor } from "../../lib/pricing";
import type { Category, Product, ProductVariant } from "../../lib/types";
import { safeImageUrl } from "../../lib/security";
import CategoryIcon from "../../components/CategoryIcon";

const MAX_IMAGE_ATTEMPTS = 2;

export function ProductImage({
  product,
  className = "photo",
  src: srcOverride,
}: {
  product: Product;
  className?: string;
  src?: string | null;
}) {
  const src = safeImageUrl(srcOverride ?? product.imageUrl);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setAttempt(0);
    setFailed(false);
  }, [src]);

  // A lazy photo can be aborted when the shopper scrolls past quickly, and a
  // slow connection can drop a request. Retry twice (with a cache-busting
  // query so the browser really re-requests it) before giving up and showing
  // the placeholder, otherwise one hiccup leaves a card blank for good.
  useEffect(() => {
    if (!failed || !src || attempt >= MAX_IMAGE_ATTEMPTS) return;
    const timer = window.setTimeout(() => {
      setFailed(false);
      setAttempt((n) => n + 1);
    }, 500 * (attempt + 1));
    return () => window.clearTimeout(timer);
  }, [failed, attempt, src]);

  if (!src || (failed && attempt >= MAX_IMAGE_ATTEMPTS)) {
    return (
      <span className={"img-fallback " + className} aria-hidden="true">
        <ImageOff />
      </span>
    );
  }
  if (failed) {
    return <span className={"img-fallback " + className} aria-hidden="true" />;
  }
  const url = attempt > 0 ? `${src}${src.includes("?") ? "&" : "?"}retry=${attempt}` : src;
  return (
    <img
      key={attempt}
      className={className}
      src={url}
      alt=""
      loading={attempt === 0 ? "lazy" : "eager"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

export function discountPercent(product: Product): number | null {
  if (product.compareAtPrice && product.compareAtPrice > product.price) {
    return Math.round(100 - (100 * product.price) / product.compareAtPrice);
  }
  return null;
}

export function Price({ product, variant, quantity = 1, extraDelta = 0 }: { product: Product; variant?: ProductVariant | null; quantity?: number; extraDelta?: number }) {
  const { money, t } = useStorefront();
  const minVariantPrice = !variant && product.variants.length > 1 ? Math.min(...product.variants.map((v) => v.price)) : null;
  const unit = (variant ? unitPriceFor(product, variant, quantity) : (minVariantPrice ?? product.price)) + (extraDelta || 0);
  const cmp = variant ? (variant.compareAtPrice ?? null) : minVariantPrice !== null ? null : product.compareAtPrice;
  const off = cmp && cmp > unit ? Math.round(100 - (100 * unit) / cmp) : null;
  return (
    <div className="price">
      {minVariantPrice !== null && <small className="soft-text" style={{ fontSize: 11 }}>{t("Dès", "From", "ابتداءً من")}</small>}
      <b>{money(unit)}</b>
      {cmp && cmp > unit && <s>{money(cmp)}</s>}
      {off !== null && (
        <span className="discount" dir="ltr">
          −{off}%
        </span>
      )}
    </div>
  );
}

export function StockLabel({ product }: { product: Product }) {
  const { t } = useStorefront();
  if (product.stock <= 0 && product.preorderEnabled) return <span className="stock low">{t("Sur commande", "Pre-order", "حسب الطلب")}</span>;
  if (product.stock <= 0) return <span className="out">{t("Indisponible", "Unavailable", "غير متوفر")}</span>;
  if (product.stock <= 5) {
    return (
      <span className="stock low">
        {t(`Plus que ${product.stock}`, `Only ${product.stock} left`, `بقي ${product.stock} فقط`)}
      </span>
    );
  }
  return <span className="stock">{t("En stock", "In stock", "متوفر")}</span>;
}

export function FavButton({ product }: { product: Product }) {
  const { wish, toggleWish, t } = useStorefront();
  const active = wish.includes(product.id);
  return (
    <button
      type="button"
      className="round"
      aria-label={t("Favoris", "Wishlist", "المفضلة")}
      aria-pressed={active}
      onClick={() => toggleWish(product.id)}
    >
      <Heart fill={active ? "currentColor" : "none"} />
    </button>
  );
}

export function CompareButton({ product }: { product: Product }) {
  const { compare, toggleCompare, t } = useStorefront();
  const active = compare.includes(product.id);
  return (
    <button
      type="button"
      className="round"
      title={t("Comparateur", "Compare", "المقارنة")}
      aria-label={t("Comparateur", "Compare", "المقارنة")}
      aria-pressed={active}
      onClick={() => toggleCompare(product.id)}
    >
      <Scale />
    </button>
  );
}

export function MiniProduct({ product }: { product: Product }) {
  const { viewProduct, money, brandName } = useStorefront();
  return (
    <button type="button" className="mini" onClick={() => viewProduct(product.id)}>
      <ProductImage product={product} />
      <span>
        <b>
          {brandName(product.brandId)} {product.name}
        </b>
        <small>{money(product.price)}</small>
      </span>
      <ChevronRight className="dir" />
    </button>
  );
}

export function ProductCard({ product }: { product: Product }) {
  const { viewProduct, addToCart, brandName, t, productRating } = useStorefront();
  const off = discountPercent(product);
  const rating = productRating(product.id);
  return (
    <article>
      <button
        type="button"
        className="product-img"
        onClick={() => viewProduct(product.id)}
        aria-label={product.name}
      >
        <ProductImage product={product} />
        {(off !== null || product.isNew) && (
          <span className="card-badges">
            {off !== null && (
              <i className="badge-discount" dir="ltr">
                −{off}%
              </i>
            )}
            {product.isNew && <i className="badge-new">{t("Nouveau", "New", "جديد")}</i>}
          </span>
        )}
      </button>
      <div className="tools">
        <FavButton product={product} />
        <CompareButton product={product} />
      </div>
      <div className="spread">
        <small>{brandName(product.brandId)}</small>
        <StockLabel product={product} />
      </div>
      <h3>
        <button type="button" onClick={() => viewProduct(product.id)}>
          {product.name}
        </button>
      </h3>
      {rating.count > 0 && (
        <span className="card-rating" aria-label={`${rating.avg.toFixed(1)} / 5 (${rating.count})`}>
          <Star size={13} fill="currentColor" />
          <b>{rating.avg.toFixed(1)}</b>
          <small>({rating.count})</small>
        </span>
      )}
      <p dir="ltr">{product.specs.slice(0, 3).join(" · ")}</p>
      <div className="spread">
        <Price product={product} />
        <button
          type="button"
          className="round dark"
          disabled={product.stock <= 0 && !product.preorderEnabled}
          aria-label={product.variants.length ? t("Choisir une option", "Choose options", "اختر الخيار") : t("Ajouter au panier", "Add to bag", "أضف إلى السلة")}
          onClick={() => (product.variants.length ? viewProduct(product.id) : addToCart([product.id]))}
        >
          <ShoppingCart />
        </button>
      </div>
    </article>
  );
}

export function CategoryChoices({ list }: { list: Category[] }) {
  const { browse, catName } = useStorefront();
  return (
    <div className="choices">
      {list.map((category) => {
        const image = safeImageUrl(category.imageUrl);
        return (
        <button key={category.id} type="button" onClick={() => browse({ cats: [category.id] })}>
          {image ? (
            <img className="photo" src={image} alt="" loading="lazy" referrerPolicy="no-referrer" />
          ) : (
            <span className="choice-icon" aria-hidden="true">
              <CategoryIcon name={category.icon} />
            </span>
          )}
          {catName(category)}
        </button>
        );
      })}
    </div>
  );
}
