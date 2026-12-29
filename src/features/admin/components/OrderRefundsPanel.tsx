import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Printer, RotateCcw } from "lucide-react";
import type { Order } from "../../../lib/types";
import { createCreditNote, getCreditNoteDocument, listCreditNotes } from "../../../lib/adminApi";
import { formatDateTime, formatMoney } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import { useToast } from "../../../components/Toast";
import { openOrderDocumentPrint } from "../../../lib/orderDoc";
import { Badge, Drawer, LoadingBlock } from "../ui";
import { adminLang, t } from "../i18n";

export default function OrderRefundsPanel({
  order,
  items,
}: {
  order: Order;
  items: { id: number; quantity: number; unitPrice: number; productName: string; restockedQty?: number; variantLabel?: string }[];
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [formOpen, setFormOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [restock, setRestock] = useState(false);
  const [returnQty, setReturnQty] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);

  const notesQuery = useQuery({
    queryKey: ["admin", "credit-notes", order.id],
    queryFn: () => listCreditNotes(order.id, 50),
    retry: false,
  });

  const refunded = Number(order.refundedAmount || 0);
  const remaining = Math.max(0, Math.round((order.total - refunded) * 100) / 100);
  const notes = notesQuery.data ?? [];

  async function submitRefund() {
    const val = Math.round((Number(amount) || 0) * 100) / 100;
    if (val <= 0 || val > remaining + 0.005) {
      toast.push(t("Amount must be between 1 and {max} DZD (remaining refundable).", { max: remaining }), "error");
      return;
    }
    setBusy(true);
    try {
      const itemReturns = restock
        ? Object.entries(returnQty)
            .map(([k, v]) => ({ order_item_id: Number(k), quantity: Math.max(0, Math.floor(Number(v) || 0)) }))
            .filter((x) => x.quantity > 0)
        : [];
      await createCreditNote({
        orderId: order.id,
        amountTtc: val,
        reason: reason.trim() || t("Customer refund"),
        restock,
        items: itemReturns,
      });
      toast.push(t("Credit note (Avoir) issued and customer refunded amount recorded."));
      setFormOpen(false);
      setAmount("");
      setReason("");
      setReturnQty({});
      void qc.invalidateQueries({ queryKey: ["admin"] });
      void qc.invalidateQueries({ queryKey: ["storefront"] });
    } catch (e) {
      toast.push(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="adm-panel">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <h4 style={{ margin: 0 }}>{t("Refunds & credit notes (Avoir)")}</h4>
        {remaining > 0 && order.status !== "cancelled" && (
          <button
            type="button"
            className="adm-btn ghost sm"
            onClick={() => { setAmount(String(remaining)); setFormOpen(true); }}
          >
            <RotateCcw size={14} /> {t("Issue partial / full refund")}
          </button>
        )}
      </div>

      <div style={{ marginTop: 8, fontSize: 13, display: "flex", gap: 12, flexWrap: "wrap" }}>
        <span>{t("Refunded so far")}: <b>{formatMoney(refunded, adminLang())}</b></span>
        <span>{t("Remaining refundable")}: <b>{formatMoney(remaining, adminLang())}</b></span>
        {refunded > 0 && order.paymentStatus !== "refunded" && <Badge tone="amber">{t("Partially refunded")}</Badge>}
      </div>

      {notesQuery.isLoading ? (
        <LoadingBlock label={t("Loading credit notes…")} variant="drawer" />
      ) : notesQuery.isError ? (
        <small className="adm-muted" style={{ display: "block", marginTop: 6 }}>{t("Credit notes require the platform DB migrations to be applied.")}</small>
      ) : notes.length > 0 ? (
        <div style={{ display: "grid", gap: 6, marginTop: 10 }}>
          {notes.map((cn) => (
            <div key={cn.id} className="spread" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "8px 10px", border: "1px solid #ececf0", borderRadius: 8, flexWrap: "wrap" }}>
              <div>
                <b dir="ltr">{cn.credit_note_number}</b> · <b>{formatMoney(cn.amount_ttc, adminLang())}</b>
                <small className="adm-muted" style={{ display: "block" }}>{formatDateTime(cn.created_at, adminLang())}{cn.reason ? ` — ${cn.reason}` : ""}</small>
              </div>
              <button
                type="button"
                className="adm-btn ghost sm"
                onClick={async () => {
                  try {
                    const doc = await getCreditNoteDocument(cn.id);
                    openOrderDocumentPrint(doc, adminLang());
                  } catch (e) {
                    toast.push(errorMessage(e), "error");
                  }
                }}
              >
                <Printer size={13} /> {t("Print Avoir")}
              </button>
            </div>
          ))}
        </div>
      ) : null}

      <Drawer
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={t("Issue credit note (Avoir)")}
        subtitle={t("Creates a numbered Avoir document, tracks partial refunds and optionally returns units to stock.")}
        footer={
          <div className="adm-form-actions">
            <button type="button" className="adm-btn ghost" onClick={() => setFormOpen(false)} disabled={busy}>{t("Cancel")}</button>
            <button type="button" className="adm-btn primary" disabled={busy} onClick={() => void submitRefund()}>
              {busy ? t("Processing…") : t("Confirm refund & create Avoir")}
            </button>
          </div>
        }
      >
        <div style={{ display: "grid", gap: 12 }}>
          <label style={{ display: "grid", gap: 4 }}>
            {t("Refund amount (TTC, DZD)")} — {t("max {max}", { max: remaining })}
            <input type="number" min="1" max={remaining} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label style={{ display: "grid", gap: 4 }}>
            {t("Reason")}
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("e.g. damaged item, partial return…")} maxLength={300} />
          </label>
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} />
            {t("Return units to stock (records restock ledger entries)")}
          </label>
          {restock && (
            <div style={{ display: "grid", gap: 8 }}>
              {items.map((it) => {
                const available = Math.max(0, it.quantity - (it.restockedQty || 0));
                return (
                  <div key={it.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 13 }}>{it.productName}{it.variantLabel ? ` (${it.variantLabel})` : ""} — {t("returnable")}: {available}</span>
                    <input
                      type="number"
                      min="0"
                      max={available}
                      value={returnQty[it.id] ?? ""}
                      onChange={(e) => setReturnQty((prev) => ({ ...prev, [it.id]: e.target.value }))}
                      placeholder="0"
                      style={{ width: 80 }}
                      aria-label={t("Return qty")}
                    />
                  </div>
                );
              })}
            </div>
          )}
          <small className="adm-hint">{t("After issuing, print the Avoir from the credit note list on this page. Guests can also view it on the order tracking page (/track).")}</small>
        </div>
      </Drawer>
    </section>
  );
}
