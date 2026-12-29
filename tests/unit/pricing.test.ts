import { describe, it, expect } from "vitest";
import {
  cartLineKey, parseCartLineKey, unitPriceFor, nextPriceTier, effectiveStock, cartCapFor,
  timbreFor, summarizeLines, variantLabel, roundMoney,
} from "../../src/lib/pricing";
import { makeProduct, makeTimbreSettings } from "./fixtures";
import type { ProductVariant } from "../../src/lib/types";

const varAzerty = (price: number, stock: number): ProductVariant => ({
  id: "v-az", productId: "p1", label: "AZERTY", options: {}, sku: "KB-AZ", barcode: "", gtin: "",
  price, compareAtPrice: null, stock, imageUrl: null, sortOrder: 0, isActive: true,
});

describe("cart line keys", () => {
  it("round-trips plain and variant cart keys", () => {
    expect(cartLineKey("prod-1")).toBe("prod-1");
    expect(parseCartLineKey("prod-1")).toEqual({ productId: "prod-1", variantId: null });
    expect(cartLineKey("prod-1", "var-9")).toBe("prod-1__var-9");
    expect(parseCartLineKey("prod-1__var-9")).toEqual({ productId: "prod-1", variantId: "var-9" });
    expect(parseCartLineKey("prod-1__")).toEqual({ productId: "prod-1", variantId: null });
  });
});

describe("tier pricing (client/server parity with private.tier_unit_price)", () => {
  const tiers = [{ minQty: 3, unitPrice: 50000 }, { minQty: 5, unitPrice: 45000 }];
  it("picks highest qualifying tier and scales variant prices by discount ratio", () => {
    const p = makeProduct({ price: 65000, priceTiers: tiers });
    expect(unitPriceFor(p, null, 2)).toBe(65000);
    expect(unitPriceFor(p, null, 3)).toBe(50000);
    expect(unitPriceFor(p, null, 5)).toBe(45000);
    expect(unitPriceFor(p, null, 20)).toBe(45000);
    // Variant 70000 at tier 3 -> 70000 * (50000/65000) = 53846.15
    expect(unitPriceFor(p, varAzerty(70000, 10), 3)).toBe(roundMoney(70000 * (50000 / 65000)));
  });

  it("finds next price tier strictly above current quantity", () => {
    const p = makeProduct({ priceTiers: [...tiers].reverse() });
    expect(nextPriceTier(p, 1)?.minQty).toBe(3);
    expect(nextPriceTier(p, 3)?.minQty).toBe(5);
    expect(nextPriceTier(p, 5)).toBeNull();
  });
});

describe("effective stock and cart caps", () => {
  it("uses variant stock when variant is selected", () => {
    const p = makeProduct({ stock: 25, variants: [varAzerty(5000, 4)] });
    expect(effectiveStock(p, p.variants[0])).toBe(4);
    expect(cartCapFor(p, p.variants[0])).toBe(4);
  });

  it("derives bundle stock as floor(min(componentStock / qtyNeeded))", () => {
    const comp1 = makeProduct({ stock: 10 });
    const comp2 = makeProduct({ stock: 9 });
    const kit = makeProduct({
      isBundle: true,
      stock: 0,
      bundleItems: [
        { productId: comp1.id, quantity: 2, stock: 10 },
        { productId: comp2.id, quantity: 3, stock: 9 },
      ],
    });
    const map = new Map([[comp1.id, comp1], [comp2.id, comp2]]);
    expect(effectiveStock(kit, null, map)).toBe(3); // min(5, 3)
    comp2.stock = 2;
    expect(effectiveStock(kit, null, map)).toBe(0);
    expect(cartCapFor({ ...kit, preorderEnabled: true }, null, map)).toBe(50);
  });

  it("caps at stock or 50 when preorder enabled and out of stock", () => {
    const out = makeProduct({ stock: 0, preorderEnabled: false });
    const pre = makeProduct({ stock: 0, preorderEnabled: true });
    expect(cartCapFor(out)).toBe(0);
    expect(cartCapFor(pre)).toBe(50);
  });
});

describe("timbre fiscal (private.timbre_for parity)", () => {
  it("applies only to COD orders above threshold and respects fixed/rate/cap", () => {
    const s = makeTimbreSettings({
      timbreEnabled: true, timbreThreshold: 1000, timbreRatePercent: 0,
      timbreFixedAmount: 50, timbreMaxAmount: 0,
    });
    expect(timbreFor(s, "cod", 500)).toBe(0);
    expect(timbreFor(s, "cod", 1000)).toBe(50);
    expect(timbreFor(s, "cib", 50000)).toBe(0);
    expect(timbreFor(s, "edahabia", 50000)).toBe(0);
    expect(timbreFor(s, "bank_transfer", 50000)).toBe(0);

    const rate = makeTimbreSettings({
      timbreEnabled: true, timbreThreshold: 0, timbreRatePercent: 1,
      timbreFixedAmount: 999, timbreMaxAmount: 120,
    });
    expect(timbreFor(rate, "cod", 8000)).toBe(80);
    expect(timbreFor(rate, "cod", 20000)).toBe(120); // capped
    expect(timbreFor(rate, "cod", 333)).toBe(3); // 3.33 -> 3
    expect(timbreFor(rate, "cod", 450)).toBe(5); // 4.5 -> 5

    const disabled = makeTimbreSettings({ ...s, timbreEnabled: false });
    expect(timbreFor(disabled, "cod", 999999)).toBe(0);
  });
});

describe("order line summary", () => {
  it("computes subtotal, clamps discount and adds delivery + timbre", () => {
    const r = summarizeLines([{ unitPrice: 1000.5, quantity: 2 }, { unitPrice: 500, quantity: 1 }], 500, 400, 50);
    expect(r.subtotal).toBe(2501);
    expect(r.discountTotal).toBe(500);
    expect(r.timbreAmount).toBe(50);
    expect(r.total).toBe(2451);
    const over = summarizeLines([{ unitPrice: 100, quantity: 1 }], 9999, 0, 0);
    expect(over.discountTotal).toBe(100);
    expect(over.total).toBe(0);
  });

  it("labels default variant nicely in French/English or Arabic", () => {
    expect(variantLabel(null)).toBe("Standard");
    expect(variantLabel(undefined, true)).toBe("الخيار الأساسي");
    expect(variantLabel({ label: "QWERTY" })).toBe("QWERTY");
  });
});
