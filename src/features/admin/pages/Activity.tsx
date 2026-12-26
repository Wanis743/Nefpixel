import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, History, MessageSquare, ShieldAlert } from "lucide-react";
import {
  fetchPriceAlerts,
  markPriceAlertsNotified,
  fetchSavedCarts,
  archiveSavedCart,
  fetchAdminRmaRequests,
  adminUpdateRmaStatus,
  fetchAllOrders,
  fetchAllProducts,
  fetchAuditLog,
  fetchPendingRestockRequests,
  markRestockRequestsNotified,
} from "../../../lib/adminApi";
import { formatDateTime, formatMoney } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import { usePublicSettings } from "../../../lib/usePublicSettings";
import { Badge, PageHeader } from "../ui";
import { useToast } from "../../../components/Toast";
import { adminLang, t } from "../i18n";

function formatVal(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export default function Activity() {
  const queryClient = useQueryClient();
  const settingsQuery = usePublicSettings();
  const [changeFilter, setChangeFilter] = useState<"all" | "warning">("all");

  const restockQuery = useQuery({ queryKey: ["admin", "restock-requests"], queryFn: fetchPendingRestockRequests });
  const productsQuery = useQuery({ queryKey: ["admin", "products"], queryFn: fetchAllProducts });
  const auditQuery = useQuery({ queryKey: ["admin", "audit-log"], queryFn: () => fetchAuditLog(150) });

  const markMutation = useMutation({
    mutationFn: (ids: string[]) => markRestockRequestsNotified(ids),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "restock-requests"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "audit-log"] });
    },
  });

  const productMap = useMemo(
    () => new Map((productsQuery.data ?? []).map((p) => [p.id, p])),
    [productsQuery.data],
  );

  const auditRows = (auditQuery.data ?? []).filter((row) =>
    changeFilter === "all" ? true : row.severity === "warning",
  );

  function whatsappLink(phone: string, productName: string): string {
    const digits = phone.replace(/\D/g, "").replace(/^0/, "213");
    const store = settingsQuery.data?.storeName || "NEFPIXEL";
    const msg = t("Hello, {product} is back in stock at {store}!", { product: productName, store });
    return `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`;
  }

  return (
    <>
      <PageHeader
        title={t("Activity & stock alerts")}
        subtitle={t("Back-in-stock requests from shoppers and the audit trail of sensitive admin changes.")}
      />

      <section className="adm-card adm-table-card">
        <div className="adm-card-head" style={{ padding: "14px 18px" }}>
          <h2>
            <BellRing size={16} /> {t("Back-in-stock requests")}
          </h2>
          <Badge tone="pink">{restockQuery.data?.length ?? 0}</Badge>
        </div>
        {restockQuery.isLoading ? (
          <p style={{ padding: 18 }}>{t("Loading restock requests…")}</p>
        ) : restockQuery.isError ? (
          <p style={{ padding: 18 }}>{errorMessage(restockQuery.error)}</p>
        ) : !restockQuery.data?.length ? (
          <p style={{ padding: 18 }}>{t("No pending restock requests.")}</p>
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("Product")}</th>
                  <th>{t("Phone")}</th>
                  <th>{t("Requested")}</th>
                  <th>{t("Contact & status")}</th>
                </tr>
              </thead>
              <tbody>
                {restockQuery.data.map((row) => {
                  const product = productMap.get(row.productId);
                  const label = product ? `${product.name}` : row.productId.slice(0, 8);
                  return (
                    <tr key={row.id}>
                      <td>
                        <b>{label}</b>
                        {product && <small>{formatMoney(product.price, adminLang())}</small>}
                      </td>
                      <td dir="ltr">{row.phone}</td>
                      <td>{formatDateTime(row.createdAt, adminLang())}</td>
                      <td>
                        <div className="adm-cell-actions" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          <a
                            className="adm-btn ghost sm"
                            href={whatsappLink(row.phone, product?.name || label)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <MessageSquare size={14} /> WhatsApp
                          </a>
                          <button
                            type="button"
                            className="adm-btn primary sm"
                            disabled={markMutation.isPending}
                            onClick={() => markMutation.mutate([row.id])}
                          >
                            {t("Mark notified")}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <RmaAdminSection />
      <PriceAlertsAdminSection />
      <SavedCartsAdminSection />

      <section className="adm-card adm-table-card">
        <div className="adm-card-head" style={{ padding: "14px 18px" }}>
          <h2>
            <History size={16} /> {t("Admin audit log")}
          </h2>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className={`adm-btn ghost sm ${changeFilter === "all" ? "active" : ""}`}
              onClick={() => setChangeFilter("all")}
            >
              {t("All changes")}
            </button>
            <button
              type="button"
              className={`adm-btn ghost sm ${changeFilter === "warning" ? "active" : ""}`}
              onClick={() => setChangeFilter("warning")}
            >
              <ShieldAlert size={14} /> {t("Large price changes")}
            </button>
          </div>
        </div>
        {auditQuery.isLoading ? (
          <p style={{ padding: 18 }}>{t("Loading audit trail…")}</p>
        ) : auditQuery.isError ? (
          <p style={{ padding: 18 }}>{errorMessage(auditQuery.error)}</p>
        ) : auditRows.length === 0 ? (
          <p style={{ padding: 18 }}>{t("No audit entries yet.")}</p>
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("When")}</th>
                  <th>{t("By")}</th>
                  <th>{t("Change")}</th>
                  <th>{t("Severity")}</th>
                  <th>{t("Fields")}</th>
                </tr>
              </thead>
              <tbody>
                {auditRows.map((row) => (
                  <tr key={row.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{formatDateTime(row.createdAt, adminLang())}</td>
                    <td>{row.actorLabel || row.actorId?.slice(0, 8) || t("System")}</td>
                    <td>{row.summary}</td>
                    <td>
                      <Badge tone={row.severity === "warning" ? "amber" : "neutral"}>
                        {row.severity === "warning" ? t("Check") : row.action}
                      </Badge>
                    </td>
                    <td>
                      <details>
                        <summary>{Object.keys(row.changes).join(", ") || "—"}</summary>
                        <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 12 }}>
                          {Object.entries(row.changes).map(([field, diff]) => (
                            <li key={field}>
                              <code>{field}</code>: {formatVal(diff?.from)} → {formatVal(diff?.to)}
                            </li>
                          ))}
                        </ul>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

const RMA_STATUSES = ["requested", "received", "inspecting", "replaced", "refunded", "rejected"];

function RmaAdminSection() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const rmaQuery = useQuery({ queryKey: ["admin", "rma-requests"], queryFn: fetchAdminRmaRequests });
  const ordersQuery = useQuery({ queryKey: ["admin", "orders"], queryFn: fetchAllOrders });
  const [notes, setNotes] = useState<Record<string, string>>({});

  const orderNumberById = useMemo(
    () => new Map((ordersQuery.data ?? []).map((o) => [o.id, o.orderNumber])),
    [ordersQuery.data],
  );

  const mut = useMutation({
    mutationFn: ({ id, status, note }: { id: string; status: string; note: string }) =>
      adminUpdateRmaStatus(id, status, note),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "rma-requests"] });
      toast.push(t("RMA updated."));
    },
    onError: (e) => toast.push(errorMessage(e), "error"),
  });

  return (
    <section className="adm-card adm-table-card">
      <div className="adm-card-head" style={{ padding: "14px 18px" }}>
        <h2>{t("Returns & warranty requests (RMA)")}</h2>
        <Badge tone="pink">{rmaQuery.data?.length ?? 0}</Badge>
      </div>
      {rmaQuery.isLoading ? (
        <p style={{ padding: 18 }}>{t("Loading RMA requests…")}</p>
      ) : rmaQuery.isError ? (
        <p style={{ padding: 18 }}>{errorMessage(rmaQuery.error)}</p>
      ) : !rmaQuery.data?.length ? (
        <p style={{ padding: 18 }}>{t("No RMA requests yet.")}</p>
      ) : (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>{t("Reference")}</th>
                <th>{t("Order")}</th>
                <th>{t("Reason")}</th>
                <th>{t("Status")}</th>
                <th>{t("Note to customer")}</th>
              </tr>
            </thead>
            <tbody>
              {rmaQuery.data.map((r) => (
                <tr key={r.id}>
                  <td><code>{r.reference}</code><small>{formatDateTime(r.createdAt, adminLang())}</small></td>
                  <td dir="ltr">{orderNumberById.get(r.orderId) || r.orderId.slice(0, 8)}</td>
                  <td style={{ maxWidth: 260 }}>{r.reason}</td>
                  <td>
                    <select value={r.status} onChange={(e) => mut.mutate({ id: r.id, status: e.target.value, note: notes[r.id] ?? r.customerNote })}>
                      {RMA_STATUSES.map((st) => (
                        <option key={st} value={st}>{st}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      <input
                        value={notes[r.id] ?? r.customerNote}
                        onChange={(e) => setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                        placeholder={t("Message shown on tracking…")}
                        style={{ minWidth: 180, fontSize: 12, padding: "5px 8px" }}
                      />
                      <button
                        type="button"
                        className="adm-btn ghost sm"
                        disabled={mut.isPending}
                        onClick={() => mut.mutate({ id: r.id, status: r.status, note: notes[r.id] ?? r.customerNote })}
                      >
                        {t("Save")}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function waDigits(phone: string): string {
  const d = phone.replace(/\D/g, "");
  if (d.startsWith("213")) return d;
  if (d.startsWith("0")) return "213" + d.slice(1);
  return d;
}

function PriceAlertsAdminSection() {
  const qc = useQueryClient();
  const toast = useToast();
  const storeName = usePublicSettings().data?.storeName ?? "NEFPIXEL";
  const [status, setStatus] = useState("active");
  const q = useQuery({ queryKey: ["admin", "price-alerts", status], queryFn: () => fetchPriceAlerts(status) });
  const mut = useMutation({
    mutationFn: markPriceAlertsNotified,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "price-alerts"] });
      toast.push(t("Marked as notified."));
    },
    onError: (e) => toast.push(errorMessage(e), "error"),
  });

  const rows = q.data ?? [];
  const readyCount = rows.filter((r) => r.is_target_reached).length;

  return (
    <section className="adm-card adm-table-card">
      <div className="adm-card-head" style={{ padding: "14px 18px" }}>
        <h2><BellRing size={16} /> {t("Price-drop alerts")} ({rows.length})</h2>
        <div className="row wrap" style={{ gap: 6 }}>
          {readyCount > 0 && <Badge tone="green">{t("{n} targets reached", { n: readyCount })}</Badge>}
          {(["active", "notified", "all"] as const).map((s) => (
            <button key={s} type="button" className={"adm-filter-pill " + (status === s ? "active" : "")} onClick={() => setStatus(s)}>{t(s === "active" ? "Active" : s === "notified" ? "Notified" : "All")}</button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="adm-muted" style={{ padding: 16 }}>{t("No price alerts in this filter.")}</p>
      ) : (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{t("Product")}</th><th>{t("Phone")}</th><th>{t("Current / Target")}</th><th>{t("Status")}</th><th>{t("Action")}</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const msg = t("Good news! {product} is now {price} DZD at {store}.", { product: r.product_name, price: Math.round(r.current_price), store: storeName });
                const wa = `https://wa.me/${waDigits(r.phone)}?text=${encodeURIComponent(msg)}`;
                return (
                  <tr key={r.id}>
                    <td><a href={`/product/${encodeURIComponent(r.product_slug)}`} target="_blank" rel="noreferrer">{r.product_name}</a></td>
                    <td dir="ltr">{r.phone}</td>
                    <td>
                      <b>{formatMoney(r.current_price, adminLang())}</b> / {r.target_price !== null ? formatMoney(r.target_price, adminLang()) : t("any drop")}
                    </td>
                    <td>{r.is_target_reached ? <Badge tone="green">{t("Target reached")}</Badge> : <Badge tone={r.status === "notified" ? "neutral" : "amber"}>{t(r.status)}</Badge>}</td>
                    <td>
                      <div className="row wrap" style={{ gap: 4 }}>
                        <a className="adm-btn ghost sm" href={wa} target="_blank" rel="noreferrer">{t("WhatsApp")}</a>
                        {r.status === "active" && (
                          <button type="button" className="adm-btn ghost sm" disabled={mut.isPending} onClick={() => mut.mutate([r.id])}>{t("Mark notified")}</button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SavedCartsAdminSection() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin", "saved-carts"], queryFn: fetchSavedCarts });
  const mut = useMutation({
    mutationFn: archiveSavedCart,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "saved-carts"] });
      toast.push(t("Cart archived."));
    },
    onError: (e) => toast.push(errorMessage(e), "error"),
  });
  const rows = q.data ?? [];
  const openCount = rows.filter((r) => r.status === "open").length;

  return (
    <section className="adm-card adm-table-card">
      <div className="adm-card-head" style={{ padding: "14px 18px" }}>
        <h2><MessageSquare size={16} /> {t("Saved carts (unconverted)")} ({openCount})</h2>
      </div>
      {rows.length === 0 ? (
        <p className="adm-muted" style={{ padding: 16 }}>{t("No saved carts yet.")}</p>
      ) : (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{t("Customer")}</th><th>{t("Items")}</th><th>{t("Subtotal")}</th><th>{t("Status")}</th><th>{t("Action")}</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const msg = `Bonjour${r.customer_name ? " " + r.customer_name : ""}, votre panier est toujours réservé ici : ${window.location.origin}${r.cart_path}`;
                const wa = `https://wa.me/${waDigits(r.phone)}?text=${encodeURIComponent(msg)}`;
                return (
                  <tr key={r.id}>
                    <td><b>{r.customer_name || "—"}</b><br /><small dir="ltr">{r.phone}</small></td>
                    <td>{r.item_count} × {(r.product_names || []).slice(0, 2).join(", ")}</td>
                    <td>{formatMoney(r.subtotal, adminLang())}</td>
                    <td><Badge tone={r.status === "open" ? "amber" : "green"}>{t(r.status === "open" ? "open" : "converted")}</Badge></td>
                    <td>
                      <div className="row wrap" style={{ gap: 4 }}>
                        {r.status === "open" && (
                          <>
                            <a className="adm-btn ghost sm" href={wa} target="_blank" rel="noreferrer">WhatsApp</a>
                            <a className="adm-btn ghost sm" href={r.cart_path} target="_blank" rel="noreferrer">{t("View")}</a>
                            <button type="button" className="adm-btn ghost sm" disabled={mut.isPending} onClick={() => mut.mutate(r.id)}>{t("Archive")}</button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
