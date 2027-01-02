import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getStockVelocityForecast } from "../../../lib/adminExtrasApi";
import { useAdminAuth } from "../AdminAuth";
import { Badge, LoadingBlock } from "../ui";
import { t } from "../i18n";

export default function StockVelocityCard() {
  const { canManage } = useAdminAuth();
  const [windowDays, setWindowDays] = useState(30);
  const [horizonDays, setHorizonDays] = useState(14);
  const [onlyRisk, setOnlyRisk] = useState(true);

  const q = useQuery({
    queryKey: ["admin", "stock-velocity", windowDays, horizonDays],
    queryFn: () => getStockVelocityForecast(windowDays, horizonDays),
    enabled: canManage,
    retry: false,
  });

  if (!canManage) return null;
  const items = (q.data?.items || []).filter((i) => !onlyRisk || i.stockout_within_horizon || i.stock === 0);

  return (
    <section className="adm-card" style={{ padding: 16, marginTop: 18, display: "grid", gap: 10 }}>
      <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
        <div>
          <h3 style={{ margin: 0 }}>{t("Stock velocity stockout forecast")}</h3>
          <p className="adm-hint" style={{ margin: 0 }}>{t("Predicts units that will run out within the horizon based on real confirmed/shipped/delivered sales speed.")}</p>
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          <select value={windowDays} onChange={(e) => setWindowDays(Number(e.target.value))} aria-label={t("Sales window")}>
            <option value={14}>14d</option>
            <option value={30}>30d</option>
            <option value={90}>90d</option>
          </select>
          <select value={horizonDays} onChange={(e) => setHorizonDays(Number(e.target.value))} aria-label={t("Forecast horizon")}>
            <option value={7}>+7d</option>
            <option value={14}>+14d</option>
            <option value={30}>+30d</option>
          </select>
          <label className="row" style={{ gap: 4, fontSize: 12 }}>
            <input type="checkbox" checked={onlyRisk} onChange={(e) => setOnlyRisk(e.target.checked)} />
            {t("At risk only")}
          </label>
        </div>
      </div>

      {q.isLoading ? (
        <LoadingBlock label={t("Loading…")} />
      ) : q.isError ? (
        <small className="adm-hint">{t("Stock velocity forecast requires the latest DB migrations to be applied.")}</small>
      ) : items.length === 0 ? (
        <small className="adm-hint">{t("No products projected to stock out in this horizon at current sales velocity.")}</small>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="adm-table">
            <thead>
              <tr>
                <th>{t("Product")}</th>
                <th>{t("Stock")}</th>
                <th>{t("Sold ({n})", { n: windowDays })}</th>
                <th>{t("Units / day")}</th>
                <th>{t("Days of stock")}</th>
                <th>{t("Suggested reorder")}</th>
              </tr>
            </thead>
            <tbody>
              {items.slice(0, 20).map((i) => (
                <tr key={i.product_id}>
                  <td><b>{i.name}</b><div className="adm-muted"><small>{i.sku}</small></div></td>
                  <td>{i.stock}</td>
                  <td>{i.units_sold}</td>
                  <td>{i.avg_daily}</td>
                  <td>
                    {i.stockout_within_horizon || i.stock === 0 ? (
                      <Badge tone={i.stock === 0 ? "red" : "amber"}>{i.stock === 0 ? t("Out of stock") : `${i.days_of_stock ?? 0}d`}</Badge>
                    ) : (
                      <span>{i.days_of_stock ?? "—"}d</span>
                    )}
                  </td>
                  <td><b>{i.suggested_order_qty}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
