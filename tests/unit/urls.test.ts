import { describe, it, expect } from "vitest";
import { localizePath, stripLangPrefix, dirForLang } from "../../src/lib/localeUrl";
import { browseToSearchParams, searchParamsToBrowse, sameFilters } from "../../src/lib/browseUrl";
import { cartLinkForItems, parseSharedBuild } from "../../src/lib/buildShare";
import type { Brand, Category } from "../../src/lib/types";

describe("locale URL helpers", () => {
  it("strips language prefixes and reports basePath + lang", () => {
    expect(stripLangPrefix("/fr/product/rtx")).toEqual({ lang: "fr", basePath: "/product/rtx" });
    expect(stripLangPrefix("/ar")).toEqual({ lang: "ar", basePath: "/" });
    expect(stripLangPrefix("/product/rtx")).toEqual({ lang: null, basePath: "/product/rtx" });
    expect(stripLangPrefix("/french")).toEqual({ lang: null, basePath: "/french" });
  });

  it("localizes paths canonically (English unprefixed, French /fr, Arabic /ar) and preserves query/hash", () => {
    expect(localizePath("/product/rtx?variant=abc#top", "fr")).toBe("/fr/product/rtx?variant=abc#top");
    expect(localizePath("/fr/product/rtx", "en")).toBe("/product/rtx");
    expect(localizePath("/", "ar")).toBe("/ar");
    expect(localizePath("/fr", "fr")).toBe("/fr");
    expect(localizePath("/", "en")).toBe("/");
    expect(localizePath("/", 0)).toBe("/fr");
    expect(localizePath("/", 2)).toBe("/ar");
  });

  it("never localizes admin routes or files with extensions", () => {
    expect(localizePath("/admin/orders", "ar")).toBe("/admin/orders");
    expect(localizePath("/sitemap.xml", "fr")).toBe("/sitemap.xml");
    expect(localizePath("/robots.txt", "ar")).toBe("/robots.txt");
    expect(dirForLang("ar")).toBe("rtl");
    expect(dirForLang("fr")).toBe("ltr");
  });
});

describe("browse URL filter sync with spec filters", () => {
  const cats = [{ id: "c1", slug: "processeurs" } as Category];
  const brands = [{ id: "b1", name: "AMD", slug: "amd" } as Brand];

  it("round-trips category, brand, sort and spec facet filters through URL params", () => {
    const state = {
      group: 4, cats: ["c1"], brand: "AMD", search: "ryzen", sort: 1,
      useCase: -1, priceMin: "1000", priceMax: "80000", available: true, rating: 4,
      specFilters: { socket: ["AM5"], w: ["750", "850"] },
      open: false, drawer: "",
    } as unknown as Parameters<typeof browseToSearchParams>[0];
    const params = browseToSearchParams(state, cats);
    expect(params.get("cat")).toBe("processeurs");
    expect(params.get("socket")).toBe("AM5");
    expect(params.get("w")).toBe("750,850");
    const back = searchParamsToBrowse(params, cats, brands, 0);
    expect(back.cats).toEqual(["c1"]);
    expect(back.brand).toBe("AMD");
    expect(back.available).toBe(true);
    expect(back.specFilters).toEqual({ socket: ["AM5"], w: ["750", "850"] });
    expect(sameFilters(state, back as typeof state)).toBe(true);
    expect(sameFilters(state, { ...back, specFilters: { socket: ["AM4"] } } as typeof state)).toBe(false);
  });

  it("rejects injection / malformed spec filter characters", () => {
    const params = new URLSearchParams("socket=AM5,<script>,javascript:alert(1)&w=abc;drop");
    const b = searchParamsToBrowse(params, cats, brands, 0);
    expect(b.specFilters?.socket || []).toEqual(["AM5"]);
    expect(b.specFilters?.w || []).toEqual([]);
  });
});

describe("shared carts & builds with variants", () => {
  const P1 = "11111111-1111-4111-8111-111111111111";
  const P2 = "22222222-2222-4222-8222-222222222222";
  const V1 = "33333333-3333-4333-8333-333333333333";

  it("packs and parses variant and non-variant lines with backward compatibility", () => {
    const url = cartLinkForItems([
      { id: P1, quantity: 2 },
      { id: P2, quantity: 3, variantId: V1 },
    ], "https://nefpixel.vercel.app");
    expect(url.startsWith("https://nefpixel.vercel.app/build?cart=")).toBe(true);
    const parsed = parseSharedBuild(new URL(url).searchParams);
    expect(parsed.mode).toBe("cart");
    expect(parsed.items).toEqual([
      { id: P1, quantity: 2 },
      { id: P2, quantity: 3, variantId: V1 },
    ]);

    const legacy = parseSharedBuild(new URLSearchParams(`cart=${P1}.4`));
    expect(legacy.items).toEqual([{ id: P1, quantity: 4 }]);

    const build = parseSharedBuild(new URLSearchParams(`items=${P1},bad-id,${P1},${P2}`));
    expect(build.mode).toBe("build");
    expect(build.items.map((x) => x.id).sort()).toEqual([P1, P2].sort());
  });

  it("clamps excessive quantities and ignores malformed variant UUIDs", () => {
    const p = parseSharedBuild(new URLSearchParams(`cart=${P1}.999,${P2}.not-a-uuid.3`));
    expect(p.items).toEqual([{ id: P1, quantity: 50 }]);
  });
});
