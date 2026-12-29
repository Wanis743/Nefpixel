import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, Download, LockKeyhole, ShieldCheck, ShoppingBag, Tag, X } from "lucide-react";
import { useStorefront } from "../StorefrontContext";
import DeliveryFields from "../DeliveryFields";
import { useToast } from "../../../components/Toast";
import { placeOrder, type PlaceOrderInput } from "../../../lib/storefrontApi";
import { trackMetaEvent } from "../../../lib/metaPixel";
import type { PaymentMethod, PlaceOrderResult } from "../../../lib/types";
import { errorMessage } from "../../../lib/supabase";
import { effectiveStock, timbreFor } from "../../../lib/pricing";
import { slugify } from "../../../lib/format";
import {
  clearCheckoutIdempotencyKey,
  getCheckoutIdempotencyKey,
  isValidEmail,
  normalizeAlgerianPhone,
  stripControl,
} from "../../../lib/security";

export default function CheckoutPanel() {
  const ctx = useStorefront();
  const {
    bag,
    cartSubtotal,
    cartCount,
    deliveryFee,
    discountTotal,
    orderTotal,
    settings,
    address,
    currentWilaya,
    currentCityName,
    promo,
    promoCode,
    promoLoading,
    applyPromo,
    clearPromo,
    clearCart,
    t,
    langKey,
    money,
    openTrack,
    closePanel,
    capabilities,
    productById,
  } = ctx;
  const toast = useToast();
  const queryClient = useQueryClient();

  const enabledMethods = [
    settings.codEnabled && "cod",
    settings.cibEnabled && "cib",
    settings.edahabiaEnabled && "edahabia",
    settings.bankTransferEnabled && "bank_transfer",
  ].filter(Boolean) as PaymentMethod[];
  const methodLabels: Record<PaymentMethod, [string, string, string]> = {
    cod: ["Paiement à la livraison", "Cash on delivery", "الدفع عند الاستلام"],
    cib: ["CIB", "CIB", "CIB"],
    edahabia: ["Edahabia", "Edahabia", "Edahabia"],
    bank_transfer: ["Virement bancaire", "Bank transfer", "تحويل بنكي"],
  };

  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [street, setStreet] = useState("");
  const [notes, setNotes] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(enabledMethods[0] ?? "cod");
  const [promoInput, setPromoInput] = useState("");
  const [formError, setFormError] = useState("");
  const [result, setResult] = useState<PlaceOrderResult | null>(null);
  const [preparingOrder, setPreparingOrder] = useState(false);

  useEffect(() => {
    if (!enabledMethods.includes(paymentMethod) && enabledMethods.length) {
      setPaymentMethod(enabledMethods[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.codEnabled, settings.cibEnabled, settings.edahabiaEnabled, settings.bankTransferEnabled]);

  const mutation = useMutation({
    mutationFn: (p: PlaceOrderInput) => placeOrder(p, { allowTrackingFields: capabilities.extendedCatalog }),
    onSuccess: (data, variables) => {
      clearCheckoutIdempotencyKey(variables.idempotency_key);
      setResult(data);
      trackMetaEvent("Purchase", { content_ids: variables.items.map((i) => i.variant_id || i.product_id), content_type: "product", value: data.total, currency: "DZD", num_items: variables.items.reduce((s, i) => s + i.quantity, 0) }, data.capiEventId || undefined, { user: { phone: normalizeAlgerianPhone(phone) || undefined, email: emailClean || undefined } });
      // Remember the reference on this device so the tracking page can prefill it.
      try {
        const cleanPhone = normalizeAlgerianPhone(phone);
        if (cleanPhone) {
          sessionStorage.setItem("np-last-order", JSON.stringify({ orderNumber: data.orderNumber, phone: cleanPhone }));
        }
      } catch {
        /* storage can be unavailable in private mode */
      }
      clearCart();
      setPromoInput("");
      setFormError("");
      void queryClient.invalidateQueries({ queryKey: ["storefront"] });
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
      toast.push(t("Commande enregistrée.", "Order placed successfully.", "تم تسجيل الطلب بنجاح."));
    },
    onError: (err) => {
      const message = errorMessage(err);
      setFormError(message);
      toast.push(message, "error");
    },
  });

  if (result) {
    const method = methodLabels[result.paymentMethod];
    return (
      <div className="stack order-success">
        <div className="success-mark" aria-hidden="true">
          <Check />
        </div>
        <h2>{t("Merci pour votre commande !", "Thank you for your order!", "شكرا على طلبك!")}</h2>
        <p>
          {t(
            "Notre équipe vous contactera pour confirmer la livraison. Conservez votre numéro de commande : aucun compte n’a été créé.",
            "Our team will contact you to confirm delivery. Keep your order number — no account was created.",
            "سيتصل بك فريقنا لتأكيد التوصيل. احتفظ برقم طلبك — لم يتم إنشاء أي حساب.",
          )}
        </p>
        <div className="soft order-receipt">
          <div className="spread">
            <span>{t("Numéro de commande", "Order number", "رقم الطلب")}</span>
            <b dir="ltr">{result.orderNumber}</b>
          </div>
          <div className="spread">
            <span>{t("Total", "Total", "المجموع")}</span>
            <b>{money(result.total)}</b>
          </div>
          <div className="spread">
            <span>{t("Paiement", "Payment", "الدفع")}</span>
            <b>{t(method[0], method[1], method[2])}</b>
          </div>
          <div className="spread">
            <span>{t("Sous-total", "Subtotal", "المجموع الجزئي")}</span>
            <span>{money(result.subtotal)}</span>
          </div>
          {result.discountTotal > 0 && (
            <div className="spread">
              <span>{t("Remise", "Discount", "الخصم")}</span>
              <span>−{money(result.discountTotal)}</span>
            </div>
          )}
          <div className="spread">
            <span>{t("Livraison", "Delivery", "التوصيل")}</span>
            <span>{money(result.deliveryFee)}</span>
          </div>
          {(result.timbreAmount ?? 0) > 0 && (
            <div className="spread">
              <span>{t("Timbre fiscal", "Stamp duty", "الطابع الجبائي")}</span>
              <span>{money(result.timbreAmount ?? 0)}</span>
            </div>
          )}
        </div>
        <button type="button" className="cta" onClick={openTrack}>
          {t("Suivre ma commande", "Track my order", "تتبع طلبي")}
          <ArrowRight className="dir" />
        </button>
        <button type="button" onClick={closePanel}>
          {t("Continuer mes achats", "Keep shopping", "متابعة التسوق")}
        </button>
      </div>
    );
  }

  if (!cartCount) {
    return (
      <div className="empty">
        <ShoppingBag />
        {t("Votre panier est vide.", "Your bag is empty.", "سلتك فارغة.")}
        <button type="button" className="cta" onClick={closePanel}>
          {t("Découvrir le catalogue", "Browse products", "تصفح المنتجات")}
        </button>
      </div>
    );
  }

  const normalizedPhone = normalizeAlgerianPhone(phone) ?? "";
  const emailClean = email.trim().toLowerCase();
  const needsAddress = !address.relay && !address.pickup;
  const selectedMethodLabel = methodLabels[paymentMethod];
  const timbrePreview = timbreFor(settings, paymentMethod, Math.max(0, cartSubtotal - discountTotal) + deliveryFee);
  const totalWithTimbre = orderTotal + timbrePreview;

  function validate(): string {
    if (stripControl(fullName, 120).length < 2) {
      return t("Veuillez saisir votre nom complet.", "Please enter your full name.", "يرجى إدخال اسمك الكامل.");
    }
    if (!normalizedPhone) {
      return t(
        "Numéro invalide. Exemple : 0550 12 34 56 ou +213550123456.",
        "Invalid phone number. Example: 0550 12 34 56 or +213550123456.",
        "رقم هاتف غير صالح. مثال: 0550 12 34 56 أو 213550123456+.",
      );
    }
    if (emailClean && !isValidEmail(emailClean)) {
      return t("Adresse e-mail invalide.", "Please enter a valid email address.", "يرجى إدخال بريد إلكتروني صالح.");
    }
    if (!currentWilaya) {
      return t("Veuillez choisir une wilaya.", "Please choose a wilaya.", "يرجى اختيار ولاية.");
    }
    if (!address.cityId && !address.pickup) {
      return t("Veuillez choisir votre commune.", "Please choose your municipality.", "يرجى اختيار البلدية.");
    }
    if (needsAddress && stripControl(street, 300).length < 5) {
      return t("Veuillez saisir votre adresse complète.", "Please enter your full street address.", "يرجى إدخال عنوانك الكامل.");
    }
    if (!enabledMethods.length) {
      return t(
        "Aucun moyen de paiement n’est actif. Contactez-nous pour finaliser la commande.",
        "No payment method is active. Contact us to complete your order.",
        "لا توجد طريقة دفع نشطة. اتصل بنا لإتمام الطلب.",
      );
    }
    for (const entry of bag) {
      if (entry.quantity > effectiveStock(entry.product, entry.variant, productById) && !entry.product.preorderEnabled) {
        return t(
          `Stock insuffisant pour ${entry.product.name}.`,
          `Not enough stock for ${entry.product.name}.`,
          `المخزون غير كافٍ لـ ${entry.product.name}.`,
        );
      }
    }
    return "";
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (mutation.isPending || preparingOrder) return;
    const problem = validate();
    if (problem) {
      setFormError(problem);
      toast.push(problem, "error");
      return;
    }
    setFormError("");
    setPreparingOrder(true);
    const payload: PlaceOrderInput = {
      customer: {
        full_name: stripControl(fullName, 120),
        phone: normalizedPhone,
        email: emailClean || undefined,
        wilaya_code: address.wilayaCode,
        ...(address.cityId ? { city_id: address.cityId } : {}),
        address: needsAddress
          ? stripControl(street, 300)
          : address.pickup
            ? "Retrait en magasin"
            : `Relay pickup${currentCityName ? ` — ${stripControl(currentCityName, 80)}` : ""}`,
      },
      delivery: { method: address.pickup ? "pickup" : address.relay ? "relay" : "home" },
      items: bag.map((entry) => ({ product_id: entry.product.id, quantity: entry.quantity, ...(entry.variant ? { variant_id: entry.variant.id } : {}) })),
      ...(capabilities.extendedCatalog
        ? { fbp: readCookieSafe("_fbp"), fbc: readCookieSafe("_fbc") }
        : {}),
      promo_code: promo?.valid ? promo.code ?? promoCode : null,
      payment_method: paymentMethod,
      notes: stripControl(notes, 500) || undefined,
    };
    try {
      const idempotencyKey = await getCheckoutIdempotencyKey(payload);
      mutation.mutate({ ...payload, idempotency_key: idempotencyKey });
    } catch (err) {
      const message = errorMessage(err);
      setFormError(message);
      toast.push(message, "error");
    } finally {
      setPreparingOrder(false);
    }
  }

  function downloadSummary() {
    const lines = [
      `${settings.storeName} — ${t("Récapitulatif", "Order summary", "ملخص الطلب")}`,
      `${t("Date", "Date", "التاريخ")}: ${new Date().toLocaleString(langKey === "ar" ? "ar-DZ" : langKey === "en" ? "en-GB" : "fr-DZ")}`,
      "",
      ...bag.map((entry) => `${entry.quantity} × ${entry.product.name}${entry.variant ? ` (${entry.variant.label})` : ""} — ${money(entry.unitPrice * entry.quantity)}`),
      "",
      `${t("Sous-total", "Subtotal", "المجموع الجزئي")}: ${money(cartSubtotal)}`,
      ...(discountTotal > 0 ? [`${t("Remise", "Discount", "الخصم")} (${promoCode}): −${money(discountTotal)}`] : []),
      `${t("Livraison", "Delivery", "التوصيل")}: ${money(deliveryFee)}`,
      `${t("Timbre fiscal", "Stamp duty", "الطابع الجبائي")}: ${money(timbrePreview)}`,
      `${t("Total", "Total", "المجموع")}: ${money(totalWithTimbre)}`,
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${slugify(settings.storeName) || "order"}-estimate.txt`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  return (
    <form className="stack checkout-form" onSubmit={submit} noValidate>
      <div className="guest-note compact">
        <LockKeyhole />
        <div>
          <b>{t("Commande invité — sans compte", "Guest checkout — no account", "طلب كضيف — بدون حساب")}</b>
          <p>
            {t(
              "Aucun compte client n’est créé. Vos coordonnées servent uniquement à préparer et livrer cette commande.",
              "No customer account is created. Your details are only used to prepare and deliver this order.",
              "لا يتم إنشاء أي حساب عميل. تُستخدم بياناتك فقط لتحضير وتوصيل هذا الطلب.",
            )}
          </p>
        </div>
      </div>
      <section className="checkout-block">
        <h3>{t("1 · Livraison", "1 · Delivery", "1 · التوصيل")}</h3>
        <DeliveryFields />
      </section>

      <section className="checkout-block">
        <h3>{t("2 · Coordonnées", "2 · Contact details", "2 · معلومات الاتصال")}</h3>
        <div className="form-grid two">
          <label>
            {t("Nom complet", "Full name", "الاسم الكامل")}
            <input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              minLength={2}
              maxLength={120}
              autoComplete="name"
            />
          </label>
          <label>
            {t("Téléphone", "Phone", "الهاتف")}
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
              dir="ltr"
              inputMode="tel"
              maxLength={20}
              placeholder="0550 12 34 56"
              autoComplete="tel"
            />
          </label>
        </div>
        <label>
          {t("E-mail (optionnel)", "Email (optional)", "البريد الإلكتروني (اختياري)")}
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            maxLength={254}
            dir="ltr"
          />
        </label>
        {needsAddress ? (
          <label>
            {t("Adresse complète", "Full street address", "العنوان الكامل")}
            <input
              value={street}
              onChange={(e) => setStreet(e.target.value)}
              required
              minLength={5}
              maxLength={300}
              autoComplete="street-address"
            />
          </label>
        ) : (
          <p className="soft pickup-note">
            {address.pickup
              ? t(
                  "Vous retirez votre commande directement à notre magasin sans frais de livraison. Nous vous appelons dès qu’elle est prête.",
                  "Collect your order directly from our store with zero delivery fee. We call you as soon as it is ready.",
                  "تستلم طلبك مباشرة من محلنا بدون رسوم توصيل. نتصل بك فور تجهيزه.",
                )
              : t(
                  "Vous retirez votre commande au point relais de la commune sélectionnée. Nous vous communiquerons l’adresse exacte à la confirmation.",
                  "You will collect your order from the relay office in the selected municipality. We will share the exact address on confirmation.",
                  "ستستلم طلبك من نقطة الاستلام في البلدية المختارة. سنشاركك العنوان الدقيق عند التأكيد.",
                )}
          </p>
        )}
      </section>

      <section className="checkout-block">
        <h3>{t("3 · Paiement", "3 · Payment", "3 · الدفع")}</h3>
        {enabledMethods.length === 0 ? (
          <p className="form-error">
            {t("Aucun moyen de paiement actif.", "No payment method is active.", "لا توجد طريقة دفع نشطة.")}
          </p>
        ) : (
          <div className="payment-options">
            {enabledMethods.map((method) => {
              const label = methodLabels[method];
              return (
                <label key={method} className={"payment-option " + (paymentMethod === method ? "selected" : "")}>
                  <input
                    type="radio"
                    name="payment_method"
                    value={method}
                    checked={paymentMethod === method}
                    onChange={() => setPaymentMethod(method)}
                  />
                  <span>{t(label[0], label[1], label[2])}</span>
                </label>
              );
            })}
          </div>
        )}
        {paymentMethod !== "cod" && (
          <small>
            {t(
              "Le paiement en ligne n’est pas débité automatiquement : notre équipe vous contacte pour le finaliser.",
              "Online payment is not charged automatically: our team will contact you to complete it.",
              "الدفع الإلكتروني لا يتم خصمه تلقائيا: سيتصل بك فريقنا لإتمامه.",
            )}
          </small>
        )}
      </section>

      <section className="checkout-block">
        <h3>{t("4 · Code promo", "4 · Promo code", "4 · رمز الخصم")}</h3>
        {promo?.valid ? (
          <div className="promo-applied spread soft">
            <div>
              <b>{promo.code}</b>
              <small>
                {promo.name} · −{money(discountTotal)}
              </small>
            </div>
            <button type="button" className="round" aria-label={t("Retirer", "Remove", "إزالة")} onClick={clearPromo}>
              <X />
            </button>
          </div>
        ) : (
          <div className="row promo-row">
            <input
              value={promoInput}
              onChange={(e) => setPromoInput(e.target.value.toUpperCase().slice(0, 24))}
              placeholder={t("Code promo", "Promo code", "رمز الخصم")}
              aria-label={t("Code promo", "Promo code", "رمز الخصم")}
              dir="ltr"
              maxLength={24}
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="chip"
              disabled={promoLoading || !promoInput.trim()}
              aria-busy={promoLoading}
              onClick={async () => {
                const ok = await applyPromo(promoInput);
                if (!ok) toast.push(t("Code promo invalide.", "Promo code could not be applied.", "رمز الخصم غير صالح."), "error");
              }}
            >
              <Tag />
              {promoLoading
                ? t("Vérification…", "Checking…", "جارٍ التحقق…")
                : t("Appliquer", "Apply", "تطبيق")}
            </button>
          </div>
        )}
        {promo && !promo.valid && promoCode && <small className="form-error">{promo.message}</small>}
        {promoLoading && <small>{t("Vérification…", "Checking…", "جارٍ التحقق…")}</small>}
      </section>

      <section className="checkout-block">
        <label>
          {t("Note pour la livraison (optionnel)", "Delivery note (optional)", "ملاحظة للتوصيل (اختياري)")}
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={500} />        </label>
      </section>

      <div className="soft checkout-summary">
        <div className="spread">
          <span>{t("Sous-total", "Subtotal", "المجموع الجزئي")}</span>
          <b>{money(cartSubtotal)}</b>
        </div>
        {discountTotal > 0 && (
          <div className="spread discount-row">
            <span>{t("Remise", "Discount", "الخصم")}</span>
            <b>−{money(discountTotal)}</b>
          </div>
        )}
        <div className="spread">
          <span>{t("Livraison", "Delivery", "التوصيل")}</span>
          <b>{money(deliveryFee)}</b>
        </div>
        {timbrePreview > 0 && (
          <div className="spread">
            <span>{t("Timbre fiscal (paiement espèces)", "Stamp duty (cash payment)", "الطابع الجبائي (الدفع نقدا)")}</span>
            <b>{money(timbrePreview)}</b>
          </div>
        )}
        <div className="spread total-row">
          <strong>{t("Total", "Total", "المجموع")}</strong>
          <strong>{money(totalWithTimbre)}</strong>
        </div>
      </div>

      {formError && (
        <p className="form-error" role="alert">
          {formError}
        </p>
      )}
      <button type="submit" className="cta" disabled={mutation.isPending || preparingOrder || !enabledMethods.length} aria-busy={mutation.isPending || preparingOrder}>
        {preparingOrder ? t("Préparation…", "Preparing…", "جارٍ التحضير…") : mutation.isPending
          ? t("Envoi en cours…", "Placing order…", "جارٍ إرسال الطلب…")
          : t("Confirmer la commande", "Place order", "تأكيد الطلب")}
        <ArrowRight className="dir" />
      </button>
      <small className="secure-note row">
        <ShieldCheck />
        {t(
          "Prix, stock, remises et frais de livraison sont revérifiés par le serveur. Commande protégée contre les doublons.",
          "Prices, stock, discounts and delivery fees are re-verified server-side. Duplicate submissions are blocked.",
          "يتم التحقق من الأسعار والمخزون والخصومات ورسوم التوصيل من الخادم، مع منع تكرار الطلب.",
        )}
      </small>
      <button type="button" className="row download-estimate" onClick={downloadSummary}>
        <Download />
        {t("Télécharger l’estimation", "Download estimate", "تحميل التقدير")}
      </button>
      <small>
        {t("Moyens de paiement", "Payment method", "طريقة الدفع")}: {t(selectedMethodLabel[0], selectedMethodLabel[1], selectedMethodLabel[2])}
      </small>
    </form>
  );
}

function readCookieSafe(name: string): string {
  if (typeof document === "undefined") return "";
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]).slice(0, 120) : "";
}
