import { describe, it, expect } from "vitest";
import { CODE128_PATTERNS, CODE128_WIDTHS, code128Values, code128Bits, code128Svg, toCode128Ascii } from "../../src/lib/barcode";
import { renderParcelLabelsHtml, renderCourierManifestHtml, renderShelfBarcodeLabelsHtml } from "../../src/lib/shippingLabels";
import { computeInstallment, renderFinanceProformaHtml } from "../../src/lib/financeDoc";
import { scoreGpu, scoreCpu, estimateGameFps, findRecommendedBuilds, GAME_PROFILES } from "../../src/lib/fpsEstimator";
import { groupUpgradeSlots, prebuiltCartKey, upgradeIdsFromCartKey } from "../../src/lib/prebuilt";
import type { PrebuiltUpgradeOption } from "../../src/lib/types";
import { makeProduct } from "./fixtures";

describe("Code128B barcode encoder (spec verified)", () => {
  it("has all 107 canonical patterns structurally valid", () => {
    expect(CODE128_PATTERNS.length).toBe(107);
    expect(CODE128_WIDTHS.length).toBe(107);
    for (let i = 0; i < 106; i++) {
      expect(CODE128_PATTERNS[i].length).toBe(11);
      expect(CODE128_PATTERNS[i].startsWith("1")).toBe(true);
    }
    expect(CODE128_PATTERNS[104]).toBe("11010010000");
    expect(CODE128_PATTERNS[106]).toBe("1100011101011");
    expect(CODE128_PATTERNS[95]).toBe("10111101000");
    expect(CODE128_PATTERNS[96]).toBe("10111100010");
  });

  it("computes exact Code 128B modulo-103 checksums", () => {
    expect(code128Values("A")).toEqual([104, 33, 34, 106]);
    expect(code128Values("HELLO")).toEqual([104, 40, 37, 44, 44, 47, 40, 106]);
    expect(code128Values("123")).toEqual([104, 17, 18, 19, 8, 106]);
    expect(code128Bits("A").length).toBe(3 * 11 + 13); // 46 modules
  });

  it("renders clean SVG bars, label text and sanitizes non-ASCII", () => {
    const svg = code128Svg("KB-123");
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("<rect");
    expect(svg).not.toContain("NaN");
    expect(toCode128Ascii("café")).toBe("caf-");
  });
});

describe("Shipping labels and COD manifests", () => {
  const store = { storeName: "NEFPIXEL", contactPhone: "0550000000", address: "Alger Centre" };
  const orders = [
    {
      orderNumber: "NP-2026-ABCDE", trackingNumber: "YP-8888", customerName: "<script>alert(1)</script> Ben",
      phone: "0555111222", wilayaCode: "16", wilayaName: "Alger", cityName: "Bab Ezzouar",
      address: "Cité 5 juillet", landmark: "Près de la mosquée", timeSlot: "morning", total: 48500, parcelCount: 2, isFragile: true,
    },
    {
      orderNumber: "NP-2026-FGHIJ", trackingNumber: null, customerName: "Ali", phone: "0661223344",
      wilayaCode: "31", wilayaName: "Oran", cityName: "Oran", address: "Rue de la Gare", total: 15000, parcelCount: 1,
    },
  ];

  it("renders escaped 10x15cm parcel labels expanding multi-parcel counts", () => {
    const html = renderParcelLabelsHtml(orders, store, "fr");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("size: 100mm 150mm");
    expect(html).toContain("À ENCAISSER (COD)");
    expect((html.match(/class="lbl" dir=/g) || []).length).toBe(3); // 2 parcels + 1 parcel
    expect(html).toContain("1/2");
    expect(html).toContain("2/2");
    expect(html).toContain("FRAGILE");
    expect(html).toContain("Content-Security-Policy");
  });

  it("renders courier COD manifest with exact totals and driver signature", () => {
    const html = renderCourierManifestHtml(orders, "Yalidine", store, "fr", "2027-01-02");
    expect(html.replace(/[^0-9]/g, "")).toContain("63500");
    expect(html).toContain("Yalidine");
    expect(html).toContain("signature du livreur");
    expect(html).toContain("&amp;");
  });

  it("renders shelf barcode stickers preferring factory barcode over SKU", () => {
    const html = renderShelfBarcodeLabelsHtml(
      [
        { name: "Clavier A", sku: "KB-001", price: 4500, barcode: "3760000001234" },
        { name: "Souris B", sku: "MS-002", price: 2500, barcode: "" },
      ],
      "NEFPIXEL",
    );
    expect(html).toContain('aria-label="Barcode 3760000001234"');
    expect(html).toContain('aria-label="Barcode MS-002"');
  });
});

