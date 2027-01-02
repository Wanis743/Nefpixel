import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, Bell, Check, ChevronRight, Share2, ShoppingBag, Star, Truck } from "lucide-react";
import PriceAlertBox from "../PriceAlertBox";
import { useStorefront } from "../StorefrontContext";
import { CompareButton, FavButton, MiniProduct, Price, ProductImage, StockLabel } from "../parts";
import { useToast } from "../../../components/Toast";
import { requestRestockAlert, submitReview, uploadReviewPhotos } from "../../../lib/storefrontApi";
import { normalizeAlgerianPhone, safeImageUrl } from "../../../lib/security";
import { effectiveStock, unitPriceFor } from "../../../lib/pricing";
import { groupUpgradeSlots } from "../../../lib/prebuilt";
import ProductLightbox from "../ProductLightbox";
import { voteReviewHelpful } from "../../../lib/storefrontExtrasApi";
import { localized, formatDate } from "../../../lib/format";
import type { Product } from "../../../lib/types";

export default function ProductPanel({
  product: productOverride,
  standalone = false,
}: {
  product?: Product;
  standalone?: boolean;
}) {
  const ctx = useStorefront();
  const {
    currentProduct,
    productReviews,
    catName,
    brandName,
    addToCart,
    addPrebuiltToCart,
    fromPanel,
    backPanel,
    openPanel,
    t,
    langKey,
    money,
    products,
    viewProduct,
    deliveryFee,
    currentWilaya,
    settings,
    cartSubtotal,
    errorText,
  } = ctx;
  const toast = useToast();
  const [author, setAuthor] = useState("");
  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [reviewOrderNumber, setReviewOrderNumber] = useState("");
  const [reviewPhone, setReviewPhone] = useState("");
  const [activeImage, setActiveImage] = useState<string | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState("");
  const [reviewFiles, setReviewFiles] = useState<File[]>([]);
  const [selectedUpgradeIds, setSelectedUpgradeIds] = useState<string[]>([]);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [reviewStarFilter, setReviewStarFilter] = useState(0);
  const [reviewOnlyPhotos, setReviewOnlyPhotos] = useState(false);
  const [reviewSortHelpful, setReviewSortHelpful] = useState(false);
  const [helpfulMap, setHelpfulMap] = useState<Record<string, number>>({});
  const [votedIds, setVotedIds] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("np-review-votes") || "[]");
      return Array.isArray(raw) ? raw.map(String).slice(0, 500) : [];
    } catch {
      return [];
    }
  });
  const [linkCopied, setLinkCopied] = useState(false);
  const product = productOverride ?? currentProduct;
  useEffect(() => {
    setActiveImage(null);
    setSelectedVariantId("");
    setReviewFiles([]);
    setSelectedUpgradeIds([]);
    setLightboxOpen(false);
  }, [product?.id]);
  useEffect(() => {
    if (!product) return;
    const q = new URLSearchParams(window.location.search).get("variant");
    if (q && product.variants.some((v) => v.id === q)) {
      setSelectedVariantId(q);
      const v = product.variants.find((x) => x.id === q);
      if (v?.imageUrl) setActiveImage(v.imageUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product?.id]);

  const reviewMutation = useMutation({
    mutationFn: async (input: Parameters<typeof submitReview>[0] & { files?: File[] }) => {
      const { files, ...rest } = input;
      const images = files && files.length ? await uploadReviewPhotos(files) : [];
      return submitReview({ ...rest, images });
    },
    onSuccess: (data) => {
      setSubmitted(true);
      setAuthor("");
      setTitle("");
      setBody("");
      setRating(5);
      setReviewFiles([]);
      toast.push(
        data?.isVerified
          ? t("Avis vérifié envoyé ! Il apparaîtra après validation.", "Verified review submitted! It will appear after moderation.", "تم إرسال تقييمك الموثّق! سيظهر بعد المراجعة.")
          : t("Merci ! Votre avis sera publié après validation.", "Thanks! Your review will appear after moderation.", "شكرا! سيظهر تقييمك بعد المراجعة."),
      );
    },
    onError: (err) => toast.push(errorText(err), "error"),
  });

  const reviews = product ? productReviews(product.id) : [];
  const related = useMemo(() => {
    if (!product) return [];
    return products
      .filter((p) => p.id !== product.id)
      .map((p) => ({
        product: p,
        score:
          (p.categoryId === product.categoryId ? 2 : 0) +
          p.useCases.filter((u) => product.useCases.includes(u)).length,
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.product.sortOrder - b.product.sortOrder)
      .slice(0, 3)
      .map((entry) => entry.product);
  }, [product, products]);

  if (!product) return null;

  const category = ctx.categories.find((c) => c.id === product.categoryId);
  const variants = product.variants || [];
  const chosenVariant = variants.find((v) => v.id === selectedVariantId) || null;
  const effectiveVariant = chosenVariant || (variants.length ? variants.find((v) => v.isActive && v.stock > 0) || variants[0] : null);
  const lineStock = effectiveStock(product, effectiveVariant, ctx.productById);
  const galleryImages = Array.from(
    new Set([activeImage, effectiveVariant?.imageUrl, product.imageUrl, ...product.gallery].filter(Boolean) as string[]),
  );
  const avg = reviews.length ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length : 0;
  const filteredReviews = reviews
    .filter((r) => (!reviewStarFilter || r.rating === reviewStarFilter) && (!reviewOnlyPhotos || (r.images && r.images.length > 0)))
    .sort((a, b) => (reviewSortHelpful ? ((helpfulMap[b.id] ?? b.helpfulCount ?? 0) - (helpfulMap[a.id] ?? a.helpfulCount ?? 0)) : 0) || b.createdAt.localeCompare(a.createdAt));

  async function handleHelpfulVote(reviewId: string) {
    if (votedIds.includes(reviewId)) return;
    try {
      const res = await voteReviewHelpful(reviewId);
      setHelpfulMap((prev) => ({ ...prev, [reviewId]: res.helpfulCount }));
      const nextVoted = [...votedIds, reviewId].slice(-500);
      setVotedIds(nextVoted);
      try {
        localStorage.setItem("np-review-votes", JSON.stringify(nextVoted));
      } catch {
        /* storage unavailable */
      }
      if (!res.voted) toast.push(t("Vous avez déjà voté pour cet avis.", "You already voted for this review.", "لقد صوّت على هذا التقييم مسبقاً."));
    } catch (err) {
      toast.push(errorText(err), "error");
    }
  }

  function toggleUpgradeOption(slotLabel: string, optionId: string) {
    setSelectedUpgradeIds((prev) => {
      const siblings = (product?.prebuiltUpgrades || []).filter((u) => u.slotLabel === slotLabel).map((u) => u.id);
      const rest = prev.filter((id) => !siblings.includes(id));
      return prev.includes(optionId) ? rest : [...rest, optionId];
    });
  }
  const free = settings.freeShippingThreshold > 0 && cartSubtotal >= settings.freeShippingThreshold;

  function onReviewSubmit(e: FormEvent) {
    e.preventDefault();
    if (!product || reviewMutation.isPending) return;
    reviewMutation.mutate({
      productId: product.id,
      authorName: author,
      rating,
      title,
      body,
      orderNumber: reviewOrderNumber.trim() || undefined,
      phone: reviewPhone.trim() || undefined,
      files: reviewFiles,
    });
  }

  async function shareProduct() {
    if (!product) return;
    const url = `${window.location.origin}/product/${encodeURIComponent(product.slug)}`;
    const shareText = `${brandName(product.brandId)} ${product.name}`.trim();
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: shareText, text: shareText, url });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopied(true);
      toast.push(t("Lien du produit copié !", "Product link copied!", "تم نسخ رابط المنتج!"));
      window.setTimeout(() => setLinkCopied(false), 2500);
    } catch {
      toast.push(t("Copiez le lien depuis la barre d’adresse.", "Copy the link from the address bar.", "انسخ الرابط من شريط العنوان."));
    }
  }

  return (
    <div className="stack detail">
      {standalone ? (
        <div className="spread product-page-topbar">
          <Link to="/" className="row back-link">
            <ArrowLeft className="dir" />
            {t("Retour à la boutique", "Back to shop", "العودة إلى المتجر")}
          </Link>
          <button type="button" className="chip product-share-btn" onClick={() => void shareProduct()}>
            {linkCopied ? <Check /> : <Share2 />}
            {linkCopied ? t("Lien copié", "Link copied", "تم النسخ") : t("Partager", "Share", "مشاركة")}
          </button>
        </div>
      ) : (
        fromPanel && (
          <button type="button" className="row back-link" onClick={backPanel}>
            <ArrowLeft className="dir" />
            {t("Retour", "Back", "رجوع")}
          </button>
        )
      )}
      <div className="product-img">
        <div style={{ cursor: "zoom-in" }} onClick={() => setLightboxOpen(true)} title={t("Cliquer pour agrandir", "Click to zoom", "انقر للتكبير")} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setLightboxOpen(true); } }} aria-label={t("Agrandir la photo du produit", "Zoom product image", "تكبير صورة المنتج")}>
          <ProductImage product={product} src={activeImage ?? effectiveVariant?.imageUrl ?? product.imageUrl} />
        </div>
        {lightboxOpen && (
          <ProductLightbox
            images={galleryImages}
            initialIndex={Math.max(0, galleryImages.indexOf((activeImage ?? effectiveVariant?.imageUrl ?? product.imageUrl) || ""))}
            alt={product.name}
            onClose={() => setLightboxOpen(false)}
          />
        )}
        <div className="tools">
          <FavButton product={product} />
          <CompareButton product={product} />
        </div>
      </div>
      {galleryImages.length > 1 && (
        <div className="gallery-thumbs" role="group" aria-label={t("Photos du produit", "Product photos", "صور المنتج")}>
          {galleryImages.map((image, index) => (
            <button
              type="button"
              key={`${image}-${index}`}
              className={(activeImage ?? product.imageUrl) === image ? "active" : ""}
              aria-label={`${t("Photo", "Photo", "صورة")} ${index + 1}`}
              aria-pressed={(activeImage ?? product.imageUrl) === image}
              onClick={() => setActiveImage(image)}
            >
              <ProductImage product={product} src={image} />
            </button>
          ))}
        </div>
      )}
      <div className="spread">
        <div>
          <small className="eyebrow-text">
            {brandName(product.brandId)}
            {category ? ` · ${catName(category)}` : ""}
          </small>
          {standalone ? <h1>{product.name}</h1> : <h2>{product.name}</h2>}
        </div>
        <StockLabel product={product} />
      </div>
      <p>{localized(product.description, langKey) || localized(product.shortDescription, langKey)}</p>
      <div className="row wrap">
        {product.specs.map((spec) => (
          <bdi className="chip" key={spec}>
            {spec}
          </bdi>
        ))}
      </div>
      {variants.length > 0 && (
        <div className="variant-selector" style={{ display: "grid", gap: 8 }}>
          <span className="field-label">
            <b>{t("Options / Variante", "Option / variant", "الخيار")}</b>
            {effectiveVariant ? ` — ${effectiveVariant.label}` : ""}
          </span>
          <div className="row wrap catalog-chip-row">
            {variants.map((v) => {
              const selected = effectiveVariant?.id === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  className={"chip " + (selected ? "active" : "")}
                  aria-pressed={selected}
                  onClick={() => {
                    setSelectedVariantId(v.id);
                    setActiveImage(v.imageUrl || null);
                  }}
                  style={{ flexDirection: "column", alignItems: "flex-start", gap: 3, textAlign: "start", padding: "8px 12px" }}
                >
                  <b>{v.label}</b>
                  <small className="soft-text">
                    {money(v.price)} · {v.stock > 0 ? t("En stock", "In stock", "متوفر") : product.preorderEnabled ? t("Sur commande", "Pre-order", "حسب الطلب") : t("Rupture", "Out of stock", "نفد المخزون")}
                  </small>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {product.conditionGrade !== "new" && (
        <div className="chip sm" style={{ justifySelf: "start", fontWeight: 700 }}>
          {product.conditionGrade === "open_box"
            ? t("Open box — déballé, non utilisé", "Open box — opened, unused", "Open box — مفتوح غير مستعمل")
            : product.conditionGrade === "refurbished"
              ? t("Reconditionné — vérifié en atelier", "Refurbished — workshop tested", "مجدّد — مفحوص في الورشة")
              : t("Occasion testée en magasin", "Used — tested in store", "مستعمل — مفحوص في المحل")}
          {product.warrantyMonths > 0 ? ` · ${product.warrantyMonths} ${t("mois de garantie", "months warranty", "شهر ضمان")}` : ""}
        </div>
      )}
      {product.prebuiltUpgrades.length > 0 && (
        <div className="soft" style={{ padding: 12, borderRadius: 12, display: "grid", gap: 10 }}>
          <b style={{ fontSize: 13 }}>{t("Personnaliser ma configuration", "Customize this prebuilt PC", "تخصيص هذه التجميعة")}</b>
          {groupUpgradeSlots(product.prebuiltUpgrades).map((group) => (
            <div key={group.slotLabel} style={{ display: "grid", gap: 5 }}>
              <span className="field-label" style={{ fontSize: 12 }}>{group.slotLabel}</span>
              <div className="row wrap catalog-chip-row">
                {group.options.map((opt) => {
                  const selected = selectedUpgradeIds.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={"chip sm " + (selected ? "active" : "")}
                      aria-pressed={selected}
                      onClick={() => toggleUpgradeOption(group.slotLabel, opt.id)}
                    >
                      {opt.label} {opt.priceDelta > 0 ? `(+${money(opt.priceDelta)})` : ""}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {selectedUpgradeIds.length > 0 && (
            <small className="soft-text">{t("Options choisies :", "Selected upgrades:", "الخيارات المختارة:")} {product.prebuiltUpgrades.filter((u) => selectedUpgradeIds.includes(u.id)).map((u) => u.label).join(" · ")}</small>
          )}
        </div>
      )}
      <Price product={product} variant={effectiveVariant} extraDelta={product.prebuiltUpgrades.filter((u) => selectedUpgradeIds.includes(u.id)).reduce((sum, u) => sum + u.priceDelta, 0)} />
      {product.priceTiers.length > 0 && (
        <div className="soft" style={{ padding: 12, borderRadius: 12 }}>
          <b style={{ fontSize: 13 }}>{t("Tarifs dégressifs (quantité)", "Quantity discounts", "أسعار الجملة حسب الكمية")}</b>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(95px, 1fr))", gap: 8, marginTop: 8 }}>
            {product.priceTiers.map((tier) => (
              <div key={tier.minQty} className="chip" style={{ flexDirection: "column", padding: "8px 6px", textAlign: "center", gap: 2 }}>
                <small>{t(`${tier.minQty}+ pièces`, `${tier.minQty}+ units`, `+${tier.minQty} قطعة`)}</small>
                <b>{money(unitPriceFor(product, effectiveVariant, tier.minQty))}</b>
              </div>
            ))}
          </div>
        </div>
      )}
      {product.isBundle && product.bundleItems.length > 0 && (
        <div className="soft" style={{ padding: 12, borderRadius: 12, display: "grid", gap: 8 }}>
          <b style={{ fontSize: 13 }}>{t("Ce pack contient", "What's in this kit", "مكونات هذا العرض")}</b>
          {product.bundleItems.map((comp) => (
            <div key={comp.productId} className="spread" style={{ gap: 8 }}>
              <button type="button" className="link" style={{ textAlign: "start" }} onClick={() => viewProduct(comp.productId)}>
                {comp.name || comp.sku || t("Produit", "Component", "مكوّن")} {t("Voir", "View", "عرض")}
              </button>
              <b dir="ltr">×{comp.quantity}</b>
            </div>
          ))}
          <small className="soft-text">
            {t(
              `Disponibilité du kit : ${lineStock} (calculée sur le stock des composants).`,
              `Kit availability: ${lineStock} (based on component stock).`,
              `توفر العرض: ${lineStock} (محسوب من مخزون المكونات).`,
            )}
          </small>
        </div>
      )}
      {product.stock <= 0 && product.preorderEnabled && (
        <div className="soft preorder-note" style={{ padding: 12, borderRadius: 12 }}>
          <b>{t("Disponible sur commande (précommande)", "Available to pre-order", "متاح بالطلب المسبق")}</b>
          <p className="soft-text" style={{ margin: "4px 0 0" }}>
            {t(
              `Délai estimé : ${product.preorderEtaDays} jours après confirmation.`,
              `Estimated lead time: ${product.preorderEtaDays} days after confirmation.`,
              `المدة التقديرية: ${product.preorderEtaDays} يوماً بعد التأكيد.`,
            )}
            {product.preorderDeposit > 0 ? ` ${t(`Acompte indicatif : ${product.preorderDeposit} DZD (détails à la confirmation).`, `Suggested deposit: ${product.preorderDeposit} DZD (confirmed by phone).`, `دفعة مقدمة إرشادية: ${product.preorderDeposit} دج.`)}` : ""}
          </p>
        </div>
      )}
      <button
        type="button"
        className="cta"
        disabled={lineStock <= 0 && !product.preorderEnabled}
        onClick={() => (product.prebuiltUpgrades.length > 0 ? addPrebuiltToCart(product.id, effectiveVariant?.id || null, selectedUpgradeIds, 1, true) : addToCart([product.id], true, effectiveVariant?.id || null))}
      >
        <ShoppingBag />
        {lineStock > 0
          ? t("Ajouter au panier", "Add to bag", "أضف إلى السلة")
          : product.preorderEnabled
            ? t("Précommander (sur commande)", "Pre-order", "طلب مسبق")
            : t("Indisponible", "Unavailable", "غير متوفر")}
      </button>
      {lineStock <= 0 && !product.preorderEnabled && <RestockAlertBox key={product.id} productId={product.id} />}
      <PriceAlertBox key={`pa-${product.id}`} productId={product.id} currentPrice={product.price} />
      <div className="soft product-assurances">
        <span>
          {t(`Garantie ${product.warrantyMonths} mois`, `${product.warrantyMonths}-month warranty`, `ضمان ${product.warrantyMonths} شهرا`)}
        </span>
        <span>{t("Référence", "SKU", "المرجع")} {effectiveVariant?.sku || product.sku}</span>
          {product.gtin && <span dir="ltr">EAN {product.gtin}</span>}
      </div>
      <button type="button" className="row delivery-row" onClick={() => openPanel("delivery")}>
        <Truck />
        <span>
          {currentWilaya
            ? langKey === "ar"
              ? currentWilaya.nameAr
              : langKey === "en"
                ? currentWilaya.nameEn
                : currentWilaya.nameFr
            : "—"}{" "}
          · {free ? t("Livraison offerte", "Free delivery", "توصيل مجاني") : money(deliveryFee)}
        </span>
        <ChevronRight className="dir end" />
      </button>

      <section className="reviews">
        <div className="spread">
          <h3>{t("Avis clients", "Customer reviews", "تقييمات العملاء")}</h3>
          {reviews.length > 0 && (
            <span className="rating-summary row">
              <Star fill="currentColor" /> {avg.toFixed(1)} · {reviews.length}
            </span>
          )}
        </div>
        {reviews.length === 0 ? (
          <p>{t("Aucun avis publié pour le moment.", "No reviews yet.", "لا توجد تقييمات بعد.")}</p>
        ) : (
          <>
          <div className="row wrap" style={{ gap: 8, marginBottom: 10, alignItems: "center" }}>
            <select value={reviewStarFilter} onChange={(e) => setReviewStarFilter(Number(e.target.value))} aria-label={t("Filtrer par note", "Filter by stars", "فلتر حسب التقييم")} style={{ width: "auto" }}>
              <option value={0}>{t("Toutes les notes", "All ratings", "كل التقييمات")}</option>
              {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} ★</option>)}
            </select>
            <label className="row chip sm" style={{ gap: 5, cursor: "pointer" }}>
              <input type="checkbox" checked={reviewOnlyPhotos} onChange={(e) => setReviewOnlyPhotos(e.target.checked)} />
              {t("Avec photos", "With photos", "مع صور")}
            </label>
            <button type="button" className={"chip sm " + (reviewSortHelpful ? "active" : "")} onClick={() => setReviewSortHelpful((v) => !v)}>
              {t("Trier par utilité", "Sort by helpful", "الأكثر فائدة")}
            </button>
            <small className="soft-text">{filteredReviews.length}/{reviews.length}</small>
          </div>
          <div className="review-list">
            {filteredReviews.map((review) => (
              <article key={review.id} className="review">
                <div className="spread">
                  <b>{review.authorName}</b>{review.isVerified && <span className="verified-review-tag">✓ {t("Achat vérifié", "Verified purchase", "شراء موثّق")}</span>}
                  <span className="stars" aria-label={`${review.rating}/5`}>
                    {Array.from({ length: 5 }).map((_, index) => (
                      <Star key={index} size={14} fill={index < review.rating ? "currentColor" : "none"} />
                    ))}
                  </span>
                </div>
                {review.title && <strong>{review.title}</strong>}
                <p>{review.body}</p>
                {review.images && review.images.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "6px 0" }}>
                    {review.images.map((raw) => {
                      const src = safeImageUrl(raw);
                      if (!src) return null;
                      return (
                        <a key={src} href={src} target="_blank" rel="noopener noreferrer" aria-label={t("Voir la photo de l'avis", "View review photo", "عرض صورة التقييم")}>
                          <img src={src} alt="" loading="lazy" style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 8, border: "1px solid rgba(0,0,0,.12)" }} />
                        </a>
                      );
                    })}
                  </div>
                )}
                <div className="row wrap" style={{ justifyContent: "space-between", marginTop: 6, alignItems: "center" }}>
                  <small>{formatDate(review.createdAt, langKey)}</small>
                  <button
                    type="button"
                    className="chip sm"
                    disabled={votedIds.includes(review.id)}
                    onClick={() => void handleHelpfulVote(review.id)}
                  >
                    👍 {t("Utile", "Helpful", "مفيد")} ({helpfulMap[review.id] ?? review.helpfulCount ?? 0})
                  </button>
                </div>
              </article>
            ))}
          </div>
          </>
        )}

        <details className="review-form-wrap">
          <summary>{t("Laisser un avis", "Write a review", "اكتب تقييما")}</summary>
          {submitted && (
            <p className="form-success" role="status">
              {t("Avis envoyé. Il apparaîtra après validation.", "Review sent. It will appear after moderation.", "تم إرسال التقييم. سيظهر بعد المراجعة.")}
            </p>
          )}
          <form className="stack review-form" onSubmit={onReviewSubmit}>
            <label>
              {t("Votre nom", "Your name", "اسمك")}
              <input value={author} onChange={(e) => setAuthor(e.target.value)} required minLength={2} maxLength={80} autoComplete="name" />
            </label>
            <div className="adm-form-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <label>
                {t("N° commande (vérifié)", "Order no. (verified)", "رقم الطلب (للتوثيق)")}
                <input value={reviewOrderNumber} onChange={(e) => setReviewOrderNumber(e.target.value)} dir="ltr" placeholder="NP-… (optionnel)" maxLength={32} />
              </label>
              <label>
                {t("Téléphone commande", "Order phone", "هاتف الطلب")}
                <input value={reviewPhone} onChange={(e) => setReviewPhone(e.target.value)} dir="ltr" placeholder="0550…" maxLength={20} />
              </label>
            </div>
            <div>
              <span className="field-label">{t("Note", "Rating", "التقييم")}</span>
              <div className="star-picker" role="radiogroup" aria-label={t("Note", "Rating", "التقييم")}>
                {[1, 2, 3, 4, 5].map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={rating === value}
                    aria-label={`${value}/5`}
                    onClick={() => setRating(value)}
                  >
                    <Star fill={value <= rating ? "currentColor" : "none"} />
                  </button>
                ))}
              </div>
            </div>
            <label>
              {t("Titre (optionnel)", "Title (optional)", "العنوان (اختياري)")}
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
            </label>
            <label>
              {t("Votre avis", "Your review", "تقييمك")}
              <textarea value={body} onChange={(e) => setBody(e.target.value)} required minLength={5} maxLength={1500} rows={3} />
            </label>
            {ctx.capabilities.photoReviews && (
              <label>
                {t("Photos (optionnel, jusqu'à 4 photos de 2 Mo max)", "Photos (optional, up to 4 photos, 2 MB max)", "صور (اختياري، حتى 4 صور بحجم أقصى 2 م.ب)")}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/avif"
                  multiple
                  onChange={(e) => setReviewFiles(Array.from(e.target.files || []).slice(0, 4))}
                />
              </label>
            )}
            {reviewFiles.length > 0 && (
              <small className="soft-text">{t(`${reviewFiles.length} photo(s) sélectionnée(s)`, `${reviewFiles.length} photo(s) selected`, `${reviewFiles.length} صورة محددة`)}</small>
            )}
            <button type="submit" className="cta" disabled={reviewMutation.isPending} aria-busy={reviewMutation.isPending}>
              {reviewMutation.isPending
                ? t("Envoi…", "Sending…", "جارٍ الإرسال…")
                : t("Envoyer l’avis", "Submit review", "إرسال التقييم")}
            </button>
          </form>
        </details>
      </section>

      {related.length > 0 && (
        <section>
          <h3>{t("À découvrir aussi", "You might also like", "قد يعجبك أيضا")}</h3>
          <div className="stack related-list">
            {related.map((item) => (
              <div key={item.id} className="row">
                <MiniProduct product={item} />
                <button
                  type="button"
                  className="round"
                  aria-label={t("Voir", "View", "عرض")}
                  onClick={() => viewProduct(item.id)}
                >
                  <ChevronRight className="dir" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function RestockAlertBox({ productId }: { productId: string }) {
  const { t } = useStorefront();
  const toast = useToast();
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    const cleanPhone = normalizeAlgerianPhone(phone);
    if (!cleanPhone) {
      setErr(t("Entrez un numéro mobile algérien valide (0X XX XX XX XX).", "Enter a valid Algerian mobile number (0X XX XX XX XX).", "أدخل رقم هاتف جزائري صحيح."));
      return;
    }
    setBusy(true);
    try {
      const res = await requestRestockAlert(productId, cleanPhone);
      setDone(true);
      toast.push(
        res.alreadyRegistered
          ? t("Vous êtes déjà inscrit pour une alerte sur ce produit.", "You are already registered for this alert.", "أنت مسجل بالفعل لهذا التنبيه.")
          : t("Nous vous préviendrons dès le réapprovisionnement.", "We will let you know as soon as this product is back in stock.", "سنعلمك فور توفر المنتج مجددا."),
      );
    } catch (error) {
      setErr(error instanceof Error ? error.message : t("Impossible d'envoyer la demande.", "Could not submit request.", "تعذر إرسال الطلب."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="soft restock-box">
      {done ? (
        <p className="row restock-done">
          <Bell />
          {t("Alerte activée pour ce numéro.", "Stock alert enabled for this number.", "تم تفعيل التنبيه لهذا الرقم.")}
        </p>
      ) : (
        <form className="stack restock-form" onSubmit={submit}>
          <b>{t("Prévenez-moi en cas de retour en stock", "Notify me when back in stock", "أعلمني عند توفر المنتج")}</b>
          <p className="soft-text">
            {t(
              "Laissez votre numéro mobile : notre équipe vous contacte dès le réapprovisionnement.",
              "Leave your mobile number and our team will contact you as soon as stock arrives.",
              "اترك رقم هاتفك وسيتصل بك فريقنا فور وصول المخزون.",
            )}
          </p>
          <div className="row restock-input-row">
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0550 12 34 56"
              dir="ltr"
              aria-label={t("Numéro de téléphone", "Mobile number", "رقم الهاتف")}
              required
              maxLength={20}
            />
            <button type="submit" className="chip" disabled={busy} aria-busy={busy}>
              <Bell />
              {busy ? t("Envoi…", "Sending…", "جارٍ الإرسال…") : t("M'alerter", "Notify me", "أعلمني")}
            </button>
          </div>
          {err && <p className="form-error" role="alert">{err}</p>}
        </form>
      )}
    </div>
  );
}
