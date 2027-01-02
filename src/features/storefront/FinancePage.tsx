import { useEffect, useMemo, useState } from "react";
import { Calculator, Printer, Plus, Trash2 } from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import { applySeoHead } from "../../lib/seoHead";
import { localizePath } from "../../lib/localeUrl";
import { computeInstallment, renderFinanceProformaHtml, type ProformaItemLine } from "../../lib/financeDoc";
import { openPrintHtml } from "../../lib/printHtml";
import { useToast } from "../../components/Toast";

const BANKS = ["CPA", "BDL", "BEA", "CNEP-Banque", "Société Générale Algérie", "BNP Paribas El Djazaïr", "AL SALAM Bank", "Al Baraka Bank", "BNA"];

export default function FinancePage() {
  const { t, langKey, settings, money, products, bag, to } = useStorefront();
  const toast = useToast();

  const [lines, setLines] = useState<ProformaItemLine[]>([]);
  const [pickerId, setPickerId] = useState("");
  const [downPct, setDownPct] = useState(20);
  const [months, setMonths] = useState(12);
  const [marginRate, setMarginRate] = useState(8.5);
  const [insuranceRate, setInsuranceRate] = useState(0.5);
  const [bankName, setBankName] = useState("CPA");
  const [custName, setCustName] = useState("");
  const [custPhone, setCustPhone] = useState("");
  const [showAllSched, setShowAllSched] = useState(false);
  const [initDone, setInitDone] = useState(false);

  useEffect(() => {
    applySeoHead({
      title: `${t("Financement bancaire et crédit à la consommation", "Bank financing & consumer credit", "التمويل البنكي والقرض الاستهلاكي")} — ${settings.storeName}`,
      description: t(
        "Simulez vos mensualités de crédit conso (6 à 24 mois) et téléchargez votre devis proforma prêt à déposer auprès de votre banque en Algérie.",
        "Simulate your consumer credit monthly payments (6 to 24 months) and download your bank-ready proforma quote for Algerian banks.",
        "احسب قسطك الشهري لقرض الاستهلاك وحمّل فاتورتك الشكلية الجاهزة لملف البنك في الجزائر.",
      ),
      canonicalPath: "/financement",
      lang: langKey,
      type: "website",
    });
  }, [t, langKey, settings.storeName]);

  useEffect(() => {
    setMarginRate(settings.financeMarginPercent || 8.5);
    setInsuranceRate(settings.financeInsurancePercent || 0.5);
  }, [settings.financeMarginPercent, settings.financeInsurancePercent]);

  useEffect(() => {
    if (initDone || !products.length) return;
    const slug = new URLSearchParams(window.location.search).get("product");
    const p = slug ? products.find((x) => x.slug === slug) : null;
    if (p) {
      setLines([{ name: p.name, sku: p.sku, qty: 1, unitPrice: p.price }]);
    } else if (bag.length) {
      setLines(bag.map((b) => ({ name: b.product.name, sku: b.product.sku, qty: b.quantity, unitPrice: b.unitPrice })));
    }
    setInitDone(true);
  }, [products, bag, initDone]);

  const calc = useMemo(() => {
    const total = lines.reduce((s, l) => s + l.unitPrice * l.qty, 0);
    return computeInstallment(total, downPct, months, marginRate, insuranceRate);
  }, [lines, downPct, months, marginRate, insuranceRate]);

  function addPickedProduct() {
    const p = products.find((x) => x.id === pickerId);
    if (!p) return;
    setLines((prev) => {
      const idx = prev.findIndex((l) => l.sku === p.sku);
      if (idx >= 0) return prev.map((l, i) => (i === idx ? { ...l, qty: l.qty + 1 } : l));
      return [...prev, { name: p.name, sku: p.sku, qty: 1, unitPrice: p.price }];
    });
    setPickerId("");
  }

  function printProforma() {
    if (!lines.length) {
      toast.push(t("Ajoutez au moins un produit.", "Add at least one product.", "أضف منتجاً واحداً على الأقل."), "error");
      return;
    }
    const html = renderFinanceProformaHtml({
      store: {
        storeName: settings.storeName,
        legalName: settings.legalName,
        address: settings.address,
        contactPhone: settings.contactPhone,
        contactEmail: settings.contactEmail,
        nifNumber: settings.nifNumber,
        nisNumber: settings.nisNumber,
        rcNumber: settings.rcNumber,
        currency: settings.currency,
      },
      calc,
      items: lines,
      customer: { fullName: custName, phone: custPhone },
      bankName,
      lang: langKey,
    });
    if (!openPrintHtml(html, "width=920,height=980")) {
      toast.push(t("Autorisez l'ouverture de fenêtres pour imprimer.", "Allow pop-ups to print.", "اسمح بفتح النوافذ للطباعة."), "error");
    }
  }

  const schedRows = showAllSched ? calc.schedule : calc.schedule.slice(0, 6);

  return (
    <main className="shell product-page" style={{ maxWidth: 1080, margin: "0 auto", padding: "20px 16px 40px" }}>
      <p><a href={localizePath("/", langKey)} className="link">{settings.storeName}</a> / {t("Financement bancaire", "Bank financing", "التمويل البنكي")}</p>
      <header className="soft" style={{ padding: 22, borderRadius: 16, marginBottom: 18 }}>
        <div className="row" style={{ gap: 10 }}><Calculator size={26} />
          <h1 style={{ margin: 0, fontSize: "clamp(22px, 3.5vw, 32px)" }}>{t("Financez votre PC par crédit bancaire", "Finance your PC with bank credit", "موّل جهازك بقرض بنكي استهلاكي")}</h1>
        </div>
        <p className="soft-text" style={{ marginTop: 8 }}>
          {t(
            "Simulez votre mensualité pour une demande de crédit à la consommation auprès de votre banque (CPA, BDL, BEA, CNEP, etc.), puis téléchargez directement le devis proforma et le tableau d'amortissement à joindre à votre dossier.",
            "Simulate monthly installments for a consumer loan application at your bank (CPA, BDL, BEA, CNEP, etc.), then download the proforma quote and amortization schedule to attach to your dossier.",
            "احسب قسطك الشهري لتقديم طلب قرض استهلاكي لدى بنكك (CPA, BDL, BEA, CNEP...), ثم حمّل الفاتورة الشكلية وجدول السداد لإرفاقهما بملفك البنكي.",
          )}
        </p>
      </header>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 18, alignItems: "start" }}>
        <section className="soft" style={{ padding: 20, borderRadius: 14, display: "grid", gap: 12 }}>
          <h2 style={{ fontSize: 18, margin: 0 }}>{t("Produits à financer", "Products to finance", "المنتجات المراد تمويلها")}</h2>
          <div className="row wrap" style={{ gap: 6 }}>
            <select value={pickerId} onChange={(e) => setPickerId(e.target.value)} style={{ flex: "1 1 180px" }} aria-label={t("Choisir un produit", "Choose product", "اختر منتجاً")}>
              <option value="">{t("Rechercher un produit du catalogue…", "Pick a catalog product…", "اختر منتجاً من المتجر…")}</option>
              {[...products].sort((a, b) => a.price - b.price).map((p) => (
                <option key={p.id} value={p.id}>{p.name} — {money(p.price)}</option>
              ))}
            </select>
            <button type="button" className="chip" disabled={!pickerId} onClick={addPickedProduct}><Plus size={14} /> {t("Ajouter", "Add", "إضافة")}</button>
          </div>
          {lines.length === 0 ? (
            <p className="soft-text" style={{ margin: 0, fontSize: 13 }}>{t("Aucune ligne ajoutée — sélectionnez un produit ou un montant libre ci-dessous.", "No items yet — pick a product or enter a custom amount below.", "لم تُضف منتجات — اختر منتجاً أو أدخل مبلغاً حراً أدناه.")}</p>
          ) : (
            lines.map((l, i) => (
              <div key={l.sku + i} className="soft" style={{ padding: 10, borderRadius: 10, display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 180px" }}><b style={{ fontSize: 13 }}>{l.name}</b><div className="soft-text" style={{ fontSize: 11 }} dir="ltr">{l.sku}</div></div>
                <label style={{ fontSize: 11 }}>{t("Qté", "Qty", "الكمية")}<input type="number" min={1} max={50} value={l.qty} onChange={(e) => { const q = Math.max(1, Math.min(50, Number(e.target.value) || 1)); setLines((prev) => prev.map((x, j) => j === i ? { ...x, qty: q } : x)); }} style={{ width: 60 }} /></label>
                <b>{money(l.unitPrice * l.qty)}</b>
                <button type="button" className="adm-icon-btn" aria-label={t("Retirer", "Remove", "حذف")} onClick={() => setLines((prev) => prev.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
              </div>
            ))
          )}
          <button type="button" className="chip sm" onClick={() => setLines([])}>{t("Réinitialiser la liste", "Clear list", "تفريغ القائمة")}</button>

          <hr style={{ width: "100%", border: "none", borderTop: "1px solid rgba(0,0,0,.1)" }} />

          <label>{t("Banque visée", "Target bank", "البنك المستهدف")}
            <select value={bankName} onChange={(e) => setBankName(e.target.value)}>
              {BANKS.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </label>
          <label>{t("Apport initial (%) :", "Down payment (%):", "Apport initial (%) :")} <b>{downPct}%</b> ({money(calc.downAmount)})
            <input type="range" min={0} max={40} step={5} value={downPct} onChange={(e) => setDownPct(Number(e.target.value))} />
          </label>
          <label>{t("Durée de remboursement", "Repayment term", "مدة السداد")}
            <select value={months} onChange={(e) => setMonths(Number(e.target.value))}>
              {[6, 12, 18, 24, 36].map((m) => <option key={m} value={m}>{m} {t("mois", "months", "شهر")}</option>)}
            </select>
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label>{t("Taux annuel (%)", "Annual rate (%)", "النسبة السنوية (%)")}<input type="number" step="0.1" min={0} max={30} value={marginRate} onChange={(e) => setMarginRate(Math.max(0, Number(e.target.value) || 0))} /></label>
            <label>{t("Assurance (%)", "Insurance (%)", "التأمين (%)")}<input type="number" step="0.1" min={0} max={5} value={insuranceRate} onChange={(e) => setInsuranceRate(Math.max(0, Number(e.target.value) || 0))} /></label>
          </div>
          <div className="soft-text" style={{ fontSize: 11 }}>{t("Les taux affichés sont indicatifs et modifiables selon votre simulation bancaire.", "Rates shown are indicative and adjustable to your bank's simulation.", "النسب المعروضة تقديرية وقابلة للتعديل حسب محاكاة البنك.")}</div>
        </section>

        <section className="soft" style={{ padding: 20, borderRadius: 14, display: "grid", gap: 12 }}>
          <h2 style={{ fontSize: 18, margin: 0 }}>{t("Simulation & dossier bancaire", "Simulation & bank dossier", "المحاكاة والملف البنكي")}</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
            <div className="soft" style={{ padding: 12, borderRadius: 10 }}><small>{t("Montant à financer", "Financed amount", "المبلغ المموّل")}</small><div style={{ fontSize: 19, fontWeight: 800 }}>{money(calc.financedAmount)}</div></div>
            <div className="soft" style={{ padding: 12, borderRadius: 10 }}><small>{t("Mensualité indicative", "Est. monthly payment", "القسط الشهري التقريبي")}</small><div style={{ fontSize: 20, fontWeight: 900, color: "#c22b68" }}>{money(calc.monthlyPayment)}</div></div>
            <div className="soft" style={{ padding: 12, borderRadius: 10 }}><small>{t("Apport initial", "Down payment", "الدفعة الأولى")}</small><div style={{ fontSize: 16, fontWeight: 700 }}>{money(calc.downAmount)}</div></div>
            <div className="soft" style={{ padding: 12, borderRadius: 10 }}><small>{t("Coût global", "Total cost", "التكلفة الإجمالية")}</small><div style={{ fontSize: 16, fontWeight: 700 }}>{money(calc.totalCost)}</div></div>
          </div>

          <label>{t("Nom complet (pour le proforma)", "Full name (for proforma)", "الاسم الكامل (للفاتورة الشكلية)")}<input value={custName} onChange={(e) => setCustName(e.target.value)} maxLength={100} placeholder={t("Votre nom et prénom", "Your full name", "الاسم واللقب")} /></label>
          <label>{t("Téléphone (optionnel)", "Phone (optional)", "الهاتف (اختياري)")}<input dir="ltr" value={custPhone} onChange={(e) => setCustPhone(e.target.value)} maxLength={20} placeholder="0550..." /></label>

          <button type="button" className="cta" disabled={!lines.length} onClick={printProforma}><Printer size={17} /> {t("Imprimer / PDF le proforma bancaire", "Print / PDF bank proforma", "طباعة / PDF الفاتورة البنكية")}</button>

          <div>
            <b style={{ fontSize: 13 }}>{t("Aperçu du tableau d'amortissement", "Amortization preview", "معاينة جدول السداد")}</b>
            <div style={{ overflowX: "auto", marginTop: 6 }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                <thead><tr style={{ background: "rgba(0,0,0,.05)" }}>
                  <th style={{ padding: 5 }}>#</th><th style={{ padding: 5 }}>{t("Mensualité", "Payment", "القسط")}</th><th style={{ padding: 5 }}>{t("Capital", "Principal", "رأس المال")}</th><th style={{ padding: 5 }}>{t("Intérêts", "Interest", "الفائدة")}</th><th style={{ padding: 5 }}>{t("Reste", "Balance", "المتبقي")}</th>
                </tr></thead>
                <tbody>
                  {schedRows.map((r) => (
                    <tr key={r.month} style={{ borderBottom: "1px solid rgba(0,0,0,.07)" }}>
                      <td style={{ padding: 5, textAlign: "center" }}>{r.month}</td>
                      <td style={{ padding: 5 }}>{money(r.payment)}</td>
                      <td style={{ padding: 5 }}>{money(r.principalPart)}</td>
                      <td style={{ padding: 5 }}>{money(r.interestPart)}</td>
                      <td style={{ padding: 5 }}>{money(r.remainingBalance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {calc.schedule.length > 6 && (
              <button type="button" className="chip sm" style={{ marginTop: 6 }} onClick={() => setShowAllSched((v) => !v)}>
                {showAllSched ? t("Réduire", "Show less", "تقليص") : t(`Voir les ${calc.schedule.length} échéances`, `Show all ${calc.schedule.length} months`, `عرض جميع الأقساط (${calc.schedule.length})`)}
              </button>
            )}
          </div>

          <div className="soft" style={{ padding: 12, borderRadius: 10, fontSize: 12 }}>
            <b>{t("Documents à préparer pour la banque :", "Bank dossier documents:", "الوثائق المطلوبة للبنك:")}</b>
            <ul style={{ margin: "6px 0 0", paddingInlineStart: 18 }}>
              <li>{t("CNI / passeport + attestation de travail", "ID card + work certificate", "بطاقة التعريف + شهادة عمل")}</li>
              <li>{t("3 derniers bulletins de salaire", "Last 3 payslips", "آخر 3 كشوف راتب")}</li>
              <li>{t("3 derniers relevés bancaires + RIB/RIP", "Last 3 bank statements + RIB/RIP", "آخر 3 كشوف بنكية + RIB/RIP")}</li>
            </ul>
          </div>
          <a className="link" href={to("/reprise")}>{t("Vous avez déjà du matériel à reprendre en apport ?", "Have old hardware to trade in?", "لديك قطع قديمة للاستبدال بها؟")}</a>
        </section>
      </div>
    </main>
  );
}
