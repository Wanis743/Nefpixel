import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, MessageSquare, Plus, Trash2, Truck } from "lucide-react";
import {
  assignProductSupplier,
  createSupplier,
  deleteSupplier,
  fetchAllProducts,
  fetchSuppliers,
  setSupplierActive,
  type SupplierRow,
} from "../../../lib/adminApi";
import { formatMoney } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import type { Product } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import { Badge, PageHeader } from "../ui";
import { adminLang, t } from "../i18n";
import PurchaseOrdersPanel from "../components/PurchaseOrdersPanel";

function downloadCsv(filename: string, rows: string[][]): void {
  const esc = (v: string) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = rows.map((r) => r.map(esc).join(",")).join("\r\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function waNumber(phone: string): string {
  const digits = phone.replace(/\D/g, "").replace(/^0/, "213");
  return digits.startsWith("213") ? digits : "";
}

export default function Suppliers() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const suppliersQuery = useQuery({ queryKey: ["admin", "suppliers"], queryFn: fetchSuppliers });
  const productsQuery = useQuery({ queryKey: ["admin", "products"], queryFn: fetchAllProducts });

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [leadDays, setLeadDays] = useState("7");
  const [qtyOverrides, setQtyOverrides] = useState<Record<string, number>>({});
  const [view, setView] = useState<"overview" | "po">("overview");

  const suppliers = useMemo(() => (suppliersQuery.data ?? []).filter((s) => s.isActive), [suppliersQuery.data]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin", "suppliers"] });
    void queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
  };

  const createMut = useMutation({
    mutationFn: createSupplier,
    onSuccess: () => {
      setName("");
      setPhone("");
      setLeadDays("7");
      invalidateAll();
      toast.push(t("Supplier added."));
    },
    onError: (e) => toast.push(errorMessage(e), "error"),
  });

  const assignMut = useMutation({
    mutationFn: ({ productId, supplierId }: { productId: string; supplierId: string | null }) =>
      assignProductSupplier(productId, supplierId),
    onSuccess: invalidateAll,
    onError: (e) => toast.push(errorMessage(e), "error"),
  });

  const toggleMut = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) => setSupplierActive(id, active),
    onSuccess: invalidateAll,
    onError: (e) => toast.push(errorMessage(e), "error"),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => deleteSupplier(id),
    onSuccess: invalidateAll,
    onError: (e) => toast.push(errorMessage(e), "error"),
  });

  const lowProducts = useMemo(
    () => (productsQuery.data ?? []).filter((p) => p.status === "active" && p.stock <= p.lowStockThreshold),
    [productsQuery.data],
  );

  const groups = useMemo(() => {
    const map = new Map<string, { supplier: SupplierRow | null; items: Product[] }>();
    for (const p of lowProducts) {
      const key = p.supplierId || "__unassigned";
      if (!map.has(key)) {
        const sup = suppliers.find((s) => s.id === p.supplierId) || null;
        map.set(key, { supplier: sup, items: [] });
      }
      map.get(key)!.items.push(p);
    }
    return Array.from(map.values()).sort((a, b) => {
      if (!a.supplier) return 1;
      if (!b.supplier) return -1;
      return a.supplier.name.localeCompare(b.supplier.name);
    });
  }, [lowProducts, suppliers]);

  function suggestedQty(p: Product): number {
    const custom = qtyOverrides[p.id];
    if (custom !== undefined && custom > 0) return custom;
    return Math.max(p.lowStockThreshold * 2 - p.stock, p.lowStockThreshold || 1, 1);
  }

  function orderText(supplier: SupplierRow | null, items: Product[]): string {
    const header = supplier ? `Commande fournisseur — ${supplier.name}` : t("Supplier order — unassigned");
    const lines = items.map((p) => `• ${p.name} (${p.sku}) × ${suggestedQty(p)}`);
    const total = items.reduce((s, p) => s + p.costPrice * suggestedQty(p), 0);
    return `${header}\n${lines.join("\n")}\nEstimation: ${formatMoney(total, adminLang())}`;
  }

  function submitSupplier(e: FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) return;
    createMut.mutate({ name: name.trim(), phone: phone.trim(), leadTimeDays: Number(leadDays) || 7 });
  }

  return (
    <>
      <PageHeader
        title={t("Suppliers & reorder")}
        subtitle={t("Manage suppliers and build purchase orders from products at or below their low-stock threshold.")}
      />

      <div className="adm-tabs" style={{ marginBottom: 14, display: "inline-flex", gap: 4 }}>
        <button type="button" className={view === "overview" ? "active" : ""} onClick={() => setView("overview")}>{t("Directory & reorder planner")}</button>
        <button type="button" className={view === "po" ? "active" : ""} onClick={() => setView("po")}>{t("Purchase orders (PO)")}</button>
      </div>

      {view === "overview" ? (
      <>

      <section className="adm-card adm-form-card">
        <div className="adm-card-head">
          <div>
            <h3><Truck size={16} /> {t("Suppliers directory")}</h3>
            <p>{t("Assign a supplier to products in the reorder table below so each supplier order is grouped automatically.")}</p>
          </div>
        </div>
        <form className="adm-form" onSubmit={submitSupplier}>
          <div className="adm-form-row three">
            <label>{t("Supplier name")}<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} placeholder="Import Plus SARL" /></label>
            <label>{t("Phone / WhatsApp")}<input value={phone} onChange={(e) => setPhone(e.target.value)} dir="ltr" placeholder="0550 00 00 00" /></label>
            <label>{t("Lead time (days)")}<input type="number" min="0" max="180" value={leadDays} onChange={(e) => setLeadDays(e.target.value)} /></label>
          </div>
          <button type="submit" className="adm-btn primary sm" disabled={createMut.isPending}>
            <Plus size={14} /> {t("Add supplier")}
          </button>
        </form>

        <div className="row wrap" style={{ gap: 8, marginTop: 12 }}>
          {(suppliersQuery.data ?? []).map((s) => (
            <span key={s.id} className="chip" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
              <b>{s.name}</b> · {s.leadTimeDays}d {s.phone ? `· ${s.phone}` : ""}
              <button
                type="button"
                className="adm-btn ghost sm"
                title={t("Deactivate")}
                onClick={() => toggleMut.mutate({ id: s.id, active: !s.isActive })}
              >
                {s.isActive ? t("Disable") : t("Enable")}
              </button>
              <button type="button" className="adm-btn ghost sm" aria-label="Delete supplier" onClick={() => deleteMut.mutate(s.id)}>
                <Trash2 size={12} />
              </button>
            </span>
          ))}
          {!suppliersQuery.data?.length && <span className="adm-muted">{t("No suppliers added yet.")}</span>}
        </div>
      </section>

      <section className="adm-card adm-table-card">
        <div className="adm-card-head" style={{ padding: "14px 18px" }}>
          <h3>{t("Reorder planner ({n} SKUs low)", { n: lowProducts.length })}</h3>
          <button
            type="button"
            className="adm-btn ghost sm"
            disabled={!lowProducts.length}
            onClick={() =>
              downloadCsv("reorder-plan.csv", [
                ["SKU", "Product", "Stock", "Threshold", "Suggested qty", "Unit cost", "Line cost", "Supplier"],
                ...lowProducts.map((p) => {
                  const s = suppliers.find((x) => x.id === p.supplierId);
                  const q = suggestedQty(p);
                  return [p.sku, p.name, String(p.stock), String(p.lowStockThreshold), String(q), String(p.costPrice), String(q * p.costPrice), s?.name || ""];
                }),
              ])
            }
          >
            <Download size={14} /> {t("Export CSV")}
          </button>
        </div>

        {groups.length === 0 ? (
          <p style={{ padding: 18 }}>{t("No products are below their low-stock threshold.")}</p>
        ) : (
          groups.map((group) => {
            const totalCost = group.items.reduce((s, p) => s + p.costPrice * suggestedQty(p), 0);
            const text = orderText(group.supplier, group.items);
            const wa = group.supplier ? waNumber(group.supplier.phone) : "";
            return (
              <div key={group.supplier?.id || "unassigned"} style={{ padding: "10px 18px 18px", borderTop: "1px solid #ececf0" }}>
                <div className="spread wrap" style={{ marginBottom: 8 }}>
                  <div>
                    <b>{group.supplier ? group.supplier.name : t("Unassigned supplier")}</b>
                    <small style={{ marginLeft: 8 }}>{group.supplier ? `${group.supplier.leadTimeDays}d lead` : t("Assign a supplier below")}</small>
                  </div>
                  <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                    <Badge tone={group.supplier ? "green" : "amber"}>{formatMoney(totalCost, adminLang())}</Badge>
                    <button
                      type="button"
                      className="adm-btn ghost sm"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(text);
                          toast.push(t("Order list copied to clipboard."));
                        } catch {
                          toast.push(text, "info");
                        }
                      }}
                    >
                      <Copy size={13} /> {t("Copy order text")}
                    </button>
                    {wa && (
                      <a className="adm-btn primary sm" href={`https://wa.me/${wa}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
                        <MessageSquare size={13} /> WhatsApp
                      </a>
                    )}
                  </div>
                </div>
                <div className="adm-table-wrap">
                  <table className="adm-table">
                    <thead>
                      <tr>
                        <th>{t("Product")}</th>
                        <th>{t("Stock")}</th>
                        <th>{t("Suggested qty")}</th>
                        <th>{t("Unit cost")}</th>
                        <th>{t("Supplier")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.items.map((p) => (
                        <tr key={p.id}>
                          <td><b>{p.name}</b><small>{p.sku}</small></td>
                          <td>{p.stock} / {p.lowStockThreshold}</td>
                          <td>
                            <input
                              type="number"
                              min={1}
                              value={suggestedQty(p)}
                              style={{ width: 72 }}
                              onChange={(e) => setQtyOverrides((prev) => ({ ...prev, [p.id]: Math.max(1, Number(e.target.value) || 1) }))}
                            />
                          </td>
                          <td>{formatMoney(p.costPrice, adminLang())}</td>
                          <td onClick={(e) => e.stopPropagation()}>
                            <select
                              value={p.supplierId || ""}
                              onChange={(e) => assignMut.mutate({ productId: p.id, supplierId: e.target.value || null })}
                            >
                              <option value="">{t("Unassigned")}</option>
                              {suppliers.map((s) => (
                                <option key={s.id} value={s.id}>{s.name}</option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })
        )}
      </section>
      </>
      ) : (
        <PurchaseOrdersPanel suppliers={suppliersQuery.data ?? []} products={productsQuery.data ?? []} />
      )}
    </>
  );
}
