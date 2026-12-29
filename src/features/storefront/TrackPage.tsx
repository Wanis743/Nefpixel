import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  X,
  Check,
  Clock3,
  Copy,
  MapPin,
  PackageSearch,
  Phone,
  ShieldCheck,
  Truck,
} from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import { ORDER_STEPS, paymentLabel, statusLabel } from "./orderStatus";
import { cancelGuestOrder, requestRma, trackOrder, trackRma } from "../../lib/storefrontApi";
import { useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "../../lib/supabase";
import { formatDate, formatDateTime, localized } from "../../lib/format";
import { normalizeAlgerianPhone, safeImageUrl, safeMailto, safeTelHref, safeWhatsAppUrl } from "../../lib/security";
import type { OrderStatus, TrackedOrder } from "../../lib/types";
import { useToast } from "../../components/Toast";
import { applySeoHead } from "../../lib/seoHead";
import type { OrderDocument } from "../../lib/orderDoc";
import type { SerialWarrantyResult } from "../../lib/types";

const LAST_ORDER_KEY = "np-last-order";
const ORDER_NUMBER_RE = /^NP-[0-9]{4}-[A-Z0-9]{5,10}$/;
const REFRESH_MS = 35_000;

function readLastOrder(): { orderNumber: string; phone: string } | null {
  try {
    const raw = sessionStorage.getItem(LAST_ORDER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { orderNumber?: unknown; phone?: unknown };
    const orderNumber = String(parsed.orderNumber ?? "").toUpperCase();
    const phone = String(parsed.phone ?? "");
    return orderNumber && phone ? { orderNumber, phone } : null;
  } catch {
    return null;
  }
}

function addDays(value: string | null | undefined, days: number): Date | null {
  if (!value) return null;
  const base = new Date(value);
  if (Number.isNaN(base.getTime())) return null;
  const next = new Date(base);
  next.setDate(next.getDate() + days);
  return next;
}

export default function TrackPage() {
  const ctx = useStorefront();
  const { t, langKey, money, settings } = ctx;
  const toast = useToast();
  const remembered = useMemo(readLastOrder, []);
  const [orderNumber, setOrderNumber] = useState(remembered?.orderNumber ?? "");
  const [phone, setPhone] = useState(remembered?.phone ?? "");
  const [formError, setFormError] = useState("");
  const [submitted, setSubmitted] = useState<{ number: string; phone: string } | null>(
    remembered ? { number: remembered.orderNumber, phone: remembered.phone } : null,
  );
  const [copied, setCopied] = useState(false);
  const [cancelConfirm, setCancelConfirm] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const queryClient = useQueryClient();

  const query = useQuery<TrackedOrder | null>({
    queryKey: ["track", submitted?.number, submitted?.phone],
    queryFn: () => trackOrder(submitted!.number, submitted!.phone),
    enabled: Boolean(submitted),
    retry: false,
    refetchInterval: submitted ? REFRESH_MS : false,
    refetchOnWindowFocus: true,
  });

  const tracked = query.data ?? null;
  const notFound = query.isSuccess && tracked === null;

  useEffect(() => {
    applySeoHead({
      title: `${t("Suivre ma commande", "Track your order", "تتبع طلبك")} · ${settings.storeName}`,
      description: t("Suivez votre commande NEFPIXEL, vérifiez la garantie de votre matériel et téléchargez vos factures et avoirs.", "Track your NEFPIXEL order, check hardware warranty by serial number and download your invoices and credit notes.", "تتبع طلبك من NEFPIXEL وتحقق من ضمان قطع الحاسوب برقمها التسلسلي وحمّل فواتيرك وإشعاراتك الدائنة."),
      canonicalPath: "/track",
      lang: langKey,
    });
  }, [t, settings.storeName, langKey]);

  // Sync the URL so a tracking view can be shared or refreshed.
  useEffect(() => {
    if (!submitted) return;
    const url = new URL(window.location.href);
    url.searchParams.set("order", submitted.number);
    window.history.replaceState(null, "", url.toString());
  }, [submitted]);

  function submit(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    const cleanNumber = orderNumber.trim().toUpperCase();
    const cleanPhone = normalizeAlgerianPhone(phone);
    if (!ORDER_NUMBER_RE.test(cleanNumber)) {
      setFormError(t("Numéro de commande invalide (ex. NP-2612-7F3A9C2B1D).", "Enter a valid order number (e.g. NP-2612-7F3A9C2B1D).", "رقم طلب غير صالح (مثال: NP-2612-7F3A9C2B1D)."));
      return;
    }
    if (!cleanPhone) {
      setFormError(t("Numéro de téléphone invalide. Exemple : 0550 12 34 56.", "Enter a valid Algerian mobile number (e.g. 0550 12 34 56).", "رقم هاتف غير صالح. مثال: 0550 12 34 56."));
      return;
    }
    setOrderNumber(cleanNumber);
    setPhone(cleanPhone);
    if (submitted && submitted.number === cleanNumber && submitted.phone === cleanPhone) {
      void query.refetch();
    } else {
      setSubmitted({ number: cleanNumber, phone: cleanPhone });
    }
  }

  const copyTracking = useCallback(async () => {
    if (!tracked?.trackingNumber) return;
    try {
      await navigator.clipboard.writeText(tracked.trackingNumber);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.push(tracked.trackingNumber, "info");
    }
  }, [tracked?.trackingNumber, toast]);

  const contacts = [
    safeTelHref(settings.contactPhone) && {
      icon: Phone,
      label: settings.contactPhone,
      href: safeTelHref(settings.contactPhone)!,
    },
    safeWhatsAppUrl(settings.whatsapp) && {
      icon: Phone,
      label: "WhatsApp",
      href: safeWhatsAppUrl(settings.whatsapp)!,
    },
    safeMailto(settings.contactEmail) && {
      icon: ArrowRight,
      label: settings.contactEmail,
      href: safeMailto(settings.contactEmail)!,
    },
  ].filter(Boolean) as { icon: typeof Phone; label: string; href: string }[];

  return (
    <main className="shell track-page">
      <header className="track-head">
        <span className="eyebrow-text">{t("Suivi de commande", "Order tracking", "تتبع الطلب")}</span>
        <h1>{t("Suivre ma commande", "Track your order", "تتبع طلبك")}</h1>
        <p>
          {t(
            "Entrez votre numéro de commande et le téléphone utilisé lors de l’achat. Aucun compte n’est nécessaire.",
            "Enter your order number and the phone number used at checkout. No account needed.",
            "أدخل رقم الطلب ورقم الهاتف المستخدم عند الشراء. لا حاجة إلى حساب.",
          )}
        </p>
      </header>

      <form className="track-search soft" onSubmit={submit} noValidate>
        <label>
          {t("Numéro de commande", "Order number", "رقم الطلب")}
          <input
            value={orderNumber}
            onChange={(e) => {
              setOrderNumber(e.target.value.toUpperCase().slice(0, 32));
              setFormError("");
            }}
            placeholder="NP-2612-7F3A9C2B1D"
            dir="ltr"
            maxLength={32}
            autoComplete="off"
            spellCheck={false}
            inputMode="text"
            required
          />
        </label>
        <label>
          {t("Téléphone", "Phone", "الهاتف")}
          <input
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              setFormError("");
            }}
            placeholder="0550 12 34 56"
            dir="ltr"
            inputMode="tel"
            autoComplete="tel"
            maxLength={20}
            required
          />
        </label>
        <button type="submit" className="cta" disabled={query.isFetching && !tracked} aria-busy={query.isFetching}>
          <PackageSearch />
          {query.isFetching && !tracked
            ? t("Recherche…", "Checking…", "جارٍ البحث…")
            : t("Suivre ma commande", "Track order", "تتبع الطلب")}
        </button>
      </form>

      {formError && (
        <p className="form-error track-error" role="alert">
          {formError}
        </p>
      )}

      {notFound && (
        <div className="track-empty soft" role="alert">
          <PackageSearch />
          <div>
            <b>{t("Aucune commande trouvée", "No order found", "لم يتم العثور على الطلب")}</b>
            <p>
              {t(
                "Vérifiez le numéro de commande et le téléphone utilisés lors de la commande. Les deux doivent correspondre.",
                "Check the order number and phone number used at checkout. Both must match the order.",
                "تحقق من رقم الطلب ورقم الهاتف المستخدمين عند الطلب. يجب أن يتطابقا مع الطلب.",
              )}
            </p>
          </div>
        </div>
      )}

      {query.isError && !tracked && (
        <p className="form-error track-error" role="alert">
          {errorMessage(query.error)}
        </p>
      )}

      {tracked && (
        <TrackResult
          tracked={tracked}
          customerPhone={submitted?.phone || phone}
          copied={copied}
          onCopy={copyTracking}
          refreshing={query.isFetching}
          contacts={contacts}
          t={t}
          langKey={langKey}
          money={money}
          cancelConfirm={cancelConfirm}
          setCancelConfirm={setCancelConfirm}
          cancelBusy={cancelBusy}
          onCancelOrder={async () => {
            if (!submitted || cancelBusy) return;
            setCancelBusy(true);
            try {
              const res = await cancelGuestOrder(submitted.number, submitted.phone);
              if (res.ok) {
                setCancelConfirm(false);
                toast.push(t("Votre commande a été annulée.", "Your order has been cancelled.", "تم إلغاء طلبك."));
                await queryClient.invalidateQueries({ queryKey: ["track"] });
                await queryClient.invalidateQueries({ queryKey: ["storefront"] });
              } else {
                toast.push(
                  res.message ||
                    t("Cette commande ne peut plus être annulée en ligne.", "This order can no longer be cancelled online.", "لم يعد بالإمكان إلغاء هذا الطلب عبر الإنترنت."),
                  "error",
                );
                void query.refetch();
              }
            } catch (e) {
              toast.push(errorMessage(e), "error");
            } finally {
              setCancelBusy(false);
            }
          }}
        />
      )}

      <p className="track-foot">
        <ShieldCheck />
        {t(
          "Par sécurité, le suivi n’affiche ni votre adresse complète ni vos notes internes. Le statut se met à jour automatiquement.",
          "For your privacy, tracking never shows your full address or internal notes. The status refreshes automatically.",
          "لحمايتك، لا يعرض التتبع عنوانك الكامل ولا ملاحظاتنا الداخلية. يتم تحديث الحالة تلقائيا.",
        )}
      </p>

      <Link to="/" className="link track-back">
        {t("Retour à la boutique", "Back to the store", "العودة إلى المتجر")}
        <ArrowRight className="dir" />
      </Link>
          <WarrantyLookupBox />
    </main>
  );
}

