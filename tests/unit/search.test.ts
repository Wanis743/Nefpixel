import { describe, it, expect } from "vitest";
import { foldSearch, editDistance, rankProductsBySearch } from "../../src/lib/search";
import { makeProduct } from "./fixtures";

describe("foldSearch accent / diacritic folding", () => {
  it("folds French accents, ligatures and Arabic tashkeel", () => {
    expect(foldSearch("Carte mère")).toBe("carte mere");
    expect(foldSearch("Œuf & CÆSAR")).toBe("oeuf caesar");
    expect(foldSearch("Écran à Éléments")).toBe("ecran a elements");
    expect(foldSearch("لَوْحَةُ أُمّ")).toBe("لوحه ام");
  });

  it("computes bounded Levenshtein edit distance", () => {
    expect(editDistance("processeur", "proceseur")).toBe(1);
    expect(editDistance("abc", "abc")).toBe(0);
    expect(editDistance("abcdef", "xyz", 2)).toBeGreaterThan(2);
  });
});

describe("rankProductsBySearch", () => {
  const asus = makeProduct({ name: "ASUS Dual GeForce RTX 4060 8GB", sku: "GPU-4060", specs: ["8GB GDDR6"] });
  const mobo = makeProduct({ name: "MSI B650M Mortar carte mère AM5", sku: "MB-B650", specs: ["DDR5"] });
  const wifi = makeProduct({ name: "TP-Link Carte WiFi PCIe AX3000", sku: "NET-AX", specs: [] });
  const ryzen = makeProduct({ name: "AMD Ryzen 5 7500F processeur AM5", sku: "CPU-7500F", specs: [] });
  const all = [asus, mobo, wifi, ryzen];
  const opts = { brandName: (id: string) => (id === "brand-amd" ? "AMD" : ""), categoryName: () => "" };

  it("returns products unchanged for empty or punctuation-only queries", () => {
    expect(rankProductsBySearch(all, "", opts)).toEqual(all);
    expect(rankProductsBySearch(all, "  !!!  ", opts)).toEqual(all);
  });

  it("matches accented French query against folded catalog names", () => {
    expect(rankProductsBySearch(all, "carte mère", opts).map((p) => p.id)).toEqual([mobo.id]);
  });

  it("handles French/Algerian shorthand and synonyms (CGV -> GPU, proc -> processeur)", () => {
    const rCgv = rankProductsBySearch(all, "cgv 4060", opts);
    expect(rCgv.some((p) => p.id === asus.id)).toBe(true);
    expect(rankProductsBySearch(all, "proc ryzen", opts).map((p) => p.id)).toContain(ryzen.id);
  });

  it("tolerates single typos in multi-char tokens", () => {
    const r = rankProductsBySearch(all, "proceseur ryzen", opts);
    expect(r.map((p) => p.id)).toContain(ryzen.id);
    const r2 = rankProductsBySearch(all, "cart mre b650", opts);
    expect(r2.map((p) => p.id)).toContain(mobo.id);
  });

  it("requires all tokens to match (rejects partial noise) and ranks exact word matches first", () => {
    const noise = rankProductsBySearch(all, "carte wifi", opts);
    expect(noise.map((p) => p.id)).toEqual([wifi.id]);
    const exact = makeProduct({ name: "RTX 4060", sku: "EXACT" });
    const ranked = rankProductsBySearch([asus, exact], "RTX 4060", opts);
    expect(ranked[0].id).toBe(exact.id);
  });
});
