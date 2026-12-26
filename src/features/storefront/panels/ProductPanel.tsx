import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, Bell, Check, ChevronRight, Share2, ShoppingBag, Star, Truck } from "lucide-react";
import PriceAlertBox from "../PriceAlertBox";
import { useStorefront } from "../StorefrontContext";
import { CompareButton, FavButton, MiniProduct, Price, ProductImage, StockLabel } from "../parts";
import { useToast } from "../../../components/Toast";
import { requestRestockAlert, submitReview } from "../../../lib/storefrontApi";
import { normalizeAlgerianPhone } from "../../../lib/security";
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
  const [linkCopied, setLinkCopied] = useState(false);
  const product = productOverride ?? currentProduct;
  useEffect(() => setActiveImage(null), [product?.id]);

  const reviewMutation = useMutation({
    mutationFn: submitReview,
    onSuccess: (data) => {
      setSubmitted(true);
      setAuthor("");
      setTitle("");
      setBody("");
      setRating(5);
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
  const galleryImages = [product.imageUrl, ...product.gallery].filter(Boolean) as string[];
  const avg = reviews.length ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length : 0;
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
        <ProductImage product={product} src={activeImage ?? product.imageUrl} />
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
      <Price product={product} />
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
      <button type="button" className="cta" disabled={product.stock <= 0 && !product.preorderEnabled} onClick={() => addToCart([product.id])}>
        <ShoppingBag />
        {product.stock > 0
          ? t("Ajouter au panier", "Add to bag", "أضف إلى السلة")
          : product.preorderEnabled
            ? t("Précommander (sur commande)", "Pre-order", "طلب مسبق")
            : t("Indisponible", "Unavailable", "غير متوفر")}
      </button>
      {product.stock <= 0 && !product.preorderEnabled && <RestockAlertBox key={product.id} productId={product.id} />}
      <PriceAlertBox key={`pa-${product.id}`} productId={product.id} currentPrice={product.price} />
      <div className="soft product-assurances">
        <span>
          {t(`Garantie ${product.warrantyMonths} mois`, `${product.warrantyMonths}-month warranty`, `ضمان ${product.warrantyMonths} شهرا`)}
        </span>
        <span>{t("Référence", "SKU", "المرجع")} {product.sku}</span>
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
          <div className="review-list">
            {reviews.map((review) => (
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
                <small>{formatDate(review.createdAt, langKey)}</small>
              </article>
            ))}
          </div>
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
