export interface OrderDocument {
  doc_type: "invoice" | "quote" | "receipt";
  doc_number: string;
  issued_at: string;
  valid_until: string | null;
  order_number: string;
  order_status: string;
  created_at: string;
  store: {
    store_name: string;
    legal_name: string;
    address: string;
    contact_phone: string;
    contact_email: string;
    rc_number: string;
    nif_number: string;
    nis_number: string;
    ai_number: string;
    currency: string;
    tax_enabled: boolean;
    tax_rate_percent: number;
  };
  customer: {
    full_name: string;
    phone: string;
    email: string | null;
    wilaya_code: string;
    wilaya_name: string;
    city_name: string;
    address: string;
    delivery_method: string;
  };
  items: {
    name: string;
    sku: string;
    brand: string;
    qty: number;
    unit_price: number;
    line_total: number;
    is_preorder?: boolean;
    preorder_eta_days?: number | null;
  }[];
  totals: {
    subtotal: number;
    discount_total: number;
    promo_code: string | null;
    delivery_fee: number;
    total: number;
    tax_enabled: boolean;
    tax_rate_percent: number;
    tax_base: number;
    tax_amount: number;
  };
  payment: { method: string; status: string };
  carrier: string | null;
  tracking_number: string | null;
  notes: string | null;
}

