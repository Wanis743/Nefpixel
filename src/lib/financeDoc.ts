// Bank consumer-credit ("crédit à la consommation") calculator & printable proforma dossier.
// Pure math + pure HTML generator (no DOM or network needed — fully unit-testable).

export function roundMoney2(v: number): number {
  return Math.round((Number.isFinite(v) ? v : 0) * 100) / 100;
}

export interface ScheduleRow {
  month: number;
  payment: number;
  principalPart: number;
  interestPart: number;
  insurancePart: number;
  remainingBalance: number;
}

export interface InstallmentResult {
  price: number;
  downPercent: number;
  downAmount: number;
  financedAmount: number;
  months: number;
  annualMarginPercent: number;
  annualInsurancePercent: number;
  monthlyPayment: number; // nominal regular monthly payment incl. insurance
  totalInterest: number;
  totalInsurance: number;
  totalToPayBank: number;
  totalCost: number; // downAmount + totalToPayBank
  schedule: ScheduleRow[];
}

/**
 * Computes an actuarial (constant annuity) installment plan with optional monthly insurance.
 * Last schedule payment absorbs rounding so remaining principal lands on exactly 0.00.
 */
export function computeInstallment(
  priceInput: number,
  downPercentInput: number,
  monthsInput: number,
  annualMarginInput: number,
  annualInsuranceInput = 0,
): InstallmentResult {
  const price = roundMoney2(Math.max(0, priceInput));
  const downPercent = Math.min(90, Math.max(0, downPercentInput));
  const downAmount = roundMoney2((price * downPercent) / 100);
  const financedAmount = roundMoney2(Math.max(0, price - downAmount));
  const months = Math.max(1, Math.min(84, Math.floor(monthsInput || 12)));
  const annualMarginPercent = Math.max(0, annualMarginInput);
  const annualInsurancePercent = Math.max(0, annualInsuranceInput);
  const r = annualMarginPercent / 100 / 12;
  const monthlyIns = annualInsurancePercent > 0 ? (financedAmount * (annualInsurancePercent / 100)) / 12 : 0;

  const baseAnnuity =
    financedAmount === 0
      ? 0
      : r === 0
        ? financedAmount / months
        : (financedAmount * r) / (1 - Math.pow(1 + r, -months));
  const regularPayment = roundMoney2(baseAnnuity + monthlyIns);

  let balance = financedAmount;
  const schedule: ScheduleRow[] = [];
  let totalInterest = 0;
  let totalInsurance = 0;
  let totalToPayBank = 0;

  for (let m = 1; m <= months; m++) {
    const interest = roundMoney2(balance * r);
    const ins = roundMoney2(monthlyIns);
    let principal = roundMoney2(baseAnnuity);
    let payment = roundMoney2(baseAnnuity + ins);
    if (m === months || principal + interest > balance) {
      principal = roundMoney2(balance);
      payment = roundMoney2(principal + interest + ins);
    }
    balance = roundMoney2(Math.max(0, balance - principal));
    totalInterest = roundMoney2(totalInterest + interest);
    totalInsurance = roundMoney2(totalInsurance + ins);
    totalToPayBank = roundMoney2(totalToPayBank + payment);
    schedule.push({ month: m, payment, principalPart: principal, interestPart: interest, insurancePart: ins, remainingBalance: balance });
  }

  return {
    price,
    downPercent: Math.round(downPercent * 100) / 100,
    downAmount,
    financedAmount,
    months,
    annualMarginPercent,
    annualInsurancePercent,
    monthlyPayment: regularPayment,
    totalInterest,
    totalInsurance,
    totalToPayBank,
    totalCost: roundMoney2(downAmount + totalToPayBank),
    schedule,
  };
}

export interface ProformaItemLine {
  name: string;
  sku: string;
  qty: number;
  unitPrice: number;
}

