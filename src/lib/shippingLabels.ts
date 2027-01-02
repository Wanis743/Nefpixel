import { code128Svg } from "./barcode";

export interface ShippingOrderInfo {
  orderNumber: string;
  trackingNumber?: string | null;
  customerName: string;
  phone: string;
  wilayaCode?: string | null;
  wilayaName?: string | null;
  cityName?: string | null;
  address?: string | null;
  deliveryMethod?: string | null;
  landmark?: string | null;
  timeSlot?: string | null;
  total: number;
  parcelCount?: number | null;
  isFragile?: boolean | null;
  itemsSummary?: string | null;
}

export interface ShippingStoreInfo {
  storeName: string;
  contactPhone: string;
  address: string;
}

export function escapeLabelHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function money(v: number): string {
  return `${Math.round(Number(v) || 0).toLocaleString("fr-FR")} DA`;
}

function slotText(slot?: string | null, lang = "fr"): string {
  if (!slot) return "";
  const map: Record<string, [string, string, string]> = {
    morning: ["9h–12h", "9am–12pm", "09:00–12:00"],
    afternoon: ["14h–18h", "2pm–6pm", "14:00–18:00"],
    call_before: ["Appeler avant passage", "Call before delivery", "اتصل قبل التسليم"],
  };
  const row = map[slot];
  if (!row) return "";
  return lang === "ar" ? row[2] : lang === "en" ? row[1] : row[0];
}

const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`;

/** 10×15 cm parcel shipping labels (1 page per parcel — multi-parcel orders produce colis 1/N, 2/N...). */
export function renderParcelLabelsHtml(
  orders: ShippingOrderInfo[],
  store: ShippingStoreInfo,
  lang = "fr",
): string {
  const L = lang === "ar"
    ? { cod: "المبلغ الواجب تحصيله", to: "إلى", from: "من", fragile: "قابل للكسر", colis: "طرد", addr: "العنوان", phone: "الهاتف", call: "اتصل قبل التسليم", tracking: "التتبع" }
    : lang === "en"
      ? { cod: "COD TO COLLECT", to: "TO", from: "FROM", fragile: "FRAGILE", colis: "Parcel", addr: "Address", phone: "Phone", call: "Call before delivery", tracking: "Tracking" }
      : { cod: "À ENCAISSER (COD)", to: "DESTINATAIRE", from: "EXPÉDITEUR", fragile: "FRAGILE", colis: "Colis", addr: "Adresse", phone: "Tél", call: "Appeler avant passage", tracking: "Tracking" };

  const pages: string[] = [];
  for (const o of orders) {
    const count = Math.max(1, Math.min(20, Math.floor(Number(o.parcelCount) || 1)));
    for (let idx = 1; idx <= count; idx++) {
      const barcodeValue = (o.trackingNumber && o.trackingNumber.trim()) || o.orderNumber;
      const dir = lang === "ar" ? "rtl" : "ltr";
      pages.push(`<div class="lbl" dir="${dir}">
  <div class="top">
    <div class="store">${escapeLabelHtml(store.storeName)}</div>
    <div class="slot">${o.deliveryMethod === "pickup" ? escapeLabelHtml(lang === "ar" ? "استلام من المحل" : lang === "en" ? "Store pickup" : "Retrait magasin") : escapeLabelHtml(slotText(o.timeSlot, lang) || L.call)}</div>
  </div>
  <div class="box sender">
    <div class="lbltag">${escapeLabelHtml(L.from)}</div>
    <div class="sm">${escapeLabelHtml(store.storeName)} · ${escapeLabelHtml(store.contactPhone)}</div>
    ${store.address ? `<div class="xs">${escapeLabelHtml(store.address)}</div>` : ""}
  </div>
  <div class="box rec">
    <div class="lbltag">${escapeLabelHtml(L.to)}</div>
    <div class="name">${escapeLabelHtml(o.customerName || "Client")}</div>
    <div class="tel" dir="ltr">${escapeLabelHtml(o.phone)}</div>
    <div class="addr">${escapeLabelHtml([o.wilayaCode ? `${o.wilayaCode} - ${o.wilayaName || ""}` : o.wilayaName, o.cityName].filter(Boolean).join(" · "))}</div>
    ${o.address ? `<div class="addr">${escapeLabelHtml(o.address)}</div>` : ""}
    ${o.landmark ? `<div class="landmark">★ ${escapeLabelHtml(o.landmark)}</div>` : ""}
  </div>
  <div class="row2">
    <div class="codbox">
      <div class="lbltag">${escapeLabelHtml(L.cod)}</div>
      <div class="codval">${escapeLabelHtml(money(o.total))}</div>
    </div>
    <div class="badges">
      ${o.isFragile ? `<div class="frag">${escapeLabelHtml(L.fragile)}</div>` : ""}
      <div class="col">${escapeLabelHtml(L.colis)} <b>${idx}/${count}</b></div>
    </div>
  </div>
  <div class="bc">
    <div class="bcsvg">${code128Svg(barcodeValue, { height: 46, moduleWidth: 1.5, fontSize: 11 })}</div>
    <div class="ord">${escapeLabelHtml(o.orderNumber)}${o.trackingNumber ? ` · ${escapeLabelHtml(L.tracking)}: ${escapeLabelHtml(o.trackingNumber)}` : ""}</div>
  </div>
