import { Fragment, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import {
  fetchAdminSettings,
  getIntegrationStatus,
  getSystemHealth,
  listClientErrors,
  resolveClientError,
  saveMarketingConfig,
} from "../../../lib/adminApi";
import { configureMarketing, trackMetaEvent } from "../../../lib/metaPixel";
import { formatDateTime, formatNumber } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import { useToast } from "../../../components/Toast";
import { Badge, KpiCard, LoadingBlock } from "../ui";
import { adminLang, t } from "../i18n";
import type { MarketingConfig } from "../../../lib/types";

export function MarketingSettingsPanel() {
  const toast = useToast();
  const qc = useQueryClient();
  const settingsQuery = useQuery({ queryKey: ["admin", "settings"], queryFn: fetchAdminSettings });
  const integrationQuery = useQuery({
    queryKey: ["admin", "integration-status"],
    queryFn: getIntegrationStatus,
    retry: false,
  });

  const settings = settingsQuery.data;
  const [loaded, setLoaded] = useState(false);
  const [form, setForm] = useState<MarketingConfig>({
    metaPixelId: "",
    metaCapiEnabled: false,
    ga4Id: "",
    googleAdsId: "",
    googleAdsPurchaseLabel: "",
    tiktokPixelId: "",
    snapchatPixelId: "",
  });
  const [capiToken, setCapiToken] = useState("");
  const [clearToken, setClearToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (settings && !loaded) {
    const mc = settings.marketingConfig;
    setForm({
      ...mc,
      metaPixelId: mc.metaPixelId || String(import.meta.env?.VITE_META_PIXEL_ID || ""),
    });
    setLoaded(true);
  }

  const hasToken = Boolean(integrationQuery.data?.has_capi_token) && !clearToken;
  const lastCapi = integrationQuery.data?.capi_last_status;

  function patch(p: Partial<MarketingConfig>) {
    setForm((prev) => ({ ...prev, ...p }));
  }

  async function save() {
    setError("");
    setBusy(true);
    try {
      const payload = {
        meta_pixel_id: form.metaPixelId.trim(),
        meta_capi_enabled: form.metaCapiEnabled,
        ga4_id: form.ga4Id.trim(),
        google_ads_id: form.googleAdsId.trim(),
        google_ads_purchase_label: form.googleAdsPurchaseLabel.trim(),
        tiktok_pixel_id: form.tiktokPixelId.trim(),
        snapchat_pixel_id: form.snapchatPixelId.trim(),
      };
      await saveMarketingConfig(payload, { capiToken: capiToken.trim() || undefined, clearCapiToken: clearToken });
      const effective: MarketingConfig = {
        metaPixelId: /^\d{5,25}$/.test(payload.meta_pixel_id) ? payload.meta_pixel_id : "",
        metaCapiEnabled: payload.meta_capi_enabled,
        ga4Id: /^G-[A-Z0-9]{4,20}$/i.test(payload.ga4_id) ? payload.ga4_id.toUpperCase() : "",
        googleAdsId: /^AW-\d{6,20}$/i.test(payload.google_ads_id) ? payload.google_ads_id.toUpperCase() : "",
        googleAdsPurchaseLabel: payload.google_ads_purchase_label,
        tiktokPixelId: /^[A-Z0-9]{10,30}$/i.test(payload.tiktok_pixel_id) ? payload.tiktok_pixel_id.toUpperCase() : "",
        snapchatPixelId: payload.snapchat_pixel_id,
      };
      configureMarketing(effective);
      setCapiToken("");
      setClearToken(false);
      void qc.invalidateQueries({ queryKey: ["admin", "settings"] });
      void qc.invalidateQueries({ queryKey: ["admin", "integration-status"] });
      void qc.invalidateQueries({ queryKey: ["public-settings"] });
      toast.push(t("Marketing & tracking settings saved."));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <section className="adm-card adm-form-card">
        <div className="adm-card-head">
          <div>
            <h3>{t("Meta Pixel & Conversions API (CAPI)")}</h3>
            <p>
              {t("Browser events fire the Meta Pixel and, when enabled, mirror to the capi-events Edge Function with the same event_id so Meta deduplicates them. A server-side Purchase webhook also fires from PostgreSQL on storefront orders.")}
            </p>
          </div>
        </div>
        {integrationQuery.isError && (
          <p className="adm-hint" role="status" style={{ padding: "8px 0" }}>
            {t("Server-side CAPI token status requires the platform DB migrations (showing public settings).")} {errorMessage(integrationQuery.error)}
          </p>
        )}
        <div className="adm-form" style={{ display: "grid", gap: 12 }}>
          <div className="adm-form-row" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
            <label>
              {t("Meta Pixel ID")}<input value={form.metaPixelId} onChange={(e) => patch({ metaPixelId: e.target.value.replace(/\D/g, "") })} dir="ltr" placeholder="123456789012345" maxLength={25} />
            </label>
            <label>
              {t("Meta CAPI Access Token (secret)")}
              <input
                type="password"
                value={capiToken}
                onChange={(e) => { setCapiToken(e.target.value); setClearToken(false); }}
                dir="ltr"
                placeholder={hasToken ? t("Saved (leave blank to keep)") : t("Paste token from Events Manager")}
                autoComplete="new-password"
              />
            </label>
          </div>
          <label className="adm-check-row">
            <input type="checkbox" checked={form.metaCapiEnabled} onChange={(e) => patch({ metaCapiEnabled: e.target.checked })} />
            {t("Enable server-side Meta Conversions API")}
          </label>
          <div className="row wrap" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Badge tone={hasToken ? "green" : "amber"}>{hasToken ? t("CAPI token configured") : t("No CAPI token saved")}</Badge>
            {hasToken && (
              <button type="button" className="adm-btn ghost sm" onClick={() => setClearToken(true)}>{t("Remove saved token")}</button>
            )}
            <button
              type="button"
              className="adm-btn ghost sm"
              disabled={!form.metaCapiEnabled}
              onClick={() => {
                const eid = crypto.randomUUID();
                trackMetaEvent("PageView", { content_name: "capi_connection_test" }, eid);
                toast.push(t("Test PageView event queued with event_id {id} (check Events Manager / Test events).", { id: eid.slice(0, 8) }));
              }}
            >
              {t("Send test CAPI event")}
            </button>
          </div>
          {lastCapi && (
            <div className="adm-card" style={{ padding: 10, fontSize: 13, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <Badge tone={lastCapi.success ? "green" : "red"}>{lastCapi.success ? t("Last server event OK") : t("Last server event failed")}</Badge>
              <span>{lastCapi.event} — {lastCapi.detail}</span>
              <small className="adm-hint">{formatDateTime(lastCapi.at, adminLang())}</small>
            </div>
          )}
          <small className="adm-hint">
            {t("Server CAPI requires the capi-events Edge Function deployed (npx supabase functions deploy capi-events) and SQL migrations applied. The token is stored in private.* and never sent to browsers.")}
          </small>
        </div>
      </section>

      <section className="adm-card adm-form-card">
        <div className="adm-card-head">
          <div>
            <h3>{t("Other ad platforms & analytics")}</h3>
            <p>{t("Enter measurement IDs to activate these tags on the storefront (never loaded on /admin pages). Leave blank to disable.")}</p>
          </div>
        </div>
        <div className="adm-form" style={{ display: "grid", gap: 10 }}>
          <div className="adm-form-row" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
            <label>{t("Google Analytics 4 ID")}<input value={form.ga4Id} onChange={(e) => patch({ ga4Id: e.target.value.toUpperCase() })} dir="ltr" placeholder="G-XXXXXXXXXX" maxLength={20} /></label>
            <label>{t("Google Ads ID")}<input value={form.googleAdsId} onChange={(e) => patch({ googleAdsId: e.target.value.toUpperCase() })} dir="ltr" placeholder="AW-123456789" maxLength={22} /></label>
            <label>{t("Google Ads Purchase conversion label")}<input value={form.googleAdsPurchaseLabel} onChange={(e) => patch({ googleAdsPurchaseLabel: e.target.value })} dir="ltr" placeholder="AbCdEfGhIjK" maxLength={40} /></label>
            <label>{t("TikTok Pixel ID")}<input value={form.tiktokPixelId} onChange={(e) => patch({ tiktokPixelId: e.target.value.toUpperCase() })} dir="ltr" placeholder="CXXXXXXXXXXXXXXXXXX" maxLength={30} /></label>
            <label>{t("Snapchat Pixel ID")}<input value={form.snapchatPixelId} onChange={(e) => patch({ snapchatPixelId: e.target.value })} dir="ltr" placeholder="UUID format" maxLength={40} /></label>
          </div>
        </div>
      </section>

      {error && <p className="adm-form-error" role="alert">{error}</p>}
      <div>
        <button type="button" className="adm-btn primary" disabled={busy || !settings} onClick={() => void save()}>
          <ShieldCheck size={16} /> {busy ? t("Saving…") : t("Save marketing & tracking settings")}
        </button>
      </div>
    </div>
  );
}

export function SystemHealthPanel() {
  const toast = useToast();
  const qc = useQueryClient();
  const [onlyUnresolved, setOnlyUnresolved] = useState(true);
  const [openStackId, setOpenStackId] = useState<number | null>(null);

  const healthQuery = useQuery({ queryKey: ["admin", "system-health"], queryFn: getSystemHealth, retry: false, refetchInterval: 60_000 });
  const errorsQuery = useQuery({
    queryKey: ["admin", "client-errors", onlyUnresolved],
    queryFn: () => listClientErrors(onlyUnresolved),
    retry: false,
  });

  const h = healthQuery.data;
  const errs = errorsQuery.data ?? [];

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="row" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <h3 style={{ margin: 0 }}>{t("System health, backups & client errors")}</h3>
        <button type="button" className="adm-btn ghost sm" onClick={() => { void healthQuery.refetch(); void errorsQuery.refetch(); }}>
          {t("Refresh")}
        </button>
      </div>

      {healthQuery.isLoading ? (
        <LoadingBlock label={t("Checking system health…")} />
      ) : h ? (
        <>
          <section className="adm-kpi-grid">
            <KpiCard label={t("Unresolved client errors")} value={formatNumber(h.unresolved_errors, adminLang())} hint={t("Deduplicated by fingerprint")} />
            <KpiCard label={t("Products")} value={formatNumber(h.products_count, adminLang())} hint={`${formatNumber(h.orders_total, adminLang())} ${t("total orders")}`} />
            <KpiCard
              label={t("Last database backup")}
              value={h.last_backup ? formatDateTime(h.last_backup.created_at, adminLang()) : t("None recorded")}
              hint={h.last_backup ? `${h.last_backup.status} · ${(h.last_backup.size_bytes / 1024 / 1024).toFixed(2)} MB · ${formatNumber(h.last_backup.total_rows, adminLang())} rows` : t("Run scripts/backup-db.mjs")}
            />
            <KpiCard
              label={t("Email / newsletter mode")}
              value={h.email_mode === "live" ? t("Live (Resend)") : t("Log / dry-run")}
              hint={`${t("CAPI")}: ${h.capi_enabled && h.has_capi_token ? t("active") : t("off / unconfigured")}`}
            />
          </section>

          {h.last_backup && (
            <div className="adm-card" style={{ padding: 12, fontSize: 13 }}>
              <b>{t("Latest backup")}:</b> <span dir="ltr">{h.last_backup.file_name}</span> — {formatNumber(h.last_backup.tables_count, adminLang())} {t("tables")}, {formatNumber(h.last_backup.total_rows, adminLang())} {t("rows")}
              <small className="adm-hint" style={{ display: "block", marginTop: 4 }}>
                {t("Automated daily backups run via GitHub Actions (.github/workflows/backup.yml) and store compressed, checksummed archives with a restore-verification script (scripts/verify-backup.mjs).")}
              </small>
            </div>
          )}

          <div className="adm-card" style={{ padding: 12, display: "grid", gap: 6, fontSize: 13 }}>
            <b>{t("Database feature migrations detected")}</b>
            <div className="row wrap" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {Object.entries(h.schema_features || {}).map(([k, present]) => (
                <Badge key={k} tone={present ? "green" : "amber"}>{k}: {present ? "OK" : t("missing")}</Badge>
              ))}
              <Badge tone={h.cron_scheduled ? "green" : "neutral"}>pg_cron: {h.cron_scheduled ? t("installed") : t("not installed (manual pump active)")}</Badge>
            </div>
            <small className="adm-hint">PostgreSQL {h.postgres_version} · {formatDateTime(h.checked_at, adminLang())}</small>
          </div>
        </>
      ) : (
        <div className="adm-card" style={{ padding: 12 }}>
          <p className="adm-hint">{errorMessage(healthQuery.error || "Health RPC unavailable — run platform DB migrations to enable system health.")}</p>
        </div>
      )}

      <section className="adm-card adm-table-card">
        <div className="adm-card-head" style={{ padding: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, width: "100%" }}>
            <div>
              <h3 style={{ margin: 0 }}>{t("Browser error log")}</h3>
              <p className="adm-hint" style={{ margin: 0 }}>{t("Captured by global error handlers and the React ErrorBoundary; passwords, tokens and URL query strings are redacted.")}</p>
            </div>
            <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
              <input type="checkbox" checked={onlyUnresolved} onChange={(e) => setOnlyUnresolved(e.target.checked)} />
              {t("Unresolved only")}
            </label>
          </div>
        </div>
        {errorsQuery.isLoading ? (
          <LoadingBlock label={t("Loading errors…")} />
        ) : errs.length === 0 ? (
          <p className="adm-hint" style={{ padding: 14 }}>{t("No error reports match this filter.")}</p>
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("Message")}</th>
                  <th>{t("Route")}</th>
                  <th>{t("Count")}</th>
                  <th>{t("Last seen")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {errs.map((e) => (
                  <Fragment key={e.id}>
                    <tr>
                      <td>
                        <b>{e.message}</b>
                        <button type="button" className="adm-btn ghost sm" style={{ marginInlineStart: 8 }} onClick={() => setOpenStackId(openStackId === e.id ? null : e.id)}>
                          {openStackId === e.id ? t("Hide stack") : t("Stack")}
                        </button>
                      </td>
                      <td dir="ltr"><small>{e.route || "—"}</small></td>
                      <td>{e.occurrences}</td>
                      <td><small>{formatDateTime(e.last_seen_at, adminLang())}</small></td>
                      <td>
                        <button
                          type="button"
                          className="adm-btn ghost sm"
                          onClick={async () => {
                            try {
                              await resolveClientError(e.id, !e.resolved);
                              void qc.invalidateQueries({ queryKey: ["admin", "client-errors"] });
                              void qc.invalidateQueries({ queryKey: ["admin", "system-health"] });
                            } catch (err) {
                              toast.push(errorMessage(err), "error");
                            }
                          }}
                        >
                          <CheckCircle2 size={13} /> {e.resolved ? t("Reopen") : t("Resolve")}
                        </button>
                      </td>
                    </tr>
                    {openStackId === e.id && (
                      <tr>
                        <td colSpan={5}>
                          <pre dir="ltr" style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 11, maxHeight: 180, overflow: "auto" }}>{e.stack || "(no stack)"}</pre>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
