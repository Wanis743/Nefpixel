import { useMemo, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronRight,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Search,
  Users,
  X,
} from "lucide-react";
import {
  addInteraction,
  fetchAllCities,
  fetchAllCustomers,
  fetchAllOrders,
  fetchAllWilayas,
  fetchCustomerCodStats,
  fetchCustomerStats,
  fetchInteractions,
  saveCustomer,
  type CustomerInput,
} from "../../../lib/adminApi";
import { formatDate, formatDateTime, formatMoney, formatNumber, initials, timeAgo } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import { normalizeAlgerianPhone } from "../../../lib/security";
import type { Customer, CustomerStatus, InteractionType } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import { useAdminAuth } from "../AdminAuth";
import {
  Badge,
  Drawer,
  EmptyState,
  ErrorBlock,
  KpiCard,
  LoadingBlock,
  PageHeader,
  Pagination,
} from "../ui";
import {
  CUSTOMER_STATUS_LABEL,
  CUSTOMER_STATUS_TONE,
  INTERACTION_LABEL,
  ORDER_STATUS_LABEL,
  ORDER_STATUS_TONE,
} from "../status";
import { adminLang, t } from "../i18n";

const PAGE_SIZE = 10;

function customerToInput(c: Customer): CustomerInput {
  return {
    fullName: c.fullName,
    phone: c.phone,
    email: c.email,
    wilayaCode: c.wilayaCode,
    cityId: c.cityId,
    cityName: c.cityName,
    address: c.address,
    status: c.status,
    tags: c.tags,
    notes: c.notes,
  };
}