describe("Finance installment calculator & proforma HTML", () => {
  it("computes exact zero-interest schedule with last-payment rounding to 0.00", () => {
    const r = computeInstallment(200000, 20, 12, 0, 0);
    expect(r.downAmount).toBe(40000);
    expect(r.financedAmount).toBe(160000);
    expect(r.schedule.length).toBe(12);
    expect(r.schedule[r.schedule.length - 1].remainingBalance).toBe(0);
    const sumPayments = Math.round(r.schedule.reduce((s, row) => s + row.payment, 0) * 100) / 100;
    expect(Math.abs(sumPayments - r.financedAmount)).toBeLessThan(0.05);
  });

  it("computes positive interest schedule and clamps extreme inputs", () => {
    const r = computeInstallment(300000, 10, 24, 9, 0.5);
    expect(r.financedAmount).toBe(270000);
    expect(r.totalInterest).toBeGreaterThan(0);
    expect(r.totalInsurance).toBeGreaterThan(0);
    expect(r.schedule[r.schedule.length - 1].remainingBalance).toBe(0);
    expect(r.monthlyPayment).toBeGreaterThan(r.schedule[0].principalPart);
    const clamped = computeInstallment(100000, 95, 500, 5);
    expect(clamped.downPercent).toBe(90);
    expect(clamped.months).toBe(84);
  });

  it("escapes proforma inputs and includes schedule rows + checklist", () => {
    const calc = computeInstallment(150000, 25, 6, 8);
    const html = renderFinanceProformaHtml({
      store: { storeName: "NEFPIXEL", nifNumber: "NIF123", rcNumber: "RC123" },
      calc,
      items: [{ name: "PC Gamer <b>Pro</b>", sku: "PC-1", qty: 1, unitPrice: 150000 }],
      customer: { fullName: "<img onerror=alert(1)>", phone: "0550000000" },
      bankName: "CPA <script>bad()</script>",
      lang: "fr",
    });
    expect(html).not.toContain("<script>bad()");
    expect(html).not.toContain("<img onerror=");
    expect(html).toContain("NIF123");
    expect(html).toContain("bulletins de salaire");
    expect(html).toContain("Content-Security-Policy");
  });
});

