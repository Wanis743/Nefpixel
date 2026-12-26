import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2, TicketPercent } from "lucide-react";
import {
  deletePromotion,
  fetchAllCategories,
  fetchAllOrders,
  fetchAllProducts,
  fetchAllPromotions,
  savePromotion,
  type PromotionInput,
} from "../../../lib/adminApi";
import { formatDate, formatMoney, formatNumber, toDateTimeLocal } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import type { DiscountType, Promotion, PromotionScope, PromotionStatus } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import { Badge, ConfirmDialog, Drawer, EmptyState, ErrorBlock, KpiCard, LoadingBlock, PageHeader } from "../ui";
import { promoEffectiveStatus } from "../status";
import { adminLang, t } from "../i18n";

export default function Promotions() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<Promotion | "new" | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Promotion | null>(null);

  const promosQuery = useQuery({ queryKey: ["admin", "promotions"], queryFn: fetchAllPromotions });
  const categoriesQuery = useQuery({ queryKey: ["admin", "categories"], queryFn: fetchAllCategories });
  const productsQuery = useQuery({ queryKey: ["admin", "products"], queryFn: fetchAllProducts });
  const ordersQuery = useQuery({ queryKey: ["admin", "orders"], queryFn: fetchAllOrders });

  const categories = categoriesQuery.data ?? [];
  const products = productsQuery.data ?? [];
  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deletePromotion(id),
    onSuccess: () => {
      toast.push(t("Promotion deleted."));
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (err) => {
      setDeleteTarget(null);
      toast.push(errorMessage(err), "error");
    },
  });

  const header = (
    <PageHeader
      title={t("Promotions")}
      subtitle={t("Promo codes validated server-side at checkout. Discounts are applied only to eligible items.")}
      actions={
        <button type="button" className="adm-btn primary" onClick={() => setForm("new")}>
          <Plus /> {t("New promotion")}</button>
      }
    />
  );

  if (promosQuery.isLoading || categoriesQuery.isLoading || productsQuery.isLoading || ordersQuery.isLoading) {
    return (
      <>
        {header}
        <LoadingBlock label={t("Loading promotions…")} variant="kpi-table" />
      </>
    );
  }
  if (promosQuery.isError || categoriesQuery.isError || productsQuery.isError || ordersQuery.isError) {
    return (
      <>
        {header}
        <ErrorBlock
          message={errorMessage(promosQuery.error ?? categoriesQuery.error ?? productsQuery.error ?? ordersQuery.error)}
          onRetry={() => {
            void promosQuery.refetch();
            void categoriesQuery.refetch();
            void productsQuery.refetch();
            void ordersQuery.refetch();
          }}
        />
      </>
    );
  }

  const promos = promosQuery.data ?? [];
  const orders = ordersQuery.data ?? [];
  const activeCount = promos.filter((p) => promoEffectiveStatus(p).label === "Active").length;
  const redemptions = promos.reduce((sum, p) => sum + p.usedCount, 0);
  const discountGiven = orders
    .filter((o) => !["cancelled", "returned"].includes(o.status))
    .reduce((sum, o) => sum + o.discountTotal, 0);

  function scopeLabel(promo: Promotion): string {
    if (promo.scope === "all") return t("Entire catalog");
    if (promo.scope === "category") return `Category · ${categoryById.get(promo.categoryId ?? "")?.name.fr ?? "—"}`;
    return `Product · ${productById.get(promo.productId ?? "")?.name ?? "—"}`;
  }

  return (
    <>
      {header}
      <section className="adm-kpi-grid">
        <KpiCard label={t("Active promotions")} value={formatNumber(activeCount, adminLang())} hint={t("{n} total campaigns", { n: promos.length })} />
        <KpiCard label={t("Total redemptions")} value={formatNumber(redemptions, adminLang())} hint={t("Orders with a promo code")} />
        <KpiCard label={t("Discount given")} value={formatMoney(discountGiven, adminLang())} hint={t("Net of cancelled orders")} />
        <KpiCard
          label={t("Scheduled / paused")}
          value={formatNumber(promos.filter((p) => ["Scheduled", "Disabled"].includes(promoEffectiveStatus(p).label)).length, adminLang())}
          hint={t("Not currently redeemable")}
        />
      </section>

      <div className="adm-card adm-table-card">
        {promos.length === 0 ? (
          <EmptyState
            icon={<TicketPercent />}
            title={t("No promotions yet")}
            message={t("Create a promo code to run a campaign on the storefront.")}
            action={
              <button type="button" className="adm-btn primary" onClick={() => setForm("new")}>
                <Plus /> {t("New promotion")}</button>
            }
          />
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("Code & campaign")}</th>
                  <th>{t("Discount")}</th>
                  <th>{t("Applies to")}</th>
                  <th>{t("Min. order")}</th>
                  <th>{t("Usage")}</th>
                  <th>{t("Validity")}</th>
                  <th>{t("Status")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {promos.map((promo) => {
                  const effective = promoEffectiveStatus(promo);
                  const usage = promo.maxUses ? Math.min(100, Math.round((promo.usedCount / promo.maxUses) * 100)) : null;
                  return (
                    <tr key={promo.id}>
                      <td>
                        <b className="adm-code" dir="ltr">{promo.code}</b>
                        <small>{promo.name}</small>
                      </td>
                      <td>
                        <b>{promo.discountType === "percent" ? `${promo.discountValue}%` : formatMoney(promo.discountValue, adminLang())}</b>
                      </td>
                      <td>{scopeLabel(promo)}</td>
                      <td>{promo.minOrderTotal > 0 ? formatMoney(promo.minOrderTotal, adminLang()) : "—"}</td>
                      <td>
                        <div className="adm-usage">
                          <span>
                            {promo.usedCount}
                            {promo.maxUses ? ` / ${promo.maxUses}` : " uses"}
                          </span>
                          {usage !== null && (
                            <div className="adm-progress">
                              <i style={{ width: `${usage}%` }} />
                            </div>
                          )}
                        </div>
                      </td>
                      <td>
                        <b>{formatDate(promo.startsAt, adminLang())}</b>
                        <small>{promo.endsAt ? `until ${formatDate(promo.endsAt, adminLang())}` : "no end date"}</small>
                      </td>
                      <td>
                        <Badge tone={effective.tone}>{effective.label}</Badge>
                      </td>
                      <td className="adm-cell-actions">
                        <button type="button" className="adm-icon-btn" aria-label={`Edit ${promo.code}`} onClick={() => setForm(promo)}>
                          <Pencil />
                        </button>
                        <button type="button" className="adm-icon-btn danger" aria-label={`Delete ${promo.code}`} onClick={() => setDeleteTarget(promo)}>
                          <Trash2 />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Drawer
        open={Boolean(form)}
        onClose={() => setForm(null)}
        title={form === "new" ? t("New promotion") : t("Edit promotion")}
        subtitle={t("Promo codes are checked again on the server when an order is placed.")}
        wide
      >
        {form && (
          <PromotionForm
            promotion={form === "new" ? null : form}
            categories={categories}
            products={products}
            onCancel={() => setForm(null)}
            onSaved={() => {
              setForm(null);
              void queryClient.invalidateQueries({ queryKey: ["admin"] });
              toast.push(form === "new" ? t("Promotion created.") : t("Promotion updated."));
            }}
          />
        )}
      </Drawer>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t("Delete promotion?")}
        message={t("Code {code} will stop working immediately. Orders that used it keep their historical discount.", { code: deleteTarget?.code ?? "" })}
        confirmLabel={t("Delete promotion")}
        busy={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
      />
    </>
  );
}

function PromotionForm({
  promotion,
  categories,
  products,
  onCancel,
  onSaved,
}: {
  promotion: Promotion | null;
  categories: { id: string; name: { fr: string } }[];
  products: { id: string; name: string }[];
  onCancel: () => void;
  onSaved: () => void;
}) {
  const now = new Date();
  const [code, setCode] = useState(promotion?.code ?? "");
  const [name, setName] = useState(promotion?.name ?? "");
  const [description, setDescription] = useState(promotion?.description ?? "");
  const [discountType, setDiscountType] = useState<DiscountType>(promotion?.discountType ?? "percent");
  const [discountValue, setDiscountValue] = useState(String(promotion?.discountValue ?? "10"));
  const [minOrderTotal, setMinOrderTotal] = useState(String(promotion?.minOrderTotal ?? "0"));
  const [maxUses, setMaxUses] = useState(promotion?.maxUses ? String(promotion.maxUses) : "");
  const [maxUsesPerCustomer, setMaxUsesPerCustomer] = useState(promotion?.maxUsesPerCustomer ? String(promotion.maxUsesPerCustomer) : "");
  const [firstOrderOnly, setFirstOrderOnly] = useState(promotion?.firstOrderOnly ?? false);
  const [startsAt, setStartsAt] = useState(toDateTimeLocal(promotion?.startsAt ?? now.toISOString()));
  const [endsAt, setEndsAt] = useState(toDateTimeLocal(promotion?.endsAt));
  const [scope, setScope] = useState<PromotionScope>(promotion?.scope ?? "all");
  const [categoryId, setCategoryId] = useState(promotion?.categoryId ?? categories[0]?.id ?? "");
  const [productId, setProductId] = useState(promotion?.productId ?? products[0]?.id ?? "");
  const [status, setStatus] = useState<PromotionStatus>(promotion?.status ?? "active");
  const [error, setError] = useState("");

  const mutation = useMutation({
    mutationFn: (input: PromotionInput) => savePromotion(input, promotion?.id),
    onSuccess: onSaved,
    onError: (err) => setError(errorMessage(err)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const cleanCode = code.trim().toUpperCase();
    const value = Number(discountValue);
    const min = Number(minOrderTotal || 0);
    const max = maxUses.trim() === "" ? null : Number(maxUses);
    const maxPerCust = maxUsesPerCustomer.trim() === "" ? null : Number(maxUsesPerCustomer);
    if (!/^[A-Z0-9_-]{3,24}$/.test(cleanCode)) return setError(t("Code must be 3–24 characters: A–Z, 0–9, _ or -."));
    if (name.trim().length < 2) return setError(t("Campaign name is required."));
    if (!Number.isFinite(value) || value <= 0) return setError(t("Discount value must be greater than zero."));
    if (discountType === "percent" && value > 100) return setError(t("A percentage discount cannot exceed 100%."));
    if (!Number.isFinite(min) || min < 0) return setError(t("Minimum order must be zero or more."));
    if (max !== null && (!Number.isInteger(max) || max <= 0)) return setError(t("Usage limit must be a positive whole number or empty."));
    if (maxPerCust !== null && (!Number.isInteger(maxPerCust) || maxPerCust <= 0)) return setError(t("Per-customer limit must be a positive whole number or empty."));
    if (max !== null && promotion && max < promotion.usedCount) return setError(t("Usage limit cannot be lower than the {n} uses already recorded.", { n: promotion.usedCount }));
    const startDate = new Date(startsAt);
    const endDate = endsAt ? new Date(endsAt) : null;
    if (Number.isNaN(startDate.getTime())) return setError(t("Choose a valid start date."));
    if (endDate && (Number.isNaN(endDate.getTime()) || endDate <= startDate)) return setError(t("End date must be after the start date."));
    if (scope === "category" && !categoryId) return setError(t("Choose a category for this promotion."));
    if (scope === "product" && !productId) return setError(t("Choose a product for this promotion."));
    mutation.mutate({
      code: cleanCode,
      name: name.trim(),
      description: description.trim(),
      discountType,
      discountValue: value,
      minOrderTotal: min,
      maxUses: max,
      maxUsesPerCustomer: maxPerCust,
      firstOrderOnly,
      startsAt: startDate.toISOString(),
      endsAt: endDate ? endDate.toISOString() : null,
      scope,
      categoryId: scope === "category" ? categoryId : null,
      productId: scope === "product" ? productId : null,
      status,
    });
  }

  return (
    <form className="adm-form" onSubmit={submit}>
      <div className="adm-form-row">
        <label>
          {t("Promo code *")}<input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/\s+/g, ""))}
            required
            dir="ltr"
            placeholder="SUMMER10"
            autoFocus
          />
        </label>
        <label>
          {t("Campaign name *")}<input value={name} onChange={(e) => setName(e.target.value)} required placeholder={t("Summer upgrade offer")} />
        </label>
      </div>
      <label>
        {t("Internal description")}<input value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t("Shown only in the operations system")} />
      </label>
      <div className="adm-form-row three">
        <label>
          {t("Discount type")}<select className="adm-select" value={discountType} onChange={(e) => setDiscountType(e.target.value as DiscountType)}>
            <option value="percent">{t("Percentage (%)")}</option>
            <option value="fixed">{t("Fixed amount (DA)")}</option>
          </select>
        </label>
        <label>
          {discountType === "percent" ? t("Discount (%) *") : t("Discount (DA) *")}
          <input type="number" min="0" step={discountType === "percent" ? "0.5" : "1"} value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} required />
        </label>
        <label>
          {t("Minimum order (DA)")}<input type="number" min="0" step="1" value={minOrderTotal} onChange={(e) => setMinOrderTotal(e.target.value)} />
        </label>
      </div>
      <div className="adm-form-row three">
        <label>
          {t("Scope")}<select className="adm-select" value={scope} onChange={(e) => setScope(e.target.value as PromotionScope)}>
            <option value="all">{t("Entire catalog")}</option>
            <option value="category">{t("Specific category")}</option>
            <option value="product">{t("Specific product")}</option>
          </select>
        </label>
        {scope === "category" && (
          <label>
            {t("Category *")}<select className="adm-select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name.fr}
                </option>
              ))}
            </select>
          </label>
        )}
        {scope === "product" && (
          <label>
            {t("Product *")}<select className="adm-select" value={productId} onChange={(e) => setProductId(e.target.value)}>
              {products.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {t("Usage limit")}<input type="number" min="1" step="1" value={maxUses} onChange={(e) => setMaxUses(e.target.value)} placeholder={t("Unlimited")} />
        </label>
        <label>
          {t("Max uses per customer (phone)")}<input type="number" min="1" step="1" value={maxUsesPerCustomer} onChange={(e) => setMaxUsesPerCustomer(e.target.value)} placeholder={t("Unlimited")} />
        </label>
      </div>
      <label className="adm-check-row">
        <input type="checkbox" checked={firstOrderOnly} onChange={(e) => setFirstOrderOnly(e.target.checked)} /> {t("First order only (new customers by phone)")}
      </label>
      <div className="adm-form-row">
        <label>
          {t("Starts at *")}<input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} required />
        </label>
        <label>
          {t("Ends at (optional)")}<input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
        </label>
      </div>
      <label>
        {t("Admin status")}<select className="adm-select" value={status} onChange={(e) => setStatus(e.target.value as PromotionStatus)}>
          <option value="active">{t("Active (follows dates & usage limit)")}</option>
          <option value="disabled">{t("Disabled")}</option>
          <option value="scheduled">{t("Scheduled")}</option>
          <option value="expired">{t("Expired")}</option>
        </select>
      </label>
      <p className="adm-hint">
        {promotion
          ? t("{n} redemption(s) already recorded. Editing the code does not change past orders.", { n: promotion.usedCount })
          : t("The code becomes redeemable immediately if the start date is now or earlier and the status is active.")}
      </p>
      {error && (
        <p className="adm-form-error" role="alert">
          {error}
        </p>
      )}
      <div className="adm-form-actions">
        <button type="button" className="adm-btn ghost" onClick={onCancel} disabled={mutation.isPending}>
          {t("Cancel")}</button>
        <button type="submit" className="adm-btn primary" disabled={mutation.isPending}>
          {mutation.isPending ? t("Saving…") : promotion ? t("Save changes") : t("Create promotion")}
        </button>
      </div>
    </form>
  );
}
