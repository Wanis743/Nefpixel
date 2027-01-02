import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Coins, Download, Plus, Trash2, Wallet } from "lucide-react";
import {
  cancelRemittanceBatch,
  createExpense,
  createRemittanceBatch,
  deleteExpense,
  fetchCodSummary,
  fetchExpenses,
  fetchFinanceReport,
  fetchUnremittedCodOrders,
  recordRemittanceReceipt,
} from "../../../lib/adminApi";
import { errorMessage } from "../../../lib/supabase";
import { formatMoney, formatDateTime } from "../../../lib/format";
import { Badge, ErrorBlock, KpiCard, LoadingBlock, PageHeader } from "../ui";
import { adminLang, t } from "../i18n";
import { useToast } from "../../../components/Toast";
import AccountingExportCard from "../components/AccountingExportCard";

const EXP_CATS = [
  ["rent", "Rent"],
  ["salaries", "Salaries"],
  ["ads", "Ads & marketing"],
  ["packaging", "Packaging"],
  ["shipping_subsidy", "Shipping subsidy / failed COD"],
  ["utilities", "Utilities & internet"],
  ["bank_fees", "Bank / payment fees"],
  ["customs_transit", "Customs & transit"],
  ["other", "Other"],
] as const;

function catLabel(key: string): string {
  const found = EXP_CATS.find(([k]) => k === key);
  return t(found ? found[1] : key);
}

