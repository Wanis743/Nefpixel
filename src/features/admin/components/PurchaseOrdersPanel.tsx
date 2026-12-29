import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PackagePlus, Plus, Printer, RefreshCw, Trash2, Truck } from "lucide-react";
import type { Product, PurchaseOrderDetail, PurchaseOrderItemRow, PurchaseOrderSummary } from "../../../lib/types";
import type { SupplierRow } from "../../../lib/adminApi";
import {
  getCostHistory,
  getPurchaseOrder,
  listPurchaseOrders,
  listProductVariants,
  receivePurchaseOrder,
  savePurchaseOrder,
  setPurchaseOrderStatus,
} from "../../../lib/adminApi";
import { formatDate, formatMoney, formatNumber } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import { useToast } from "../../../components/Toast";
import { Badge, ConfirmDialog, Drawer, EmptyState, LoadingBlock, Pagination } from "../ui";
import { adminLang, t } from "../i18n";

const STATUS_TONE: Record<string, "neutral" | "amber" | "green" | "red" | "pink"> = {
  draft: "neutral",
  ordered: "pink",
  partially_received: "amber",
  received: "green",
  cancelled: "red",
};

interface DraftLine {
  key: string;
  productId: string;
  variantId: string | null;
  quantityOrdered: number;
  unitCost: number;
}

function statusLabel(st: string): string {
  const map: Record<string, string> = {
    draft: t("Draft"),
    ordered: t("Ordered"),
    partially_received: t("Partially received"),
    received: t("Received"),
    cancelled: t("Cancelled"),
  };
  return map[st] || st;
}

