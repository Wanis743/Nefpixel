import { useState } from "react";
import { Download } from "lucide-react";
import { runAccountingExport, type AccountingExport } from "../../../lib/adminApi";
import { formatMoney } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import { useToast } from "../../../components/Toast";
import { KpiCard } from "../ui";
import { adminLang, t } from "../i18n";

function csvCell(v: unknown): string {
  const s = String(v ?? "");
  return `"${s.replace(/"/g, '""')}"`;
}

function downloadCsv(name: string, header: string[], rows: unknown[][]) {
  const csv = [header.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\r\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function AccountingExportCard() {
  const toast = useToast();
  const now = new Date();
  const [from, setFrom] = useState(new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10));
  const [to, setTo] = useState(now.toISOString().slice(0, 10));
  const [data, setData] = useState<AccountingExport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    setBusy(true);
    setError("");
    try {
      setData(await runAccountingExport(from, to));
    } catch (err) {
      setError(errorMessage(err));
      setData(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="adm-card adm-form-card" style={{ marginTop: 18 }}>
      <div className="adm-card-head">
        <div>
          <h3>{t("Accounting export & VAT summary (G50 preparation)")}</h3>
          <p>{t("Generates sales journal, credit notes (Avoir), expenses and TVA summary CSVs for an external accountant for any period.")}</p>
        </div>
      </div>
      <div className="row wrap" style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap" }}>
        <label style={{ display: "grid", gap: 4 }}>{t("From")}<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label style={{ display: "grid", gap: 4 }}>{t("To")}<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button type="button" className="adm-btn primary sm" disabled={busy || !from || !to || to < from} onClick={() => void load()}>
          {busy ? t("Loading…") : t("Generate period summary")}
        </button>
      </div>
      {error && <p className="adm-form-error" role="alert" style={{ marginTop: 10 }}>{error}</p>}

      {data && (
        <div style={{ marginTop: 14, display: "grid", gap: 12 }}>
          <div className="adm-kpi-grid">
            <KpiCard label={t("Sales excl. VAT (HT)")} value={formatMoney(data.summary.sales_ht_total || 0, adminLang())} hint={`${data.summary.invoice_count || 0} ${t("documents")}`} />
            <KpiCard label={t("VAT collected (TVA)")} value={formatMoney(data.summary.sales_vat_total || 0, adminLang())} hint={`${t("Credit notes VAT")}: −${formatMoney(data.summary.credit_vat_total || 0, adminLang())}`} />
            <KpiCard label={t("Stamp duty (timbre)")} value={formatMoney(data.summary.timbre_total || 0, adminLang())} />
            <KpiCard label={t("Credit notes (Avoirs TTC)")} value={formatMoney(data.summary.credit_ttc_total || 0, adminLang())} hint={`${data.summary.credit_count || 0} ${t("credit notes")}`} />
          </div>
          <div className="row wrap" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="adm-btn ghost sm"
              onClick={() =>
                downloadCsv(`journal-ventes-${data.from}-${data.to}.csv`,
                  ["date", "doc_number", "order_number", "customer_name", "total_ht", "vat_amount", "timbre_amount", "total_ttc", "refunded_amount", "net_ttc", "payment_method", "payment_status", "wilaya"],
                  data.invoices.map((r) => [r.date, r.doc_number, r.order_number, r.customer_name, r.total_ht, r.vat_amount, r.timbre_amount, r.total_ttc, r.refunded_amount, r.net_ttc, r.payment_method, r.payment_status, r.wilaya]))
              }
            >
              <Download size={14} /> {t("Sales journal CSV ({n})", { n: data.invoices.length })}
            </button>
            <button
              type="button"
              className="adm-btn ghost sm"
              onClick={() =>
                downloadCsv(`journal-avoirs-${data.from}-${data.to}.csv`,
                  ["date", "credit_note_number", "order_number", "customer_name", "tax_base", "tax_amount", "timbre_amount", "amount_ttc", "reason"],
                  data.credit_notes.map((r) => [r.date, r.credit_note_number, r.order_number, r.customer_name, r.tax_base, r.tax_amount, r.timbre_amount, r.amount_ttc, r.reason]))
              }
            >
              <Download size={14} /> {t("Credit notes CSV ({n})", { n: data.credit_notes.length })}
            </button>
            <button
              type="button"
              className="adm-btn ghost sm"
              onClick={() =>
                downloadCsv(`journal-depenses-${data.from}-${data.to}.csv`,
                  ["expense_date", "category", "label", "amount", "notes"],
                  data.expenses.map((r) => [r.expense_date, r.category, r.label, r.amount, r.notes]))
              }
            >
              <Download size={14} /> {t("Expenses CSV ({n})", { n: data.expenses.length })}
            </button>
            <button
              type="button"
              className="adm-btn ghost sm"
              onClick={() => {
                const s = data.summary;
                downloadCsv(`tva-g50-summary-${data.from}-${data.to}.csv`, ["metric", "amount_dzd"], [
                  ["Period from", data.from],
                  ["Period to", data.to],
                  ["Taxable turnover HT (sales)", s.sales_ht_total || 0],
                  ["VAT collected on sales", s.sales_vat_total || 0],
                  ["VAT credited on credit notes", -(s.credit_vat_total || 0)],
                  ["Net VAT collected", Math.round(((s.sales_vat_total || 0) - (s.credit_vat_total || 0)) * 100) / 100],
                  ["Stamp duty (timbre fiscal)", s.timbre_total || 0],
                  ["Total invoiced TTC", s.sales_ttc_total || 0],
                  ["Credit notes TTC", s.credit_ttc_total || 0],
                  ["Business expenses recorded (TTC/amount)", s.expense_total || 0],
                ]);
                toast.push(t("VAT summary CSV downloaded."));
              }}
            >
              <Download size={14} /> {t("VAT summary CSV")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
