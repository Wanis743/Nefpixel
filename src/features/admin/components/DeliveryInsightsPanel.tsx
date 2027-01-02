import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { getDeliveryAnalytics, getSearchAnalytics } from "../../../lib/adminApi";
import { formatMoney, formatNumber } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import { Badge, KpiCard, LoadingBlock } from "../ui";
import { adminLang, t } from "../i18n";

export default function DeliveryInsightsPanel() {
  const [days, setDays] = useState(30);
  const delQuery = useQuery({
    queryKey: ["admin", "delivery-analytics", days],
    queryFn: () => getDeliveryAnalytics(days),
    retry: false,
  });
  const searchQuery = useQuery({
    queryKey: ["admin", "search-analytics", days],
    queryFn: () => getSearchAnalytics(days),
    retry: false,
  });

  const d = delQuery.data;
  const s = searchQuery.data;

  return (
    <section className="adm-card" style={{ padding: 16, marginTop: 18 }}>
      <div className="row" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
        <div>
          <h3 style={{ margin: 0 }}>{t("Courier, COD & search intelligence")}</h3>
          <p className="adm-hint" style={{ margin: 0 }}>{t("Delivery success and return rates per carrier and wilaya, unremitted COD value, and what shoppers search for and cannot find.")}</p>
        </div>
        <div className="adm-tabs" style={{ display: "inline-flex", gap: 4 }}>
          {[7, 30, 90].map((n) => (
            <button key={n} type="button" className={days === n ? "active" : ""} onClick={() => setDays(n)}>{n}d</button>
          ))}
        </div>
      </div>

      {delQuery.isLoading ? (
        <LoadingBlock label={t("Loading courier analytics…")} />
      ) : d ? (
        <>
          <div className="adm-kpi-grid" style={{ marginBottom: 14 }}>
            <KpiCard label={t("Delivery success rate")} value={`${d.summary.delivery_success_rate_pct}%`} hint={`${d.summary.delivered_orders} ${t("delivered")} · ${d.summary.returned_orders} ${t("returned")}`} />
            <KpiCard label={t("Return rate")} value={`${d.summary.return_rate_pct}%`} hint={t("Of completed shipments")} />
            <KpiCard label={t("Confirmation rate")} value={`${d.summary.confirmation_rate_pct}%`} hint={`${d.summary.pending_orders} ${t("still pending")}`} />
            <KpiCard label={t("Avg delivery time")} value={`${d.summary.avg_delivery_days}d`} hint={t("Shipped to delivered")} />
            <KpiCard
              label={t("Unremitted COD")}
              value={formatMoney(d.summary.unremitted_cod_total, adminLang())}
              hint={`${formatNumber(d.summary.unremitted_cod_orders, adminLang())} ${t("delivered COD orders awaiting remittance")}`}
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 14 }}>
            <div>
              <h4 style={{ margin: "0 0 6px" }}>{t("By courier / carrier")}</h4>
              {d.by_carrier.length === 0 ? (
                <p className="adm-hint">{t("No carrier shipments in this period yet.")}</p>
              ) : (
                <div className="adm-table-wrap">
                  <table className="adm-table">
                    <thead>
                      <tr><th>{t("Carrier")}</th><th>{t("Shipped")}</th><th>{t("Success")}</th><th>{t("Return")}</th><th>{t("Avg days")}</th><th>{t("Unremitted COD")}</th></tr>
                    </thead>
                    <tbody>
                      {d.by_carrier.map((c) => (
                        <tr key={c.carrier}>
                          <td><b>{c.carrier}</b></td>
                          <td>{c.shipped}</td>
                          <td><Badge tone={c.success_rate_pct >= 85 ? "green" : c.success_rate_pct >= 70 ? "amber" : "red"}>{c.success_rate_pct}%</Badge></td>
                          <td>{c.return_rate_pct}%</td>
                          <td>{c.avg_delivery_days}d</td>
                          <td>{formatMoney(c.unremitted_cod, adminLang())}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div>
              <h4 style={{ margin: "0 0 6px" }}>{t("By wilaya (top volume)")}</h4>
              <div style={{ maxHeight: 300, overflowY: "auto" }}>
                <table className="adm-table">
                  <thead><tr><th>{t("Wilaya")}</th><th>{t("Orders")}</th><th>{t("Cancel %")}</th><th>{t("Return %")}</th></tr></thead>
                  <tbody>
                    {d.by_wilaya.slice(0, 30).map((w) => (
                      <tr key={w.wilaya_code}>
                        <td>{w.wilaya_code} — {w.wilaya_name}</td>
                        <td>{w.orders}</td>
                        <td>{w.cancel_rate_pct}%</td>
                        <td>{w.return_rate_pct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      ) : (
        <p className="adm-hint">{errorMessage(delQuery.error)}</p>
      )}

      <div style={{ marginTop: 18, borderTop: "1px solid var(--adm-border, #e6e6ea)", paddingTop: 12 }}>
        <div className="row" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <b>{t("Storefront search insights (zero-result demand)")}</b>
          {s && (
            <span className="adm-hint">
              {t("{total} searches · {zero} zero-result ({pct}%)", {
                total: s.total_searches,
                zero: s.zero_result_searches,
                pct: s.total_searches ? Math.round((s.zero_result_searches / s.total_searches) * 100) : 0,
              })}
            </span>
          )}
        </div>
        {searchQuery.isLoading ? (
          <p className="adm-hint">{t("Loading search analytics…")}</p>
        ) : s ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 14, marginTop: 8 }}>
            <div>
              <small className="adm-hint">{t("Most searched with NO results (restock / catalog gaps)")}</small>
              {s.top_zero_queries.length === 0 ? (
                <p className="adm-hint">{t("No zero-result searches recorded yet.")}</p>
              ) : (
                <div className="row wrap" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                  {s.top_zero_queries.map((q) => (
                    <Link key={q.normalized} to={`/admin/catalog`} className="chip" style={{ textDecoration: "none" }} title={t("Open catalog to add stock or products")}>
                      “{q.query}” <b>({q.hits})</b>
                    </Link>
                  ))}
                </div>
              )}
            </div>
            <div>
              <small className="adm-hint">{t("Top searches overall")}</small>
              <div className="row wrap" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                {s.top_queries.slice(0, 10).map((q) => (
                  <span key={q.normalized} className="chip">“{q.query}” <b>({q.hits})</b></span>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <p className="adm-hint">{t("Search analytics available after migrations are applied.")}</p>
        )}
      </div>
    </section>
  );
}