export interface FinanceProformaInput {
  store: {
    storeName: string;
    legalName?: string;
    address?: string;
    contactPhone?: string;
    contactEmail?: string;
    nifNumber?: string;
    nisNumber?: string;
    rcNumber?: string;
    currency?: string;
  };
  calc: InstallmentResult;
  items: ProformaItemLine[];
  customer?: { fullName?: string; phone?: string; wilayaName?: string; nif?: string };
  bankName?: string;
  lang?: "fr" | "en" | "ar";
  notes?: string;
}

function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Bank-ready printable proforma / amortization dossier document (A4, RTL supported). */
export function renderFinanceProformaHtml(input: FinanceProformaInput): string {
  const lang = input.lang || "fr";
  const dir = lang === "ar" ? "rtl" : "ltr";
  const s = input.store;
  const c = input.calc;
  const cur = s.currency || "DZD";
  const money = (v: number) => `${Number(v).toLocaleString("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${cur}`;

  const L = lang === "ar"
    ? {
        title: "عرض تمويل استهلاكي / فاتورة شكلية لملف القرض", sub: "وثيقة غير قابلة للتحصيل المباشر — تُرفق بملف القرض لدى البنك",
        date: "التاريخ", customer: "معلومات الزبون", fullName: "الاسم واللقب", phone: "الهاتف", wilaya: "الولاية", bank: "البنك المستهدف", items: "تفاصيل المنتجات",
        ref: "المرجع", product: "المنتج", qty: "الكمية", unit: "سعر الوحدة", total: "المجموع", price: "مجموع المشتريات", down: "الدفعة الأولى", financed: "المبلغ المطلوب تمويله",
        dur: "مدة السداد", months: "شهر", rate: "النسبة السنوية", ins: "التأمين السنوي", monthly: "القسط الشهري", totalBank: "مجموع الأقساط للبنك", totalCost: "التكلفة الإجمالية (دفعة أولى + أقساط)",
        sched: "جدول السداد التقديري", m: "الشهر", pay: "القسط", prin: "أصل الدين", intr: "الفائدة", bal: "المبلغ المتبقي",
        docs: "الوثائق المطلوبة لملف القرض الاستهلاكي", signStore: "ختم وتوقيع المتجر", signClient: "توقيع الزبون",
        disclaimer: "الأقساط أعلاه تقديرية لأغراض ملف البنك؛ تحدد البنك الشروط النهائية ومعدل الفائدة المعتمد وفق اتفاقية القرض الموقعة.",
        docsList: ["نسخة عن بطاقة التعريف الوطنية", "شهادة عمل", "آخر 3 كشوف راتب (3 derniers bulletins de salaire)", "آخر 3 كشوف بنكية (relevés bancaires)", "كشف هوية بنكية RIB / RIP", "استمارة معلومات القرض من البنك", "العرض السعري / الفاتورة الشكلية هذه"],
      }
    : lang === "en"
      ? {
          title: "Consumer Credit Quote & Proforma", sub: "Non-payment quote — for bank financing application",
          date: "Date", customer: "Customer details", fullName: "Full name", phone: "Phone", wilaya: "Wilaya", bank: "Target bank", items: "Products",
          ref: "SKU", product: "Product", qty: "Qty", unit: "Unit price", total: "Line total", price: "Purchase total", down: "Down payment", financed: "Amount to finance",
          dur: "Term", months: "months", rate: "Annual margin rate", ins: "Annual insurance", monthly: "Monthly payment", totalBank: "Total paid to bank", totalCost: "Total cost (down + installments)",
          sched: "Indicative amortization schedule", m: "Month", pay: "Payment", prin: "Principal", intr: "Interest", bal: "Balance",
          docs: "Bank dossier checklist", signStore: "Store stamp & signature", signClient: "Customer signature",
          disclaimer: "Installments are indicative for bank application purposes; final terms, insurance and interest rates are set by the bank's loan agreement.",
          docsList: ["National ID card copy", "Employment certificate (attestation de travail)", "Last 3 payslips (bulletins de salaire)", "Last 3 bank statements (relevés bancaires)", "Bank details slip (RIB / RIP)", "Bank loan application form", "This proforma quote"],
        }
      : {
          title: "Devis de financement / Proforma crédit conso", sub: "Document non exigible — à joindre au dossier bancaire",
          date: "Date", customer: "Coordonnées client", fullName: "Nom et prénom", phone: "Téléphone", wilaya: "Wilaya", bank: "Banque visée", items: "Produits concernés",
          ref: "Réf.", product: "Produit", qty: "Qté", unit: "P.U.", total: "Total", price: "Montant des achats", down: "Apport initial", financed: "Montant à financer",
          dur: "Durée du financement", months: "mois", rate: "Taux de marque annuel", ins: "Taux d'assurance annuel", monthly: "Mensualité indicative", totalBank: "Total des mensualités versées à la banque", totalCost: "Coût global (apport + mensualités)",
          sched: "Tableau d'amortissement prévisionnel", m: "N°", pay: "Mensualité", prin: "Capital", intr: "Intérêts", bal: "Capital restant",
          docs: "Pièces à joindre au dossier bancaire", signStore: "Cachet et signature du fournisseur", signClient: "Signature du client",
          disclaimer: "Les mensualités affichées sont indicatives pour la constitution du dossier. Les conditions définitives (taux retenu, assurance, frais de dossier) sont fixées par la convention de crédit de la banque.",
          docsList: ["Photocopie de la carte nationale d'identité (CNI / passeport)", "Attestation de travail", "Les 3 derniers bulletins de salaire", "Les 3 derniers relevés bancaires", "Relevé d'identité bancaire (RIB / RIP)", "Fiche de renseignements / demande de crédit de la banque", "Présent devis proforma (montant financé + durée)"],
        };

  const itemsRows = input.items.map((it) => `<tr>
    <td><small>${esc(it.sku)}</small></td><td><b>${esc(it.name)}</b></td><td class="c">${Number(it.qty)}</td><td class="r">${esc(money(it.unitPrice))}</td><td class="r"><b>${esc(money(it.unitPrice * it.qty))}</b></td>
  </tr>`).join("");

  const schedRows = c.schedule.map((r) => `<tr>
    <td class="c">${r.month}</td><td class="r">${esc(money(r.payment))}</td><td class="r">${esc(money(r.principalPart))}</td><td class="r">${esc(money(r.interestPart))}</td><td class="r">${esc(money(r.remainingBalance))}</td>
  </tr>`).join("");

  return `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${esc(L.title)} — ${esc(s.storeName)}</title>
<style>
@page { size: A4; margin: 12mm; }
* { box-sizing: border-box; }
body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 11px; line-height: 1.4; margin: 0; }
header { display: flex; justify-content: space-between; border-bottom: 2.5px solid #111; padding-bottom: 8px; margin-bottom: 10px; }
h1 { font-size: 18px; margin: 0 0 3px; }
h2 { font-size: 12px; margin: 10px 0 6px; text-transform: uppercase; letter-spacing: .4px; }
.card { border: 1px solid #444; padding: 8px 10px; border-radius: 4px; margin-bottom: 8px; }
.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
table { width: 100%; border-collapse: collapse; font-size: 10px; }
th, td { border: 1px solid #999; padding: 3.5px 5px; text-align: start; }
th { background: #f0f0f0; }
.r { text-align: end; } .c { text-align: center; }
.summary td { font-size: 11px; }
.summary tr.hl td { font-weight: 900; background: #f5f5f5; font-size: 12px; }
.checklist { columns: 2; margin: 4px 0; padding: 0; list-style: none; }
.checklist li { break-inside: avoid; margin-bottom: 4px; font-weight: 600; }
.checklist li:before { content: "☐ "; font-weight: 400; }
.signs { display: flex; justify-content: space-between; gap: 20px; margin-top: 16px; page-break-inside: avoid; }
.sign { flex: 1; border: 1px solid #444; height: 78px; padding: 8px; font-weight: 700; }
.note { font-size: 9px; color: #444; margin-top: 8px; }
@media print { thead { display: table-header-group; } tr { page-break-inside: avoid; } }
</style></head><body>
<header>
  <div>
    <h1>${esc(s.storeName)}</h1>
    ${s.legalName && s.legalName !== s.storeName ? `<div>${esc(s.legalName)}</div>` : ""}
    <div>${esc(s.address || "")}</div>
    <div>${esc(s.contactPhone || "")}${s.contactEmail ? ` · ${esc(s.contactEmail)}` : ""}</div>
    <div style="font-size:10px">NIF: ${esc(s.nifNumber || "—")} · NIS: ${esc(s.nisNumber || "—")} · RC: ${esc(s.rcNumber || "—")}</div>
  </div>
  <div style="text-align:end">
    <h1 style="font-size:16px">${esc(L.title)}</h1>
    <div>${esc(L.sub)}</div>
    <div><b>${esc(L.date)}:</b> ${esc(new Date().toLocaleDateString(lang === "ar" ? "ar-DZ" : lang === "en" ? "en-GB" : "fr-FR"))}</div>
  </div>
</header>

<div class="card grid2">
  <div><b>${esc(L.customer)}</b><br>${esc(L.fullName)}: <b>${esc(input.customer?.fullName || "_______________________")}</b><br>${esc(L.phone)}: <b dir="ltr">${esc(input.customer?.phone || "_______________________")}</b><br>${esc(L.wilaya)}: ${esc(input.customer?.wilayaName || "________________")}</div>
  <div><b>${esc(L.bank)}</b>: ${esc(input.bankName || "____________________")}<br>${esc(L.dur)}: <b>${c.months} ${esc(L.months)}</b><br>${esc(L.rate)}: <b>${c.annualMarginPercent}%</b>${c.annualInsurancePercent > 0 ? ` · ${esc(L.ins)}: <b>${c.annualInsurancePercent}%</b>` : ""}</div>
</div>

<h2>${esc(L.items)}</h2>
<table><thead><tr><th>${esc(L.ref)}</th><th>${esc(L.product)}</th><th class="c">${esc(L.qty)}</th><th class="r">${esc(L.unit)}</th><th class="r">${esc(L.total)}</th></tr></thead><tbody>${itemsRows}</tbody></table>

<div class="card" style="margin-top:10px">
<table class="summary">
  <tr><td>${esc(L.price)}</td><td class="r"><b>${esc(money(c.price))}</b></td></tr>
  <tr><td>${esc(L.down)} (${c.downPercent}%)</td><td class="r"><b>${esc(money(c.downAmount))}</b></td></tr>
  <tr><td>${esc(L.financed)}</td><td class="r"><b>${esc(money(c.financedAmount))}</b></td></tr>
  <tr class="hl"><td>${esc(L.monthly)} (× ${c.months})</td><td class="r">${esc(money(c.monthlyPayment))}</td></tr>
  <tr><td>${esc(L.totalBank)}</td><td class="r">${esc(money(c.totalToPayBank))}</td></tr>
  <tr><td>${esc(L.totalCost)}</td><td class="r">${esc(money(c.totalCost))}</td></tr>
</table>
</div>

<h2>${esc(L.sched)}</h2>
<table><thead><tr><th class="c">${esc(L.m)}</th><th class="r">${esc(L.pay)}</th><th class="r">${esc(L.prin)}</th><th class="r">${esc(L.intr)}</th><th class="r">${esc(L.bal)}</th></tr></thead><tbody>${schedRows}</tbody></table>

<div class="card" style="margin-top:10px">
  <b>${esc(L.docs)}</b>
  <ul class="checklist">${L.docsList.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>
</div>
${input.notes ? `<div class="note">${esc(input.notes)}</div>` : ""}
<div class="note">${esc(L.disclaimer)}</div>
<div class="signs"><div class="sign">${esc(L.signStore)}</div><div class="sign">${esc(L.signClient)}</div></div>
</body></html>`;
}
