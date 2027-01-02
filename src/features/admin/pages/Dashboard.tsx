import { useState } from "react";
import DeliveryInsightsPanel from "../components/DeliveryInsightsPanel";
import StockVelocityCard from "../components/StockVelocityCard";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { fetchDashboardMetrics } from "../../../lib/adminApi";
import {
  formatCompactMoney,
  formatDate,
  formatMoney,
  formatNumber,
  percentChange,
  timeAgo,
} from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import { Badge, ErrorBlock, KpiCard, LoadingBlock, PageHeader } from "../ui";
import {
  ORDER_STATUS_LABEL,
  ORDER_STATUS_TONE,
  PAYMENT_STATUS_LABEL,
  PAYMENT_STATUS_TONE,
} from "../status";
import type { OrderStatus } from "../../../lib/types";
import { adminLang, adminLocale, t } from "../i18n";

const RANGE_OPTIONS = [7, 30, 90];

const TOOLTIP_STYLE = {
  borderRadius: 8,
  border: "1px solid #e8e8eb",
  boxShadow: "0 8px 24px rgba(16,16,20,.08)",
  fontSize: 12,
};

function shortDay(value: string): string {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(adminLocale(), { day: "numeric", month: "short" });
}

export default function Dashboard() {
  const [range, setRange] = useState(30);
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: ["admin", "dashboard", range],
    queryFn: () => fetchDashboardMetrics(range),
    refetchInterval: 60_000,
  });

  const header = (
    <PageHeader
      title={t("Dashboard")}
      subtitle={t("Revenue, orders and customers for the selected period.")}
      actions={
        <div className="adm-segmented" role="group" aria-label={t("Date range")}>
          {RANGE_OPTIONS.map((days) => (
            <button
              key={days}
              type="button"
              className={range === days ? "active" : ""}
              onClick={() => setRange(days)}
            >
              {t("{n} days", { n: days })}
            </button>
          ))}
        </div>
      }
    />
  );

  if (query.isLoading) {
    return (
      <>
        {header}
        <LoadingBlock label={t("Loading store metrics…")} variant="dashboard" />
      </>
    );
  }
  if (query.isError || !query.data) {
    return (
      <>
        {header}
        <ErrorBlock message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </>
    );
  }

  const m = query.data;
  const aovCurrent = m.current.netOrders ? m.current.revenue / m.current.netOrders : 0;
  const aovPrevious = m.previous.netOrders ? m.previous.revenue / m.previous.netOrders : 0;
  const statusData = Object.entries(m.ordersByStatus)
    .map(([status, count]) => ({
      status: status as OrderStatus,
      label: ORDER_STATUS_LABEL[status as OrderStatus] ?? status,
      count: Number(count),
    }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count);
  const totalOrdersInRange = statusData.reduce((sum, entry) => sum + entry.count, 0);
  const maxStatusCount = Math.max(1, ...statusData.map((entry) => entry.count));

  const attention = [
    {
      label: t("Pending orders"),
      value: formatNumber(m.pendingOrders, adminLang()),
      hint: t("Awaiting confirmation"),
      to: "/admin/orders?status=pending",
      alert: m.pendingOrders > 0,
    },
    {
      label: t("Low stock"),
      value: formatNumber(m.lowStockCount, adminLang()),
      hint: t("At or below threshold"),
      to: "/admin/inventory?low=1",
      alert: m.lowStockCount > 0,
    },
    {
      label: t("Unpaid balance"),
      value: formatCompactMoney(m.unpaidTotal, adminLang()),
      hint: t("Active orders"),
      to: "/admin/orders?payment=unpaid",
      alert: m.unpaidTotal > 0,
    },
    {
      label: t("Reviews to moderate"),
      value: formatNumber(m.pendingReviews, adminLang()),
      hint: t("Average {rating} / 5", { rating: m.avgRating ? m.avgRating.toFixed(1) : "—" }),
      to: "/admin/reviews",
      alert: m.pendingReviews > 0,
    },
  ];

  return (
    <>
      {header}
      <section className="adm-kpi-grid">
        <KpiCard
          label={t("Net revenue")}
          value={formatMoney(m.current.revenue, adminLang())}
          delta={percentChange(m.current.revenue, m.previous.revenue)}
          hint={t("vs {value} previous {days}d", { value: formatCompactMoney(m.previous.revenue, adminLang()), days: range })}
        />
        <KpiCard
          label={t("Net orders")}
          value={formatNumber(m.current.netOrders, adminLang())}
          delta={percentChange(m.current.netOrders, m.previous.netOrders)}
          hint={t("{total} total · {cancelled} cancelled/returned", {
            total: formatNumber(m.current.orders, adminLang()),
            cancelled: formatNumber(m.current.orders - m.current.netOrders, adminLang()),
          })}
        />
        <KpiCard
          label={t("Average order value")}
          value={formatMoney(aovCurrent, adminLang())}
          delta={percentChange(aovCurrent, aovPrevious)}
          hint={t("vs {value} previous {days}d", { value: formatCompactMoney(aovPrevious, adminLang()), days: range })}
        />
        <KpiCard
          label={t("New customers")}
          value={formatNumber(m.current.newCustomers, adminLang())}
          delta={percentChange(m.current.newCustomers, m.previous.newCustomers)}
          hint={t("{value} customers in CRM", { value: formatNumber(m.customersTotal, adminLang()) })}
        />
      </section>

      <section className="adm-profit-strip">
        <div>
          <span>{t("Gross profit")}</span>
          <strong>{formatMoney(m.current.profit, adminLang())}</strong>
          <small>{t("vs {value} previous period", { value: formatMoney(m.previous.profit, adminLang()) })}</small>
        </div>
        <div>
          <span>{t("Gross margin")}</span>
          <strong>{m.current.marginPct.toFixed(1)}%</strong>
          <small>{t("Previous margin: {pct}%", { pct: m.previous.marginPct.toFixed(1) })}</small>
        </div>
        <p>{t("Profit uses the cost snapshot recorded on each sold item (after order discounts, excluding delivery fees and cancelled/returned orders).")}</p>
      </section>

      <section className="adm-attention" aria-label={t("Needs attention")}>
        {attention.map((item) => (
          <Link to={item.to} className="adm-attention-item" key={item.label}>
            <span className="adm-attention-label">
              <i className={`adm-attention-dot ${item.alert ? "alert" : ""}`} />
              {item.label}
            </span>
            <b>{item.value}</b>
            <small>{item.hint}</small>
          </Link>
        ))}
      </section>

      <section className="adm-grid-2-1">
        <article className="adm-card">
          <div className="adm-card-head">
            <div>
              <h3>{t("Revenue trend")}</h3>
              <p>{t("Net revenue per day over the last {days} days", { days: range })}</p>
            </div>
            <span className="adm-card-total">{formatMoney(m.current.revenue, adminLang())}</span>
          </div>
          <div className="adm-chart">
            <ResponsiveContainer width="100%" height={280}>
              <AreaChart data={m.revenueSeries} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid stroke="#ececf0" vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={shortDay}
                  tick={{ fontSize: 11, fill: "#777782" }}
                  axisLine={false}
                  tickLine={false}
                  minTickGap={28}
                />
                <YAxis
                  tickFormatter={(value) => formatCompactMoney(Number(value), adminLang())}
                  tick={{ fontSize: 11, fill: "#777782" }}
                  axisLine={false}
                  tickLine={false}
                  width={78}
                />
                <Tooltip
                  labelFormatter={(label) => formatDate(String(label), adminLang())}
                  formatter={(value, name) => [
                    name === "revenue" ? formatMoney(Number(value), adminLang()) : formatNumber(Number(value), adminLang()),
                    name === "revenue" ? t("Revenue") : t("Orders"),
                  ]}
                  contentStyle={TOOLTIP_STYLE}
                />
                <Area
                  type="monotone"
                  dataKey="revenue"
                  stroke="#ee2367"
                  strokeWidth={2}
                  fill="#ee2367"
                  fillOpacity={0.07}
                  dot={false}
                  activeDot={{ r: 3, strokeWidth: 0 }}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </article>

        <article className="adm-card">
          <div className="adm-card-head">
            <div>
              <h3>{t("Orders by status")}</h3>
              <p>{t("Current period · {count} orders", { count: formatNumber(totalOrdersInRange, adminLang()) })}</p>
            </div>
          </div>
          {statusData.length === 0 ? (
            <div className="adm-empty">
              <b>{t("No orders in this period")}</b>
              <p>{t("Try a wider date range.")}</p>
            </div>
          ) : (
            <div className="adm-status-bars">
              {statusData.map((entry) => (
                <div className="adm-status-row" key={entry.status}>
                  <span>{entry.label}</span>
                  <div className="adm-status-track">
                    <i style={{ width: `${Math.round((entry.count / maxStatusCount) * 100)}%` }} />
                  </div>
                  <b>{formatNumber(entry.count, adminLang())}</b>
                </div>
              ))}
            </div>
          )}
        </article>
      </section>

      <section className="adm-grid-3">
        <article className="adm-card">
          <div className="adm-card-head">
            <div>
              <h3>{t("Top products")}</h3>
              <p>{t("By net revenue · last {days} days", { days: range })}</p>
            </div>
          </div>
          {m.topProducts.length === 0 ? (
            <p className="adm-muted">{t("No product sales in this period.")}</p>
          ) : (
            <ol className="adm-rank-list">
              {m.topProducts.map((item, index) => (
                <li key={`${item.product_name}-${index}`}>
                  <span className="adm-rank">{index + 1}</span>
                  <div>
                    <b>{item.product_name}</b>
                    <small>
                      {item.product_brand} · {t("{n} sold", { n: item.units })}
                    </small>
                  </div>
                  <strong>{formatCompactMoney(item.revenue, adminLang())}</strong>
                </li>
              ))}
            </ol>
          )}
        </article>

        <article className="adm-card">
          <div className="adm-card-head">
            <div>
              <h3>{t("Top customers")}</h3>
              <p>{t("Highest spend in period")}</p>
            </div>
            <Link to="/admin/customers" className="adm-link">
              {t("CRM →")}</Link>
          </div>
          {m.topCustomers.length === 0 ? (
            <p className="adm-muted">{t("No customer orders in this period.")}</p>
          ) : (
            <ol className="adm-rank-list">
              {m.topCustomers.map((customer, index) => (
                <li key={customer.id}>
                  <span className="adm-rank">{index + 1}</span>
                  <div>
                    <b>{customer.full_name}</b>
                    <small>
                      {customer.phone} · {t("{n} orders", { n: customer.orders })}
                    </small>
                  </div>
                  <Link to={`/admin/customers?customer=${customer.id}`} className="adm-rank-value">
                    {formatCompactMoney(customer.revenue, adminLang())}
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </article>

        <article className="adm-card">
          <div className="adm-card-head">
            <div>
              <h3>{t("Low stock alerts")}</h3>
              <p>{t("Restock before it sells out")}</p>
            </div>
            <Link to="/admin/inventory?low=1" className="adm-link">
              {t("Inventory →")}</Link>
          </div>
          {m.lowStock.length === 0 ? (
            <p className="adm-muted">{t("All active products are above their stock threshold.")}</p>
          ) : (
            <ul className="adm-alert-list">
              {m.lowStock.map((item) => (
                <li key={item.id}>
                  <span className={`adm-stock-dot ${item.stock <= 0 ? "out" : "low"}`}>
                    {item.stock <= 0 ? "0" : item.stock}
                  </span>
                  <div>
                    <b>{item.name}</b>
                    <small>{t("{sku} · threshold {threshold}", { sku: item.sku, threshold: item.low_stock_threshold })}</small>
                  </div>
                  <Badge tone={item.stock <= 0 ? "red" : "amber"}>
                    {item.stock <= 0 ? t("Out") : t("{n} left", { n: item.stock })}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </article>
      </section>

      <section className="adm-grid-2-1">
        <article className="adm-card">
          <div className="adm-card-head">
            <div>
              <h3>{t("Recent orders")}</h3>
              <p>{t("Latest activity across the storefront")}</p>
            </div>
            <Link to="/admin/orders" className="adm-link">
              {t("All orders →")}</Link>
          </div>
          {m.recentOrders.length === 0 ? (
            <p className="adm-muted">{t("No orders yet.")}</p>
          ) : (
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>{t("Order")}</th>
                    <th>{t("Customer")}</th>
                    <th>{t("Total")}</th>
                    <th>{t("Payment")}</th>
                    <th>{t("Status")}</th>
                    <th>{t("Placed")}</th>
                  </tr>
                </thead>
                <tbody>
                  {m.recentOrders.map((order) => (
                    <tr
                      key={order.id}
                      className="clickable"
                      onClick={() => navigate(`/admin/orders?order=${order.id}`)}
                    >
                      <td>
                        <b dir="ltr">{order.order_number}</b>
                      </td>
                      <td>{order.customer_name}</td>
                      <td>
                        <b>{formatMoney(order.total, adminLang())}</b>
                      </td>
                      <td>
                        <Badge tone={PAYMENT_STATUS_TONE[order.payment_status]}>
                          {PAYMENT_STATUS_LABEL[order.payment_status]}
                        </Badge>
                      </td>
                      <td>
                        <Badge tone={ORDER_STATUS_TONE[order.status]}>
                          {ORDER_STATUS_LABEL[order.status]}
                        </Badge>
                      </td>
                      <td>{timeAgo(order.created_at, adminLang())}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </article>

        <div className="adm-stack">
          <article className="adm-card">
            <div className="adm-card-head">
              <div>
                <h3>{t("Revenue by wilaya")}</h3>
                <p>{t("Top delivery destinations")}</p>
              </div>
            </div>
            {m.revenueByWilaya.length === 0 ? (
              <p className="adm-muted">{t("No deliveries in this period.")}</p>
            ) : (
              <div className="adm-chart sm">
                <ResponsiveContainer width="100%" height={190}>
                  <BarChart
                    data={m.revenueByWilaya}
                    layout="vertical"
                    margin={{ top: 0, right: 8, left: 8, bottom: 0 }}
                  >
                    <CartesianGrid stroke="#ececf0" horizontal={false} />
                    <XAxis type="number" hide />
                    <YAxis
                      type="category"
                      dataKey="wilaya_name"
                      width={82}
                      tick={{ fontSize: 11, fill: "#55555f" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      formatter={(value) => [formatMoney(Number(value), adminLang()), "Revenue"]}
                      contentStyle={TOOLTIP_STYLE}
                    />
                    <Bar
                      dataKey="revenue"
                      fill="#ee2367"
                      radius={[0, 3, 3, 0]}
                      barSize={12}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </article>
          <article className="adm-card">
            <div className="adm-card-head">
              <div>
                <h3>{t("New customers")}</h3>
                <p>{t("Daily sign-ups in period")}</p>
              </div>
            </div>
            <div className="adm-chart xs">
              <ResponsiveContainer width="100%" height={130}>
                <BarChart data={m.customerSeries} margin={{ top: 4, right: 0, left: -28, bottom: 0 }}>
                  <XAxis dataKey="date" tickFormatter={shortDay} hide />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: "#888892" }} axisLine={false} tickLine={false} />
                  <Tooltip
                    labelFormatter={(label) => formatDate(String(label), adminLang())}
                    formatter={(value) => [`${value} new`, "Customers"]}
                    contentStyle={TOOLTIP_STYLE}
                  />
                  <Bar dataKey="customers" fill="#101014" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </article>
        </div>
      </section>
      <DeliveryInsightsPanel />
      <StockVelocityCard />
    </>
  );
}
