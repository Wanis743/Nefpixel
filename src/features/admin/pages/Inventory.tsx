import { useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Boxes,
  History,
  ImageOff,
  PackagePlus,
  Search,
  X,
} from "lucide-react";
import {
  adjustStock,
  fetchAllOrders,
  fetchAllProducts,
  fetchMovements,
} from "../../../lib/adminApi";
import { formatDateTime, formatMoney, formatNumber, timeAgo } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import type { MovementReason, Product } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import { Badge, Drawer, EmptyState, ErrorBlock, KpiCard, LoadingBlock, PageHeader, Pagination } from "../ui";
import { MOVEMENT_REASON_LABEL, stockTone } from "../status";
import { adminLang, t } from "../i18n";
import InventorySerialsPanel from "../components/InventorySerialsPanel";

const PAGE_SIZE = 10;
type AdjustReason = Extract<MovementReason, "restock" | "correction" | "damage" | "return">;

export default function Inventory() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [adjusting, setAdjusting] = useState<Product | null>(null);
  const [view, setView] = useState<"stock" | "serials">("stock");

  const filter = searchParams.get("low") === "1" ? "low" : searchParams.get("filter") ?? "all";

  const productsQuery = useQuery({ queryKey: ["admin", "products"], queryFn: fetchAllProducts });
  const movementsQuery = useQuery({ queryKey: ["admin", "movements"], queryFn: fetchMovements });
  const ordersQuery = useQuery({ queryKey: ["admin", "orders"], queryFn: fetchAllOrders });

  const productById = useMemo(
    () => new Map((productsQuery.data ?? []).map((p) => [p.id, p])),
    [productsQuery.data],
  );
  const orderNumberById = useMemo(
    () => new Map((ordersQuery.data ?? []).map((o) => [o.id, o.orderNumber])),
    [ordersQuery.data],
  );

  const products = productsQuery.data ?? [];
  const totalUnits = products.reduce((sum, p) => sum + p.stock, 0);
  const costValue = products.reduce((sum, p) => sum + p.stock * p.costPrice, 0);
  const retailValue = products.reduce((sum, p) => sum + p.stock * p.price, 0);
  const lowCount = products.filter((p) => p.stock > 0 && p.stock <= p.lowStockThreshold).length;
  const outCount = products.filter((p) => p.stock <= 0).length;

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return products
      .filter((product) => {
        if (filter === "low" && !(product.stock <= product.lowStockThreshold)) return false;
        if (filter === "out" && product.stock > 0) return false;
        if (filter === "healthy" && product.stock <= product.lowStockThreshold) return false;
        if (!term) return true;
        return [product.name, product.sku].join(" ").toLowerCase().includes(term);
      })
      .sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name));
  }, [products, filter, search]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  function setFilter(value: string) {
    const next = new URLSearchParams(searchParams);
    next.delete("low");
    if (value === "all") next.delete("filter");
    else next.set("filter", value);
    setSearchParams(next, { replace: true });
    setPage(1);
  }

  const header = (
    <PageHeader
      title={t("Inventory")}
      subtitle={t("Stock on hand, valuation and a full movement ledger. Every sale, cancellation and manual adjustment is recorded.")}
    />
  );

  if (productsQuery.isLoading || movementsQuery.isLoading) {
    return (
      <>
        {header}
        <LoadingBlock label={t("Loading inventory…")} variant="kpi-table" />
      </>
    );
  }
  if (productsQuery.isError || movementsQuery.isError) {
    return (
      <>
        {header}
        <ErrorBlock
          message={errorMessage(productsQuery.error ?? movementsQuery.error)}
          onRetry={() => {
            void productsQuery.refetch();
            void movementsQuery.refetch();
          }}
        />
      </>
    );
  }

  return (
    <>
      {header}
      <div className="adm-tabs" style={{ marginBottom: 14, display: "inline-flex", gap: 4 }}>
        <button type="button" className={view === "stock" ? "active" : ""} onClick={() => setView("stock")}>{t("Stock & ledger")}</button>
        <button type="button" className={view === "serials" ? "active" : ""} onClick={() => setView("serials")}>{t("Serial numbers (warranty units)")}</button>
      </div>
      {view === "serials" ? (
        <InventorySerialsPanel products={products} />
      ) : (
      <>
      <section className="adm-kpi-grid">
        <KpiCard label={t("Units on hand")} value={formatNumber(totalUnits, adminLang())} hint={t("{n} products tracked", { n: products.length })} />
        <KpiCard label={t("Retail value")} value={formatMoney(retailValue, adminLang())} hint={t("Stock × selling price")} />
        <KpiCard label={t("Cost value")} value={formatMoney(costValue, adminLang())} hint={t("Stock × cost price")} />
        <KpiCard label={t("Stock alerts")} value={formatNumber(lowCount + outCount, adminLang())} hint={t("{low} low · {out} out of stock", { low: lowCount, out: outCount })} />
      </section>

      <div className="adm-card adm-toolbar-card">
        <div className="adm-toolbar">
          <div className="adm-search">
            <Search />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={t("Search product or SKU…")}
              aria-label={t("Search inventory")}
            />
            {search && (
              <button type="button" aria-label={t("Clear search")} onClick={() => setSearch("")}>
                <X />
              </button>
            )}
          </div>
          <div className="adm-filter-pills">
            {[
              ["all", t("All products")],
              ["low", t("Low stock")],
              ["out", t("Out of stock")],
              ["healthy", t("Healthy")],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={"adm-filter-pill " + (filter === value ? "active" : "")}
                onClick={() => setFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="adm-card adm-table-card">
        {visible.length === 0 ? (
          <EmptyState
            icon={<Boxes />}
            title={t("No products match this view")}
            message={t("Try another filter or clear the search.")}
            action={
              <button type="button" className="adm-btn ghost" onClick={() => setFilter("all")}>
                {t("Show all products")}</button>
            }
          />
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("Product")}</th>
                  <th>{t("Stock")}</th>
                  <th>{t("Threshold")}</th>
                  <th>{t("Status")}</th>
                  <th>{t("Cost value")}</th>
                  <th>{t("Retail value")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map((product) => {
                  const tone = stockTone(product.stock, product.lowStockThreshold);
                  return (
                    <tr key={product.id}>
                      <td>
                        <div className="adm-person">
                          <span className="adm-thumb">
                            {product.imageUrl ? <img src={product.imageUrl} alt="" /> : <ImageOff />}
                          </span>
                          <div>
                            <b>{product.name}</b>
                            <small>{product.sku}</small>
                          </div>
                        </div>
                      </td>
                      <td>
                        <b className="adm-stock-number">{product.stock}</b>
                      </td>
                      <td>{product.lowStockThreshold}</td>
                      <td>
                        <Badge tone={tone.tone}>{tone.label}</Badge>
                      </td>
                      <td>{formatMoney(product.stock * product.costPrice, adminLang())}</td>
                      <td>
                        <b>{formatMoney(product.stock * product.price, adminLang())}</b>
                      </td>
                      <td className="adm-cell-actions">
                        <button type="button" className="adm-btn ghost sm" onClick={() => setAdjusting(product)}>
                          <PackagePlus /> {t("Adjust")}</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={currentPage} pageCount={pageCount} total={filtered.length} onChange={setPage} />
      </div>

      <div className="adm-card adm-table-card">
        <div className="adm-card-head padded">
          <div>
            <h3>{t("Movement ledger")}</h3>
            <p>{t("Latest stock movements across sales, cancellations, returns and manual adjustments")}</p>
          </div>
          <History />
        </div>
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>{t("When")}</th>
                <th>{t("Product")}</th>
                <th>{t("Change")}</th>
                <th>{t("Reason")}</th>
                <th>{t("Reference / note")}</th>
              </tr>
            </thead>
            <tbody>
              {(movementsQuery.data ?? []).slice(0, 25).map((movement) => (
                <tr key={movement.id}>
                  <td>
                    <b>{timeAgo(movement.createdAt, adminLang())}</b>
                    <small>{formatDateTime(movement.createdAt, adminLang())}</small>
                  </td>
                  <td>
                    <b>{productById.get(movement.productId)?.name ?? t("Deleted product")}</b>
                    <small>{productById.get(movement.productId)?.sku ?? "—"}</small>
                  </td>
                  <td>
                    <span className={"adm-delta-qty " + (movement.delta > 0 ? "plus" : "minus")}>
                      {movement.delta > 0 ? <ArrowUpFromLine /> : <ArrowDownToLine />}
                      {movement.delta > 0 ? `+${movement.delta}` : movement.delta}
                    </span>
                  </td>
                  <td>
                    <Badge tone={movement.reason === "sale" ? "pink" : movement.delta > 0 ? "green" : movement.reason === "damage" ? "red" : "neutral"}>
                      {MOVEMENT_REASON_LABEL[movement.reason]}
                    </Badge>
                  </td>
                  <td>
                    <span>{movement.orderId ? orderNumberById.get(movement.orderId) ?? movement.note : movement.note || "—"}</span>
                    {movement.orderId && movement.note && <small>{movement.note}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Drawer
        open={Boolean(adjusting)}
        onClose={() => setAdjusting(null)}
        title={t("Adjust stock")}
        subtitle={adjusting ? `${adjusting.name} · ${adjusting.sku}` : undefined}
      >
        {adjusting && (
          <AdjustForm
            key={adjusting.id}
            product={adjusting}
            onCancel={() => setAdjusting(null)}
            onSaved={() => {
              setAdjusting(null);
              void queryClient.invalidateQueries({ queryKey: ["admin"] });
              void queryClient.invalidateQueries({ queryKey: ["storefront"] });
              toast.push(t("Stock adjusted and recorded."));
            }}
          />
        )}
      </Drawer>
      </>
      )}
    </>
  );
}

function AdjustForm({ product, onCancel, onSaved }: { product: Product; onCancel: () => void; onSaved: () => void }) {
  const [reason, setReason] = useState<AdjustReason>("restock");
  const [quantity, setQuantity] = useState("1");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  const mutation = useMutation({
    mutationFn: (input: { delta: number; reason: AdjustReason; note: string }) =>
      adjustStock(product.id, input.delta, input.reason, input.note),
    onSuccess: onSaved,
    onError: (err) => setError(errorMessage(err)),
  });

  const raw = Number(quantity);
  const delta =
    !Number.isFinite(raw) ? 0 : reason === "damage" ? -Math.abs(raw) : reason === "correction" ? raw : Math.abs(raw);
  const newStock = product.stock + delta;

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!Number.isInteger(raw) || raw === 0) return setError(t("Enter a non-zero whole number."));
    if (reason !== "correction" && raw < 0) return setError(t("Enter a positive quantity for this reason."));
    if (newStock < 0) return setError(t("Stock cannot go below zero. Current stock is {stock}.", { stock: product.stock }));
    mutation.mutate({ delta, reason, note: note.trim() });
  }

  const labels: Record<AdjustReason, string> = {
    restock: t("Restock · units received"),
    return: t("Return · customer sent back"),
    damage: t("Damage · units lost or unusable"),
    correction: t("Correction · signed adjustment (+/-)"),
  };

  return (
    <form className="adm-form" onSubmit={submit}>
      <div className="adm-stock-preview">
        <div>
          <small>{t("Current stock")}</small>
          <b>{product.stock}</b>
        </div>
        <span className="adm-stock-arrow">→</span>
        <div>
          <small>{t("New stock")}</small>
          <b className={newStock < 0 ? "negative" : newStock === 0 ? "zero" : "positive"}>{newStock}</b>
        </div>
      </div>
      <label>
        {t("Reason")}<select className="adm-select" value={reason} onChange={(e) => setReason(e.target.value as AdjustReason)}>
          {(Object.keys(labels) as AdjustReason[]).map((value) => (
            <option key={value} value={value}>
              {labels[value]}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("Quantity")}<input
          type="number"
          step="1"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          required
          autoFocus
        />
      </label>
      <p className="adm-hint">
        {reason === "correction"
          ? t("Use a positive number to add units or a negative number to remove them.")
          : reason === "damage"
            ? t("This will remove {n} unit(s) from stock.", { n: Math.abs(raw || 0) })
            : t("This will add {n} unit(s) to stock.", { n: Math.abs(raw || 0) })}
      </p>
      <label>
        {reason !== "restock" ? t("Note (recommended)") : t("Note (optional)")}
        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder={t("Supplier delivery, inventory count, damaged in transit…")} />
      </label>
      {error && (
        <p className="adm-form-error" role="alert">
          {error}
        </p>
      )}
      <div className="adm-form-actions">
        <button type="button" className="adm-btn ghost" onClick={onCancel} disabled={mutation.isPending}>
          {t("Cancel")}</button>
        <button type="submit" className="adm-btn primary" disabled={mutation.isPending || delta === 0}>
          {mutation.isPending ? t("Saving…") : t("Apply adjustment")}
        </button>
      </div>
    </form>
  );
}
