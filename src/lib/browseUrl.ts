import type { BrowseState } from "../features/storefront/StorefrontContext";
import type { Brand, Category } from "./types";

const SORT_MAX = 6;
const GROUP_MAX = 4;

function intInRange(value: string | null, min: number, max: number): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function nonNegDecimal(value: string | null): string {
  if (value === null || value.trim() === "") return "";
  return /^\d+(\.\d+)?$/.test(value.trim()) ? value.trim() : "";
}

/** Maps in-memory catalog filters to clean URL query parameters (omitting defaults). */
export function browseToSearchParams(browse: BrowseState, categories: Category[], defaultGroup = 0): URLSearchParams {
  const params = new URLSearchParams();
  if (browse.group !== defaultGroup && browse.group >= 0 && browse.group <= GROUP_MAX) params.set("g", String(browse.group));

  const slugs = browse.cats
    .map((id) => categories.find((c) => c.id === id)?.slug)
    .filter((s): s is string => Boolean(s));
  if (slugs.length) params.set("cat", slugs.join(","));

  const brand = browse.brand.trim();
  if (brand) params.set("brand", brand);

  const search = browse.search.trim();
  if (search) params.set("q", search.slice(0, 100));

  if (browse.sort !== 0 && browse.sort >= 0 && browse.sort <= SORT_MAX) params.set("sort", String(browse.sort));
  const min = nonNegDecimal(browse.priceMin);
  const max = nonNegDecimal(browse.priceMax);
  if (min) params.set("min", min);
  if (max) params.set("max", max);
  if (browse.useCase >= 0 && browse.useCase <= 2) params.set("use", String(browse.useCase));
  if (browse.available) params.set("stock", "1");
  if (browse.rating > 0 && browse.rating <= 5) params.set("rating", String(browse.rating));
  return params;
}

/** Reconstructs BrowseState from URL query params, validating slugs, brand names and numeric bounds. */
export function searchParamsToBrowse(
  params: URLSearchParams,
  categories: Category[],
  brands: Brand[],
  base: BrowseState,
  defaultGroup = 0,
): BrowseState {
  const group = intInRange(params.get("g"), 0, GROUP_MAX);
  const sort = intInRange(params.get("sort"), 0, SORT_MAX);
  const useCase = intInRange(params.get("use"), 0, 2);
  const ratingNum = params.get("rating") !== null && /^\d+(\.\d+)?$/.test(params.get("rating")!) ? Number(params.get("rating")) : 0;
  const rating = Number.isFinite(ratingNum) && ratingNum >= 1 && ratingNum <= 5 ? ratingNum : 0;

  const catTokens = (params.get("cat") || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const catIds = Array.from(
    new Set(
      catTokens
        .map((token) => categories.find((c) => c.slug === token || c.id === token)?.id)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const rawBrand = (params.get("brand") || "").trim();
  const brand = rawBrand && brands.some((b) => b.name === rawBrand) ? rawBrand : "";

  const q = (params.get("q") || "").slice(0, 100);

  return {
    ...base,
    group: group !== null ? group : defaultGroup,
    cats: catIds,
    brand,
    search: q,
    sort: sort !== null ? sort : 0,
    priceMin: nonNegDecimal(params.get("min")),
    priceMax: nonNegDecimal(params.get("max")),
    useCase: useCase !== null ? useCase : -1,
    available: params.get("stock") === "1",
    rating,
  };
}

/** True when every filter field (excluding drawer-open UI state) is identical. */
export function sameFilters(a: BrowseState, b: BrowseState): boolean {
  return (
    a.group === b.group &&
    a.brand === b.brand &&
    a.search === b.search &&
    a.useCase === b.useCase &&
    a.sort === b.sort &&
    a.available === b.available &&
    a.priceMin === b.priceMin &&
    a.priceMax === b.priceMax &&
    a.rating === b.rating &&
    a.cats.length === b.cats.length &&
    a.cats.every((c, i) => c === b.cats[i])
  );
}
