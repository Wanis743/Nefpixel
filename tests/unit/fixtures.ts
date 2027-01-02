import type { Product, StoreSettings } from "../../src/lib/types";

let seq = 0;
export function makeProduct(overrides: Partial<Product> = {}): Product {
  seq += 1;
  return {
    id: `10000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    categoryId: "cat-cpu",
    brandId: "brand-amd",
    sku: `SKU-${seq}`,
    slug: `product-${seq}`,
    name: "AMD Ryzen 7 7800X3D",
    shortDescription: { fr: "", en: "", ar: "" },
    description: { fr: "Desc FR", en: "Desc EN", ar: "وصف" },
    price: 65000,
    compareAtPrice: null,
    gtin: "",
    mpn: "",
    barcode: "",
    isBundle: false,
    conditionGrade: "new",
    prebuiltUpgrades: [],
    variants: [],
    priceTiers: [],
    bundleItems: [],
    costPrice: 0,
    stock: 10,
    status: "active",
    isFeatured: false,
    isNew: false,
    useCases: ["gaming"],
    specs: [],
    attributes: {},
    warrantyMonths: 24,
    imageUrl: "/p/test.webp",
    gallery: [],
    preorderEnabled: false,
    preorderEtaDays: null,
    preorderDeposit: 0,
    sortOrder: seq,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

export function makeTimbreSettings(overrides: Partial<StoreSettings> = {}): StoreSettings {
  return overrides as StoreSettings;
}
