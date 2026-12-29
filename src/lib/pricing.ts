import type { PriceTier, Product, ProductVariant, StoreSettings } from "./types";

/** Cart line key: plain product id for base products, `productId__variantId` when a variant is chosen. */
export function cartLineKey(productId: string, variantId?: string | null): string {
  return variantId ? `${productId}__${variantId}` : productId;
}

export function parseCartLineKey(key: string): { productId: string; variantId: string | null } {
  const raw = String(key || "");
  const idx = raw.indexOf("__");
  if (idx < 0) return { productId: raw, variantId: null };
  const productId = raw.slice(0, idx);
  const variantId = raw.slice(idx + 2);
  return { productId, variantId: variantId || null };
}

export function roundMoney(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

/**
 * Unit price with quantity-break tiers — mirrors private.tier_unit_price in SQL.
 * Tiers are defined relative to the base product price; variants get the same discount ratio.
 */
export function unitPriceFor(
  product: Pick<Product, "price" | "priceTiers">,
  variant?: Pick<ProductVariant, "price"> | null,
  quantity = 1,
): number {
  const basePrice = Number(product.price) || 0;
  const variantPrice = variant ? Number(variant.price) || 0 : null;
  const base = variantPrice !== null ? variantPrice : basePrice;
  const qty = Math.max(1, Math.floor(Number(quantity) || 1));

  const tiers = Array.isArray(product.priceTiers) ? product.priceTiers : [];
  let best: PriceTier | null = null;
  for (const t of tiers) {
    if (t.minQty <= qty && (!best || t.minQty > best.minQty)) best = t;
  }
  if (!best) return roundMoney(base);
  if (variantPrice !== null && basePrice > 0) {
    return roundMoney(variantPrice * (best.unitPrice / basePrice));
  }
  return roundMoney(best.unitPrice);
}

/** Next quantity tier strictly above the current quantity (for upsell hints). */
export function nextPriceTier(product: Pick<Product, "priceTiers">, quantity: number): PriceTier | null {
  const tiers = Array.isArray(product.priceTiers) ? [...product.priceTiers] : [];
  tiers.sort((a, b) => a.minQty - b.minQty);
  for (const t of tiers) {
    if (t.minQty > Math.floor(quantity || 1)) return t;
  }
  return null;
}

/**
 * Effective sellable stock for a line: variant stock if variant given, derived component-limited
 * stock for bundles (when product lookup available), else the product's own stock.
 */
export function effectiveStock(
  product: Pick<Product, "stock" | "isBundle" | "bundleItems" | "preorderEnabled">,
  variant?: Pick<ProductVariant, "stock"> | null,
  productsById?: Map<string, Pick<Product, "stock">>,
): number {
  if (variant) return Math.max(0, Number(variant.stock) || 0);
  if (product.isBundle && Array.isArray(product.bundleItems) && product.bundleItems.length > 0) {
    let minKits = Infinity;
    for (const item of product.bundleItems) {
      const compStock = productsById?.get(item.productId)?.stock ?? item.stock ?? 0;
      const kits = Math.floor(Math.max(0, compStock) / Math.max(1, item.quantity));
      if (kits < minKits) minKits = kits;
    }
    return Number.isFinite(minKits) ? Math.max(0, minKits) : 0;
  }
  return Math.max(0, Number(product.stock) || 0);
}

export function cartCapFor(
  product: Product,
  variant?: ProductVariant | null,
  productsById?: Map<string, Product>,
): number {
  const stock = effectiveStock(product, variant, productsById);
  return stock > 0 ? stock : product.preorderEnabled ? 50 : 0;
}

export type TimbreSettings = Pick<
  StoreSettings,
  "timbreEnabled" | "timbreThreshold" | "timbreRatePercent" | "timbreFixedAmount" | "timbreMaxAmount"
>;

/** Stamp duty (timbre fiscal) — mirrors private.timbre_for in SQL. Cash (COD) orders only. */
export function timbreFor(settings: TimbreSettings | null | undefined, paymentMethod: string, amountTtc: number): number {
  if (!settings || !settings.timbreEnabled) return 0;
  if (String(paymentMethod || "").toLowerCase() !== "cod") return 0;
  if (!(amountTtc > 0)) return 0;
  if (settings.timbreThreshold > 0 && amountTtc < settings.timbreThreshold) return 0;

  let raw = settings.timbreRatePercent > 0 ? (amountTtc * settings.timbreRatePercent) / 100 : settings.timbreFixedAmount;
  if (settings.timbreMaxAmount > 0) raw = Math.min(raw, settings.timbreMaxAmount);
  return Math.max(0, Math.floor(raw + 0.5));
}

export interface LineSummaryInput {
  unitPrice: number;
  quantity: number;
}

export function summarizeLines(
  lines: LineSummaryInput[],
  discountTotal: number,
  deliveryFee: number,
  timbreAmount = 0,
): { subtotal: number; discountTotal: number; deliveryFee: number; timbreAmount: number; total: number } {
  const subtotal = roundMoney(lines.reduce((sum, l) => sum + roundMoney(l.unitPrice * l.quantity), 0));
  const discount = Math.max(0, Math.min(subtotal, roundMoney(discountTotal)));
  const goodsAfterDiscount = Math.max(0, roundMoney(subtotal - discount + deliveryFee));
  const timbre = Math.max(0, Math.round(timbreAmount));
  const total = roundMoney(goodsAfterDiscount + timbre);
  return { subtotal, discountTotal: discount, deliveryFee: roundMoney(deliveryFee), timbreAmount: timbre, total };
}

export function variantLabel(variant: Pick<ProductVariant, "label"> | null | undefined, isArabic = false): string {
  return variant ? variant.label : isArabic ? "الخيار الأساسي" : "Standard";
}