function money(v: number) {
  return formatMoney(Math.round(Number(v) || 0), adminLang());
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function Finance() {
  const toast = useToast();
  const qc = useQueryClient();
  const [months, setMonths] = useState(6);

  const [expDate, setExpDate] = useState(new Date().toISOString().slice(0, 10));
  const [expCat, setExpCat] = useState("ads");
  const [expLabel, setExpLabel] = useState("");
  const [expAmount, setExpAmount] = useState("");
  const [expNotes, setExpNotes] = useState("");

  const [remCarrier, setRemCarrier] = useState("");
  const [remRef, setRemRef] = useState("");
  const [remFees, setRemFees] = useState("0");
  const [remSelected, setRemSelected] = useState<Record<string, boolean>>({});
  const [receiptDrafts, setReceiptDrafts] = useState<Record<string, { amount: string; fees: string }>>({});

  const finQuery = useQuery({ queryKey: ["admin", "finance-report", months], queryFn: () => fetchFinanceReport(months) });
  const expQuery = useQuery({ queryKey: ["admin", "expenses"], queryFn: () => fetchExpenses(150) });
  const codQuery = useQuery({ queryKey: ["admin", "cod-remittances"], queryFn: fetchCodSummary });
  const unremittedQuery = useQuery({
    queryKey: ["admin", "unremitted-cod-orders", remCarrier],
    queryFn: () => fetchUnremittedCodOrders(remCarrier || undefined),
  });

  function invalidateMoney() {
    void qc.invalidateQueries({ queryKey: ["admin", "finance-report"] });
    void qc.invalidateQueries({ queryKey: ["admin", "expenses"] });
    void qc.invalidateQueries({ queryKey: ["admin", "cod-remittances"] });
    void qc.invalidateQueries({ queryKey: ["admin", "unremitted-cod-orders"] });
  }

  const expMut = useMutation({
    mutationFn: createExpense,
    onSuccess: () => {
      setExpLabel("");
      setExpAmount("");
      setExpNotes("");
      invalidateMoney();
      toast.push(t("Expense recorded."));
    },
    onError: (e) => toast.push(errorMessage(e), "error"),
  });

  const delExpMut = useMutation({
    mutationFn: deleteExpense,
    onSuccess: () => {
      invalidateMoney();
      toast.push(t("Expense deleted."));
    },
    onError: (e) => toast.push(errorMessage(e), "error"),
  });

  const remMut = useMutation({
    mutationFn: createRemittanceBatch,
    onSuccess: () => {
      setRemSelected({});
      setRemRef("");
      invalidateMoney();
      toast.push(t("Remittance batch created."));
    },
    onError: (e) => toast.push(errorMessage(e), "error"),
  });

  const recMut = useMutation({
    mutationFn: recordRemittanceReceipt,
    onSuccess: () => {
      invalidateMoney();
      toast.push(t("Remittance receipt recorded."));
    },
    onError: (e) => toast.push(errorMessage(e), "error"),
  });

  const cancelRemMut = useMutation({
    mutationFn: cancelRemittanceBatch,
    onSuccess: () => {
      invalidateMoney();
      toast.push(t("Remittance batch cancelled and orders unlinked."));
    },
    onError: (e) => toast.push(errorMessage(e), "error"),
  });

  function submitExpense(e: FormEvent) {
    e.preventDefault();
    const amt = Number(expAmount);
    if (expLabel.trim().length < 2) return toast.push(t("Enter an expense label."), "error");
    if (!Number.isFinite(amt) || amt <= 0) return toast.push(t("Amount must be greater than zero."), "error");
    expMut.mutate({ expenseDate: expDate, category: expCat, label: expLabel.trim(), amount: amt, notes: expNotes });
  }

  function submitRemittance(e: FormEvent) {
    e.preventDefault();
    const ids = Object.entries(remSelected).filter(([, v]) => v).map(([k]) => k);
    if (!remCarrier.trim()) return toast.push(t("Choose or enter a courier/carrier name."), "error");
    if (!ids.length) return toast.push(t("Select at least one delivered COD order."), "error");
    remMut.mutate({
      carrier: remCarrier.trim(),
      orderIds: ids,
      reference: remRef.trim(),
      fees: Number(remFees) || 0,
    });
  }

  const totals = finQuery.data?.totals;

  return (
    <>
      <PageHeader
        title={t("Finance, expenses & COD cash")}
        subtitle={t("Net profit after operating expenses and reconciliation of courier cash-on-delivery remittances.")}
        actions={
          <select className="adm-select" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
            <option value={3}>{t("Last 3 months")}</option>
            <option value={6}>{t("Last 6 months")}</option>
            <option value={12}>{t("Last 12 months")}</option>
          </select>
        }
      />

      {finQuery.isLoading ? (
        <LoadingBlock />
      ) : finQuery.error ? (
        <ErrorBlock message={errorMessage(finQuery.error)} />
      ) : (
        <>
          <section className="adm-kpi-grid">
            <KpiCard label={t("Revenue (period)")} value={money(totals?.revenue ?? 0)} />
            <KpiCard label={t("Gross profit (period)")} value={money(totals?.gross_profit ?? 0)} />
            <KpiCard label={t("Operating expenses")} value={money(totals?.expenses ?? 0)} />
            <KpiCard label={t("Net profit")} value={money(totals?.net_profit ?? 0)} hint={t("Gross profit minus expenses")} />
          </section>

          <section className="adm-card" style={{ padding: 16, marginBottom: 20 }}>
            <div className="spread wrap" style={{ marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>{t("Monthly profit & loss (P&L)")}</h3>
              <button
                type="button"
                className="adm-btn ghost sm"
                onClick={() =>
                  downloadCsv(`nefpixel-pnl-${months}m.csv`, [
                    ["Month", "Revenue", "Gross profit", "Expenses", "Net profit"],
                    ...(finQuery.data?.rows ?? []).map((r) => [r.month, r.revenue, r.gross_profit, r.expenses, r.net_profit]),
                  ])
                }
              >
                <Download size={14} /> CSV
              </button>
            </div>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr><th>{t("Month")}</th><th>{t("Revenue")}</th><th>{t("Gross profit")}</th><th>{t("Expenses")}</th><th>{t("Net profit")}</th></tr>
                </thead>
                <tbody>
                  {(finQuery.data?.rows ?? []).map((r) => (
                    <tr key={r.month}>
                      <td><b>{r.month}</b></td>
                      <td>{money(r.revenue)}</td>
                      <td>{money(r.gross_profit)}</td>
                      <td>{money(r.expenses)}</td>
                      <td><b style={{ color: r.net_profit < 0 ? "#c0392b" : "#1e7e34" }}>{money(r.net_profit)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <section className="adm-card adm-form-card" style={{ marginBottom: 20 }}>
        <div className="adm-card-head">
          <div><h3>{t("Operating expenses")}</h3><p>{t("Rent, salaries, ads, packaging, customs and shipping subsidies.")}</p></div>
        </div>
        <form onSubmit={submitExpense} className="adm-form">
          <div className="adm-form-row three">
            <label>{t("Date")}<input type="date" value={expDate} onChange={(e) => setExpDate(e.target.value)} required /></label>
            <label>
              {t("Category")}
              <select value={expCat} onChange={(e) => setExpCat(e.target.value)}>
                {EXP_CATS.map(([k, l]) => <option key={k} value={k}>{catLabel(k) || t(l)}</option>)}
              </select>
            </label>
            <label>{t("Amount (DZD)")}<input type="number" min="1" step="0.01" value={expAmount} onChange={(e) => setExpAmount(e.target.value)} required /></label>
          </div>
          <div className="adm-form-row">
            <label>{t("Label")}<input value={expLabel} onChange={(e) => setExpLabel(e.target.value)} maxLength={120} required placeholder={t("e.g. Facebook ads November")} /></label>
            <label>{t("Notes (optional)")}<input value={expNotes} onChange={(e) => setExpNotes(e.target.value)} maxLength={300} /></label>
          </div>
          <div className="adm-form-actions">
            <button type="submit" className="adm-btn primary" disabled={expMut.isPending}><Plus size={14} /> {t("Add expense")}</button>
          </div>
        </form>
        <div className="adm-table-wrap" style={{ marginTop: 12 }}>
          <table className="adm-table">
            <thead><tr><th>{t("Date")}</th><th>{t("Category")}</th><th>{t("Label")}</th><th>{t("Amount")}</th><th></th></tr></thead>
            <tbody>
              {(expQuery.data ?? []).slice(0, 40).map((ex) => (
                <tr key={ex.id}>
                  <td>{ex.expense_date}</td>
                  <td>{catLabel(ex.category)}</td>
                  <td>{ex.label}</td>
                  <td><b>{money(ex.amount)}</b></td>
                  <td>
                    <button type="button" className="adm-icon-btn danger" aria-label={t("Delete")} onClick={() => { if (window.confirm(t("Delete this expense?"))) delExpMut.mutate(ex.id); }}>
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
              {!(expQuery.data ?? []).length && <tr><td colSpan={5} className="adm-muted">{t("No expenses recorded yet.")}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="adm-card" style={{ padding: 18 }}>
        <div className="adm-card-head">
          <div>
            <h3><Wallet size={18} /> {t("Courier COD remittances & cash reconciliation")}</h3>
            <p>{t("Cash collected by couriers on delivered COD orders vs cash actually paid back to your store.")}</p>
          </div>
        </div>

        <div className="row wrap" style={{ gap: 10, margin: "12px 0 18px" }}>
          {(codQuery.data?.by_carrier ?? []).map((c) => (
            <button key={c.carrier} type="button" className="adm-card" style={{ padding: "10px 14px", cursor: "pointer", textAlign: "start" }} onClick={() => setRemCarrier(c.carrier === "Non assigné" ? "" : c.carrier)}>
              <small className="adm-muted">{c.carrier}</small>
              <div style={{ fontWeight: 700, fontSize: 16 }}>{money(c.unremitted_total)}</div>
              <small>{t("{n} orders awaiting remittance", { n: c.unremitted_orders })}</small>
            </button>
          ))}
          {!(codQuery.data?.by_carrier ?? []).length && <p className="adm-muted">{t("No unremitted delivered COD cash — all reconciled.")}</p>}
        </div>

        <form onSubmit={submitRemittance} className="adm-form adm-panel" style={{ padding: 14, marginBottom: 18 }}>
          <b>{t("Create a remittance batch from delivered COD orders")}</b>
          <div className="adm-form-row three" style={{ marginTop: 8 }}>
            <label>
              {t("Carrier / courier")}
              <input value={remCarrier} onChange={(e) => setRemCarrier(e.target.value)} list="cod-carriers" placeholder="Yalidine, Noest, ZR Express…" />
              <datalist id="cod-carriers">
                {(codQuery.data?.by_carrier ?? []).map((c) => <option key={c.carrier} value={c.carrier === "Non assigné" ? "" : c.carrier} />)}
              </datalist>
            </label>
            <label>{t("Courier reference")}<input value={remRef} onChange={(e) => setRemRef(e.target.value)} placeholder="Batch / virement ref" /></label>
            <label>{t("Deductions / fees (DZD)")}<input type="number" min="0" value={remFees} onChange={(e) => setRemFees(e.target.value)} /></label>
          </div>
          <div style={{ maxHeight: 220, overflowY: "auto", marginTop: 10 }}>
            {(unremittedQuery.data ?? []).map((o) => (
              <label key={o.id} className="row" style={{ gap: 8, padding: "4px 0", fontSize: 13 }}>
                <input type="checkbox" checked={Boolean(remSelected[o.id])} onChange={() => setRemSelected((p) => ({ ...p, [o.id]: !p[o.id] }))} />
                <span><b>{o.order_number}</b> · {money(o.total)} · {o.carrier || "—"}</span>
              </label>
            ))}
            {!(unremittedQuery.data ?? []).length && <small className="adm-muted">{t("No unremitted delivered COD orders for this carrier filter.")}</small>}
          </div>
          <div className="adm-form-actions" style={{ marginTop: 10 }}>
            <button type="submit" className="adm-btn primary sm" disabled={remMut.isPending}><Coins size={14} /> {t("Create remittance batch")}</button>
          </div>
        </form>

        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr><th>{t("Batch")}</th><th>{t("Expected")}</th><th>{t("Received")}</th><th>{t("Status")}</th><th>{t("Action")}</th></tr>
            </thead>
            <tbody>
              {(codQuery.data?.batches ?? []).filter((b) => b.status !== "cancelled").map((b) => {
                const draft = receiptDrafts[b.id] ?? { amount: String(b.received_amount ?? b.expected_total - b.fees_deducted), fees: String(b.fees_deducted) };
                return (
                  <tr key={b.id}>
                    <td>
                      <b>{b.carrier}</b>{b.reference ? ` · ${b.reference}` : ""}<br />
                      <small className="adm-muted">{b.orders_count} orders · {formatDateTime(b.created_at, adminLang())}</small>
                    </td>
                    <td>{money(b.expected_total)}<br /><small className="adm-muted">fees: {money(b.fees_deducted)}</small></td>
                    <td>{b.received_amount !== null ? money(b.received_amount) : "—"}</td>
                    <td>
                      <Badge tone={b.status === "reconciled" ? "green" : b.status === "discrepancy" ? "red" : "amber"}>{t(b.status)}</Badge>
                    </td>
                    <td>
                      {b.status !== "cancelled" && (
                        <div className="row wrap" style={{ gap: 4 }}>
                          <input type="number" placeholder={t("Received")} style={{ width: 105 }} value={draft.amount} onChange={(e) => setReceiptDrafts((p) => ({ ...p, [b.id]: { ...draft, amount: e.target.value } }))} />
                          <input type="number" placeholder={t("Fees")} style={{ width: 75 }} value={draft.fees} onChange={(e) => setReceiptDrafts((p) => ({ ...p, [b.id]: { ...draft, fees: e.target.value } }))} />
                          <button
                            type="button"
                            className="adm-btn primary sm"
                            disabled={recMut.isPending}
                            onClick={() => recMut.mutate({ id: b.id, receivedAmount: Number(draft.amount) || 0, fees: Number(draft.fees) || 0 })}
                          >
                            {t("Save receipt")}
                          </button>
                          <button type="button" className="adm-btn ghost sm" disabled={cancelRemMut.isPending} onClick={() => { if (window.confirm(t("Unlink orders and cancel this batch?"))) cancelRemMut.mutate(b.id); }}>
                            {t("Cancel")}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!(codQuery.data?.batches ?? []).filter((b) => b.status !== "cancelled").length && (
                <tr><td colSpan={5} className="adm-muted">{t("No remittance batches yet.")}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
          <AccountingExportCard />
    </>
  );
}