</div>`);
    }
  }

  return `<!doctype html><html lang="${lang}" dir="${lang === "ar" ? "rtl" : "ltr"}"><head><meta charset="utf-8">
<meta name="referrer" content="no-referrer">${CSP}
<title>${escapeLabelHtml(store.storeName)} — Labels (${pages.length})</title>
<style>
@page { size: 100mm 150mm; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; font-family: Arial, Helvetica, sans-serif; }
.lbl { width: 100mm; height: 150mm; padding: 4mm 4.5mm 3mm; page-break-after: always; break-after: page; display: flex; flex-direction: column; justify-content: space-between; border: 1.5px solid #000; }
.lbl:last-child { page-break-after: auto; break-after: auto; }
.top { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #000; padding-bottom: 2mm; }
.store { font-size: 19px; font-weight: 900; letter-spacing: .4px; }
.slot { font-size: 10px; font-weight: 700; max-width: 44%; text-align: end; }
.box { border: 1px solid #000; padding: 2mm 2.5mm; margin-top: 2mm; }
.lbltag { font-size: 9px; font-weight: 800; text-transform: uppercase; letter-spacing: .5px; color: #111; }
.sm { font-size: 11px; font-weight: 700; }
.xs { font-size: 9.5px; }
.rec .name { font-size: 16px; font-weight: 900; margin-top: 1mm; }
.rec .tel { font-size: 22px; font-weight: 900; margin: 1mm 0; letter-spacing: 1px; }
.addr { font-size: 12px; line-height: 1.3; }
.landmark { font-size: 11px; font-weight: 700; margin-top: 1mm; background: #eee; padding: 1mm; }
.row2 { display: flex; gap: 2mm; margin-top: 2mm; }
.codbox { flex: 1; border: 2.5px solid #000; padding: 1.5mm 2mm; text-align: center; }
.codval { font-size: 24px; font-weight: 900; }
.badges { width: 28mm; display: flex; flex-direction: column; gap: 1.5mm; justify-content: center; text-align: center; }
.frag { border: 2px solid #000; font-weight: 900; font-size: 11px; padding: 1mm 0; }
.col { font-size: 12px; border: 1px solid #000; padding: 1mm 0; }
.bc { margin-top: 2mm; text-align: center; }
.bcsvg svg { max-width: 100%; height: auto; }
.ord { font-size: 10px; font-weight: 700; margin-top: 0.5mm; }
@media print { .lbl { border-color: #000; } }
</style></head><body>${pages.join("\n")}</body></html>`;
}

/** A4 landscape courier drop-off COD manifest with per-parcel barcodes, totals and driver signature boxes. */
export function renderCourierManifestHtml(
  orders: ShippingOrderInfo[],
  carrier: string,
  store: ShippingStoreInfo,
  lang = "fr",
  dateLabel = new Date().toISOString().slice(0, 10),
): string {
  const L = lang === "ar"
    ? { title: "محضر تسليم الطرود لشركة التوصيل", carrier: "شركة التوصيل", date: "التاريخ", parcels: "عدد الطرود", totalCod: "مجموع مبالغ التحصيل", idx: "#", order: "الطلب", track: "رقم التتبع", client: "الزبون", tel: "الهاتف", wilaya: "الولاية / البلدية", cod: "المبلغ (DA)", sig: "ملاحظة / تأشيرة", driver: "توقيع وختم شركة التوصيل", sender: "توقيع المتجر" }
    : lang === "en"
      ? { title: "Courier drop-off & COD manifest", carrier: "Carrier", date: "Date", parcels: "Parcels", totalCod: "Total COD", idx: "#", order: "Order", track: "Tracking", client: "Customer", tel: "Phone", wilaya: "Wilaya / Commune", cod: "COD (DA)", sig: "Note", driver: "Courier signature & stamp", sender: "Store signature" }
      : { title: "Bordereau de dépôt & état COD transporteur", carrier: "Transporteur", date: "Date", parcels: "Colis", totalCod: "Total COD à encaisser", idx: "#", order: "Commande", track: "Tracking", client: "Destinataire", tel: "Téléphone", wilaya: "Wilaya / Commune", cod: "COD (DA)", sig: "Visa / Note", driver: "Cachet & signature du livreur", sender: "Signature NEFPIXEL" };

  let totalParcels = 0;
  let totalCod = 0;
  const rows = orders.map((o, i) => {
    const tc = Math.max(1, Number(o.parcelCount) || 1);
    totalParcels += tc;
    totalCod += Number(o.total) || 0;
    const code = (o.trackingNumber && o.trackingNumber.trim()) || o.orderNumber;
    return `<tr>
      <td>${i + 1}</td>
      <td><b>${escapeLabelHtml(o.orderNumber)}</b></td>
      <td><div class="mini">${code128Svg(code, { height: 18, moduleWidth: 1.1, showText: false })}</div><small>${escapeLabelHtml(o.trackingNumber || code)}</small></td>
      <td>${escapeLabelHtml(o.customerName || "")}</td>
      <td dir="ltr"><b>${escapeLabelHtml(o.phone)}</b></td>
      <td>${escapeLabelHtml([o.wilayaCode ? `${o.wilayaCode}-${o.wilayaName}` : o.wilayaName, o.cityName].filter(Boolean).join(" / "))}</td>
      <td class="r"><b>${Math.round(Number(o.total) || 0).toLocaleString("fr-FR")}</b></td>
      <td class="c">${tc}${o.isFragile ? " ⚠" : ""}</td>
      <td></td>
    </tr>`;
  }).join("");

  return `<!doctype html><html lang="${lang}" dir="${lang === "ar" ? "rtl" : "ltr"}"><head><meta charset="utf-8">
<meta name="referrer" content="no-referrer">${CSP}
<title>${escapeLabelHtml(L.title)} — ${escapeLabelHtml(carrier)}</title>
<style>
@page { size: A4 landscape; margin: 8mm; }
* { box-sizing: border-box; }
body { font-family: Arial, Helvetica, sans-serif; color: #000; margin: 0; font-size: 10px; }
h1 { font-size: 17px; margin: 0; }
.meta { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #000; padding-bottom: 6px; margin-bottom: 8px; }
.chips { display: flex; gap: 10px; font-size: 12px; font-weight: 700; }
.chips span { border: 1px solid #000; padding: 3px 8px; }
table { width: 100%; border-collapse: collapse; }
th, td { border: 1px solid #000; padding: 4px 5px; vertical-align: middle; text-align: start; }
th { background: #eee; font-size: 10px; }
.r { text-align: end; } .c { text-align: center; }
.mini svg { height: 18px; width: auto; display: block; }
small { font-size: 8px; }
.foot { display: flex; justify-content: space-between; margin-top: 12px; gap: 20px; page-break-inside: avoid; }
.sign { flex: 1; border: 1px solid #000; height: 64px; padding: 6px; font-weight: 700; }
</style></head><body>
<div class="meta">
  <div><h1>${escapeLabelHtml(L.title)}</h1><div><b>${escapeLabelHtml(store.storeName)}</b> · ${escapeLabelHtml(store.contactPhone)}</div></div>
  <div class="chips"><span>${escapeLabelHtml(L.carrier)}: ${escapeLabelHtml(carrier || "—")}</span><span>${escapeLabelHtml(L.date)}: ${escapeLabelHtml(dateLabel)}</span></div>
</div>
<div class="chips" style="margin-bottom:8px"><span>${escapeLabelHtml(L.parcels)}: ${totalParcels}</span><span>${escapeLabelHtml(L.totalCod)}: ${escapeLabelHtml(money(totalCod))}</span></div>
<table>
<thead><tr><th>${escapeLabelHtml(L.idx)}</th><th>${escapeLabelHtml(L.order)}</th><th>${escapeLabelHtml(L.track)}</th><th>${escapeLabelHtml(L.client)}</th><th>${escapeLabelHtml(L.tel)}</th><th>${escapeLabelHtml(L.wilaya)}</th><th>${escapeLabelHtml(L.cod)}</th><th>${escapeLabelHtml(L.parcels)}</th><th>${escapeLabelHtml(L.sig)}</th></tr></thead>
<tbody>${rows}</tbody>
</table>
<div class="foot">
  <div class="sign">${escapeLabelHtml(L.driver)}</div>
  <div class="sign">${escapeLabelHtml(L.sender)}</div>
</div>
</body></html>`;
}

/** A4 sticker-sheet barcode labels (3 × 8 grid, 63.5×38 mm per sticker) or thermal 40×30 mm single labels. */
export function renderShelfBarcodeLabelsHtml(
  items: { name: string; sku: string; price: number; barcode?: string | null }[],
  storeName: string,
  opts: { showPrice?: boolean; layout?: "sheet" | "thermal40x30" } = {},
): string {
  const showPrice = opts.showPrice !== false;
  const layout = opts.layout || "sheet";
  const isSheet = layout === "sheet";
  const cards = items.map((p) => {
    const code = (p.barcode && p.barcode.trim()) || p.sku;
    return `<div class="st">
      <div class="nm">${escapeLabelHtml(p.name)}</div>
      <div class="bc">${code128Svg(code, { height: isSheet ? 28 : 24, moduleWidth: 1.05, fontSize: 8, quietModules: 4 })}</div>
      <div class="ft"><b>${escapeLabelHtml(p.sku)}</b>${showPrice ? `<strong>${escapeLabelHtml(money(p.price))}</strong>` : ""}</div>
    </div>`;
  }).join("");

  return `<!doctype html><html lang="fr" dir="ltr"><head><meta charset="utf-8">
<meta name="referrer" content="no-referrer">${CSP}
<title>${escapeLabelHtml(storeName)} — Barcode labels</title>
<style>
@page { size: ${isSheet ? "A4" : "40mm 30mm"}; margin: ${isSheet ? "10mm 9mm" : "0"}; }
* { box-sizing: border-box; }
body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #000; }
.sheet { display: grid; grid-template-columns: repeat(3, 63.5mm); grid-auto-rows: 38mm; }
.thermal { display: block; }
.st { border: ${isSheet ? "1px dashed #bbb" : "none"}; padding: 2mm; display: flex; flex-direction: column; justify-content: space-between; page-break-inside: avoid; }
.thermal .st { width: 40mm; height: 30mm; page-break-after: always; border-bottom: none; }
.nm { font-size: 8.5px; font-weight: 700; line-height: 1.15; max-height: 19px; overflow: hidden; }
.bc { text-align: center; }
.bc svg { max-width: 100%; height: auto; }
.ft { display: flex; justify-content: space-between; align-items: center; font-size: 8px; }
.ft strong { font-size: 10px; }
@media print { .st { -webkit-print-color-adjust: exact; } }
</style></head><body><div class="${isSheet ? "sheet" : "thermal"}">${cards}</div></body></html>`;
}