export default function Customers() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<CustomerStatus | "all">("all");
  const [sort, setSort] = useState<"spent" | "orders" | "recent" | "name">("spent");
  const [page, setPage] = useState(1);
  const [formCustomer, setFormCustomer] = useState<Customer | "new" | null>(null);

  const selectedId = searchParams.get("customer");

  const customersQuery = useQuery({ queryKey: ["admin", "customers"], queryFn: fetchAllCustomers });
  const statsQuery = useQuery({ queryKey: ["admin", "customer-stats"], queryFn: fetchCustomerStats });
  const codQuery = useQuery({ queryKey: ["admin", "cod-stats"], queryFn: fetchCustomerCodStats });
  const ordersQuery = useQuery({ queryKey: ["admin", "orders"], queryFn: fetchAllOrders });
  const wilayasQuery = useQuery({ queryKey: ["admin", "wilayas"], queryFn: fetchAllWilayas });
  const citiesQuery = useQuery({ queryKey: ["admin", "cities"], queryFn: fetchAllCities });

  const statsById = useMemo(
    () => new Map((statsQuery.data ?? []).map((s) => [s.customerId, s])),
    [statsQuery.data],
  );
  const wilayaName = (code: string | null) => {
    const wilaya = (wilayasQuery.data ?? []).find((w) => w.code === code);
    return wilaya ? `${wilaya.code} · ${wilaya.nameFr}` : "—";
  };

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const list = (customersQuery.data ?? [])
      .map((customer) => ({
        customer,
        stats: statsById.get(customer.id) ?? {
          customerId: customer.id,
          ordersCount: 0,
          totalSpent: 0,
          lastOrderAt: null,
          firstOrderAt: null,
          openOrders: 0,
        },
      }))
      .filter(({ customer }) => {
        if (statusFilter !== "all" && customer.status !== statusFilter) return false;
        if (!term) return true;
        return [customer.fullName, customer.phone, customer.email ?? "", customer.cityName ?? "", customer.tags.join(" ")]
          .join(" ")
          .toLowerCase()
          .includes(term);
      });
    list.sort((a, b) => {
      if (sort === "spent") return b.stats.totalSpent - a.stats.totalSpent;
      if (sort === "orders") return b.stats.ordersCount - a.stats.ordersCount;
      if (sort === "recent") {
        const ta = a.stats.lastOrderAt ? new Date(a.stats.lastOrderAt).getTime() : 0;
        const tb = b.stats.lastOrderAt ? new Date(b.stats.lastOrderAt).getTime() : 0;
        return tb - ta;
      }
      return a.customer.fullName.localeCompare(b.customer.fullName);
    });
    return list;
  }, [customersQuery.data, statsById, search, statusFilter, sort]);

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visible = rows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const allCustomers = customersQuery.data ?? [];
  const selected = allCustomers.find((c) => c.id === selectedId) ?? null;

  const codByPhone = new Map((codQuery.data ?? []).map((c) => [c.phone.replace(/\D/g, ""), c]));
  const totalLifetime = (statsQuery.data ?? []).reduce((sum, s) => sum + s.totalSpent, 0);
  const vipCount = allCustomers.filter((c) => c.status === "vip").length;
  const activeCount = allCustomers.filter((c) => c.status === "active").length;
  const openLeads = allCustomers.filter((c) => c.status === "lead").length;

  function openCustomer(id: string) {
    const next = new URLSearchParams(searchParams);
    next.set("customer", id);
    setSearchParams(next, { replace: true });
  }
  function closeCustomer() {
    const next = new URLSearchParams(searchParams);
    next.delete("customer");
    setSearchParams(next, { replace: true });
  }

  const header = (
    <PageHeader
      title="CRM"
      subtitle={t("Customer profiles, lifetime value, segments and every conversation in one place.")}
      actions={
        <button type="button" className="adm-btn primary" onClick={() => setFormCustomer("new")}>
          <Plus /> {t("Add customer")}</button>
      }
    />
  );

  if (customersQuery.isLoading || statsQuery.isLoading) {
    return (
      <>
        {header}
        <LoadingBlock label={t("Loading customer profiles…")} variant="kpi-table" />
      </>
    );
  }
  if (customersQuery.isError || statsQuery.isError) {
    return (
      <>
        {header}
        <ErrorBlock
          message={errorMessage(customersQuery.error ?? statsQuery.error)}
          onRetry={() => {
            void customersQuery.refetch();
            void statsQuery.refetch();
          }}
        />
      </>
    );
  }

  return (
    <>
      {header}
      <section className="adm-kpi-grid">
        <KpiCard label={t("Customers")} value={formatNumber(allCustomers.length, adminLang())} hint={t("{n} open leads", { n: openLeads })} />
        <KpiCard label={t("VIP customers")} value={formatNumber(vipCount, adminLang())} hint={t("High-value segment")} />
        <KpiCard label={t("Active customers")} value={formatNumber(activeCount, adminLang())} hint={t("Ordered recently")} />
        <KpiCard label={t("Lifetime value")} value={formatMoney(totalLifetime, adminLang())} hint={t("Net revenue across CRM")} />
      </section>

      <div className="adm-card adm-toolbar-card">
        <div className="adm-toolbar">
          <div className="adm-search">
            <Search />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={t("Search name, phone, email, city or tag…")}
              aria-label={t("Search customers")}
            />
            {search && (
              <button type="button" aria-label={t("Clear search")} onClick={() => setSearch("")}>
                <X />
              </button>
            )}
          </div>
          <div className="adm-filter-pills">
            {(["all", "vip", "active", "lead", "inactive"] as const).map((status) => (
              <button
                key={status}
                type="button"
                className={"adm-filter-pill " + (statusFilter === status ? "active" : "")}
                onClick={() => {
                  setStatusFilter(status);
                  setPage(1);
                }}
              >
                {status === "all" ? t("All") : CUSTOMER_STATUS_LABEL[status]}
              </button>
            ))}
          </div>
          <select
            className="adm-select"
            value={sort}
            aria-label={t("Sort customers")}
            onChange={(e) => setSort(e.target.value as typeof sort)}
          >
            <option value="spent">{t("Highest lifetime value")}</option>
            <option value="orders">{t("Most orders")}</option>
            <option value="recent">{t("Most recent order")}</option>
            <option value="name">{t("Name A–Z")}</option>
          </select>
        </div>
      </div>

      <div className="adm-card adm-table-card">
        {visible.length === 0 ? (
          <EmptyState
            icon={<Users />}
            title={t("No customers found")}
            message={t("Adjust your search or add a customer manually.")}
            action={
              <button type="button" className="adm-btn primary" onClick={() => setFormCustomer("new")}>
                <Plus /> {t("Add customer")}</button>
            }
          />
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("Customer")}</th>
                  <th>{t("Phone")}</th>
                  <th>{t("Location")}</th>
                  <th>{t("Status")}</th>
                  <th>{t("COD reliability")}</th>
                  <th>{t("Orders")}</th>
                  <th>{t("Lifetime value")}</th>
                  <th>{t("Last order")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map(({ customer, stats }) => (
                  <tr key={customer.id} className="clickable" onClick={() => openCustomer(customer.id)}>
                    <td>
                      <div className="adm-person">
                        <span className="adm-avatar sm">{initials(customer.fullName)}</span>
                        <div>
                          <b>{customer.fullName}</b>
                          <small>{customer.email || t("No email")}</small>
                        </div>
                      </div>
                    </td>
                    <td dir="ltr">{customer.phone}</td>
                    <td>
                      <b>{wilayaName(customer.wilayaCode)}</b>
                      <small>{customer.cityName || "—"}</small>
                    </td>
                    <td>
                      <Badge tone={CUSTOMER_STATUS_TONE[customer.status]}>{CUSTOMER_STATUS_LABEL[customer.status]}</Badge>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      {(() => {
                        const key = customer.phone.replace(/\D/g, "").replace(/^213/, "0");
                        const c = codByPhone.get(key) || codByPhone.get(customer.phone.replace(/\D/g, ""));
                        if (!c) return <span>—</span>;
                        const tone = c.riskLevel === "high" ? "red" : c.riskLevel === "watch" ? "amber" : "green";
                        const label = c.riskLevel === "high" ? t("High COD risk") : c.riskLevel === "watch" ? t("Watch") : t("Reliable");
                        return (
                          <>
                            <Badge tone={tone}>{label}</Badge>
                            <small>{c.cancelledCount + c.returnedCount}/{c.resolvedCount} {t("failed/returned")}</small>
                          </>
                        );
                      })()}
                    </td>
                    <td>
                      <b>{stats.ordersCount}</b>
                      {stats.openOrders > 0 && <small>{t("{n} open", { n: stats.openOrders })}</small>}
                    </td>
                    <td>
                      <b>{formatMoney(stats.totalSpent, adminLang())}</b>
                    </td>
                    <td>{stats.lastOrderAt ? timeAgo(stats.lastOrderAt, adminLang()) : "—"}</td>
                    <td className="adm-cell-arrow">
                      <ChevronRight />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={currentPage} pageCount={pageCount} total={rows.length} onChange={setPage} />
      </div>

      <Drawer
        open={Boolean(selected) && !formCustomer}
        onClose={closeCustomer}
        title={selected?.fullName ?? t("Customer")}
        subtitle={selected ? t("Customer since {date}", { date: formatDate(selected.createdAt, adminLang()) }) : undefined}
        wide
      >
        {selected && (
          <Customer360
            key={selected.id}
            customer={selected}
            stats={statsById.get(selected.id)}
            orders={(ordersQuery.data ?? []).filter((o) => o.customerId === selected.id)}
            wilayaName={wilayaName(selected.wilayaCode)}
            onEdit={() => setFormCustomer(selected)}
            onOpenOrder={(orderId) => {
              closeCustomer();
              navigate(`/admin/orders?order=${orderId}`);
            }}
            onChanged={() => {
              void queryClient.invalidateQueries({ queryKey: ["admin"] });
            }}
          />
        )}
      </Drawer>

      <Drawer
        open={Boolean(formCustomer)}
        onClose={() => setFormCustomer(null)}
        title={formCustomer === "new" ? t("Add customer") : t("Edit customer")}
        subtitle={formCustomer === "new" ? t("Create a CRM profile manually.") : t("Update contact details, segment and notes.")}
        wide
      >
        {formCustomer && (
          <CustomerForm
            customer={formCustomer === "new" ? null : formCustomer}
            wilayas={wilayasQuery.data ?? []}
            cities={citiesQuery.data ?? []}
            onCancel={() => setFormCustomer(null)}
            onSaved={(saved) => {
              setFormCustomer(null);
              void queryClient.invalidateQueries({ queryKey: ["admin"] });
              if (formCustomer === "new") openCustomer(saved.id);
              toast.push(formCustomer === "new" ? t("Customer created.") : t("Customer updated."));
            }}
          />
        )}
      </Drawer>
    </>
  );
}

function Customer360({
  customer,
  stats,
  orders,
  wilayaName,
  onEdit,
  onOpenOrder,
  onChanged,
}: {
  customer: Customer;
  stats?: { ordersCount: number; totalSpent: number; lastOrderAt: string | null; openOrders: number };
  orders: { id: string; orderNumber: string; createdAt: string; total: number; status: keyof typeof ORDER_STATUS_LABEL; itemCount?: number }[];
  wilayaName: string;
  onEdit: () => void;
  onOpenOrder: (orderId: string) => void;
  onChanged: () => void;
}) {
  const { profile } = useAdminAuth();
  const toast = useToast();
  const [notes, setNotes] = useState(customer.notes);
  const [status, setStatus] = useState<CustomerStatus>(customer.status);
  const [type, setType] = useState<InteractionType>("note");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");

  const interactionsQuery = useQuery({
    queryKey: ["admin", "interactions", customer.id],
    queryFn: () => fetchInteractions(customer.id),
  });

  const updateMutation = useMutation({
    mutationFn: (input: { status?: CustomerStatus; notes?: string }) =>
      saveCustomer({ ...customerToInput(customer), status: input.status ?? status, notes: input.notes ?? notes }, customer.id),
    onSuccess: () => {
      toast.push(t("Customer profile updated."));
      onChanged();
    },
    onError: (err) => toast.push(errorMessage(err), "error"),
  });

  const interactionMutation = useMutation({
    mutationFn: () =>
      addInteraction({
        customerId: customer.id,
        type,
        subject,
        body,
        createdBy: profile?.id ?? null,
      }),
    onSuccess: () => {
      setSubject("");
      setBody("");
      toast.push(t("Interaction logged."));
      void interactionsQuery.refetch();
    },
    onError: (err) => toast.push(errorMessage(err), "error"),
  });

  const totalSpent = stats?.totalSpent ?? 0;
  const ordersCount = stats?.ordersCount ?? 0;
  const aov = ordersCount ? totalSpent / ordersCount : 0;

  function submitInteraction(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) {
      toast.push(t("Write a short note about the interaction."), "error");
      return;
    }
    interactionMutation.mutate();
  }

  return (
    <div className="adm-detail">
      <div className="adm-detail-badges">
        <Badge tone={CUSTOMER_STATUS_TONE[status]}>{CUSTOMER_STATUS_LABEL[status]}</Badge>
        <span className="adm-muted">{t("Last order: {value}", { value: stats?.lastOrderAt ? timeAgo(stats.lastOrderAt, adminLang()) : t("never") })}</span>
        <button type="button" className="adm-btn ghost sm end" onClick={onEdit}>
          <Pencil /> {t("Edit profile")}</button>
      </div>

      <section className="adm-panel">
        <h4>{t("Contact & segment")}</h4>
        <div className="adm-detail-grid">
          <div>
            <small>{t("Phone")}</small>
            <a href={`tel:${customer.phone}`} className="row" dir="ltr">
              <Phone /> {customer.phone}
            </a>
          </div>
          <div>
            <small>{t("Email")}</small>
            {customer.email ? (
              <a href={`mailto:${customer.email}`} className="row">
                <Mail /> {customer.email}
              </a>
            ) : (
              <span>—</span>
            )}
          </div>
          <div>
            <small>{t("Location")}</small>
            <span className="row">
              <MapPin /> {wilayaName}
              {customer.cityName ? ` · ${customer.cityName}` : ""}
            </span>
          </div>
          <div>
            <small>{t("Address")}</small>
            <span>{customer.address || "—"}</span>
          </div>
        </div>
        <div className="adm-inline-edit">
          <label className="adm-field">
            {t("Lifecycle status")}<select
              className="adm-select"
              value={status}
              onChange={(e) => {
                const next = e.target.value as CustomerStatus;
                setStatus(next);
                updateMutation.mutate({ status: next });
              }}
              disabled={updateMutation.isPending}
            >
              {(Object.keys(CUSTOMER_STATUS_LABEL) as CustomerStatus[]).map((value) => (
                <option key={value} value={value}>
                  {CUSTOMER_STATUS_LABEL[value]}
                </option>
              ))}
            </select>
          </label>
          <div className="adm-tags">
            {customer.tags.length ? customer.tags.map((tag) => <span key={tag}>{tag}</span>) : <small>{t("No tags yet")}</small>}
          </div>
        </div>
      </section>

      <section className="adm-mini-stats">
        <div>
          <small>{t("Orders")}</small>
          <b>{ordersCount}</b>
        </div>
        <div>
          <small>{t("Lifetime value")}</small>
          <b>{formatMoney(totalSpent, adminLang())}</b>
        </div>
        <div>
          <small>{t("Avg. order")}</small>
          <b>{formatMoney(aov, adminLang())}</b>
        </div>
        <div>
          <small>{t("Open orders")}</small>
          <b>{stats?.openOrders ?? 0}</b>
        </div>
      </section>

      <section className="adm-panel">
        <h4>{t("Internal notes")}</h4>
        <textarea
          className="adm-textarea"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={t("Preferences, delivery instructions, follow-up reminders…")}
        />
        <div className="row">
          <button
            type="button"
            className="adm-btn primary sm"
            disabled={updateMutation.isPending || notes === customer.notes}
            onClick={() => updateMutation.mutate({ notes })}
          >
            {t("Save notes")}</button>
        </div>
      </section>

      <section className="adm-panel">
        <h4>{t("Log an interaction")}</h4>
        <form className="adm-form compact" onSubmit={submitInteraction}>
          <div className="adm-form-row">
            <label>
              {t("Type")}<select className="adm-select" value={type} onChange={(e) => setType(e.target.value as InteractionType)}>
                {(Object.keys(INTERACTION_LABEL) as InteractionType[]).map((value) => (
                  <option key={value} value={value}>
                    {INTERACTION_LABEL[value]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("Subject")}<input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} placeholder={t("e.g. Delivery follow-up")} />
            </label>
          </div>
          <label>
            {t("Details")}<textarea rows={2} value={body} onChange={(e) => setBody(e.target.value)} maxLength={1000} placeholder={t("What happened?")} required />
          </label>
          <button type="submit" className="adm-btn primary sm" disabled={interactionMutation.isPending}>
            {interactionMutation.isPending ? t("Saving…") : t("Log interaction")}
          </button>
        </form>
        {interactionsQuery.isLoading ? (
          <LoadingBlock label={t("Loading history…")} variant="drawer" />
        ) : interactionsQuery.isError ? (
          <ErrorBlock message={errorMessage(interactionsQuery.error)} />
        ) : (interactionsQuery.data ?? []).length === 0 ? (
          <p className="adm-muted">{t("No interactions logged yet.")}</p>
        ) : (
          <ul className="adm-interactions">
            {(interactionsQuery.data ?? []).map((item) => (
              <li key={item.id}>
                <Badge tone={item.type === "support" ? "amber" : "neutral"}>
                  {INTERACTION_LABEL[item.type]}
                </Badge>
                <div>
                  {item.subject && <b>{item.subject}</b>}
                  <p>{item.body}</p>
                  <small>{formatDateTime(item.createdAt, adminLang())}</small>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="adm-panel">
        <h4>{t("Order history")}</h4>
        {orders.length === 0 ? (
          <p className="adm-muted">{t("No orders yet.")}</p>
        ) : (
          <div className="adm-mini-orders">
            {orders.map((order) => (
              <button type="button" key={order.id} onClick={() => onOpenOrder(order.id)}>
                <div>
                  <b dir="ltr">{order.orderNumber}</b>
                  <small>{formatDate(order.createdAt, adminLang())}</small>
                </div>
                <Badge tone={ORDER_STATUS_TONE[order.status]}>{ORDER_STATUS_LABEL[order.status]}</Badge>
                <strong>{formatMoney(order.total, adminLang())}</strong>
                <ChevronRight />
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function CustomerForm({
  customer,
  wilayas,
  cities,
  onCancel,
  onSaved,
}: {
  customer: Customer | null;
  wilayas: { code: string; nameFr: string }[];
  cities: { id: number; wilayaCode: string; nameFr: string }[];
  onCancel: () => void;
  onSaved: (saved: Customer) => void;
}) {
  const [fullName, setFullName] = useState(customer?.fullName ?? "");
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const [email, setEmail] = useState(customer?.email ?? "");
  const [status, setStatus] = useState<CustomerStatus>(customer?.status ?? "active");
  const [wilayaCode, setWilayaCode] = useState(customer?.wilayaCode ?? "");
  const [cityId, setCityId] = useState<number | null>(customer?.cityId ?? null);
  const [address, setAddress] = useState(customer?.address ?? "");
  const [tags, setTags] = useState((customer?.tags ?? []).join(", "));
  const [notes, setNotes] = useState(customer?.notes ?? "");
  const [error, setError] = useState("");

  const cityOptions = cities.filter((c) => c.wilayaCode === wilayaCode);

  const mutation = useMutation({
    mutationFn: (input: CustomerInput) => saveCustomer(input, customer?.id),
    onSuccess: onSaved,
    onError: (err) => setError(errorMessage(err)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const cleanPhone = normalizeAlgerianPhone(phone);
    if (fullName.trim().length < 2) return setError(t("Please enter the customer's full name."));
    if (!cleanPhone) return setError(t("Enter a valid Algerian mobile number (0X XX XX XX XX or +213…)."));
    if (email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return setError(t("Enter a valid email address."));
    const city = cityOptions.find((c) => c.id === cityId);
    mutation.mutate({
      fullName: fullName.trim(),
      phone: cleanPhone,
      email: email.trim() || null,
      wilayaCode: wilayaCode || null,
      cityId: city?.id ?? null,
      cityName: city?.nameFr ?? null,
      address: address.trim() || null,
      status,
      tags: [...new Set(tags.split(",").map((t) => t.trim()).filter(Boolean))],
      notes: notes.trim(),
    });
  }

  return (
    <form className="adm-form" onSubmit={submit}>
      <div className="adm-form-row">
        <label>
          {t("Full name *")}<input value={fullName} onChange={(e) => setFullName(e.target.value)} required autoFocus />
        </label>
        <label>
          {t("Phone *")}<input value={phone} onChange={(e) => setPhone(e.target.value)} required dir="ltr" placeholder="0550 12 34 56" />
        </label>
      </div>
      <div className="adm-form-row">
        <label>
          {t("Email")}<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} dir="ltr" />
        </label>
        <label>
          {t("Lifecycle status")}<select className="adm-select" value={status} onChange={(e) => setStatus(e.target.value as CustomerStatus)}>
            {(Object.keys(CUSTOMER_STATUS_LABEL) as CustomerStatus[]).map((value) => (
              <option key={value} value={value}>
                {CUSTOMER_STATUS_LABEL[value]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="adm-form-row">
        <label>
          {t("Wilaya")}<select
            className="adm-select"
            value={wilayaCode}
            onChange={(e) => {
              setWilayaCode(e.target.value);
              setCityId(null);
            }}
          >
            <option value="">—</option>
            {wilayas.map((w) => (
              <option key={w.code} value={w.code}>
                {w.code} — {w.nameFr}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Municipality")}<select
            className="adm-select"
            value={cityId ?? ""}
            onChange={(e) => setCityId(e.target.value ? Number(e.target.value) : null)}
            disabled={!wilayaCode}
          >
            <option value="">—</option>
            {cityOptions.map((city) => (
              <option key={city.id} value={city.id}>
                {city.nameFr}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        {t("Address")}<input value={address} onChange={(e) => setAddress(e.target.value)} />
      </label>
      <label>
        {t("Tags (comma separated)")}<input value={tags} onChange={(e) => setTags(e.target.value)} placeholder={t("Gamer, Bundle buyer, VIP")} />
      </label>
      <label>
        {t("Internal notes")}<textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {error && (
        <p className="adm-form-error" role="alert">
          {error}
        </p>
      )}
      <div className="adm-form-actions">
        <button type="button" className="adm-btn ghost" onClick={onCancel} disabled={mutation.isPending}>
          {t("Cancel")}</button>
        <button type="submit" className="adm-btn primary" disabled={mutation.isPending}>
          {mutation.isPending ? t("Saving…") : customer ? t("Save changes") : t("Create customer")}
        </button>
      </div>
    </form>
  );
}
