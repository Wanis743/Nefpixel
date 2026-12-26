import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, History, MessageSquare, ShieldAlert } from "lucide-react";
import {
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