function TrackResult({
  customerPhone,
  tracked,
  copied,
  onCopy,
  refreshing,
  contacts,
  t,
  langKey,
  money,
  cancelConfirm,
  setCancelConfirm,
  cancelBusy,
  onCancelOrder,
}: {
  customerPhone: string;
  tracked: TrackedOrder;
  copied: boolean;
  onCopy: () => void;
  refreshing: boolean;
  contacts: { icon: typeof Phone; label: string; href: string }[];
  t: (fr: string, en: string, ar: string) => string;
  langKey: "fr" | "en" | "ar";
  money: (n: number) => string;
  cancelConfirm: boolean;
  setCancelConfirm: (v: boolean) => void;
  cancelBusy: boolean;
  onCancelOrder: () => void;
}) {
  const terminal = tracked.status === "cancelled" || tracked.status === "returned";
  const { settings } = useStorefront();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [rmaItemId, setRmaItemId] = useState<number | "">("");
  const [rmaReason, setRmaReason] = useState("");
  const [rmaBusy, setRmaBusy] = useState(false);
  const [docBusy, setDocBusy] = useState<string>("");
  const rmaQuery = useQuery({
    queryKey: ["track-rma", tracked.orderNumber, customerPhone],
    queryFn: () => trackRma(tracked.orderNumber, customerPhone),
    enabled: Boolean(customerPhone),
    retry: false,
  });
  const [creditNotes, setCreditNotes] = useState<OrderDocument[] | null>(null);
  const [cnBusy, setCnBusy] = useState(false);
  const itemOptions = tracked.items.filter((i) => typeof i.id === "number");
  const hasPreorder = tracked.items.some((i) => Boolean(i.is_preorder));

  async function handleDoc(docType: "quote" | "invoice" | "receipt") {
    if (docBusy) return;
    setDocBusy(docType);
    try {
      const { fetchGuestInvoice } = await import("../../lib/storefrontApi");
      const { openOrderDocumentPrint } = await import("../../lib/orderDoc");
      const doc = await fetchGuestInvoice(tracked.orderNumber, customerPhone, docType);
      const opened = openOrderDocumentPrint(doc, langKey);
      if (!opened) toast.push(t("Autorisez l’ouverture de fenêtres pour imprimer.", "Allow pop-ups to print.", "اسمح بفتح النوافذ للطباعة."), "error");
    } catch (err) {
      toast.push(errorMessage(err), "error");
    } finally {
      setDocBusy("");
    }
  }
  async function handleCreditNotes() {
    if (cnBusy) return;
    setCnBusy(true);
    try {
      const { fetchGuestCreditNotes } = await import("../../lib/storefrontApi");
      const docs = await fetchGuestCreditNotes(tracked.orderNumber, customerPhone);
      setCreditNotes(docs);
      if (!docs.length) {
        toast.push(t("Aucun avoir (remboursement) émis sur cette commande.", "No credit note (refund) issued on this order.", "لا يوجد إشعار دائن (استرجاع) على هذا الطلب."));
      }
    } catch (err) {
      toast.push(errorMessage(err), "error");
    } finally {
      setCnBusy(false);
    }
  }

  const pendingExpiryIso = new Date(new Date(tracked.createdAt).getTime() + (settings.pendingOrderExpiryHours || 48) * 3600_000).toISOString();
  const currentStep = ORDER_STEPS.indexOf(tracked.status);
  const stepDate = (status: OrderStatus) => tracked.events.find((e) => e.status === status)?.created_at ?? null;

  let etaFrom: Date | null = null;
  let etaTo: Date | null = null;
  if (tracked.status === "delivered" && tracked.deliveredAt) {
    etaFrom = new Date(tracked.deliveredAt);
    etaTo = etaFrom;
  } else if (!terminal) {
    const base = tracked.status === "shipped" && tracked.shippedAt ? tracked.shippedAt : tracked.createdAt;
    etaFrom = addDays(base, tracked.deliveryDaysMin);
    etaTo = addDays(base, tracked.deliveryDaysMax);
  }

  return (
    <section className="track-result-page" aria-live="polite">
      {!terminal && (
        <section className="soft track-docs" style={{ padding: 16, borderRadius: 12, marginBottom: 14 }}>
          <b style={{ fontSize: 14 }}>{t("Documents de commande", "Order documents", "وثائق الطلب")}</b>
          {hasPreorder && (
            <p className="soft-text" style={{ margin: "6px 0 0", fontSize: 13 }}>
              {t("Cette commande contient un article sur commande (précommande) — le délai de préparation est confirmé par téléphone.", "This order includes a pre-order item — lead time is confirmed by phone.", "يحتوي هذا الطلب على منتج حسب الطلب — يتم تأكيد المدة هاتفياً.")}
            </p>
          )}
          <div className="row wrap" style={{ gap: 8, marginTop: 10 }}>
            <button type="button" className="chip" disabled={Boolean(docBusy)} onClick={() => handleDoc("quote")}>
              {docBusy === "quote" ? "…" : t("Devis (PDF / impression)", "Quote (print / PDF)", "عرض السعر")}
            </button>
            {tracked.status !== "pending" && (
              <button type="button" className="chip" disabled={Boolean(docBusy)} onClick={() => handleDoc("invoice")}>
                {docBusy === "invoice" ? "…" : t("Facture", "Invoice", "فاتورة")}
              </button>
            )}
            {tracked.paymentStatus === "paid" && (
              <button type="button" className="chip" disabled={Boolean(docBusy)} onClick={() => handleDoc("receipt")}>
                {docBusy === "receipt" ? "…" : t("Reçu de paiement", "Payment receipt", "وصل الدفع")}
              </button>
            )}
          </div>
        </section>
      )}

      <section className="soft track-docs" style={{ padding: 14, borderRadius: 12, marginBottom: 14 }}>
        <div className="spread wrap" style={{ gap: 8 }}>
          <b style={{ fontSize: 14 }}>{t("Avoirs & remboursements", "Credit notes & refunds", "الإشعارات الدائنة والاسترجاع")}</b>
          <button type="button" className="chip" disabled={cnBusy} onClick={() => void handleCreditNotes()}>
            {cnBusy ? "…" : t("Voir mes avoirs", "Load my credit notes", "عرض إشعاراتي الدائنة")}
          </button>
        </div>
        {creditNotes && creditNotes.length > 0 && (
          <div className="row wrap" style={{ gap: 8, marginTop: 10 }}>
            {creditNotes.map((cn) => (
              <button
                type="button"
                key={cn.doc_number}
                className="chip"
                onClick={() => {
                  void import("../../lib/orderDoc").then(({ openOrderDocumentPrint }) => openOrderDocumentPrint(cn, langKey));
                }}
              >
                {cn.doc_number} · {money(cn.totals.total)}
              </button>
            ))}
          </div>
        )}
      </section>

      <div className="track-card">
        <div className="spread wrap track-card-head">
          <div>
            <small>{t("Commande", "Order", "الطلب")}</small>
            <h2 dir="ltr">{tracked.orderNumber}</h2>
            <p className="track-placed">
              {t("Passée le", "Placed on", "تم الطلب في")} {formatDateTime(tracked.createdAt, langKey)}
              {refreshing && <span className="track-refreshing"> · {t("Actualisation…", "Refreshing…", "جارٍ التحديث…")}</span>}
            </p>
          </div>
          <span className={`status-pill status-${tracked.status}`}>{statusLabel(tracked.status, t)}</span>
        </div>

        {terminal ? (
          <div className={`track-terminal track-terminal-${tracked.status}`}>
            <b>
              {tracked.status === "cancelled"
                ? t("Cette commande a été annulée.", "This order was cancelled.", "تم إلغاء هذا الطلب.")
                : t("Cette commande a été retournée.", "This order was returned.", "تم إرجاع هذا الطلب.")}
            </b>
            <p>
              {t(
                "Contactez notre équipe si vous avez une question sur ce statut.",
                "Contact our team if you have a question about this status.",
                "تواصل مع فريقنا إذا كان لديك سؤال حول هذه الحالة.",
              )}
            </p>
          </div>
        ) : (
          <>
          {tracked.status === "pending" && (
            <div className="track-cancel-box">
              <p className="soft-text">{t("Réservation valable jusqu’à", "Stock held until", "المخزون محجوز حتى")} <b>{formatDateTime(pendingExpiryIso, langKey)}</b></p>
              {cancelConfirm ? (
                <div className="soft track-cancel-confirm">
                  <b>{t("Confirmer l'annulation de la commande ?", "Confirm cancelling this order?", "تأكيد إلغاء الطلب؟")}</b>
                  <p>{t("Le stock sera libéré immédiatement.", "Stock will be released immediately.", "سيتم تحرير المخزون فورا.")}</p>
                  <div className="row">
                    <button type="button" className="cta" disabled={cancelBusy} aria-busy={cancelBusy} onClick={onCancelOrder}>
                      {cancelBusy ? t("Annulation…", "Cancelling…", "جارٍ الإلغاء…") : t("Oui, annuler", "Yes, cancel", "نعم، إلغاء")}
                    </button>
                    <button type="button" className="chip" disabled={cancelBusy} onClick={() => setCancelConfirm(false)}>
                      {t("Garder la commande", "Keep my order", "الاحتفاظ بالطلب")}
                    </button>
                  </div>
                </div>
              ) : (
                <button type="button" className="chip track-cancel-btn" onClick={() => setCancelConfirm(true)}>
                  <X /> {t("Annuler cette commande", "Cancel this order", "إلغاء هذا الطلب")}
                </button>
              )}
            </div>
          )}
          <ol className="track-steps" aria-label={t("Progression", "Progress", "التقدم")}>
            {ORDER_STEPS.map((step, index) => {
              const state = index < currentStep ? "done" : index === currentStep ? "current" : "todo";
              const when = stepDate(step);
              return (
                <li key={step} className={`track-step ${state}`} aria-current={state === "current" ? "step" : undefined}>
                  <span className="track-step-dot">{state === "done" ? <Check /> : index + 1}</span>
                  <b>{statusLabel(step, t)}</b>
                  <small>{when ? formatDate(when, langKey, { day: "numeric", month: "short" }) : "—"}</small>
                </li>
              );
            })}
          </ol>
          </>
        )}

        {(rmaQuery.data?.length || tracked.status === "delivered") ? (
          <section className="soft track-rma-section" style={{ padding: 14, borderRadius: 12, marginBottom: 14 }}>
            <b>{t("Retours & garantie (RMA)", "Returns & warranty (RMA)", "الإرجاع والضمان (RMA)")}</b>
            {rmaQuery.data?.map((r) => (
              <div key={r.reference} style={{ marginTop: 8, paddingTop: 8, borderTop: "1px solid rgba(0,0,0,0.08)" }}>
                <div className="spread">
                  <code dir="ltr">{r.reference}</code>
                  <span className="chip">{r.status}</span>
                </div>
                {r.productName && <small>{r.productName}</small>}
                {r.customerNote && <p style={{ margin: "4px 0 0" }}>{r.customerNote}</p>}
              </div>
            ))}
            {tracked.status === "delivered" && itemOptions.length > 0 && (
              <form
                className="stack"
                style={{ marginTop: 10 }}
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (rmaBusy || rmaReason.trim().length < 5) return;
                  const chosenId = rmaItemId === "" ? itemOptions[0].id : Number(rmaItemId);
                  if (!chosenId) return;
                  setRmaBusy(true);
                  try {
                    const res = await requestRma({
                      orderNumber: tracked.orderNumber,
                      phone: customerPhone,
                      orderItemId: chosenId,
                      reason: rmaReason,
                    });
                    toast.push(t(`Demande envoyée (${res.reference}).`, `Request sent (${res.reference}).`, `تم إرسال الطلب (${res.reference}).`));
                    setRmaReason("");
                    setRmaItemId("");
                    void queryClient.invalidateQueries({ queryKey: ["track-rma"] });
                  } catch (err) {
                    toast.push(err instanceof Error ? err.message : "Request failed", "error");
                  } finally {
                    setRmaBusy(false);
                  }
                }}
              >
                <label>
                  {t("Article concerné", "Item", "القطعة المعنية")}
                  <select value={rmaItemId} onChange={(e) => setRmaItemId(e.target.value ? Number(e.target.value) : "")}>
                    {itemOptions.map((it) => (
                      <option key={it.id} value={it.id}>{it.product_name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("Motif du retour / problème", "Issue / return reason", "سبب الإرجاع أو العطل")}
                  <textarea rows={3} value={rmaReason} onChange={(e) => setRmaReason(e.target.value)} minLength={5} maxLength={1000} required />
                </label>
                <button type="submit" className="chip" disabled={rmaBusy} aria-busy={rmaBusy}>
                  {rmaBusy ? t("Envoi…", "Sending…", "جارٍ الإرسال…") : t("Envoyer la demande", "Submit request", "إرسال الطلب")}
                </button>
              </form>
            )}
          </section>
        ) : null}

        <div className="track-info-grid">
          <div className="soft track-info">
            <span className="track-info-icon">
              <MapPin />
            </span>
            <small>{t("Livraison", "Delivery", "التوصيل")}</small>
            <b>
              {tracked.wilayaName} · {tracked.cityName}
            </b>
            <span>
              {tracked.deliveryMethod === "relay"
                ? t("Point relais", "Relay office", "نقطة استلام")
                : t("À domicile", "Home delivery", "توصيل إلى المنزل")}
            </span>
          </div>
          <div className="soft track-info">
            <span className="track-info-icon">
              <Clock3 />
            </span>
            <small>
              {tracked.status === "delivered"
                ? t("Livrée le", "Delivered on", "تم التوصيل في")
                : t("Livraison estimée", "Estimated delivery", "التوصيل المتوقع")}
            </small>
            <b>
              {etaFrom && etaTo
                ? etaFrom.toDateString() === etaTo.toDateString()
                  ? formatDate(etaFrom, langKey)
                  : `${formatDate(etaFrom, langKey, { day: "numeric", month: "short" })} – ${formatDate(etaTo, langKey)}`
                : "—"}
            </b>
            <span>
              {tracked.deliveryDaysMin}–{tracked.deliveryDaysMax} {t("jours ouvrables", "working days", "أيام عمل")}
            </span>
          </div>
          <div className="soft track-info">
            <span className="track-info-icon">
              <Truck />
            </span>
            <small>{t("Transporteur", "Carrier", "شركة التوصيل")}</small>
            <b>{tracked.carrier || t("En attente d’expédition", "Not shipped yet", "لم يُرسل بعد")}</b>
            {tracked.trackingNumber ? (
              <button type="button" className="track-copy" onClick={onCopy}>
                <span dir="ltr">{tracked.trackingNumber}</span>
                {copied ? <Check /> : <Copy />}
              </button>
            ) : (
              <span>
                {t(
                  "Le numéro de suivi apparaîtra ici après l’expédition.",
                  "The tracking number will appear here once shipped.",
                  "سيظهر رقم التتبع هنا بعد الإرسال.",
                )}
              </span>
            )}
          </div>
          <div className="soft track-info">
            <span className="track-info-icon">
              <ShieldCheck />
            </span>
            <small>{t("Paiement", "Payment", "الدفع")}</small>
            <b>{paymentLabel(tracked.paymentStatus, t)}</b>
            <span>
              {tracked.paymentMethod === "cod"
                ? t("À la livraison", "Cash on delivery", "عند الاستلام")
                : tracked.paymentMethod === "cib"
                  ? "CIB"
                  : tracked.paymentMethod === "edahabia"
                    ? "Edahabia"
                    : t("Virement bancaire", "Bank transfer", "تحويل بنكي")}
            </span>
          </div>
        </div>
      </div>

      <div className="track-columns">
        <div className="track-card">
          <h3>{t("Articles", "Items", "المنتجات")}</h3>
          <div className="track-items">
            {tracked.items.map((item, index) => {
              const image = safeImageUrl(item.image_url);
              return (
                <div className="track-line" key={`${item.product_name}-${index}`}>
                  <span className="track-thumb">{image ? <img src={image} alt="" /> : <PackageSearch />}</span>
                  <div>
                    <b>{item.product_name}</b>
                    {item.variant_label ? <small style={{ display: "block" }}>{item.variant_label}</small> : null}
                    <small>
                      {item.product_brand} · {item.quantity} × {money(item.unit_price)}
                    </small>
                  </div>
                  <strong>{money(item.line_total)}</strong>
                </div>
              );
            })}
          </div>
          <div className="track-totals">
            <div>
              <span>{t("Sous-total", "Subtotal", "المجموع الجزئي")}</span>
              <b>{money(tracked.subtotal)}</b>
            </div>
            {tracked.discountTotal > 0 && (
              <div className="discount-row">
                <span>
                  {t("Remise", "Discount", "الخصم")}
                  {tracked.promoCode ? ` (${tracked.promoCode})` : ""}
                </span>
                <b>−{money(tracked.discountTotal)}</b>
              </div>
            )}
            <div>
              <span>{t("Livraison", "Delivery", "التوصيل")}</span>
              <b>{tracked.deliveryFee === 0 ? t("Offerte", "Free", "مجاني") : money(tracked.deliveryFee)}</b>
            </div>
            <div className="total-row">
              <strong>{t("Total", "Total", "المجموع")}</strong>
              <strong>{money(tracked.total)}</strong>
            </div>
          </div>
        </div>

        <div className="track-card">
          <h3>{t("Historique", "Timeline", "سجل الطلب")}</h3>
          <ol className="timeline">
            {[...tracked.events].reverse().map((event, index) => (
              <li key={`${event.created_at}-${index}`}>
                <i />
                <div>
                  <b>{event.status ? statusLabel(event.status, t) : t("Mise à jour", "Update", "تحديث")}</b>
                  {event.note && <p>{localized({ en: event.note, fr: event.note, ar: event.note }, langKey)}</p>}
                  <small>{formatDateTime(event.created_at, langKey)}</small>
                </div>
              </li>
            ))}
          </ol>
          {contacts.length > 0 && (
            <div className="track-help">
              <b>{t("Besoin d’aide ?", "Need help?", "تحتاج مساعدة؟")}</b>
              <div className="row wrap">
                {contacts.map((contact) => (
                  <a className="chip" key={contact.href} href={contact.href} target="_blank" rel="noreferrer">
                    <contact.icon />
                    {contact.label}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function WarrantyLookupBox() {
  const { t, langKey } = useStorefront();
  const [serial, setSerial] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SerialWarrantyResult | null>(null);
  const [err, setErr] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    setResult(null);
    setBusy(true);
    try {
      const { lookupSerialWarranty } = await import("../../lib/storefrontApi");
      setResult(await lookupSerialWarranty(serial, phone));
    } catch (error) {
      setErr(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const statusText = (st: string) =>
    st === "active"
      ? t("Sous garantie active", "Under active warranty", "الضمان ساري")
      : st === "expired"
        ? t("Garantie expirée", "Warranty expired", "انتهت فترة الضمان")
        : st === "in_rma"
          ? t("En cours de traitement SAV (RMA)", "In warranty service (RMA)", "قيد المتابعة في مركز الضمان (RMA)")
          : t("Sans durée de garantie enregistrée", "No warranty duration recorded", "لا توجد مدة ضمان مسجلة");

  return (
    <section className="soft" style={{ marginTop: 22, padding: 18, borderRadius: 14 }} aria-label={t("Vérification de garantie", "Warranty check", "التحقق من الضمان")}>
      <h2 className="row" style={{ fontSize: 18, gap: 8, margin: "0 0 6px" }}>
        <ShieldCheck size={20} /> {t("Vérifier une garantie par numéro de série", "Check warranty by serial number", "التحقق من الضمان برقم تسلسلي")}
      </h2>
      <p className="soft-text" style={{ margin: "0 0 12px", fontSize: 13 }}>
        {t("Entrez le numéro de série (S/N) enregistré sur votre facture et le numéro de téléphone utilisé lors de l'achat.", "Enter the serial number (S/N) recorded for your order and the phone number used at purchase.", "أدخل الرقم التسلسلي (S/N) المسجل في طلبك ورقم الهاتف المستخدم عند الشراء.")}
      </p>
      <form className="row wrap" style={{ gap: 8 }} onSubmit={submit}>
        <input
          value={serial}
          onChange={(e) => setSerial(e.target.value)}
          dir="ltr"
          maxLength={80}
          placeholder={t("Numéro de série (ex : SN-...)", "Serial number (e.g. SN-...)", "الرقم التسلسلي (مثال: SN-...)")}
          aria-label={t("Numéro de série", "Serial number", "الرقم التسلسلي")}
          required
          style={{ flex: "1 1 200px" }}
        />
        <input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          dir="ltr"
          inputMode="tel"
          maxLength={20}
          placeholder="0550 12 34 56"
          aria-label={t("Téléphone d'achat", "Purchase phone", "هاتف الشراء")}
          required
          style={{ flex: "1 1 160px" }}
        />
        <button type="submit" className="cta" disabled={busy}>
          {busy ? t("Vérification…", "Checking…", "جارٍ التحقق…") : t("Vérifier", "Check", "تحقق")}
        </button>
      </form>
      {err && <p className="form-error" role="alert" style={{ color: "#d33", marginTop: 10 }}>{err}</p>}
      {result && (
        <div className="soft" style={{ marginTop: 14, padding: 14, borderRadius: 12, display: "grid", gap: 6 }} role="status">
          <div className="spread wrap" style={{ gap: 8 }}>
            <b>{result.brand} · {result.product_name}</b>
            <span className="chip sm active">{statusText(result.warranty_status)}</span>
          </div>
          <small className="soft-text" dir="ltr">S/N: {result.serial_number} · SKU: {result.sku}</small>
          <div style={{ fontSize: 13 }}>
            {t("Achat :", "Purchased:", "الشراء:")} <b>{formatDate(result.purchased_at, langKey)}</b>
            {result.warranty_months > 0 && <> · {t(`${result.warranty_months} mois de garantie`, `${result.warranty_months} months warranty`, `ضمان ${result.warranty_months} شهر`)}</>}
          </div>
          {result.warranty_expires_at && (
            <div style={{ fontSize: 13 }}>
              {t("Garantie jusqu'au :", "Warranty valid until:", "الضمان صالح إلى غاية:")} <b>{formatDate(result.warranty_expires_at, langKey)}</b>
            </div>
          )}
          {result.rma && (
            <div className="chip sm" style={{ marginTop: 4 }}>
              RMA {result.rma.reference} · {statusLabelRma(result.rma.status, t)}
              {result.rma.customer_note ? ` — ${result.rma.customer_note}` : ""}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function statusLabelRma(status: string, t: (fr: string, en: string, ar: string) => string): string {
  const map: Record<string, [string, string, string]> = {
    requested: ["Reçue", "Requested", "تم الاستلام"],
    received: ["Pièce reçue", "Item received", "استلمنا القطعة"],
    inspecting: ["En diagnostic", "Inspecting", "قيد الفحص"],
    replaced: ["Remplacée", "Replaced", "تم الاستبدال"],
    refunded: ["Remboursée", "Refunded", "تم الاسترجاع"],
    rejected: ["Refusée", "Rejected", "مرفوض"],
  };
  const row = map[status] || [status, status, status];
  return t(row[0], row[1], row[2]);
}