export function escapeDocHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function docMoney(value: unknown, currency = "DZD"): string {
  const n = Number(value);
  const formatted = Number.isFinite(n)
    ? n.toLocaleString("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: 2 })
    : "0";
  return `${formatted} ${currency || "DZD"}`.replace(/ /g, " ");
}

function docDate(iso: string | null | undefined, lang: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(lang === "ar" ? "ar-DZ" : lang === "en" ? "en-GB" : "fr-FR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

export function docLabels(lang: string) {
  if (lang === "ar") {
    return {
      quote: "عرض أسعار", invoice: "فاتورة", receipt: "وصل دفع",
      number: "رقم المستند", issued: "التاريخ", validUntil: "صالح إلى غاية", refOrder: "رقم الطلب",
      customer: "الزبون", delivery: "التوصيل", methodHome: "توصيل للمنزل", methodRelay: "نقطة استلام", methodPickup: "استلام من المحل (مجاني)",
      product: "المنتج", qty: "الكمية", unit: "سعر الوحدة", totalRow: "المجموع",
      subtotal: "المجموع الفرعي", discount: "التخفيض", deliveryFee: "رسوم التوصيل",
      taxBase: "المجموع خارج الرسوم (HT)", vat: "الرسم على القيمة المضافة (TVA)", totalTtc: "المجموع شامل الرسوم (TTC)", total: "المجموع",
      paymentMethod: "طريقة الدفع", paid: "مدفوع", unpaid: "غير مدفوع", note: "ملاحظة",
      signatureStore: "إمضاء وختم المورد", signatureClient: "توقيع الزبون",
      preorder: "طلب مسبق — حسب الطلب",
    };
  }
  if (lang === "en") {
    return {
      quote: "QUOTATION (DEVIS)", invoice: "INVOICE", receipt: "PAYMENT RECEIPT",
      number: "Document no.", issued: "Issued", validUntil: "Valid until", refOrder: "Order ref.",
      customer: "Customer", delivery: "Delivery", methodHome: "Home delivery", methodRelay: "Relay office", methodPickup: "In-store pickup (free)",
      product: "Item", qty: "Qty", unit: "Unit price", totalRow: "Total",
      subtotal: "Subtotal", discount: "Discount", deliveryFee: "Delivery",
      taxBase: "Subtotal excl. VAT (HT)", vat: "VAT (TVA)", totalTtc: "Total incl. VAT (TTC)", total: "Total",
      paymentMethod: "Payment method", paid: "Paid", unpaid: "Unpaid", note: "Note",
      signatureStore: "Store signature & stamp", signatureClient: "Customer signature",
      preorder: "Pre-order — made to order",
    };
  }
  return {
    quote: "DEVIS", invoice: "FACTURE", receipt: "REÇU DE PAIEMENT",
    number: "N° document", issued: "Date d’émission", validUntil: "Valable jusqu’au", refOrder: "N° commande",
    customer: "Client", delivery: "Livraison", methodHome: "Livraison à domicile", methodRelay: "Point relais", methodPickup: "Retrait en magasin (gratuit)",
    product: "Désignation", qty: "Qté", unit: "P.U.", totalRow: "Montant",
    subtotal: "Sous-total", discount: "Remise", deliveryFee: "Livraison",
    taxBase: "Total HT", vat: "TVA", totalTtc: "Total TTC", total: "Total",
    paymentMethod: "Mode de paiement", paid: "Payé", unpaid: "Non payé", note: "Remarque",
    signatureStore: "Cachet et signature du fournisseur", signatureClient: "Signature du client",
    preorder: "Sur commande",
  };
}

export function renderOrderDocumentHtml(doc: OrderDocument, lang = "fr"): string {
  const L = docLabels(lang);
  const rtl = lang === "ar";
  const cur = doc.store.currency || "DZD";
  const money = (v: unknown) => docMoney(v, cur);
  const title = L[doc.doc_type] || L.invoice;

  const methodLabel =
    doc.customer.delivery_method === "pickup"
      ? L.methodPickup
      : doc.customer.delivery_method === "relay"
        ? L.methodRelay
        : L.methodHome;

  const legalIds = [
    doc.store.rc_number ? `RC : ${escapeDocHtml(doc.store.rc_number)}` : "",
    doc.store.nif_number ? `NIF : ${escapeDocHtml(doc.store.nif_number)}` : "",
    doc.store.nis_number ? `NIS : ${escapeDocHtml(doc.store.nis_number)}` : "",
    doc.store.ai_number ? `AI : ${escapeDocHtml(doc.store.ai_number)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const rows = (doc.items || [])
    .map(
      (it) => `<tr>
        <td><b>${escapeDocHtml(it.name)}</b><br><small>${escapeDocHtml([it.brand, it.sku].filter(Boolean).join(" · "))}</small>${
          it.is_preorder ? `<br><em class="pre">${escapeDocHtml(L.preorder)}${it.preorder_eta_days ? ` (${Number(it.preorder_eta_days)} j)` : ""}</em>` : ""
        }</td>
        <td class="num">${Number(it.qty)}</td>
        <td class="num">${escapeDocHtml(money(it.unit_price))}</td>
        <td class="num">${escapeDocHtml(money(it.line_total))}</td>
      </tr>`,
    )
    .join("");

  const totalsRows = [
    `<div><span>${escapeDocHtml(L.subtotal)}</span><span>${escapeDocHtml(money(doc.totals.subtotal))}</span></div>`,
    Number(doc.totals.discount_total) > 0
      ? `<div><span>${escapeDocHtml(L.discount)}${doc.totals.promo_code ? ` (${escapeDocHtml(doc.totals.promo_code)})` : ""}</span><span>−${escapeDocHtml(money(doc.totals.discount_total))}</span></div>`
      : "",
    `<div><span>${escapeDocHtml(L.deliveryFee)}</span><span>${escapeDocHtml(money(doc.totals.delivery_fee))}</span></div>`,
    doc.totals.tax_enabled
      ? `<div><span>${escapeDocHtml(L.taxBase)}</span><span>${escapeDocHtml(money(doc.totals.tax_base))}</span></div>
         <div><span>${escapeDocHtml(L.vat)} (${Number(doc.totals.tax_rate_percent)}%)</span><span>${escapeDocHtml(money(doc.totals.tax_amount))}</span></div>
         <div class="grand"><span>${escapeDocHtml(L.totalTtc)}</span><span>${escapeDocHtml(money(doc.totals.total))}</span></div>`
      : `<div class="grand"><span>${escapeDocHtml(L.total)}</span><span>${escapeDocHtml(money(doc.totals.total))}</span></div>`,
  ]
    .filter(Boolean)
    .join("");

  return `<!doctype html><html lang="${lang}" dir="${rtl ? "rtl" : "ltr"}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer"><title>${escapeDocHtml(title)} ${escapeDocHtml(doc.doc_number)}</title>
<style>
* { box-sizing: border-box; }
body { font: 13px/1.55 Arial, Helvetica, sans-serif; color: #111; margin: 28px; max-width: 780px; }
header { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; border-bottom: 3px solid #111; padding-bottom: 14px; margin-bottom: 18px; }
h1 { font-size: 24px; margin: 0 0 4px; letter-spacing: -0.02em; }
.store-title { font-size: 20px; font-weight: 700; }
.muted { color: #555; font-size: 12px; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 18px; }
.box { border: 1px solid #ddd; border-radius: 6px; padding: 12px; }
.box b.h { display: block; margin-bottom: 4px; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: #444; }
table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
th, td { text-align: start; padding: 8px 6px; border-bottom: 1px solid #e5e5e5; vertical-align: top; }
th { font-size: 11px; text-transform: uppercase; background: #f6f6f6; }
.num { text-align: end; white-space: nowrap; }
.totals { margin-inline-start: auto; width: 300px; }
.totals div { display: flex; justify-content: space-between; padding: 4px 0; }
.totals .grand { border-top: 2px solid #111; margin-top: 6px; padding-top: 8px; font-weight: 700; font-size: 15px; }
.pre { color: #9a5b00; font-size: 11px; }
.sign { display: flex; justify-content: space-between; gap: 24px; margin-top: 34px; }
.sign > div { border: 1px dashed #bbb; border-radius: 6px; width: 45%; height: 76px; padding: 8px; font-size: 11px; color: #555; }
footer { margin-top: 22px; font-size: 11px; color: #666; border-top: 1px solid #ddd; padding-top: 10px; }
@media print { body { margin: 10mm; } .noprint { display: none; } }
</style></head><body>
<header>
  <div>
    <div class="store-title">${escapeDocHtml(doc.store.store_name)}</div>
    ${doc.store.legal_name && doc.store.legal_name !== doc.store.store_name ? `<div>${escapeDocHtml(doc.store.legal_name)}</div>` : ""}
    ${doc.store.address ? `<div class="muted">${escapeDocHtml(doc.store.address)}</div>` : ""}
    <div class="muted">${escapeDocHtml([doc.store.contact_phone, doc.store.contact_email].filter(Boolean).join(" · "))}</div>
    ${legalIds ? `<div class="muted" style="margin-top:4px;font-weight:600;color:#222">${legalIds}</div>` : ""}
  </div>
  <div style="text-align:end">
    <h1>${escapeDocHtml(title)}</h1>
    <div class="muted">${escapeDocHtml(L.number)}: <b>${escapeDocHtml(doc.doc_number)}</b></div>
    <div class="muted">${escapeDocHtml(L.issued)}: ${escapeDocHtml(docDate(doc.issued_at, lang))}</div>
    ${doc.valid_until ? `<div class="muted"><b>${escapeDocHtml(L.validUntil)}: ${escapeDocHtml(docDate(doc.valid_until, lang))}</b></div>` : ""}
    <div class="muted">${escapeDocHtml(L.refOrder)}: ${escapeDocHtml(doc.order_number)}</div>
  </div>
</header>
<div class="grid">
  <div class="box">
    <b class="h">${escapeDocHtml(L.customer)}</b>
    ${escapeDocHtml(doc.customer.full_name)}<br>
    <span dir="ltr">${escapeDocHtml(doc.customer.phone)}</span>${doc.customer.email ? `<br>${escapeDocHtml(doc.customer.email)}` : ""}
  </div>
  <div class="box">
    <b class="h">${escapeDocHtml(L.delivery)}</b>
    ${escapeDocHtml([doc.customer.wilaya_code, doc.customer.wilaya_name, doc.customer.city_name].filter(Boolean).join(" · "))}<br>
    ${escapeDocHtml(doc.customer.address || "—")}<br>
    <span class="muted">${escapeDocHtml(methodLabel)} · ${escapeDocHtml(doc.payment.method)} (${doc.payment.status === "paid" ? escapeDocHtml(L.paid) : escapeDocHtml(L.unpaid)})</span>
  </div>
</div>
<table>
  <thead><tr><th>${escapeDocHtml(L.product)}</th><th class="num">${escapeDocHtml(L.qty)}</th><th class="num">${escapeDocHtml(L.unit)}</th><th class="num">${escapeDocHtml(L.totalRow)}</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
<div class="totals">${totalsRows}</div>
${doc.notes ? `<p style="margin-top:12px"><b>${escapeDocHtml(L.note)}:</b> ${escapeDocHtml(doc.notes)}</p>` : ""}
<div class="sign"><div>${escapeDocHtml(L.signatureStore)}</div><div>${escapeDocHtml(L.signatureClient)}</div></div>
<footer>${escapeDocHtml(doc.store.store_name)}${legalIds ? " — " + legalIds : ""}</footer>
</body></html>`;
}

/** Opens a print-friendly popup for the given document. */
export function openOrderDocumentPrint(doc: OrderDocument, lang = "fr"): boolean {
  const win = window.open("", "_blank", "width=840,height=920");
  if (!win) return false;
  try {
    win.opener = null;
  } catch {
    /* ignore */
  }
  win.document.open();
  win.document.write(renderOrderDocumentHtml(doc, lang));
  win.document.close();
  win.focus();
  window.setTimeout(() => {
    try {
      win.print();
    } catch {
      /* user can print manually */
    }
  }, 300);
  return true;
}
