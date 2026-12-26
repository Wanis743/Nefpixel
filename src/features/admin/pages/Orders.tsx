import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Download, Package, Phone, Plus, Printer, Search, ShoppingCart, X } from "lucide-react";
import {
  fetchCustomerCodStats,
  fetchAllOrderItems,
  fetchAllOrders,
  fetchOrderDetails,
  setOrderItemSerials,
  updateOrderStatus,
  updateOrderTracking,
  updatePaymentStatus,
} from "../../../lib/adminApi";
import { formatDateTime, formatMoney, formatNumber, timeAgo } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import type { Order, OrderStatus, PaymentStatus } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import { usePublicSettings } from "../../../lib/usePublicSettings";
import { ManualOrderDrawer } from "../components/ManualOrderForm";
import {
  Badge,
  ConfirmDialog,
  Drawer,
  EmptyState,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  Pagination,
} from "../ui";
import {
  ORDER_STATUS_FLOW,
  ORDER_STATUS_LABEL,
  ORDER_STATUS_TONE,
  PAYMENT_METHOD_LABEL,
  PAYMENT_STATUS_LABEL,
  PAYMENT_STATUS_TONE,
} from "../status";
import { adminDir, adminLang, t } from "../i18n";

const STATUSES: OrderStatus[] = ["pending", "confirmed", "processing", "shipped", "delivered", "cancelled", "returned"];
const PAGE_SIZE = 10;

function paymentTone(status: PaymentStatus) {
  return PAYMENT_STATUS_TONE[status];
}

function escapeHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function csvCell(value: unknown): string {
  const raw = String(value ?? "");
  // Spreadsheet cells beginning with formula operators can execute on open.
  const text = typeof value === "string" && /^[\u0000-\u0020]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function downloadFile(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function Orders() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const settingsQuery = usePublicSettings();
  const codStatsQuery = useQuery({ queryKey: ["admin", "cod-stats"], queryFn: fetchCustomerCodStats });
  const [note, setNote] = useState("");
  const [newOrderOpen, setNewOrderOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [customerNote, setCustomerNote] = useState("");
  const [confirmStatus, setConfirmStatus] = useState<OrderStatus | null>(null);

  const statusFilter = (searchParams.get("status") as OrderStatus | null) ?? "all";
  const paymentFilter = (searchParams.get("payment") as PaymentStatus | null) ?? "all";
  const search = searchParams.get("q") ?? "";
  // The input keeps its own state so fast typing never loses characters while
  // the URL query string catches up in a transition.
  const [searchInput, setSearchInput] = useState(search);
  useEffect(() => {
    setSearchInput(search);
  }, [search]);
  const page = Math.max(1, Number(searchParams.get("page") ?? 1) || 1);
  const selectedId = searchParams.get("order");

  const ordersQuery = useQuery({ queryKey: ["admin", "orders"], queryFn: fetchAllOrders });
  const itemsQuery = useQuery({ queryKey: ["admin", "order-items"], queryFn: fetchAllOrderItems });
  const selectedOrder = ordersQuery.data?.find((order) => order.id === selectedId) ?? null;

  const detailQuery = useQuery({
    queryKey: ["admin", "order", selectedId],
    queryFn: () => fetchOrderDetails(selectedId as string),
    enabled: Boolean(selectedId),
  });

  const statusMutation = useMutation({
    mutationFn: (input: { orderId: string; status: OrderStatus; note: string; customerNote: string }) =>
      updateOrderStatus(input.orderId, input.status, input.note, input.customerNote),
    onSuccess: (_data, input) => {
      toast.push(t("Order moved to {status}.", { status: ORDER_STATUS_LABEL[input.status].toLowerCase() }));
      setConfirmStatus(null);
      setNote("");
      setCustomerNote("");
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
      void queryClient.invalidateQueries({ queryKey: ["storefront"] });
    },
    onError: (err) => toast.push(errorMessage(err), "error"),
  });

  const trackingMutation = useMutation({
    mutationFn: (input: { orderId: string; carrier: string; trackingNumber: string }) =>
      updateOrderTracking(input.orderId, input.carrier, input.trackingNumber),
    onSuccess: () => {
      toast.push(t("Delivery details saved."));
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (err) => toast.push(errorMessage(err), "error"),
  });

  const paymentMutation = useMutation({
    mutationFn: (input: { orderId: string; status: PaymentStatus }) =>
      updatePaymentStatus(input.orderId, input.status),
    onSuccess: (_data, input) => {
      toast.push(t("Payment marked {status}.", { status: PAYMENT_STATUS_LABEL[input.status].toLowerCase() }));
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (err) => toast.push(errorMessage(err), "error"),
  });

  const itemsByOrder = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of itemsQuery.data ?? []) {
      map.set(item.orderId, (map.get(item.orderId) ?? 0) + item.quantity);
    }
    return map;
  }, [itemsQuery.data]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: ordersQuery.data?.length ?? 0 };
    for (const order of ordersQuery.data ?? []) counts[order.status] = (counts[order.status] ?? 0) + 1;
    return counts;
  }, [ordersQuery.data]);

  const filtered = useMemo(() => {
    const term = searchInput.trim().toLowerCase();
    return (ordersQuery.data ?? []).filter((order) => {
      if (statusFilter !== "all" && order.status !== statusFilter) return false;
      if (paymentFilter !== "all" && order.paymentStatus !== paymentFilter) return false;
      if (!term) return true;
      return [
        order.orderNumber,
        order.customerName,
        order.customerPhone,
        order.customerEmail ?? "",
        order.cityName,
        order.wilayaName,
        order.promoCode ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [ordersQuery.data, statusFilter, paymentFilter, searchInput]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  function setParam(key: string, value: string | null) {
    const next = new URLSearchParams(searchParams);
    if (!value || value === "all" || value === "") next.delete(key);
    else next.set(key, value);
    if (key !== "order" && key !== "page") next.delete("page");
    setSearchParams(next, { replace: true });
  }

  function closeDrawer() {
    setConfirmStatus(null);
    setNote("");
    setCustomerNote("");
    setParam("order", null);
  }

  function exportCsv() {
    const header = [
      "Order", "Date", "Customer", "Phone", "Email", "Wilaya", "City", "Items",
      "Subtotal", "Discount", "Delivery", "Total", "Promo", "Payment method", "Payment status",
      "Status", "Carrier", "Tracking number", "Created at",
    ].map((label) => t(label));
    const rows = filtered.map((order) => [
      order.orderNumber,
      formatDateTime(order.createdAt, adminLang()),
      order.customerName,
      order.customerPhone,
      order.customerEmail ?? "",
      `${order.wilayaCode} ${order.wilayaName}`,
      order.cityName,
      itemsByOrder.get(order.id) ?? 0,
      order.subtotal,
      order.discountTotal,
      order.deliveryFee,
      order.total,
      order.promoCode ?? "",
      PAYMENT_METHOD_LABEL[order.paymentMethod],
      PAYMENT_STATUS_LABEL[order.paymentStatus],
      ORDER_STATUS_LABEL[order.status],
      order.carrier,
      order.trackingNumber,
      order.createdAt,
    ]);
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    downloadFile(`orders-${new Date().toISOString().slice(0, 10)}.csv`, `\uFEFF${csv}`, "text/csv;charset=utf-8");
  }

  function printInvoice(order: Order, items: { productName: string; productBrand: string; productSku: string; unitPrice: number; quantity: number; lineTotal: number }[]) {
    const storeName = settingsQuery.data?.storeName ?? "NEFPIXEL";
    const settings = settingsQuery.data;
    const win = window.open("", "_blank", "width=820,height=900");
    if (!win) {
      toast.push(t("Allow pop-ups to print the invoice."), "error");
      return;
    }
    // The generated invoice contains customer data; isolate it from the opener.
    try { win.opener = null; } catch { /* browser may make opener read-only */ }
    const rows = items
      .map(
        (item) => `<tr><td>${escapeHtml(item.productName)}<br><small>${escapeHtml(item.productBrand)} · ${escapeHtml(item.productSku)}</small></td><td class="num">${item.quantity}</td><td class="num">${formatMoney(item.unitPrice, adminLang())}</td><td class="num">${formatMoney(item.lineTotal, adminLang())}</td></tr>`,
      )
      .join("");
    const contact = [settings?.contactPhone, settings?.contactEmail].filter(Boolean).map((value) => escapeHtml(value ?? "")).join(" · ");
    const lang = adminLang();
    const rtl = adminDir(lang) === "rtl";
    const html = `<!doctype html><html lang="${lang}" dir="${rtl ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer"><title>${escapeHtml(t("Invoice {number}", { number: order.orderNumber }))}</title>
<style>
  * { box-sizing: border-box; }
  body { font: 13px/1.55 Arial, sans-serif; color: #101014; margin: 32px; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #101014; padding-bottom: 14px; margin-bottom: 18px; }
  h1 { font-size: 22px; margin: 0; letter-spacing: -0.02em; }
  .muted { color: #666; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 18px; }
  .box { border: 1px solid #ddd; border-radius: 8px; padding: 12px; }
  .box b { display: block; margin-bottom: 4px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
  th, td { text-align: start; padding: 8px 6px; border-bottom: 1px solid #e5e5e5; vertical-align: top; }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #666; }
  .num { text-align: end; white-space: nowrap; }
  .totals { margin-inline-start: auto; width: 280px; }
  .totals div { display: flex; justify-content: space-between; padding: 4px 0; }
  .totals .grand { border-top: 2px solid #101014; margin-top: 6px; padding-top: 8px; font-weight: 700; font-size: 15px; }
  footer { margin-top: 26px; font-size: 11px; color: #666; border-top: 1px solid #ddd; padding-top: 10px; }
  @media print { body { margin: 12mm; } }
</style></head><body>
<header><div><h1>${escapeHtml(storeName)}</h1><div class="muted">${contact}</div></div><div style="text-align:end"><h1>${escapeHtml(t("INVOICE"))}</h1><div class="muted">${escapeHtml(order.orderNumber)}</div><div class="muted">${escapeHtml(formatDateTime(order.createdAt, adminLang()))}</div></div></header>
<div class="grid">
  <div class="box"><b>${escapeHtml(t("Customer"))}</b>${escapeHtml(order.customerName)}<br>${escapeHtml(order.customerPhone)}<br>${escapeHtml(order.customerEmail || "")}</div>
  <div class="box"><b>${escapeHtml(t("Delivery"))}</b>${escapeHtml(order.wilayaCode)} · ${escapeHtml(order.wilayaName)} — ${escapeHtml(order.cityName)}<br>${escapeHtml(order.address || "—")}<br><span class="muted">${escapeHtml(order.deliveryMethod === "relay" ? t("Relay office") : t("Home delivery"))} · ${escapeHtml(PAYMENT_METHOD_LABEL[order.paymentMethod])} (${escapeHtml(PAYMENT_STATUS_LABEL[order.paymentStatus])})</span></div>
</div>
<table><thead><tr><th>${escapeHtml(t("Product"))}</th><th class="num">${escapeHtml(t("Qty"))}</th><th class="num">${escapeHtml(t("Unit"))}</th><th class="num">${escapeHtml(t("Total"))}</th></tr></thead><tbody>${rows}</tbody></table>
<div class="totals">
  <div><span>${escapeHtml(t("Subtotal"))}</span><span>${formatMoney(order.subtotal, adminLang())}</span></div>
  ${order.discountTotal > 0 ? `<div><span>${escapeHtml(t("Discount"))}${order.promoCode ? ` (${escapeHtml(order.promoCode)})` : ""}</span><span>−${formatMoney(order.discountTotal, adminLang())}</span></div>` : ""}
  <div><span>${escapeHtml(t("Delivery"))}</span><span>${formatMoney(order.deliveryFee, adminLang())}</span></div>
  <div class="grand"><span>${escapeHtml(t("Total"))}</span><span>${formatMoney(order.total, adminLang())}</span></div>
</div>
${order.notes ? `<p><b>${escapeHtml(t("Customer note:"))}</b> ${escapeHtml(order.notes)}</p>` : ""}
<footer>${escapeHtml(t("Status: {status}", { status: ORDER_STATUS_LABEL[order.status] }))}${order.carrier || order.trackingNumber ? ` · ${escapeHtml(order.carrier)} ${escapeHtml(order.trackingNumber)}` : ""} · ${escapeHtml(t("Generated {date}", { date: formatDateTime(new Date().toISOString(), adminLang()) }))}</footer>
</body></html>`;
    win.document.write(html);
    win.document.close();
    win.focus();
    win.print();
  }

  const header = (
    <PageHeader
      title={t("Orders")}
      subtitle={t("Confirm, pack, ship and track every order. Stock is restored automatically on cancellations and returns.")}
      actions={
        <>
          <span className="adm-count-pill">{t("{n} orders", { n: formatNumber(ordersQuery.data?.length ?? 0, adminLang()) })}</span>
          <button type="button" className="adm-btn primary" onClick={() => setNewOrderOpen(true)}>
            <Plus /> {t("New order")}</button>
          <button type="button" className="adm-btn ghost" onClick={exportCsv} disabled={!filtered.length}>
            <Download /> {t("Export CSV")}</button>
        </>
      }
    />
  );

  if (ordersQuery.isLoading) {
    return (
      <>
        {header}
        <LoadingBlock label={t("Loading orders…")} variant="table" />
      </>
    );
  }
  if (ordersQuery.isError) {
    return (
      <>
        {header}
        <ErrorBlock message={errorMessage(ordersQuery.error)} onRetry={() => void ordersQuery.refetch()} />
      </>
    );
  }

  const canCancelPaid = selectedOrder ? !["cancelled", "returned"].includes(selectedOrder.status) : false;

  return (
    <>
      {header}
      <div className="adm-card adm-toolbar-card">
        <div className="adm-tabs-row">
          <button
            type="button"
            className={"adm-filter-pill " + (statusFilter === "all" ? "active" : "")}
            onClick={() => setParam("status", null)}
          >
            {t("All")}{" "}<i>{statusCounts.all}</i>
          </button>
          {STATUSES.map((status) => (
            <button
              key={status}
              type="button"
              className={"adm-filter-pill " + (statusFilter === status ? "active" : "")}
              onClick={() => setParam("status", status)}
            >
              {ORDER_STATUS_LABEL[status]} <i>{statusCounts[status] ?? 0}</i>
            </button>
          ))}
        </div>
        <div className="adm-toolbar">
          <div className="adm-search">
            <Search />
            <input
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                setParam("q", e.target.value);
              }}
              placeholder={t("Search order, customer, phone, city, promo…")}
              aria-label={t("Search orders")}
            />
            {searchInput && (
              <button
                type="button"
                aria-label={t("Clear search")}
                onClick={() => {
                  setSearchInput("");
                  setParam("q", null);
                }}
              >
                <X />
              </button>
            )}
          </div>
          <select
            className="adm-select"
            value={paymentFilter}
            aria-label={t("Filter by payment status")}
            onChange={(e) => setParam("payment", e.target.value)}
          >
            <option value="all">{t("All payments")}</option>
            <option value="unpaid">{t("Unpaid")}</option>
            <option value="paid">{t("Paid")}</option>
            <option value="refunded">{t("Refunded")}</option>
          </select>
        </div>
      </div>

      {selectedIds.length > 0 && (
        <div className="adm-card adm-toolbar-card" style={{ padding: "10px 14px" }}>
          <div className="row" style={{ gap: 8, flexWrap: "wrap", justifyContent: "space-between" }}>
            <b>{t("{n} selected", { n: selectedIds.length })}</b>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="adm-btn primary sm"
                disabled={bulkBusy}
                onClick={async () => {
                  const pendingSelected = (ordersQuery.data ?? []).filter((o) => selectedIds.includes(o.id) && o.status === "pending");
                  if (!pendingSelected.length) {
                    toast.push(t("No pending orders in the selection."), "info");
                    return;
                  }
                  setBulkBusy(true);
                  const results = await Promise.allSettled(pendingSelected.map((o) => updateOrderStatus(o.id, "confirmed", "Bulk confirmed", "")));
                  setBulkBusy(false);
                  const okCount = results.filter((r) => r.status === "fulfilled").length;
                  void queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
                  void queryClient.invalidateQueries({ queryKey: ["admin", "order"] });
                  void queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
                  toast.push(t("{n} order(s) confirmed.", { n: okCount }));
                }}
              >
                {t("Confirm pending selected")}
              </button>
              <button
                type="button"
                className="adm-btn ghost sm"
                disabled={bulkBusy}
                onClick={async () => {
                  const chosen = (ordersQuery.data ?? []).filter((o) => selectedIds.includes(o.id));
                  if (!chosen.length) return;
                  const win = window.open("", "_blank", "width=900,height=900");
                  if (!win) { toast.push(t("Allow pop-ups to print the invoice."), "error"); return; }
                  try { win.opener = null; } catch { /* ignore */ }
                  setBulkBusy(true);
                  try {
                    const allItems = await fetchAllOrderItems();
                    const storeName = settingsQuery.data?.storeName ?? "NEFPIXEL";
                    const lang = adminLang();
                    const rtl = adminDir(lang) === "rtl";
                    const sections = chosen.map((order) => {
                      const its = allItems.filter((it) => it.orderId === order.id);
                      const rowsHtml = its.map((it) => `<tr><td>${escapeHtml(it.productName)}<br><small>${escapeHtml(it.productSku)}</small></td><td class="num">${it.quantity}</td><td class="num">${formatMoney(it.unitPrice, lang)}</td><td class="num">${formatMoney(it.lineTotal, lang)}</td></tr>`).join("");
                      return `<section class="inv"><header><div><h1>${escapeHtml(storeName)}</h1></div><div style="text-align:end"><h1>${escapeHtml(t("INVOICE"))}</h1><div>${escapeHtml(order.orderNumber)}</div><div class="muted">${escapeHtml(formatDateTime(order.createdAt, lang))}</div></div></header><p><b>${escapeHtml(order.customerName)}</b> · ${escapeHtml(order.customerPhone)}<br>${escapeHtml(order.wilayaName)} — ${escapeHtml(order.cityName)} · ${escapeHtml(order.address || "")}</p><table><thead><tr><th>${escapeHtml(t("Product"))}</th><th class="num">${escapeHtml(t("Qty"))}</th><th class="num">${escapeHtml(t("Unit"))}</th><th class="num">${escapeHtml(t("Total"))}</th></tr></thead><tbody>${rowsHtml}</tbody></table><div class="totals"><div><span>${escapeHtml(t("Subtotal"))}</span><span>${formatMoney(order.subtotal, lang)}</span></div><div><span>${escapeHtml(t("Delivery"))}</span><span>${formatMoney(order.deliveryFee, lang)}</span></div><div class="grand"><span>${escapeHtml(t("Total"))}</span><span>${formatMoney(order.total, lang)}</span></div></div></section>`;
                    }).join('<div class="brk"></div>');
                    const css = "*{box-sizing:border-box}body{font:12px/1.5 Arial,sans-serif;margin:20px;color:#111}header{display:flex;justify-content:space-between;border-bottom:2px solid #111;padding-bottom:8px;margin-bottom:10px}h1{font-size:18px;margin:0}.muted{color:#666}table{width:100%;border-collapse:collapse;margin:10px 0}td,th{text-align:start;padding:5px;border-bottom:1px solid #ddd}.num{text-align:end}.totals{margin-inline-start:auto;width:240px}.totals div{display:flex;justify-content:space-between;padding:3px 0}.totals .grand{border-top:2px solid #111;font-weight:700;font-size:14px}@media print{.brk{break-after:page}}";
                    win.document.open();
                    win.document.write(`<!doctype html><html lang="${lang}" dir="${rtl ? "rtl" : "ltr"}"><head><meta charset="utf-8"><title>${escapeHtml(t("Invoices"))}</title><style>${css}</style></head><body>${sections}</body></html>`);
                    win.document.close();
                    win.focus();
                    win.print();
                  } finally {
                    setBulkBusy(false);
                  }
                }}
              >
                <Printer /> {t("Print invoices")}
              </button>
              <button type="button" className="adm-btn ghost sm" onClick={() => setSelectedIds([])}>
                {t("Clear")}
              </button>
            </div>
          </div>
        </div>
      )}
      <ManualOrderDrawer
        open={newOrderOpen}
        onClose={() => setNewOrderOpen(false)}
        onCreated={(orderNumber) => {
          const match = (ordersQuery.data ?? []).find((o) => o.orderNumber === orderNumber);
          setParam("order", match ? match.id : null);
          void queryClient.invalidateQueries({ queryKey: ["admin", "orders"] }).then(() => {
            void ordersQuery.refetch().then((res) => {
              const found = (res.data ?? []).find((o) => o.orderNumber === orderNumber);
              if (found) setParam("order", found.id);
            });
          });
        }}
      />

      <div className="adm-card adm-table-card">
        {visible.length === 0 ? (
          <EmptyState
            icon={<ShoppingCart />}
            title={t("No orders match these filters")}
            message={t("Try clearing the search or selecting another status.")}
            action={
              <button type="button" className="adm-btn ghost" onClick={() => setSearchParams({}, { replace: true })}>
                {t("Clear filters")}</button>
            }
          />
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label={t("Select all orders on page")}
                      checked={visible.length > 0 && visible.every((o) => selectedIds.includes(o.id))}
                      onChange={(e) => {
                        const pageIds = visible.map((o) => o.id);
                        setSelectedIds((prev) => e.target.checked ? Array.from(new Set([...prev, ...pageIds])) : prev.filter((id) => !pageIds.includes(id)));
                      }}
                    />
                  </th>
                  <th>{t("Order")}</th>
                  <th>{t("Customer")}</th>
                  <th>{t("Destination")}</th>
                  <th>{t("Items")}</th>
                  <th>{t("Total")}</th>
                  <th>{t("Payment")}</th>
                  <th>{t("Status")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map((order) => (
                  <tr key={order.id} className="clickable" onClick={() => setParam("order", order.id)}>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={t("Select order")}
                        checked={selectedIds.includes(order.id)}
                        onChange={(e) => setSelectedIds((prev) => e.target.checked ? [...prev, order.id] : prev.filter((id) => id !== order.id))}
                      />
                    </td>
                    <td>
                      <b dir="ltr">{order.orderNumber}</b>
                      <small>{formatDateTime(order.createdAt, adminLang())}</small>
                    </td>
                    <td>
                      <b>{order.customerName}</b>
                      <small dir="ltr">{order.customerPhone}</small>
                      {(() => {
                        const digits = order.customerPhone.replace(/\D/g, '');
                        const norm = digits.startsWith('213') ? '0' + digits.slice(3) : digits;
                        const stat = (codStatsQuery.data ?? []).find((st) => st.phone === norm);
                        const risk = stat?.riskLevel === 'high' || (stat?.riskLevel === undefined && order.codRiskLevel === 'high')
                          ? 'high'
                          : stat?.riskLevel === 'watch' || order.codRiskLevel === 'watch'
                            ? 'watch'
                            : 'normal';
                        if (risk === 'normal') return null;
                        const bad = stat ? stat.cancelledCount + stat.returnedCount : order.codPriorCancelled;
                        return (
                          <Badge tone={risk === 'high' ? 'red' : 'amber'}>
                            {risk === 'high' ? t('High COD risk') : t('COD watch')} ({bad})
                          </Badge>
                        );
                      })()}
                    </td>
                    <td>
                      <b>
                        {order.wilayaCode} · {order.wilayaName}
                      </b>
                      <small>{order.cityName}</small>
                    </td>
                    <td>{itemsByOrder.get(order.id) ?? 0}</td>
                    <td>
                      <b>{formatMoney(order.total, adminLang())}</b>
                      {order.promoCode && <small className="adm-promo-tag">{order.promoCode}</small>}
                    </td>
                    <td>
                      <Badge tone={paymentTone(order.paymentStatus)}>{PAYMENT_STATUS_LABEL[order.paymentStatus]}</Badge>
                      <small>{PAYMENT_METHOD_LABEL[order.paymentMethod]}</small>
                    </td>
                    <td>
                      <Badge tone={ORDER_STATUS_TONE[order.status]}>{ORDER_STATUS_LABEL[order.status]}</Badge>
                    </td>
                    <td className="adm-cell-arrow">
                      <ChevronRight />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={currentPage} pageCount={pageCount} total={filtered.length} onChange={(p) => setParam("page", String(p))} />
      </div>

      <Drawer
        open={Boolean(selectedOrder)}
        onClose={closeDrawer}
        title={selectedOrder ? t("Order {number}", { number: selectedOrder.orderNumber }) : t("Order")}
        subtitle={
          selectedOrder
            ? t("Placed {date} · {source}", {
                date: formatDateTime(selectedOrder.createdAt, adminLang()),
                source: selectedOrder.source,
              })
            : undefined
        }
        wide
      >
        {selectedOrder && (
          <OrderDetail
            order={selectedOrder}
            items={detailQuery.data?.items ?? []}
            events={detailQuery.data?.events ?? []}
            detailLoading={detailQuery.isLoading}
            detailError={detailQuery.isError ? errorMessage(detailQuery.error) : null}
            note={note}
            setNote={setNote}
            customerNote={customerNote}
            setCustomerNote={setCustomerNote}
            onStatus={(status) => setConfirmStatus(status)}
            onPayment={(status) => paymentMutation.mutate({ orderId: selectedOrder.id, status })}
            paymentBusy={paymentMutation.isPending}
            canCancelPaid={canCancelPaid}
            trackingBusy={trackingMutation.isPending}
            onSaveTracking={(carrier, trackingNumber) =>
              trackingMutation.mutate({ orderId: selectedOrder.id, carrier, trackingNumber })
            }
            onPrint={() => printInvoice(selectedOrder, detailQuery.data?.items ?? [])}
            onOpenCustomer={() => {
              closeDrawer();
              navigate(`/admin/customers?customer=${selectedOrder.customerId}`);
            }}
          />
        )}
      </Drawer>

      <ConfirmDialog
        open={Boolean(confirmStatus && selectedOrder)}
        title={t("Update order status")}
        message={
          selectedOrder && confirmStatus
            ? t("Move {number} from {from} to {to}?", {
                number: selectedOrder.orderNumber,
                from: ORDER_STATUS_LABEL[selectedOrder.status],
                to: ORDER_STATUS_LABEL[confirmStatus],
              }) +
              (["cancelled", "returned"].includes(confirmStatus)
                ? ` ${t("Stock for every item will be restored automatically.")}`
                : "")
            : ""
        }
        confirmLabel={confirmStatus ? t("Mark {status}", { status: ORDER_STATUS_LABEL[confirmStatus].toLowerCase() }) : t("Confirm")}
        tone={confirmStatus && ["cancelled", "returned"].includes(confirmStatus) ? "danger" : "primary"}
        busy={statusMutation.isPending}
        onCancel={() => setConfirmStatus(null)}
        onConfirm={() => {
          if (selectedOrder && confirmStatus) {
            statusMutation.mutate({ orderId: selectedOrder.id, status: confirmStatus, note, customerNote });
          }
        }}
      />
    </>
  );
}

function OrderDetail({
  order,
  items,
  events,
  detailLoading,
  detailError,
  note,
  setNote,
  customerNote,
  setCustomerNote,
  onStatus,
  onPayment,
  paymentBusy,
  canCancelPaid,
  trackingBusy,
  onSaveTracking,
  onPrint,
  onOpenCustomer,
}: {
  order: Order;
  items: { id: number; productName: string; productBrand: string; productSku: string; imageUrl: string | null; unitPrice: number; quantity: number; lineTotal: number; serials?: string[] }[];
  events: { id: number; status: OrderStatus | null; note: string; customerNote?: string; createdAt: string }[];
  detailLoading: boolean;
  detailError: string | null;
  note: string;
  setNote: (value: string) => void;
  customerNote: string;
  setCustomerNote: (value: string) => void;
  onStatus: (status: OrderStatus) => void;
  onPayment: (status: PaymentStatus) => void;
  paymentBusy: boolean;
  canCancelPaid: boolean;
  trackingBusy: boolean;
  onSaveTracking: (carrier: string, trackingNumber: string) => void;
  onPrint: () => void;
  onOpenCustomer: () => void;
}) {
  const nextStatuses = ORDER_STATUS_FLOW[order.status];
  const [carrier, setCarrier] = useState(order.carrier);
  const [trackingNumber, setTrackingNumber] = useState(order.trackingNumber);
  useEffect(() => {
    setCarrier(order.carrier);
    setTrackingNumber(order.trackingNumber);
  }, [order.id, order.carrier, order.trackingNumber]);
  const trackingDirty = carrier.trim() !== order.carrier || trackingNumber.trim() !== order.trackingNumber;
  const terminalOrder = order.status === "cancelled" || order.status === "returned";
  return (
    <div className="adm-detail">
      <div className="adm-detail-badges">
        <Badge tone={ORDER_STATUS_TONE[order.status]}>{ORDER_STATUS_LABEL[order.status]}</Badge>
        <Badge tone={PAYMENT_STATUS_TONE[order.paymentStatus]}>{PAYMENT_STATUS_LABEL[order.paymentStatus]}</Badge>
        <span className="adm-detail-total">{formatMoney(order.total, adminLang())}</span>
        <button type="button" className="adm-btn ghost sm adm-detail-print" onClick={onPrint} disabled={detailLoading}>
          <Printer /> {t("Print invoice")}</button>
      </div>

      <section className="adm-panel">
        <h4>{t("Customer")}</h4>
        <div className="adm-detail-grid">
          <div>
            <small>{t("Name")}</small>
            <b>{order.customerName}</b>
          </div>
          <div>
            <small>{t("Phone")}</small>
            <a href={`tel:${order.customerPhone}`} dir="ltr" className="row">
              <Phone /> {order.customerPhone}
            </a>
          </div>
          <div>
            <small>{t("Email")}</small>
            <span>{order.customerEmail || "—"}</span>
          </div>
          <div>
            <small>{t("Payment method")}</small>
            <span>{PAYMENT_METHOD_LABEL[order.paymentMethod]}</span>
          </div>
        </div>
        {order.customerId && (
          <button type="button" className="adm-link" onClick={onOpenCustomer}>
            {t("Open CRM profile →")}</button>
        )}
      </section>

      <section className="adm-panel">
        <h4>{t("Delivery")}</h4>
        <div className="adm-detail-grid">
          <div>
            <small>{t("Wilaya")}</small>
            <b>
              {order.wilayaCode} · {order.wilayaName}
            </b>
          </div>
          <div>
            <small>{t("Municipality")}</small>
            <span>{order.cityName}</span>
          </div>
          <div>
            <small>{t("Method")}</small>
            <span>{order.deliveryMethod === "relay" ? t("Relay office") : t("Home delivery")}</span>
          </div>
          <div>
            <small>{t("Delivery fee")}</small>
            <span>{formatMoney(order.deliveryFee, adminLang())}</span>
          </div>
        </div>
        <p className="adm-address">{order.address || "—"}</p>
        <div className="adm-tracking-form">
          <label className="adm-field">
            {t("Carrier")}<input
              value={carrier}
              onChange={(e) => setCarrier(e.target.value)}
              maxLength={60}
              placeholder="Yalidine, ZR Express, Maystro…"
              disabled={terminalOrder}
            />
          </label>
          <label className="adm-field">
            {t("Tracking number")}<input
              value={trackingNumber}
              onChange={(e) => setTrackingNumber(e.target.value)}
              maxLength={80}
              dir="ltr"
              placeholder="YAL-260000"
              disabled={terminalOrder}
            />
          </label>
          <button
            type="button"
            className="adm-btn primary sm"
            disabled={!trackingDirty || trackingBusy || terminalOrder}
            onClick={() => onSaveTracking(carrier.trim(), trackingNumber.trim())}
          >
            {trackingBusy ? t("Saving…") : t("Save tracking")}
          </button>
        </div>
        <small className="adm-muted">
          {t("Shown to the customer on the tracking page once the order is shipped. Changes are added to the customer timeline.")}</small>
      </section>

      <section className="adm-panel">
        <h4>{t("Items")}</h4>
        {detailLoading ? (
          <LoadingBlock label={t("Loading items…")} variant="drawer" />
        ) : detailError ? (
          <ErrorBlock message={detailError} />
        ) : (
          <div className="adm-order-items">
            {items.map((item) => (
              <div className="adm-order-item" key={item.id}>
                <span className="adm-thumb">
                  {item.imageUrl ? <img src={item.imageUrl} alt="" /> : <Package />}
                </span>
                <div>
                  <b>{item.productName}</b>
                  <small>
                    {item.productBrand} · {item.productSku}
                  </small>
                </div>
                <span className="adm-order-qty">
                  {item.quantity} × {formatMoney(item.unitPrice, adminLang())}
                </span>
                <strong>{formatMoney(item.lineTotal, adminLang())}</strong>
              </div>
            ))}
          </div>
        )}
        {!detailLoading && items.length > 0 && <ItemSerialsList items={items} />}
        <div className="adm-totals">
          <div>
            <span>{t("Subtotal")}</span>
            <b>{formatMoney(order.subtotal, adminLang())}</b>
          </div>
          {order.discountTotal > 0 && (
            <div className="discount">
              <span>{t("Discount")}{order.promoCode ? ` (${order.promoCode})` : ""}</span>
              <b>−{formatMoney(order.discountTotal, adminLang())}</b>
            </div>
          )}
          <div>
            <span>{t("Delivery")}</span>
            <b>{formatMoney(order.deliveryFee, adminLang())}</b>
          </div>
          <div className="grand">
            <strong>{t("Total")}</strong>
            <strong>{formatMoney(order.total, adminLang())}</strong>
          </div>
        </div>
        {order.notes && (
          <p className="adm-note">
            <b>{t("Customer note:")}</b> {order.notes}
          </p>
        )}
      </section>

      <section className="adm-panel">
        <h4>{t("Payment")}</h4>
        <div className="adm-pay-actions">
          {(["unpaid", "paid", "refunded"] as PaymentStatus[]).map((status) => {
            const disabled =
              paymentBusy ||
              order.paymentStatus === status ||
              (!canCancelPaid && status === "paid");
            return (
              <button
                key={status}
                type="button"
                className={"adm-btn sm " + (order.paymentStatus === status ? "primary" : "ghost")}
                disabled={disabled}
                onClick={() => onPayment(status)}
              >
                {PAYMENT_STATUS_LABEL[status]}
              </button>
            );
          })}
        </div>
        <small className="adm-muted">
          {order.paymentStatus === "unpaid" && order.paymentMethod === "cod"
            ? t("Cash on delivery: mark as paid once the courier collects the cash.")
            : t("Payment status changes are recorded in the order timeline.")}
        </small>
      </section>

      <section className="adm-panel">
        <h4>{t("Order workflow")}</h4>
        {nextStatuses.length === 0 ? (
          <p className="adm-muted">{t("This order is in a final state and can no longer move.")}</p>
        ) : (
          <>
            <label className="adm-field">
              {t("Internal note (staff timeline only)")}<textarea
                rows={2}
                value={note}
                maxLength={500}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t("e.g. Customer confirmed delivery by phone")}
              />
            </label>
            <label className="adm-field">
              {t("Customer note shown on the tracking page (optional)")}<textarea
                rows={2}
                value={customerNote}
                maxLength={300}
                onChange={(e) => setCustomerNote(e.target.value)}
                placeholder={t("Leave empty to use the standard status message")}
              />
            </label>
            <div className="adm-status-actions">
              {nextStatuses.map((status) => (
                <button
                  key={status}
                  type="button"
                  className={"adm-btn " + (["cancelled", "returned"].includes(status) ? "danger ghost-danger" : "primary")}
                  onClick={() => onStatus(status)}
                >
                  {t("Mark {status}", { status: ORDER_STATUS_LABEL[status].toLowerCase() })}
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="adm-panel">
        <h4>{t("Timeline")}</h4>
        <ol className="adm-timeline">
          {events.map((event) => (
            <li key={event.id}>
              <i />
              <div>
                <div className="row">
                  {event.status ? (
                    <Badge tone={ORDER_STATUS_TONE[event.status]}>{ORDER_STATUS_LABEL[event.status]}</Badge>
                  ) : (
                    <Badge tone="gray">{t("Update")}</Badge>
                  )}
                  <small>{timeAgo(event.createdAt, adminLang())}</small>
                </div>
                {event.note && <p>{event.note}</p>}
                {event.customerNote && (
                  <p className="adm-customer-note">
                    <b>{t("Customer sees:")}</b> {event.customerNote}
                  </p>
                )}
                <small>{formatDateTime(event.createdAt, adminLang())}</small>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function ItemSerialsList({ items }: { items: { id: number; productName: string; serials?: string[] }[] }) {
  return (
    <div style={{ marginTop: 10, padding: "10px 0", borderTop: "1px solid #eee" }}>
      <small className="adm-muted"><b>{t("Serial numbers (comma separated)")}</b> — {t("recorded on the order items for warranty tracking.")}</small>
      {items.map((item) => (
        <ItemSerialRow key={item.id} id={item.id} name={item.productName} initial={(item.serials || []).join(", ")} />
      ))}
    </div>
  );
}

function ItemSerialRow({ id, name, initial }: { id: number; name: string; initial: string }) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  const toast = useToast();

  useEffect(() => setValue(initial), [initial]);

  return (
    <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: "wrap" }}>
      <small style={{ flex: 1, minWidth: 120 }}>{name}</small>
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        dir="ltr"
        placeholder="SN001, SN002"
        style={{ flex: 2, minWidth: 140, fontSize: 12, padding: "5px 8px" }}
      />
      <button
        type="button"
        className="adm-btn ghost sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const list = value.split(",").map((s) => s.trim()).filter(Boolean);
            await setOrderItemSerials(id, list);
            void queryClient.invalidateQueries({ queryKey: ["admin", "order"] });
            toast.push(t("Serial numbers saved."));
          } catch (e) {
            toast.push(errorMessage(e), "error");
          } finally {
            setBusy(false);
          }
        }}
      >
        {t("Save")}
      </button>
    </div>
  );
}