export default function PurchaseOrdersPanel({
  suppliers,
  products,
}: {
  suppliers: SupplierRow[];
  products: Product[];
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [page, setPage] = useState(1);
  const [editOpen, setEditOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<string | null>(null);

  const poQuery = useQuery({
    queryKey: ["admin", "po-list", statusFilter, supplierFilter],
    queryFn: () => listPurchaseOrders({ status: statusFilter, supplierId: supplierFilter || null, limit: 200 }),
  });

  const list = poQuery.data ?? [];
  const pageSize = 12;
  const pageCount = Math.max(1, Math.ceil(list.length / pageSize));
  const visible = list.slice((page - 1) * pageSize, page * pageSize);
  const openValue = list.filter((p) => p.status === "ordered" || p.status === "partially_received").reduce((s, p) => s + p.total_goods_dzd * p.exchange_rate, 0);

  function invalidatePos() {
    void queryClient.invalidateQueries({ queryKey: ["admin", "po-list"] });
    void queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
    void queryClient.invalidateQueries({ queryKey: ["admin", "movements"] });
    void queryClient.invalidateQueries({ queryKey: ["admin"] });
  }

  const statusMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "ordered" | "cancelled" }) => setPurchaseOrderStatus(id, status),
    onSuccess: () => {
      invalidatePos();
      toast.push(t("Purchase order updated."));
    },
    onError: (e) => toast.push(errorMessage(e), "error"),
  });

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="adm-card adm-toolbar-card">
        <div className="adm-toolbar">
          <div className="adm-filter-pills">
            {[
              ["", t("All")],
              ["draft", t("Draft")],
              ["ordered", t("Ordered")],
              ["partially_received", t("Partially received")],
              ["received", t("Received")],
              ["cancelled", t("Cancelled")],
            ].map(([val, label]) => (
              <button key={val || "all"} type="button" className={statusFilter === val ? "active" : ""} onClick={() => { setStatusFilter(val); setPage(1); }}>
                {label}
              </button>
            ))}
          </div>
          <div className="row" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <select value={supplierFilter} onChange={(e) => { setSupplierFilter(e.target.value); setPage(1); }} aria-label={t("Filter by supplier")}>
              <option value="">{t("All suppliers")}</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            <button type="button" className="adm-icon-btn" aria-label={t("Refresh")} onClick={() => void poQuery.refetch()}>
              <RefreshCw size={15} />
            </button>
            <button type="button" className="adm-btn primary sm" onClick={() => { setEditId(null); setEditOpen(true); }}>
              <Plus size={14} /> {t("New purchase order")}
            </button>
          </div>
        </div>
        <div style={{ padding: "6px 12px", fontSize: 13 }} className="adm-hint">
          {t("{n} open supplier order value (DZD eq.)", { n: formatMoney(openValue, adminLang()) })}
        </div>
      </div>

      {poQuery.isLoading ? (
        <LoadingBlock label={t("Loading purchase orders…")} />
      ) : poQuery.isError ? (
        <div className="adm-card" style={{ padding: 16 }} role="alert">
          <p className="adm-form-error">{errorMessage(poQuery.error)}</p>
          <small className="adm-hint">{t("If tables are missing, apply the platform database migrations first.")}</small>
        </div>
      ) : visible.length === 0 ? (
        <EmptyState icon={<Truck />} title={t("No purchase orders yet")} message={t("Create a purchase order to send to a supplier and receive stock with landed costs.")} />
      ) : (
        <div className="adm-card adm-table-card">
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("PO number")}</th>
                  <th>{t("Supplier")}</th>
                  <th>{t("Status")}</th>
                  <th>{t("Received / ordered")}</th>
                  <th>{t("Goods value")}</th>
                  <th>{t("Invoice match")}</th>
                  <th>{t("Expected")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map((po) => (
                  <tr key={po.id}>
                    <td><b dir="ltr">{po.po_number}</b><br /><small className="adm-hint">{formatDate(po.created_at, adminLang())}</small></td>
                    <td>{po.supplier_name || "—"}</td>
                    <td><Badge tone={STATUS_TONE[po.status] || "neutral"}>{statusLabel(po.status)}</Badge></td>
                    <td dir="ltr">{po.received_units} / {po.ordered_units}</td>
                    <td>
                      <b>{formatMoney(po.total_goods_dzd, adminLang())}</b>
                      {po.currency !== "DZD" && (<><br /><small className="adm-hint">{po.total_goods} {po.currency}</small></>)}
                    </td>
                    <td>
                      {po.match_status === "matched" ? (
                        <Badge tone="green">{t("Matched")}</Badge>
                      ) : po.match_status === "missing_invoice" ? (
                        <Badge tone="amber">{t("Missing supplier invoice")}</Badge>
                      ) : (
                        <span className="adm-hint">—</span>
                      )}
                    </td>
                    <td>{po.expected_date ? formatDate(po.expected_date, adminLang()) : "—"}</td>
                    <td className="adm-cell-actions">
                      <button type="button" className="adm-btn ghost sm" onClick={() => setDetailId(po.id)}>{t("Open")}</button>
                      {po.status === "draft" && (
                        <>
                          <button type="button" className="adm-icon-btn" aria-label={t("Edit PO")} onClick={() => { setEditId(po.id); setEditOpen(true); }}><PackagePlus size={14} /></button>
                          <button type="button" className="adm-btn primary sm" disabled={statusMut.isPending} onClick={() => statusMut.mutate({ id: po.id, status: "ordered" })}>{t("Order")}</button>
                        </>
                      )}
                      {(po.status === "draft" || po.status === "ordered") && (
                        <button type="button" className="adm-icon-btn danger" aria-label={t("Cancel PO")} onClick={() => setCancelTarget(po.id)}><Trash2 size={14} /></button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageCount={pageCount} total={list.length} onChange={setPage} />
        </div>
      )}

      <PurchaseOrderEditDrawer
        open={editOpen}
        editId={editId}
        suppliers={suppliers}
        products={products}
        onClose={() => setEditOpen(false)}
        onSaved={() => {
          setEditOpen(false);
          invalidatePos();
          toast.push(t("Purchase order saved."));
        }}
      />

      {detailId && (
        <PurchaseOrderDetailDrawer
          poId={detailId}
          onClose={() => setDetailId(null)}
          onChanged={() => invalidatePos()}
        />
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title={t("Cancel purchase order")}
        message={t("The purchase order will be marked cancelled. Already received stock is not affected.")}
        confirmLabel={t("Cancel PO")}
        tone="danger"
        onCancel={() => setCancelTarget(null)}
        onConfirm={async () => {
          if (!cancelTarget) return;
          try {
            await setPurchaseOrderStatus(cancelTarget, "cancelled");
            setCancelTarget(null);
            invalidatePos();
            toast.push(t("Purchase order cancelled."));
          } catch (e) {
            toast.push(errorMessage(e), "error");
          }
        }}
      />
    </div>
  );
}

function PurchaseOrderEditDrawer({
  open,
  editId,
  suppliers,
  products,
  onClose,
  onSaved,
}: {
  open: boolean;
  editId: string | null;
  suppliers: SupplierRow[];
  products: Product[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [supplierId, setSupplierId] = useState("");
  const [currency, setCurrency] = useState<"DZD" | "USD" | "EUR">("DZD");
  const [exchangeRate, setExchangeRate] = useState("1");
  const [shippingCost, setShippingCost] = useState("0");
  const [otherCosts, setOtherCosts] = useState("0");
  const [expectedDate, setExpectedDate] = useState("");
  const [invoiceRef, setInvoiceRef] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [error, setError] = useState("");
  const [loadedKey, setLoadedKey] = useState<string | null>(null);

  // Load existing PO once per drawer open/editId.
  const existingQuery = useQuery({
    queryKey: ["admin", "po-detail", editId],
    queryFn: () => getPurchaseOrder(editId!),
    enabled: open && Boolean(editId),
  });

  if (open && editId && existingQuery.data && loadedKey !== editId) {
    const d = existingQuery.data;
    setLoadedKey(editId);
    setSupplierId(String(d.po.supplier_id || ""));
    setCurrency((d.po.currency as "DZD" | "USD" | "EUR") || "DZD");
    setExchangeRate(String(d.po.exchange_rate || 1));
    setShippingCost(String(d.po.shipping_cost ?? 0));
    setOtherCosts(String(d.po.other_costs ?? 0));
    setExpectedDate(d.po.expected_date ? String(d.po.expected_date).slice(0, 10) : "");
    setInvoiceRef(d.po.supplier_invoice_ref || "");
    setNotes(d.po.notes || "");
    setLines(d.items.map((i) => ({
      key: `${i.product_id}:${i.variant_id || ""}`,
      productId: i.product_id,
      variantId: i.variant_id,
      quantityOrdered: i.quantity_ordered,
      unitCost: i.unit_cost,
    })));
    setError("");
  }
  if (open && !editId && loadedKey !== "new") {
    setLoadedKey("new");
    setSupplierId(suppliers[0]?.id || "");
    setCurrency("DZD");
    setExchangeRate("1");
    setShippingCost("0");
    setOtherCosts("0");
    setExpectedDate("");
    setInvoiceRef("");
    setNotes("");
    setLines([]);
    setError("");
  }
  if (!open && loadedKey !== null) {
    setLoadedKey(null);
  }

  const saveMut = useMutation({
    mutationFn: async () => {
      await savePurchaseOrder({
        ...(editId ? { id: editId } : {}),
        supplier_id: supplierId,
        currency,
        exchange_rate: currency === "DZD" ? 1 : Number(exchangeRate) || 0,
        shipping_cost: Number(shippingCost) || 0,
        other_costs: Number(otherCosts) || 0,
        expected_date: expectedDate || "",
        supplier_invoice_ref: invoiceRef.trim(),
        notes,
        items: lines.map((l) => ({
          product_id: l.productId,
          variant_id: l.variantId,
          quantity_ordered: l.quantityOrdered,
          unit_cost: l.unitCost,
        })),
      });
    },
    onSuccess: onSaved,
    onError: (e) => setError(errorMessage(e)),
  });

  function validate(): boolean {
    if (!supplierId) return setError(t("Choose a supplier.")), false;
    if (currency !== "DZD" && !(Number(exchangeRate) > 0)) return setError(t("Enter a positive exchange rate to DZD.")), false;
    if (!lines.length) return setError(t("Add at least one product line.")), false;
    for (const l of lines) {
      if (l.quantityOrdered < 1 || l.unitCost < 0) return setError(t("Line quantities must be positive and costs non-negative.")), false;
    }
    setError("");
    return true;
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={editId ? t("Edit purchase order") : t("New purchase order")}
      subtitle={t("Line unit costs are in the selected PO currency. Shipping and other costs are distributed proportionally over unit costs at receiving.")}
      wide
      footer={
        <div className="adm-form-actions">
          <button type="button" className="adm-btn ghost" onClick={onClose}>{t("Cancel")}</button>
          <button type="button" className="adm-btn primary" disabled={saveMut.isPending} onClick={() => { if (validate()) saveMut.mutate(); }}>
            {saveMut.isPending ? t("Saving…") : t("Save purchase order")}
          </button>
        </div>
      }
    >
      {existingQuery.isLoading ? (
        <LoadingBlock label={t("Loading…")} />
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          <div className="adm-form-row three" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10 }}>
            <label>{t("Supplier")}<select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">{t("Choose supplier…")}</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
            <label>{t("Currency")}<select value={currency} onChange={(e) => { const c = e.target.value as "DZD" | "USD" | "EUR"; setCurrency(c); setExchangeRate(c === "DZD" ? "1" : c === "USD" ? "200" : "215"); }}>
              <option value="DZD">DZD</option><option value="USD">USD</option><option value="EUR">EUR</option>
            </select></label>
            {currency !== "DZD" && (
              <label>{t("Exchange rate (to DZD)")}<input type="number" step="0.01" min="0" value={exchangeRate} onChange={(e) => setExchangeRate(e.target.value)} dir="ltr" /></label>
            )}
            <label>{t("Shipping cost (PO currency)")}<input type="number" min="0" value={shippingCost} onChange={(e) => setShippingCost(e.target.value)} /></label>
            <label>{t("Other landed costs (customs, transit)")}<input type="number" min="0" value={otherCosts} onChange={(e) => setOtherCosts(e.target.value)} /></label>
            <label>{t("Expected delivery date")}<input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} /></label>
          </div>
          <label>{t("Supplier invoice number (for 3-way match)")}<input value={invoiceRef} onChange={(e) => setInvoiceRef(e.target.value)} placeholder="FAC-..." dir="ltr" /></label>
          <label>{t("Notes")}<textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>

          <div style={{ display: "grid", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <b>{t("Lines ({n})", { n: lines.length })}</b>
              <button
                type="button"
                className="adm-btn ghost sm"
                onClick={() => {
                  const p = products.find((x) => x.status === "active" && !lines.some((l) => l.productId === x.id));
                  if (!p) return;
                  const unitCost = Number(((Number(p.costPrice || p.price * 0.7)) / (currency === "DZD" ? 1 : Number(exchangeRate) || 200))).toFixed(2);
                  setLines([...lines, { key: `${p.id}:${Date.now()}`, productId: p.id, variantId: null, quantityOrdered: 10, unitCost: Number(unitCost) }]);
                }}
              >
                <Plus size={14} /> {t("Add line")}
              </button>
            </div>
            {lines.map((l, idx) => (
              <PoLineEditor
                key={l.key}
                line={l}
                products={products}
                currency={currency}
                onChange={(patch) => setLines(lines.map((x, i) => (i === idx ? { ...x, ...patch } : x)))}
                onRemove={() => setLines(lines.filter((_, i) => i !== idx))}
              />
            ))}
          </div>
          {error && <p className="adm-form-error" role="alert">{error}</p>}
        </div>
      )}
    </Drawer>
  );
}

function PoLineEditor({
  line,
  products,
  currency,
  onChange,
  onRemove,
}: {
  line: DraftLine;
  products: Product[];
  currency: string;
  onChange: (patch: Partial<DraftLine>) => void;
  onRemove: () => void;
}) {
  const selected = products.find((p) => p.id === line.productId);
  const variantsQuery = useQuery({
    queryKey: ["admin", "variants", line.productId],
    queryFn: () => listProductVariants(line.productId),
    enabled: Boolean(line.productId),
  });
  const variants = variantsQuery.data ?? [];

  return (
    <div style={{ display: "grid", gridTemplateColumns: "2fr 1.3fr 0.7fr 1fr auto", gap: 6, alignItems: "end", flexWrap: "wrap" }}>
      <label style={{ display: "grid", gap: 3, fontSize: 12 }}>
        {t("Product")}
        <select
          value={line.productId}
          onChange={(e) => {
            const p = products.find((x) => x.id === e.target.value);
            onChange({ productId: e.target.value, variantId: null, unitCost: p && currency === "DZD" ? Number(p.costPrice || 0) : line.unitCost });
          }}
        >
          {products.filter((p) => p.status === "active" || p.id === line.productId).slice(0, 600).map((p) => (
            <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>
          ))}
        </select>
      </label>
      {variants.length > 0 || selected?.variants.length ? (
        <label style={{ display: "grid", gap: 3, fontSize: 12 }}>
          {t("Variant")}
          <select value={line.variantId || ""} onChange={(e) => onChange({ variantId: e.target.value || null })}>
            <option value="">{t("Select variant…")}</option>
            {variants.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </label>
      ) : <div />}
      <label style={{ display: "grid", gap: 3, fontSize: 12 }}>
        {t("Qty")}
        <input type="number" min="1" value={line.quantityOrdered} onChange={(e) => onChange({ quantityOrdered: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} />
      </label>
      <label style={{ display: "grid", gap: 3, fontSize: 12 }}>
        {t("Unit cost ({cur})", { cur: currency })}
        <input type="number" min="0" step="0.01" value={line.unitCost} onChange={(e) => onChange({ unitCost: Math.max(0, Number(e.target.value) || 0) })} />
      </label>
      <button type="button" className="adm-icon-btn danger" aria-label={t("Remove line")} onClick={onRemove}><Trash2 size={14} /></button>
    </div>
  );
}

function PurchaseOrderDetailDrawer({
  poId,
  onClose,
  onChanged,
}: {
  poId: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const detailQuery = useQuery({ queryKey: ["admin", "po-detail", poId], queryFn: () => getPurchaseOrder(poId) });
  const [receiveQty, setReceiveQty] = useState<Record<number, string>>({});
  const [receiveSerials, setReceiveSerials] = useState<Record<number, string>>({});
  const [costMode, setCostMode] = useState<"weighted" | "last">("weighted");
  const [invoiceRef, setInvoiceRef] = useState<string | null>(null);
  const [historyProductId, setHistoryProductId] = useState<string | null>(null);

  const historyQuery = useQuery({
    queryKey: ["admin", "cost-history", historyProductId],
    queryFn: () => getCostHistory(historyProductId!, 10),
    enabled: Boolean(historyProductId),
  });

  const detail = detailQuery.data;
  const po = detail?.po;
  const items = detail?.items || [];

  const canReceive = Boolean(po && ["draft", "ordered", "partially_received"].includes(String(po.status)));
  const ratio = detail ? (Number(po?.shipping_cost || 0) + Number(po?.other_costs || 0)) / Math.max(1, items.reduce((s, i) => s + i.quantity_ordered * i.unit_cost, 0)) : 0;
  const landedDzd = (i: PurchaseOrderItemRow) => Math.round(i.unit_cost * (1 + ratio) * Number(po?.exchange_rate || 1) * 100) / 100;

  async function submitReceive() {
    const receipts: { po_item_id: number; qty: number; serials?: string[] }[] = [];
    for (const i of items) {
      const qty = Number(receiveQty[i.id] || 0);
      if (!qty) continue;
      const remaining = i.quantity_ordered - i.quantity_received;
      if (!Number.isInteger(qty) || qty < 1 || qty > remaining) {
        toast.push(t("Invalid receive quantity on {sku} (max {max}).", { sku: i.product_sku, max: remaining }), "error");
        return;
      }
      const rawSer = (receiveSerials[i.id] || "").split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
      if (rawSer.length > 0 && rawSer.length !== qty) {
        toast.push(t("Serial count must match quantity for {sku}.", { sku: i.product_sku }), "error");
        return;
      }
      receipts.push({ po_item_id: i.id, qty, ...(rawSer.length ? { serials: rawSer } : {}) });
    }
    if (!receipts.length) {
      toast.push(t("Enter at least one quantity to receive."), "error");
      return;
    }
    try {
      await receivePurchaseOrder(poId, receipts, costMode);
      toast.push(t("Stock received and cost updated."));
      setReceiveQty({});
      setReceiveSerials({});
      void detailQuery.refetch();
      onChanged();
      void queryClient.invalidateQueries({ queryKey: ["admin", "cost-history"] });
    } catch (e) {
      toast.push(errorMessage(e), "error");
    }
  }

  return (
    <Drawer
      open={Boolean(poId)}
      onClose={onClose}
      title={po ? `${po.po_number} · ${po.supplier_name || ""}` : t("Purchase order")}
      subtitle={po ? `${statusLabel(String(po.status))} · ${po.currency} · rate ${po.exchange_rate}` : undefined}
      wide
      footer={
        <div className="adm-form-actions">
          <button type="button" className="adm-btn ghost" onClick={() => po && printPurchaseOrderHtml(detail!)} disabled={!po}>
            <Printer size={14} /> {t("Print PO")}
          </button>
          <button type="button" className="adm-btn ghost" onClick={onClose}>{t("Close")}</button>
        </div>
      }
    >
      {detailQuery.isLoading || !po ? (
        <LoadingBlock label={t("Loading…")} />
      ) : (
        <div style={{ display: "grid", gap: 14 }}>
          <div className="adm-card" style={{ padding: 12, display: "grid", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
              <span>{t("Goods value (DZD eq.)")}: <b>{formatMoney(items.reduce((s, i) => s + i.quantity_ordered * i.unit_cost * Number(po.exchange_rate), 0), adminLang())}</b></span>
              <span>{t("Shipping + other")}: <b>{formatMoney((Number(po.shipping_cost) + Number(po.other_costs)) * Number(po.exchange_rate), adminLang())}</b></span>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <label style={{ fontSize: 13 }}>{t("Supplier invoice ref")}:</label>
              <input value={invoiceRef !== null ? invoiceRef : po.supplier_invoice_ref || ""} onChange={(e) => setInvoiceRef(e.target.value)} placeholder="FAC-..." style={{ flex: "1 1 160px" }} />
              <button
                type="button"
                className="adm-btn ghost sm"
                onClick={async () => {
                  try {
                    await savePurchaseOrder({ id: po.id, supplier_invoice_ref: invoiceRef ?? po.supplier_invoice_ref ?? "" });
                    setInvoiceRef(null);
                    void detailQuery.refetch();
                    onChanged();
                    toast.push(t("Invoice reference saved."));
                  } catch (e) {
                    toast.push(errorMessage(e), "error");
                  }
                }}
              >
                {t("Save ref")}
              </button>
            </div>
            {po.notes && <small className="adm-hint">{po.notes}</small>}
          </div>

          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("Item")}</th>
                  <th>{t("Ordered")}</th>
                  <th>{t("Received")}</th>
                  <th>{t("Unit cost")}</th>
                  <th>{t("Landed cost/u (DZD)")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <PoItemRows
                    key={i.id}
                    item={i}
                    landed={landedDzd(i)}
                    currency={String(po.currency)}
                    canReceive={canReceive}
                    qtyValue={receiveQty[i.id] ?? ""}
                    onQtyChange={(v) => setReceiveQty((prev) => ({ ...prev, [i.id]: v }))}
                    serialsValue={receiveSerials[i.id] ?? ""}
                    onSerialsChange={(v) => setReceiveSerials((prev) => ({ ...prev, [i.id]: v }))}
                    onShowHistory={() => setHistoryProductId((cur) => (cur === i.product_id ? null : i.product_id))}
                    showHistory={historyProductId === i.product_id}
                    history={historyProductId === i.product_id ? historyQuery.data ?? [] : []}
                    historyLoading={historyProductId === i.product_id && historyQuery.isLoading}
                  />
                ))}
              </tbody>
            </table>
          </div>

          {canReceive && (
            <div className="adm-card" style={{ padding: 12, display: "grid", gap: 10 }}>
              <b>{t("Receive stock into inventory")}</b>
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 13 }}>
                <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input type="radio" checked={costMode === "weighted"} onChange={() => setCostMode("weighted")} />
                  {t("Weighted average cost")}
                </label>
                <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input type="radio" checked={costMode === "last"} onChange={() => setCostMode("last")} />
                  {t("Latest landed cost")}
                </label>
              </div>
              <p className="adm-hint" style={{ margin: 0 }}>
                {t("Enter quantity per line above (and optional serial numbers, one per line, if tracking units). Cost price updates automatically and a restock movement is logged.")}
              </p>
              <div>
                <button type="button" className="adm-btn primary" onClick={() => void submitReceive()}>
                  <Truck size={15} /> {t("Receive into stock")}
                </button>
              </div>
            </div>
          )}
          {String(po.status) === "received" && <Badge tone="green">{t("Fully received into stock")}</Badge>}
          <small className="adm-hint">{formatNumber(items.length, adminLang())} lines · {formatDate(String(po.created_at), adminLang())}</small>
        </div>
      )}
    </Drawer>
  );
}

function PoItemRows({
  item,
  landed,
  currency,
  canReceive,
  qtyValue,
  onQtyChange,
  serialsValue,
  onSerialsChange,
  onShowHistory,
  showHistory,
  history,
  historyLoading,
}: {
  item: PurchaseOrderItemRow;
  landed: number;
  currency: string;
  canReceive: boolean;
  qtyValue: string;
  onQtyChange: (v: string) => void;
  serialsValue: string;
  onSerialsChange: (v: string) => void;
  onShowHistory: () => void;
  showHistory: boolean;
  history: import("../../../lib/types").CostHistoryRow[];
  historyLoading: boolean;
}) {
  const remaining = item.quantity_ordered - item.quantity_received;
  const quantityNow = Number(qtyValue || 0);
  return (
    <>
      <tr>
        <td>
          <b>{item.product_name}</b>
          {item.variant_label && <small className="adm-hint" style={{ display: "block" }}>{item.variant_label}</small>}
          <small className="adm-hint" dir="ltr">{item.product_sku}</small>
        </td>
        <td>{item.quantity_ordered}</td>
        <td>
          {item.quantity_received}
          {canReceive && remaining > 0 && (
            <input
              type="number"
              min="0"
              max={remaining}
              value={qtyValue}
              onChange={(e) => onQtyChange(e.target.value)}
              placeholder={String(remaining)}
              aria-label={t("Receive quantity")}
              style={{ width: 70, marginInlineStart: 6, display: "inline-block" }}
            />
          )}
        </td>
        <td>{item.unit_cost} {currency}</td>
        <td>{formatMoney(landed, adminLang())}</td>
        <td><button type="button" className="adm-btn ghost sm" onClick={onShowHistory}>{t("Cost history")}</button></td>
      </tr>
      {canReceive && quantityNow > 0 && (
        <tr>
          <td colSpan={6} style={{ background: "#fafafb" }}>
            <label style={{ fontSize: 12, display: "grid", gap: 4 }}>
              {t("Serial numbers for {n} unit(s) (optional, one per line)", { n: quantityNow })}
              <textarea rows={2} value={serialsValue} onChange={(e) => onSerialsChange(e.target.value)} dir="ltr" placeholder="SN-001&#10;SN-002" />
            </label>
          </td>
        </tr>
      )}
      {showHistory && (
        <tr>
          <td colSpan={6} style={{ background: "#fafafb" }}>
            {historyLoading ? (
              <small className="adm-hint">{t("Loading…")}</small>
            ) : history.length === 0 ? (
              <small className="adm-hint">{t("No cost history recorded yet.")}</small>
            ) : (
              <ul style={{ margin: 0, paddingInlineStart: 16, fontSize: 12 }}>
                {history.map((h) => (
                  <li key={h.id}>
                    {formatDate(h.created_at, adminLang())} — {formatMoney(h.old_cost, adminLang())} → <b>{formatMoney(h.new_cost, adminLang())}</b> ({h.source}: {h.reference})
                  </li>
                ))}
              </ul>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function printPurchaseOrderHtml(detail: PurchaseOrderDetail) {
  const po = detail.po as PurchaseOrderSummary & Record<string, unknown>;
  const win = window.open("", "_blank", "width=840,height=900");
  if (!win) return;
  try { win.opener = null; } catch { /* ignore */ }
  const esc = (v: unknown) =>
    String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const rows = detail.items
    .map(
      (i, idx) =>
        `<tr><td>${idx + 1}</td><td>${esc(i.product_name)}${i.variant_label ? `<br><small>${esc(i.variant_label)}</small>` : ""}<br><small>${esc(i.product_sku)}</small></td><td>${i.quantity_ordered}</td><td>${esc(i.unit_cost)} ${esc(po.currency)}</td><td>${esc((i.quantity_ordered * i.unit_cost).toFixed(2))} ${esc(po.currency)}</td></tr>`,
    )
    .join("");
  win.document.open();
  win.document.write(`<!doctype html><html dir="ltr"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${esc(po.po_number)}</title><style>
body{font:13px/1.5 Arial,sans-serif;margin:28px;color:#111}h1{margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:18px}th,td{border-bottom:1px solid #ddd;padding:8px;text-align:start}th{background:#f6f6f6}
</style></head><body>
<h1>PURCHASE ORDER — ${esc(po.po_number)}</h1>
<div>Date: ${esc(String(po.created_at).slice(0, 10))} · Expected: ${esc(po.expected_date || "—")}</div>
<p><b>Supplier:</b> ${esc(po.supplier_name || "")} ${po.supplier_phone ? " · " + esc(po.supplier_phone) : ""}</p>
<p><b>Currency:</b> ${esc(po.currency)} · Exchange rate: ${esc(po.exchange_rate)}</p>
<table><thead><tr><th>#</th><th>Item</th><th>Qty</th><th>Unit cost</th><th>Line total</th></tr></thead><tbody>${rows}</tbody></table>
<p><b>Goods total:</b> ${esc(detail.items.reduce((s, i) => s + i.quantity_ordered * i.unit_cost, 0).toFixed(2))} ${esc(po.currency)}<br>
Shipping: ${esc(po.shipping_cost)} · Other costs: ${esc(po.other_costs)}</p>
${po.notes ? `<p><b>Notes:</b> ${esc(po.notes)}</p>` : ""}
</body></html>`);
  win.document.close();
  win.focus();
  window.setTimeout(() => { try { win.print(); } catch { /* ignore */ } }, 300);
}
