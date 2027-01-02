import { Plus, Trash2 } from "lucide-react";
import type { PriceTier, Product } from "../../../lib/types";
import type { VariantDraftInput } from "../../../lib/adminApi";
import { t } from "../i18n";
import { Badge } from "../ui";

export default function ProductPricingAndBundles({
  productId,
  baseSku,
  basePrice,
  variants,
  setVariants,
  tiers,
  setTiers,
  isBundle,
  setIsBundle,
  bundleItems,
  setBundleItems,
  allProducts,
}: {
  productId?: string;
  baseSku: string;
  basePrice: string;
  variants: VariantDraftInput[];
  setVariants: (v: VariantDraftInput[]) => void;
  tiers: PriceTier[];
  setTiers: (t: PriceTier[]) => void;
  isBundle: boolean;
  setIsBundle: (b: boolean) => void;
  bundleItems: { product_id: string; quantity: number }[];
  setBundleItems: (b: { product_id: string; quantity: number }[]) => void;
  allProducts: Product[];
}) {
  const basePriceNum = Number(basePrice) || 0;
  const variantStockSum = variants.filter((v) => v.isActive).reduce((s, v) => s + (Number(v.stock) || 0), 0);

  function updateVariant(i: number, patch: Partial<VariantDraftInput>) {
    setVariants(variants.map((v, idx) => (idx === i ? { ...v, ...patch } : v)));
  }

  function addVariant() {
    const n = variants.length + 1;
    setVariants([
      ...variants,
      {
        label: t("Option {n}", { n }),
        sku: `${(baseSku || "SKU").slice(0, 60)}-V${String(n).padStart(2, "0")}`,
        price: basePriceNum,
        costPrice: 0,
        stock: 0,
        isActive: true,
      },
    ]);
  }

  const componentCandidates = allProducts
    .filter((p) => p.id !== productId && !p.isBundle && p.status === "active" && !bundleItems.some((b) => b.product_id === p.id))
    .slice(0, 500);

  let bundleKits = 0;
  if (bundleItems.length) {
    bundleKits = Math.min(
      ...bundleItems.map((bi) => {
        const p = allProducts.find((x) => x.id === bi.product_id);
        return Math.floor(Math.max(0, p?.stock ?? 0) / Math.max(1, bi.quantity || 1));
      }),
    );
  }

  return (
    <div style={{ display: "grid", gap: 14, marginTop: 8 }}>
      {/* Variants */}
      <section className="adm-card" style={{ padding: 14, display: "grid", gap: 10 }}>
        <div className="adm-row-between" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div>
            <b>{t("Product variants (options & SKUs)")}</b>
            <p className="adm-hint" style={{ margin: "2px 0 0" }}>
              {variants.length
                ? t("Variant stock is tracked per option; total product stock = sum of active variants ({sum}).", { sum: variantStockSum })
                : t("Add options such as layout (AZERTY / QWERTY), color or capacity — each with its own SKU, price and stock.")}
            </p>
          </div>
          <button type="button" className="adm-btn ghost sm" disabled={isBundle} onClick={addVariant}>
            <Plus size={14} /> {t("Add variant")}
          </button>
        </div>
        {isBundle && <small className="adm-hint">{t("Disable bundle mode to add variants.")}</small>}
        {variants.map((v, i) => (
          <div key={v.id || i} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 8, padding: 10, border: "1px solid var(--adm-border, #e6e6ea)", borderRadius: 10 }}>
            <label>
              <span className="adm-hint">{t("Label")}</span>
              <input value={v.label} onChange={(e) => updateVariant(i, { label: e.target.value })} placeholder={t("e.g. AZERTY · Black")} maxLength={140} />
            </label>
            <label>
              <span className="adm-hint">{t("SKU")}</span>
              <input value={v.sku} onChange={(e) => updateVariant(i, { sku: e.target.value.toUpperCase() })} dir="ltr" maxLength={80} />
            </label>
            <label>
              <span className="adm-hint">{t("Price (DZD)")}</span>
              <input type="number" min="0" step="1" value={v.price} onChange={(e) => updateVariant(i, { price: Number(e.target.value) })} />
            </label>
            <label>
              <span className="adm-hint">{t("Stock")}</span>
              <input type="number" min="0" step="1" value={v.stock} onChange={(e) => updateVariant(i, { stock: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
            </label>
            <label>
              <span className="adm-hint">{t("Cost price")}</span>
              <input type="number" min="0" step="1" value={v.costPrice ?? 0} onChange={(e) => updateVariant(i, { costPrice: Math.max(0, Number(e.target.value) || 0) })} />
            </label>
            <label>
              <span className="adm-hint">GTIN</span>
              <input value={v.gtin || ""} onChange={(e) => updateVariant(i, { gtin: e.target.value.replace(/\D/g, "").slice(0, 14) })} dir="ltr" />
            </label>
            <div style={{ display: "flex", alignItems: "center", gap: 8, alignSelf: "end", paddingBottom: 6 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12 }}>
                <input type="checkbox" checked={v.isActive} onChange={(e) => updateVariant(i, { isActive: e.target.checked })} />
                {t("Active")}
              </label>
              <button type="button" className="adm-icon-btn danger" aria-label={t("Remove variant")} onClick={() => setVariants(variants.filter((_, idx) => idx !== i))}>
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}
      </section>

      {/* Quantity price tiers */}
      <section className="adm-card" style={{ padding: 14, display: "grid", gap: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div>
            <b>{t("Quantity price tiers (B2B / bulk discounts)")}</b>
            <p className="adm-hint" style={{ margin: "2px 0 0" }}>
              {t("Applied automatically at checkout when quantity reaches a threshold. Tier price must be below the base price.")}
            </p>
          </div>
          <button
            type="button"
            className="adm-btn ghost sm"
            onClick={() => {
              const lastMin = tiers.length ? Math.max(...tiers.map((x) => x.minQty)) : 1;
              const nextMin = Math.min(50, Math.max(2, lastMin + 5));
              setTiers([...tiers, { minQty: nextMin, unitPrice: Math.max(1, Math.round(basePriceNum * 0.95)) }]);
            }}
          >
            <Plus size={14} /> {t("Add tier")}
          </button>
        </div>
        {tiers.length === 0 ? (
          <small className="adm-hint">{t("No quantity tiers configured.")}</small>
        ) : (
          <div style={{ display: "grid", gap: 6 }}>
            {[...tiers]
              .sort((a, b) => a.minQty - b.minQty)
              .map((tier) => {
                const realIdx = tiers.findIndex((x) => x === tier);
                return (
                  <div key={realIdx} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span>{t("Min qty")}</span>
                      <input
                        type="number"
                        min="2"
                        max="50"
                        value={tier.minQty}
                        onChange={(e) =>
                          setTiers(tiers.map((x, idx) => (idx === realIdx ? { ...x, minQty: Math.max(2, Math.min(50, Math.floor(Number(e.target.value) || 2))) } : x)))
                        }
                        style={{ width: 80 }}
                      />
                    </label>
                    <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span>{t("Unit price (DZD)")}</span>
                      <input
                        type="number"
                        min="0"
                        value={tier.unitPrice}
                        onChange={(e) => setTiers(tiers.map((x, idx) => (idx === realIdx ? { ...x, unitPrice: Math.max(0, Number(e.target.value) || 0) } : x)))}
                        style={{ width: 130 }}
                      />
                    </label>
                    {basePriceNum > 0 && tier.unitPrice >= basePriceNum && <Badge tone="red">{t("Must be < base price")}</Badge>}
                    <button type="button" className="adm-icon-btn danger" aria-label={t("Remove tier")} onClick={() => setTiers(tiers.filter((_, idx) => idx !== realIdx))}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                );
              })}
          </div>
        )}
      </section>

      {/* Bundles / kits */}
      <section className="adm-card" style={{ padding: 14, display: "grid", gap: 10 }}>
        <div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={isBundle}
              disabled={variants.length > 0}
              onChange={(e) => {
                setIsBundle(e.target.checked);
                if (e.target.checked) setBundleItems([]);
              }}
            />
            {t("Bundle / kit (sold as a pack, stock derived from components)")}
          </label>
          <p className="adm-hint" style={{ margin: "4px 0 0" }}>
            {t("Buying one kit deducts each component's stock automatically; cancelling restores all components. Nested bundles are not allowed.")}
          </p>
        </div>
        {isBundle && (
          <>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <select
                aria-label={t("Select component product")}
                value=""
                onChange={(e) => {
                  const pid = e.target.value;
                  if (!pid) return;
                  setBundleItems([...bundleItems, { product_id: pid, quantity: 1 }]);
                }}
                style={{ flex: "1 1 240px" }}
              >
                <option value="">{t("+ Add component product…")}</option>
                {componentCandidates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sku}) — {p.stock}
                  </option>
                ))}
              </select>
              <Badge tone="green">{t("{n} kit(s) available", { n: bundleKits })}</Badge>
            </div>
            {bundleItems.length === 0 ? (
              <small className="adm-hint">{t("Select at least one component product.")}</small>
            ) : (
              <div style={{ display: "grid", gap: 6 }}>
                {bundleItems.map((bi, idx) => {
                  const p = allProducts.find((x) => x.id === bi.product_id);
                  return (
                    <div key={bi.product_id} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ flex: "1 1 220px" }}>{p?.name || bi.product_id}</span>
                      <small className="adm-hint">{t("Stock")}: {p?.stock ?? "—"}</small>
                      <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span>×</span>
                        <input
                          type="number"
                          min="1"
                          max="50"
                          value={bi.quantity}
                          onChange={(e) =>
                            setBundleItems(
                              bundleItems.map((x, i) =>
                                i === idx ? { ...x, quantity: Math.max(1, Math.min(50, Math.floor(Number(e.target.value) || 1))) } : x,
                              ),
                            )
                          }
                          style={{ width: 70 }}
                        />
                      </label>
                      <button type="button" className="adm-icon-btn danger" aria-label={t("Remove component")} onClick={() => setBundleItems(bundleItems.filter((_, i) => i !== idx))}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
