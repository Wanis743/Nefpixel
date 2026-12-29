import type { Product } from "./types";
import { getProductAttributes } from "./productSpecs";

export type SpecFacetKey = "socket" | "ram" | "vram" | "w" | "cap" | "hz";
export type SpecFilters = Partial<Record<SpecFacetKey, string[]>>;

export const SPEC_FACET_KEYS: SpecFacetKey[] = ["socket", "ram", "vram", "w", "cap", "hz"];

export const SPEC_FACET_LABELS: Record<SpecFacetKey, [string, string, string]> = {
  socket: ["Socket CPU", "CPU socket", "سوكت المعالج"],
  ram: ["Mémoire (DDR)", "Memory type", "نوع الذاكرة"],
  vram: ["VRAM (carte graphique)", "Graphics VRAM", "ذاكرة كرت الشاشة"],
  w: ["Puissance alimentation (W)", "PSU rated power", "قدرة مزود الطاقة (واط)"],
  cap: ["Capacité (Go / To)", "Capacity (GB)", "السعة (GB)"],
  hz: ["Fréquence d'écran (Hz)", "Refresh rate", "معدل تحديث الشاشة"],
};

/** Returns the comparable string value for a facet key on a product (null when not applicable). */
export function specValueFor(product: Product, key: SpecFacetKey): string | null {
  const a = getProductAttributes(product);
  switch (key) {
    case "socket":
      return a.socket || null;
    case "ram":
      return a.ramType || null;
    case "vram":
      return a.vramGb ? String(a.vramGb) : null;
    case "w": {
      // Rated PSU power (avoid matching CPU/GPU TDP by only using powerW field).
      return a.powerW ? String(a.powerW) : null;
    }
    case "cap": {
      if (a.ramType && a.ramCapacityGb && !a.vramGb) return String(a.ramCapacityGb);
      // Storage products: parse explicit TB / GB capacity from name + specs (e.g. 500GB, 1TB, 2 To).
      const text = `${product.name} ${(product.specs || []).join(" ")}`;
      const tb = text.match(/\b(\d+(?:[.,]\d+)?)\s*(TB|To)\b/i);
      if (tb) {
        const num = Number(tb[1].replace(",", "."));
        if (num > 0 && num <= 32) return String(Math.round(num * 1000));
      }
      const gb = text.match(/\b(128|240|256|480|500|512|960|1000)\s*(GB|Go)\b/i);
      if (gb && !a.vramGb) return gb[1];
      return null;
    }
    case "hz": {
      const text = `${product.name} ${(product.specs || []).join(" ")}`;
      const hz = text.match(/\b(60|75|100|120|144|165|170|180|200|240|280|360|540)\s*Hz\b/i);
      return hz ? hz[1] : null;
    }
    default:
      return null;
  }
}

export function formatSpecValueLabel(key: SpecFacetKey, value: string, langKey = "en"): string {
  if (key === "vram" || key === "cap") {
    const gb = Number(value);
    if (key === "cap" && gb >= 1000 && gb % 1000 === 0) return `${gb / 1000} TB`;
    return `${value} GB`;
  }
  if (key === "w") return `${value} W`;
  if (key === "hz") return `${value} Hz`;
  void langKey;
  return value;
}

export interface SpecFacetGroupView {
  key: SpecFacetKey;
  label: string;
  options: { value: string; label: string; count: number }[];
}

/**
 * Computes facet groups from the current catalog scope (e.g. filtered by category/brand/search but
 * excluding the spec filters themselves so sibling options remain visible with counts).
 */
export function computeSpecFacets(
  scopedProducts: Product[],
  t: (fr: string, en: string, ar: string) => string,
  langKey = "en",
): SpecFacetGroupView[] {
  const groups: SpecFacetGroupView[] = [];
  for (const key of SPEC_FACET_KEYS) {
    const counts = new Map<string, number>();
    for (const p of scopedProducts) {
      const v = specValueFor(p, key);
      if (v) counts.set(v, (counts.get(v) || 0) + 1);
    }
    if (counts.size < 2) continue;
    const values = Array.from(counts.entries());
    values.sort((a, b) => {
      const na = Number(a[0]);
      const nb = Number(b[0]);
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
      return a[0].localeCompare(b[0]);
    });
    groups.push({
      key,
      label: t(...SPEC_FACET_LABELS[key]),
      options: values.map(([value, count]) => ({
        value,
        label: formatSpecValueLabel(key, value, langKey),
        count,
      })),
    });
  }
  return groups;
}

/** Standard faceted logic: OR within a facet key, AND across different facet keys. */
export function matchesSpecFilters(product: Product, filters: SpecFilters | undefined): boolean {
  if (!filters) return true;
  for (const key of SPEC_FACET_KEYS) {
    const selected = filters[key];
    if (!selected || selected.length === 0) continue;
    const value = specValueFor(product, key);
    if (!value || !selected.includes(value)) return false;
  }
  return true;
}