describe("FPS estimator & recommended builds", () => {
  it("matches specific GPU model names over generic prefixes", () => {
    expect(scoreGpu("ASUS GeForce RTX 4070 Ti Super 16GB")?.score).toBe(56);
    expect(scoreGpu("Gigabyte RTX 4070 12GB")?.score).toBe(43);
    expect(scoreCpu("AMD Ryzen 7 7800X3D")?.score).toBe(88);
  });

  it("estimates plausible bounded FPS for game profiles", () => {
    const valorant = GAME_PROFILES.find((g) => g.id === "valorant")!;
    expect(estimateGameFps("RTX 4060", "Ryzen 5 7500F", valorant, "1080p")).toBe(340);
    const fpsHigh = estimateGameFps("RTX 4090", "9800X3D", valorant, "1080p");
    const fpsLow = estimateGameFps("RTX 4060", "Ryzen 5 5600", valorant, "1080p");
    expect(fpsHigh).toBeGreaterThan(fpsLow);
  });

  it("finds compatible builds from live products within budget", () => {
    const catIds: Record<string, string> = {
      cpu: "cat-cpu", mobo: "cat-mb", ram: "cat-ram", ssd: "cat-ssd", psu: "cat-psu", gpu: "cat-gpu", case: "cat-case",
    };
    const catSlug = new Map<string, string>(Object.entries(catIds).map(([cid, slug]) => [cid, slug === undefined ? "" : cid.replace("cat-", "cat-")]));
    const slugs = new Map<string, string>([
      ["cat-cpu", "processeurs"], ["cat-mb", "cartes-meres"], ["cat-ram", "memoire-ram"],
      ["cat-ssd", "stockage-ssd"], ["cat-psu", "alimentations"], ["cat-gpu", "cartes-graphiques"], ["cat-case", "boitiers"],
    ]);
    void catSlug;
    const prods = [
      makeProduct({ categoryId: "cat-cpu", name: "AMD Ryzen 5 7500F processeur AM5", specs: ["Socket AM5"], price: 22000, stock: 10 }),
      makeProduct({ categoryId: "cat-mb", name: "MSI B650M AM5 DDR5 Motherboard", specs: ["AM5", "DDR5"], price: 18000, stock: 10 }),
      makeProduct({ categoryId: "cat-ram", name: "Corsair Vengeance 32GB DDR5 RAM", specs: ["DDR5", "32GB"], price: 12000, stock: 10 }),
      makeProduct({ categoryId: "cat-ssd", name: "Kingston NV3 1TB NVMe SSD", specs: ["1TB"], price: 9000, stock: 10 }),
      makeProduct({ categoryId: "cat-psu", name: "Corsair RM750e 750W PSU", specs: ["750W"], price: 15000, stock: 10 }),
      makeProduct({ categoryId: "cat-case", name: "DeepCool Matrexx Case", specs: [], price: 8000, stock: 10 }),
      makeProduct({ categoryId: "cat-gpu", name: "ASUS Dual GeForce RTX 4060 8GB", specs: ["8GB"], price: 65000, stock: 10 }),
    ];
    const builds = findRecommendedBuilds(prods, slugs, ["valorant", "gta5"], "1080p", 60, 300000, 2);
    expect(builds.length).toBeGreaterThan(0);
    expect(builds[0].total).toBeLessThanOrEqual(300000);
    expect(builds[0].parts.map((p) => p.slotSlug)).toContain("cartes-graphiques");
  });
});

describe("Prebuilt upgrade helpers", () => {
  const U1 = "11111111-1111-4111-8111-111111111111";
  const U2 = "22222222-2222-4222-8222-222222222222";
  const opts: PrebuiltUpgradeOption[] = [
    { id: U2, productId: "p", slotLabel: "RAM", label: "32GB", componentProductId: null, priceDelta: 4000, isDefault: false, sortOrder: 2, isActive: true },
    { id: U1, productId: "p", slotLabel: "RAM", label: "64GB", componentProductId: null, priceDelta: 8000, isDefault: false, sortOrder: 1, isActive: true },
  ];

  it("groups slots by sortOrder and round-trips upgrade cart keys without colliding with variant keys", () => {
    const groups = groupUpgradeSlots(opts);
    expect(groups.length).toBe(1);
    expect(groups[0].options[0].id).toBe(U1);

    const key = prebuiltCartKey("prod-uuid", [U2, U1]);
    expect(key).toBe("prod-uuid__u_" + [U1, U2].sort().join("."));
    expect(upgradeIdsFromCartKey(key).sort()).toEqual([U1, U2].sort());
    expect(upgradeIdsFromCartKey("plain-product-id")).toEqual([]);
    expect(upgradeIdsFromCartKey("prod-uuid__11111111-1111-4111-8111-111111111111")).toEqual([]);
  });
});
