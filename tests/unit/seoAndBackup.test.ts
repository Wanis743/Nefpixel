import { describe, it, expect } from "vitest";
import { buildProductJsonLd } from "../../src/lib/productSeo";
import { tableRowsDigest, canonicalJson } from "../../scripts/lib/backupFormat.mjs";
import { makeProduct } from "./fixtures";

describe("Product structured data (Google Shopping / SEO)", () => {
  it("includes GTIN-13, MPN and PreOrder availability when applicable", () => {
    const p = makeProduct({
      gtin: "4711234567890", mpn: "GV-N4060WF2OC-8GD", stock: 0, preorderEnabled: true,
    });
    const ld = buildProductJsonLd({ product: p, url: "https://nefpixel.vercel.app/product/test", origin: "https://nefpixel.vercel.app", brandName: "ASUS" });
    expect(ld.gtin13).toBe("4711234567890");
    expect(ld.mpn).toBe("GV-N4060WF2OC-8GD");
    expect((ld.offers as Record<string, unknown>).availability).toBe("https://schema.org/PreOrder");
  });

  it("emits gtin12 for UPC-A and omits invalid GTIN lengths", () => {
    const upc = makeProduct({ gtin: "012345678905" });
    expect(buildProductJsonLd({ product: upc, url: "https://x.test/p", origin: "https://x.test" }).gtin12).toBe("012345678905");
    const bad = makeProduct({ gtin: "12345" });
    expect(buildProductJsonLd({ product: bad, url: "https://x.test/p", origin: "https://x.test" }).gtin13).toBeUndefined();
  });
});

describe("backup digest determinism", () => {
  it("computes order-independent table digests and detects any value change", () => {
    const a = [{ id: 1, name: "b", tags: ["x", "y"] }, { id: 2, name: "a" }];
    const b = [{ id: 2, name: "a" }, { name: "b", tags: ["x", "y"], id: 1 }];
    expect(tableRowsDigest(a)).toBe(tableRowsDigest(b));
    expect(tableRowsDigest([{ ...a[0], name: "c" }, a[1]])).not.toBe(tableRowsDigest(a));
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });
});
