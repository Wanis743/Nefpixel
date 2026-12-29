import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Mail, Search, Trash2, UserMinus, UserPlus, X } from "lucide-react";
import {
  deleteSubscriber,
  fetchAllSubscribers,
  updateSubscriberStatus,
} from "../../../lib/adminApi";
import { formatDate, formatNumber, timeAgo } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import type { Subscriber, SubscriberStatus } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import { Badge, ConfirmDialog, EmptyState, ErrorBlock, KpiCard, LoadingBlock, PageHeader, Pagination } from "../ui";
import { SUBSCRIBER_STATUS_LABEL } from "../status";
import { adminLang, t } from "../i18n";
import { useAdminAuth } from "../AdminAuth";
import { CampaignsPanel, EmailSettingsOutboxPanel } from "../components/NewsletterCampaignsPanel";
import { getSubscriberConfirmLinks } from "../../../lib/adminApi";

const PAGE_SIZE = 12;
const LOCALE_LABEL: Record<string, string> = { fr: "Français", en: "English", ar: "العربية" };

export default function Newsletter() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { canManage } = useAdminAuth();
  const [topTab, setTopTab] = useState<"subscribers" | "campaigns" | "email">("subscribers");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<SubscriberStatus | "all">("all");
  const [page, setPage] = useState(1);
  const [deleteTarget, setDeleteTarget] = useState<Subscriber | null>(null);

  const query = useQuery({ queryKey: ["admin", "subscribers"], queryFn: fetchAllSubscribers });
  const confirmLinksQuery = useQuery({
    queryKey: ["admin", "subscriber-confirm-links"],
    queryFn: () => getSubscriberConfirmLinks(200),
    enabled: topTab === "subscribers" && (query.data ?? []).some((s) => s.confirmed === false),
    retry: false,
  });
  const confirmLinkMap = useMemo(
    () => new Map((confirmLinksQuery.data ?? []).map((x) => [x.id, x.confirm_url])),
    [confirmLinksQuery.data],
  );

  const statusMutation = useMutation({
    mutationFn: (input: { id: string; status: SubscriberStatus }) =>
      updateSubscriberStatus(input.id, input.status),
    onSuccess: (_data, input) => {
      toast.push(input.status === "subscribed" ? t("Subscriber reactivated.") : t("Subscriber unsubscribed."));
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (err) => toast.push(errorMessage(err), "error"),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteSubscriber(id),
    onSuccess: () => {
      toast.push(t("Subscriber removed."));
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (err) => {
      setDeleteTarget(null);
      toast.push(errorMessage(err), "error");
    },
  });

  const subscribers = query.data ?? [];
  const subscribed = subscribers.filter((s) => s.status === "subscribed");
  const unsubscribed = subscribers.filter((s) => s.status === "unsubscribed");
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return subscribers.filter((subscriber) => {
      if (filter !== "all" && subscriber.status !== filter) return false;
      if (!term) return true;
      return [subscriber.email, subscriber.source, subscriber.locale].join(" ").toLowerCase().includes(term);
    });
  }, [subscribers, filter, search]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  function exportCsv() {
    const rows = [
      ["email", "status", "locale", "source", "subscribed_at", "unsubscribed_at"],
      ...filtered.map((s) => [s.email, s.status, s.locale, s.source, s.createdAt, s.unsubscribedAt ?? ""]),
    ];
    const csv = rows
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `nefpixel-newsletter-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast.push(`${filtered.length} subscriber(s) exported.`);
  }

  const header = (
    <PageHeader
      title={t("Newsletter")}
      subtitle={t("Subscribers collected from the storefront footer and checkout.")}
      actions={
        topTab === "subscribers" ? <button type="button" className="adm-btn ghost" onClick={exportCsv} disabled={!filtered.length}>
          <Download /> {t("Export CSV")}</button>
          : undefined
      }
    />
  );

  return (
    <>
      {header}
      <div className="row wrap" style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {([
          ["subscribers", t("Subscribers")],
          ["campaigns", t("Campaigns")],
          ["email", t("Email settings & outbox")],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" className={"adm-btn sm " + (topTab === id ? "primary" : "ghost")} onClick={() => setTopTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {topTab === "campaigns" && <CampaignsPanel canManage={canManage} />}
      {topTab === "email" && <EmailSettingsOutboxPanel canManage={canManage} />}
      {topTab === "subscribers" && (
        query.isLoading ? <LoadingBlock label={t("Loading subscribers…")} variant="kpi-table" /> :
        query.isError ? <ErrorBlock message={errorMessage(query.error)} onRetry={() => void query.refetch()} /> : (
        <>
      <section className="adm-kpi-grid">
        <KpiCard label={t("Active subscribers")} value={formatNumber(subscribed.length, adminLang())} hint={t("Subscribed to updates")} />
        <KpiCard label={t("Unsubscribed")} value={formatNumber(unsubscribed.length, adminLang())} hint={t("Opted out")} />
        <KpiCard label={t("Total records")} value={formatNumber(subscribers.length, adminLang())} hint={t("All newsletter profiles")} />
        <KpiCard
          label={t("Top language")}
          value={
            subscribed.length
              ? LOCALE_LABEL[
                  Object.entries(
                    subscribed.reduce<Record<string, number>>((acc, s) => {
                      acc[s.locale] = (acc[s.locale] ?? 0) + 1;
                      return acc;
                    }, {}),
                  ).sort((a, b) => b[1] - a[1])[0][0]
                ] ?? "—"
              : "—"
          }
          hint={t("Preferred locale")}
        />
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
              placeholder={t("Search email, source or locale…")}
              aria-label={t("Search subscribers")}
            />
            {search && (
              <button type="button" aria-label={t("Clear search")} onClick={() => setSearch("")}>
                <X />
              </button>
            )}
          </div>
          <div className="adm-filter-pills">
            {(["all", "subscribed", "unsubscribed"] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={"adm-filter-pill " + (filter === value ? "active" : "")}
                onClick={() => {
                  setFilter(value);
                  setPage(1);
                }}
              >
                {value === "all" ? t("All") : SUBSCRIBER_STATUS_LABEL[value]}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="adm-card adm-table-card">
        {visible.length === 0 ? (
          <EmptyState icon={<Mail />} title={t("No subscribers found")} message={t("New footer sign-ups will appear here automatically.")} />
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("Email")}</th>
                  <th>{t("Language")}</th>
                  <th>{t("Source")}</th>
                  <th>{t("Status")}</th>
                  <th>{t("Joined")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map((subscriber) => (
                  <tr key={subscriber.id}>
                    <td>
                      <b dir="ltr">{subscriber.email}</b>
                    </td>
                    <td>{LOCALE_LABEL[subscriber.locale] ?? subscriber.locale}</td>
                    <td>
                      <Badge tone="neutral">{subscriber.source}</Badge>
                    </td>
                    <td>
                      <Badge tone={subscriber.status === "subscribed" ? "green" : "gray"}>
                        {SUBSCRIBER_STATUS_LABEL[subscriber.status]}
                      </Badge>
                      {subscriber.confirmed === false && <Badge tone="amber">{t("Unconfirmed")}</Badge>}
                    </td>
                    <td>
                      <b>{formatDate(subscriber.createdAt, adminLang())}</b>
                      <small>{timeAgo(subscriber.createdAt, adminLang())}</small>
                    </td>
                    <td className="adm-cell-actions">
                      <button
                        type="button"
                        className="adm-btn ghost sm"
                        disabled={statusMutation.isPending}
                        onClick={() =>
                          statusMutation.mutate({
                            id: subscriber.id,
                            status: subscriber.status === "subscribed" ? "unsubscribed" : "subscribed",
                          })
                        }
                      >
                        {subscriber.status === "subscribed" ? (
                          <>
                            <UserMinus /> {t("Unsubscribe")}</>
                        ) : (
                          <>
                            <UserPlus /> {t("Resubscribe")}</>
                        )}
                      </button>
                      {subscriber.confirmed === false && confirmLinkMap.get(subscriber.id) && (
                        <button
                          type="button"
                          className="adm-btn ghost sm"
                          onClick={() => {
                            void navigator.clipboard.writeText(confirmLinkMap.get(subscriber.id)!).then(
                              () => toast.push(t("Confirmation link copied.")),
                              () => toast.push(confirmLinkMap.get(subscriber.id)!),
                            );
                          }}
                        >
                          {t("Copy confirm link")}
                        </button>
                      )}
                      <button type="button" className="adm-icon-btn danger" aria-label={`Delete ${subscriber.email}`} onClick={() => setDeleteTarget(subscriber)}>
                        <Trash2 />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={currentPage} pageCount={pageCount} total={filtered.length} onChange={setPage} />
      </div>
        </>
        )
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t("Delete subscriber?")}
        message={t("{email} will be permanently removed from the newsletter list.", { email: deleteTarget?.email ?? "" })}
        confirmLabel={t("Delete subscriber")}
        busy={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
      />
    </>
  );
}
