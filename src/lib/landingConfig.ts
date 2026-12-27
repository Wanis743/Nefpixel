export interface LandingTabConfig {
  show: boolean;
  mode: "auto" | "manual";
  manualIds: string[];
  /** Optional custom label (overrides default localized tab label in every language when set). */
  label: string;
}

export interface LandingConfig {
  showHero: boolean;
  showCategories: boolean;
  showBrands: boolean;
  showRecent: boolean;
  showGuides: boolean;
  showBuilderBanner: boolean;
  /** Tab index 0..4 shown first when a visitor opens the homepage without filters. */
  defaultTab: number;
  /** Number of products shown initially and per "Load more" click (8–60). */
  pageSize: number;
  /** Keys "0".."4" -> tab config (0 Featured, 1 Bestsellers, 2 New, 3 Deals, 4 All products). */
  tabs: Record<string, LandingTabConfig>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_LANDING_CONFIG: LandingConfig = {
  showHero: true,
  showCategories: true,
  showBrands: true,
  showRecent: true,
  showGuides: true,
  showBuilderBanner: true,
  defaultTab: 0,
  pageSize: 24,
  tabs: {
    "0": { show: true, mode: "auto", manualIds: [], label: "" },
    "1": { show: true, mode: "auto", manualIds: [], label: "" },
    "2": { show: true, mode: "auto", manualIds: [], label: "" },
    "3": { show: true, mode: "auto", manualIds: [], label: "" },
    "4": { show: true, mode: "auto", manualIds: [], label: "" },
  },
};

function boolOr(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function strOr(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v.slice(0, 80) : fallback;
}

export function normalizeLandingConfig(raw: unknown): LandingConfig {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const rawTabs = obj.tabs && typeof obj.tabs === "object" && !Array.isArray(obj.tabs)
    ? (obj.tabs as Record<string, unknown>)
    : {};

  const tabs: Record<string, LandingTabConfig> = {};
  for (let i = 0; i <= 4; i++) {
    const key = String(i);
    const def = DEFAULT_LANDING_CONFIG.tabs[key];
    const t = rawTabs[key] && typeof rawTabs[key] === "object" ? (rawTabs[key] as Record<string, unknown>) : {};
    const idsRaw = Array.isArray(t.manualIds) ? t.manualIds : [];
    const seen = new Set<string>();
    const manualIds: string[] = [];
    for (const id of idsRaw) {
      const s = String(id || "").trim();
      if (UUID_RE.test(s) && !seen.has(s)) {
        seen.add(s);
        manualIds.push(s);
      }
      if (manualIds.length >= 200) break;
    }
    tabs[key] = {
      show: boolOr(t.show, def.show),
      mode: i < 4 && t.mode === "manual" ? "manual" : "auto",
      manualIds: i < 4 ? manualIds : [],
      label: strOr(t.label, def.label),
    };
  }

  const pageSizeRaw = Number(obj.pageSize);
  const pageSize = Number.isFinite(pageSizeRaw) ? Math.min(60, Math.max(8, Math.round(pageSizeRaw))) : DEFAULT_LANDING_CONFIG.pageSize;
  const dtRaw = Number(obj.defaultTab);
  let defaultTab = Number.isInteger(dtRaw) && dtRaw >= 0 && dtRaw <= 4 ? dtRaw : DEFAULT_LANDING_CONFIG.defaultTab;
  if (!tabs[String(defaultTab)]?.show) {
    defaultTab = tabs["0"]?.show ? 0 : 4;
  }

  return {
    showHero: boolOr(obj.showHero, DEFAULT_LANDING_CONFIG.showHero),
    showCategories: boolOr(obj.showCategories, DEFAULT_LANDING_CONFIG.showCategories),
    showBrands: boolOr(obj.showBrands, DEFAULT_LANDING_CONFIG.showBrands),
    showRecent: boolOr(obj.showRecent, DEFAULT_LANDING_CONFIG.showRecent),
    showGuides: boolOr(obj.showGuides, DEFAULT_LANDING_CONFIG.showGuides),
    showBuilderBanner: boolOr(obj.showBuilderBanner, DEFAULT_LANDING_CONFIG.showBuilderBanner),
    defaultTab,
    pageSize,
    tabs,
  };
}
