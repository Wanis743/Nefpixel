import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ExternalLink, GripVertical, Save, Search, X } from "lucide-react";
import { fetchAllCategories, fetchAllProducts, saveLandingConfig, setCategoryFeatured } from "../../../lib/adminApi";
import { usePublicSettings } from "../../../lib/usePublicSettings";
import { DEFAULT_LANDING_CONFIG, normalizeLandingConfig, type LandingConfig } from "../../../lib/landingConfig";
import { errorMessage } from "../../../lib/supabase";
import { formatMoney } from "../../../lib/format";
import type { Product } from "../../../lib/types";
import { Badge, PageHeader } from "../ui";
import { adminLang, t } from "../i18n";
import { useToast } from "../../../components/Toast";

const TAB_NAMES = [
  ["Featured", "Featured"],
  ["Bestsellers", "Bestsellers"],
  ["New arrivals", "New arrivals"],
  ["Deals", "Deals"],
  ["All products", "All products"],
] as const;

export default function Landing({ embedded = false }: { embedded?: boolean }) {
  const toast = useToast();
  const qc = useQueryClient();

  const settingsQuery = usePublicSettings();
  const productsQuery = useQuery({ queryKey: ["admin", "products"], queryFn: fetchAllProducts });
  const categoriesQuery = useQuery({ queryKey: ["admin", "categories"], queryFn: fetchAllCategories });

  const initial = useMemo(() => {
    if (!settingsQuery.data) return null;
    return normalizeLandingConfig(settingsQuery.data.landingConfig ?? DEFAULT_LANDING_CONFIG);
  }, [settingsQuery.data]);

  const [draft, setDraft] = useState<LandingConfig | null>(null);
  const [dirty, setDirty] = useState(false);
  const [searchByTab, setSearchByTab] = useState<Record<string, string>>({});

  const config: LandingConfig | null = draft ?? initial;

  function updateConfig(mutator: (prev: LandingConfig) => LandingConfig) {
    if (!config) return;
    setDraft(mutator(config));
    setDirty(true);
  }

  function updateTab(idx: number, patch: Partial<LandingConfig["tabs"]["0"]>) {
    updateConfig((prev) => ({
      ...prev,
      tabs: { ...prev.tabs, [String(idx)]: { ...prev.tabs[String(idx)], ...patch } },
    }));
  }

  const saveMutation = useMutation({
    mutationFn: (cfg: LandingConfig) => saveLandingConfig(cfg),
    onSuccess: () => {
      setDraft(null);
      setDirty(false);
      void qc.invalidateQueries({ queryKey: ["storefront"] });
      void qc.invalidateQueries({ queryKey: ["public-settings"] });
      void qc.invalidateQueries({ queryKey: ["admin", "settings"] });
      toast.push(t("Landing page settings saved and published."));
    },
    onError: (err) => toast.push(errorMessage(err), "error"),
  });

  const catFeaturedMut = useMutation({
    mutationFn: ({ id, featured }: { id: string; featured: boolean }) => setCategoryFeatured(id, featured),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["storefront"] });
      void qc.invalidateQueries({ queryKey: ["admin", "categories"] });
    },
    onError: (err) => toast.push(errorMessage(err), "error"),
  });

  const activeProducts = useMemo(() => {
    return (productsQuery.data ?? []).filter((p) => p.status === "active");
  }, [productsQuery.data]);

  const productById = useMemo(() => new Map(activeProducts.map((p) => [p.id, p])), [activeProducts]);

  function moveManual(tabIdx: number, pos: number, delta: number) {
    if (!config) return;
    const cur = [...config.tabs[String(tabIdx)].manualIds];
    const target = pos + delta;
    if (target < 0 || target >= cur.length) return;
    const tmp = cur[pos];
    cur[pos] = cur[target];
    cur[target] = tmp;
    updateTab(tabIdx, { manualIds: cur });
  }

  function addManual(tabIdx: number, product: Product) {
    if (!config) return;
    const cur = config.tabs[String(tabIdx)].manualIds;
    if (cur.includes(product.id)) return;
    updateTab(tabIdx, { manualIds: [...cur, product.id] });
  }

  function autoPicksFor(idx: number): string[] {
    const list = activeProducts;
    if (idx === 0) return list.filter((p) => p.isFeatured).slice(0, 24).map((p) => p.id);
    if (idx === 2) return [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).filter((p) => p.isNew).slice(0, 24).map((p) => p.id);
    if (idx === 3) return list.filter((p) => p.compareAtPrice !== null && p.compareAtPrice > p.price).slice(0, 24).map((p) => p.id);
    return [];
  }

  if (!config) {
    return (
      <div className="adm-card" style={{ padding: 24 }}>
        <p>{t("Loading landing page settings…")}</p>
      </div>
    );
  }

  const visibleTabs = [0, 1, 2, 3, 4].filter((i) => config.tabs[String(i)]?.show !== false);

  const body = (
    <div className="adm-stack">
      {embedded && (
        <div className="adm-card adm-form-card" style={{ borderLeft: "4px solid #ee2367" }}>
          <div className="adm-card-head">
            <div>
              <h3>{t("Landing page (homepage) products & sections")}</h3>
              <p>{t("Choose exactly which products show up on the landing page tabs, in what order, and which homepage sections are visible.")}</p>
            </div>
            <Link to="/" target="_blank" className="adm-btn ghost sm">
              {t("Open live storefront")} <ExternalLink size={14} />
            </Link>
          </div>
        </div>
      )}

      <div className="adm-card adm-form-card">
        <div className="adm-card-head">
          <div>
            <h3>{t("1. Catalog tabs (product lists on the landing page)")}</h3>
            <p>{t("Each tab below is one of the product lists visitors click on the homepage. Switch a tab to Hand-picked to choose and order its exact products yourself.")}</p>
          </div>
          <Badge tone="neutral">{visibleTabs.length} / 5 {t("tabs visible")}</Badge>
        </div>

        <div className="adm-form-row" style={{ marginBottom: 14 }}>
          <label>
            {t("Default tab opened when someone visits the homepage")}
            <select
              value={config.defaultTab}
              onChange={(e) => updateConfig((prev) => ({ ...prev, defaultTab: Number(e.target.value) }))}
            >
              {visibleTabs.map((i) => (
                <option key={i} value={i}>{config.tabs[String(i)].label.trim() || t(TAB_NAMES[i][1])}</option>
              ))}
            </select>
          </label>
          <label>
            {t("Products per page before 'Load more'")}
            <select value={config.pageSize} onChange={(e) => updateConfig((prev) => ({ ...prev, pageSize: Number(e.target.value) }))}>
              {[12, 24, 36, 48, 60].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>

        <div className="adm-stack" style={{ gap: 14 }}>
          {[0, 1, 2, 3, 4].map((idx) => {
            const tab = config.tabs[String(idx)];
            const q = (searchByTab[String(idx)] || "").trim().toLowerCase();
            const matches = q
              ? activeProducts.filter((p) => `${p.name} ${p.sku}`.toLowerCase().includes(q)).slice(0, 8)
              : [];

            return (
              <div key={idx} className="adm-panel" style={{ padding: 14, border: idx === config.defaultTab ? "1px solid #ee2367" : undefined }}>
                <div className="row wrap spread" style={{ gap: 10 }}>
                  <div className="row wrap" style={{ gap: 10, alignItems: "center" }}>
                    <b style={{ fontSize: 15 }}>{t(TAB_NAMES[idx][0])}</b>
                    {idx === config.defaultTab && <Badge tone="pink">{t("Default on open")}</Badge>}
                    <label className="row" style={{ gap: 6, fontSize: 13, fontWeight: 500 }}>
                      <input type="checkbox" checked={tab.show} onChange={(e) => updateTab(idx, { show: e.target.checked })} />
                      {t("Show tab")}
                    </label>
                  </div>
                  <div className="row" style={{ gap: 8 }}>
                    <input
                      placeholder={t("Custom tab title (optional)")}
                      value={tab.label}
                      maxLength={60}
                      onChange={(e) => updateTab(idx, { label: e.target.value })}
                      style={{ width: 210 }}
                    />
                  </div>
                </div>

                {idx < 4 && (
                  <div className="row wrap" style={{ gap: 8, marginTop: 10 }}>
                    <button
                      type="button"
                      className={"adm-btn sm " + (tab.mode === "auto" ? "primary" : "ghost")}
                      onClick={() => updateTab(idx, { mode: "auto" })}
                    >
                      {t("Automatic")}
                    </button>
                    <button
                      type="button"
                      className={"adm-btn sm " + (tab.mode === "manual" ? "primary" : "ghost")}
                      onClick={() => updateTab(idx, { mode: "manual" })}
                    >
                      {t("Hand-picked products")}
                    </button>
                    <small className="adm-muted">
                      {tab.mode === "auto"
                        ? idx === 0
                          ? t("Shows products with the 'Featured' flag enabled in Catalog.")
                          : idx === 1
                            ? t("Automatically ranks products by real sales.")
                            : idx === 2
                              ? t("Shows products with the 'New' flag enabled in Catalog.")
                              : t("Shows products whose Compare-at price is higher than their price.")
                        : t("{n} hand-picked products selected (in display order).", { n: tab.manualIds.length })}
                    </small>
                  </div>
                )}

                {idx < 4 && tab.mode === "manual" && (
                  <div style={{ marginTop: 12 }}>
                    {idx !== 1 && (
                      <div className="row wrap" style={{ marginBottom: 8, gap: 8 }}>
                        <button
                          type="button"
                          className="adm-btn ghost sm"
                          onClick={() => {
                            const merged = Array.from(new Set([...tab.manualIds, ...autoPicksFor(idx)]));
                            updateTab(idx, { manualIds: merged });
                          }}
                        >
                          {t("Import current automatic picks")}
                        </button>
                        {tab.manualIds.length > 0 && (
                          <button type="button" className="adm-btn ghost sm" onClick={() => updateTab(idx, { manualIds: [] })}>
                            {t("Clear list")}
                          </button>
                        )}
                      </div>
                    )}

                    <div className="adm-search row" style={{ position: "relative", marginBottom: 10 }}>
                      <input
                        value={searchByTab[String(idx)] || ""}
                        onChange={(e) => setSearchByTab((prev) => ({ ...prev, [String(idx)]: e.target.value }))}
                        placeholder={t("Search a product by name or SKU to add it…")}
                        style={{ width: "100%", paddingInlineStart: 30 }}
                      />
                      <Search size={15} style={{ position: "absolute", insetInlineStart: 8, top: 11, opacity: 0.5 }} />
                    </div>
                    {matches.length > 0 && (
                      <div className="adm-card" style={{ marginBottom: 10, border: "1px solid var(--adm-line)" }}>
                        {matches.map((p) => {
                          const already = tab.manualIds.includes(p.id);
                          return (
                            <div key={p.id} className="row spread" style={{ padding: "8px 12px", borderBottom: "1px solid #f0f0f3" }}>
                              <span>{p.name} <small className="adm-muted">({p.sku}) · {formatMoney(p.price, adminLang())}</small></span>
                              <button type="button" className="adm-btn ghost sm" disabled={already} onClick={() => addManual(idx, p)}>
                                {already ? t("Added") : t("Add")}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {tab.manualIds.length === 0 ? (
                      <p className="adm-hint">{t("List is empty — if you save now, storefront falls back to Automatic for this tab.")}</p>
                    ) : (
                      <div style={{ display: "grid", gap: 6 }}>
                        {tab.manualIds.map((id, pos) => {
                          const p = productById.get(id);
                          return (
                            <div key={id} className="row spread" style={{ gap: 8, padding: "6px 10px", background: "#fafafb", borderRadius: 8 }}>
                              <span className="row" style={{ gap: 8 }}>
                                <GripVertical size={14} className="adm-muted" />
                                <b style={{ minWidth: 22 }}>{pos + 1}.</b>
                                <span>{p ? p.name : `(${t("Product unavailable")}) ${id.slice(0, 8)}`}</span>
                                {p && <small className="adm-muted">{p.sku}</small>}
                              </span>
                              <div className="row" style={{ gap: 4 }}>
                                <button type="button" className="adm-btn ghost sm" disabled={pos === 0} onClick={() => moveManual(idx, pos, -1)} aria-label={t("Move up")}>
                                  <ArrowUp size={13} />
                                </button>
                                <button type="button" className="adm-btn ghost sm" disabled={pos === tab.manualIds.length - 1} onClick={() => moveManual(idx, pos, 1)} aria-label={t("Move down")}>
                                  <ArrowDown size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="adm-btn ghost sm"
                                  onClick={() => updateTab(idx, { manualIds: tab.manualIds.filter((x) => x !== id) })}
                                  aria-label={t("Remove")}
                                >
                                  <X size={13} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="adm-card adm-form-card">
        <div className="adm-card-head">
          <div>
            <h3>{t("2. Homepage sections visibility")}</h3>
            <p>{t("Show or hide the blocks on the landing page outside the product list.")}</p>
          </div>
        </div>
        <div className="adm-form" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 12 }}>
          {([
            ["showHero", "Hero slider banner"],
            ["showCategories", "Category explorer tiles"],
            ["showBrands", "Brands strip"],
            ["showRecent", "Recently viewed products"],
            ["showGuides", "Buying guides block"],
            ["showBuilderBanner", "PC Builder promo banner"],
          ] as const).map(([key, label]) => (
            <label key={key} className="row" style={{ gap: 8, padding: "8px 10px", background: "#fafafb", borderRadius: 8 }}>
              <input
                type="checkbox"
                checked={config[key]}
                onChange={(e) => updateConfig((prev) => ({ ...prev, [key]: e.target.checked }))}
              />
              {t(label)}
            </label>
          ))}
        </div>
      </div>

      <div className="adm-card adm-form-card">
        <div className="adm-card-head">
          <div>
            <h3>{t("3. Categories shown in homepage tiles")}</h3>
            <p>{t("Tick the categories that appear in 'Explore by category' on the landing page.")}</p>
          </div>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          {(categoriesQuery.data ?? []).map((c) => (
            <label key={c.id} className={"chip " + (c.isFeatured ? "active" : "")} style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}>
              <input
                type="checkbox"
                checked={c.isFeatured}
                disabled={catFeaturedMut.isPending}
                onChange={(e) => catFeaturedMut.mutate({ id: c.id, featured: e.target.checked })}
              />
              {c.name.en || c.name.fr || c.name.ar}
            </label>
          ))}
        </div>
      </div>

      <div className="adm-card" style={{ padding: 16, position: "sticky", bottom: 12, zIndex: 5, display: "flex", justifyContent: "space-between", alignItems: "center", boxShadow: "0 8px 28px rgba(0,0,0,0.12)" }}>
        <span className="adm-muted">
          {dirty ? t("You have unsaved changes on landing page control.") : t("All landing page settings are saved.")}
        </span>
        <div className="row" style={{ gap: 8 }}>
          {dirty && (
            <button type="button" className="adm-btn ghost" disabled={saveMutation.isPending} onClick={() => { setDraft(null); setDirty(false); }}>
              {t("Discard changes")}
            </button>
          )}
          <button type="button" className="adm-btn primary" disabled={!dirty || saveMutation.isPending} onClick={() => saveMutation.mutate(config)}>
            <Save size={15} /> {saveMutation.isPending ? t("Saving…") : t("Save & publish landing page")}
          </button>
        </div>
      </div>
    </div>
  );

  if (embedded) return body;

  return (
    <>
      <PageHeader
        title={t("Landing page control")}
        subtitle={t("Control which products show up on the homepage, their order, and which sections are displayed.")}
        actions={
          <Link to="/" target="_blank" className="adm-btn ghost sm">
            {t("Open live storefront")} <ExternalLink size={14} />
          </Link>
        }
      />
      {body}
    </>
  );
}
