import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Barcode, Plus, RefreshCw } from "lucide-react";
import type { Product } from "../../../lib/types";
import { listProductVariants, listSerialUnits, receiveSerials } from "../../../lib/adminApi";
import { formatDate, formatNumber } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import { useToast } from "../../../components/Toast";
import { Badge, Drawer, EmptyState, LoadingBlock, Pagination } from "../ui";
import { adminLang, t } from "../i18n";

const STATUS_TONE: Record<string, "green" | "neutral" | "amber" | "red" | "gray"> = {
  in_stock: "green",
  sold: "neutral",
  in_rma: "amber",
  returned: "gray",
  scrapped: "red",
};

export default function InventorySerialsPanel({ products }: { products: Product[] }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [receiveOpen, setReceiveOpen] = useState(false);

  const serialsQuery = useQuery({
    queryKey: ["admin", "serial-units", search, status],
    queryFn: () => listSerialUnits({ search, status, limit: 500 }),
  });

  const all = serialsQuery.data ?? [];
  const pageSize = 15;
  const pageCount = Math.max(1, Math.ceil(all.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visible = all.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  function statusLabel(s: string) {
    const map: Record<string, string> = {
      in_stock: t("In stock"),
      sold: t("Sold"),
      in_rma: t("In RMA"),
      returned: t("Returned"),
      scrapped: t("Scrapped"),
    };
    return map[s] || s;
  }

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="adm-card adm-toolbar-card">
        <div className="adm-toolbar">
          <div className="adm-search">
            <Barcode size={16} />
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder={t("Search serial number…")}
              aria-label={t("Search serial number")}
              dir="ltr"
            />
          </div>
          <div className="adm-filter-pills">
            {["", "in_stock", "sold", "in_rma", "returned", "scrapped"].map((s) => (
              <button key={s || "all"} type="button" className={status === s ? "active" : ""} onClick={() => { setStatus(s); setPage(1); }}>
                {s ? statusLabel(s) : t("All")}
              </button>
            ))}
          </div>
          <div className="row" style={{ display: "flex", gap: 8 }}>
            <button type="button" className="adm-icon-btn" aria-label={t("Refresh")} onClick={() => void serialsQuery.refetch()}>
              <RefreshCw size={15} />
            </button>
            <button type="button" className="adm-btn primary sm" onClick={() => setReceiveOpen(true)}>
              <Plus size={14} /> {t("Receive serial numbers")}
            </button>
          </div>
        </div>
      </div>

      {serialsQuery.isLoading ? (
        <LoadingBlock label={t("Loading serial registry…")} />
      ) : serialsQuery.isError ? (
        <div className="adm-card" style={{ padding: 16 }}>
          <p className="adm-form-error">{errorMessage(serialsQuery.error)}</p>
        </div>
      ) : visible.length === 0 ? (
        <EmptyState icon={<Barcode />} title={t("No serial units found")} message={t("Receive serial numbers into inventory or assign them on order items.")} />
      ) : (
        <div className="adm-card adm-table-card">
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("Serial number")}</th>
                  <th>{t("Product")}</th>
                  <th>{t("Status")}</th>
                  <th>{t("Order")}</th>
                  <th>{t("Warranty until")}</th>
                  <th>{t("Notes")}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((s) => {
                  const expired = s.warranty_expires_at ? new Date(s.warranty_expires_at).getTime() < Date.now() : false;
                  return (
                    <tr key={s.id}>
                      <td><b dir="ltr">{s.serial_number}</b></td>
                      <td>
                        {s.product_name}
                        {s.variant_label && <small className="adm-hint" style={{ display: "block" }}>{s.variant_label}</small>}
                        <small className="adm-hint" dir="ltr">{s.sku}</small>
                      </td>
                      <td><Badge tone={STATUS_TONE[s.status] || "neutral"}>{statusLabel(s.status)}</Badge></td>
                      <td dir="ltr">{s.order_number || "—"}</td>
                      <td>
                        {s.warranty_expires_at ? (
                          <>
                            {formatDate(s.warranty_expires_at, adminLang())}
                            {s.status === "sold" && <Badge tone={expired ? "red" : "green"}>{expired ? t("Expired") : t("Active")}</Badge>}
                          </>
                        ) : "—"}
                      </td>
                      <td><small>{s.notes || "—"}</small></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination page={currentPage} pageCount={pageCount} total={all.length} onChange={setPage} />
          <small className="adm-hint" style={{ padding: "0 12px 10px", display: "block" }}>
            {t("Showing up to 500 most recent units — narrow the search to find a specific serial.")} {formatNumber(all.length, adminLang())}
          </small>
        </div>
      )}

      <ReceiveSerialsDrawer
        open={receiveOpen}
        products={products}
        onClose={() => setReceiveOpen(false)}
        onSaved={() => {
          setReceiveOpen(false);
          void serialsQuery.refetch();
          void queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
          void queryClient.invalidateQueries({ queryKey: ["admin", "serial-units"] });
          toast.push(t("Serial numbers registered."));
        }}
      />
    </div>
  );
}

function ReceiveSerialsDrawer({
  open,
  products,
  onClose,
  onSaved,
}: {
  open: boolean;
  products: Product[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [productId, setProductId] = useState("");
  const [variantId, setVariantId] = useState("");
  const [serialsText, setSerialsText] = useState("");
  const [adjustStock, setAdjustStock] = useState(true);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const effectivePid = productId || products.find((p) => p.status === "active")?.id || "";
  const selectedProduct = products.find((p) => p.id === effectivePid);

  const variantsQuery = useQuery({
    queryKey: ["admin", "variants", effectivePid],
    queryFn: () => listProductVariants(effectivePid),
    enabled: open && Boolean(effectivePid),
  });
  const variants = (variantsQuery.data || []).filter((v) => v.isActive);

  async function submit() {
    setError("");
    const serials = Array.from(new Set(serialsText.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean)));
    if (!effectivePid) return setError(t("Choose a product."));
    if (variants.length > 0 && !variantId) return setError(t("Select a variant for this variant-tracked product."));
    if (!serials.length) return setError(t("Enter at least one serial number."));
    setBusy(true);
    try {
      await receiveSerials({
        productId: effectivePid,
        variantId: variantId || null,
        serials,
        adjustStock,
        note: note.trim(),
      });
      setSerialsText("");
      setNote("");
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={t("Receive serial numbers")}
      subtitle={t("Register unit-level serial numbers into the serial registry for warranty tracking.")}
      footer={
        <div className="adm-form-actions">
          <button type="button" className="adm-btn ghost" onClick={onClose}>{t("Cancel")}</button>
          <button type="button" className="adm-btn primary" disabled={busy} onClick={() => void submit()}>
            {busy ? t("Saving…") : t("Register serials")}
          </button>
        </div>
      }
    >
      <div style={{ display: "grid", gap: 12 }}>
        <label style={{ display: "grid", gap: 4 }}>
          {t("Product")}
          <select value={effectivePid} onChange={(e) => { setProductId(e.target.value); setVariantId(""); }}>
            {products.filter((p) => p.status === "active").slice(0, 1000).map((p) => (
              <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>
            ))}
          </select>
        </label>
        {variants.length > 0 && (
          <label style={{ display: "grid", gap: 4 }}>
            {t("Variant (required — stock is tracked per variant)")}
            <select value={variantId} onChange={(e) => setVariantId(e.target.value)}>
              <option value="">{t("Choose variant…")}</option>
              {variants.map((v) => <option key={v.id} value={v.id}>{v.label} (stock {v.stock})</option>)}
            </select>
          </label>
        )}
        <label style={{ display: "grid", gap: 4 }}>
          {t("Serial numbers (one per line, or comma-separated)")}
          <textarea rows={7} value={serialsText} onChange={(e) => setSerialsText(e.target.value)} dir="ltr" placeholder={"SN-0001\nSN-0002"} />
        </label>
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
          <input type="checkbox" checked={adjustStock} onChange={(e) => setAdjustStock(e.target.checked)} />
          {t("Also increase stock quantity by the number of serials")}
        </label>
        <label style={{ display: "grid", gap: 4 }}>
          {t("Batch note (optional)")}
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("Supplier / delivery note")} maxLength={160} />
        </label>
        {selectedProduct && (
          <small className="adm-hint">{t("Warranty per product default: {n} months (from product record).", { n: selectedProduct.warrantyMonths })}</small>
        )}
        {error && <p className="adm-form-error" role="alert">{error}</p>}
      </div>
    </Drawer>
  );
}
