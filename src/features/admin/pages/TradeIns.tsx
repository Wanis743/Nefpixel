import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, MessageCircle, RefreshCw, Sparkles } from "lucide-react";
import { fetchTradeIns, updateTradeInRequest } from "../../../lib/adminExtrasApi";
import type { TradeInRequest } from "../../../lib/types";
import { useAdminAuth } from "../AdminAuth";
import { Badge, Drawer, EmptyState, LoadingBlock, PageHeader, Pagination } from "../ui";
import { useToast } from "../../../components/Toast";
import { errorMessage } from "../../../lib/supabase";
import { formatMoney, formatDateTime } from "../../../lib/format";
import { adminLang, t } from "../i18n";
import { safeImageUrl } from "../../../lib/security";

const STATUSES = ["", "submitted", "reviewing", "offered", "accepted", "completed", "rejected"] as const;

export default function TradeInsPage() {
  const { canManage } = useAdminAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [page, setPage] = useState(1);
  const [active, setActive] = useState<TradeInRequest | null>(null);

  const [offerAmount, setOfferAmount] = useState("");
  const [statusDraft, setStatusDraft] = useState("");
  const [custNote, setCustNote] = useState("");
  const [intNote, setIntNote] = useState("");
  const [busy, setBusy] = useState(false);

  const q = useQuery({ queryKey: ["admin", "trade-ins", statusFilter], queryFn: () => fetchTradeIns(statusFilter) });

  function openItem(item: TradeInRequest) {
    setActive(item);
    setOfferAmount(item.offer_amount !== null ? String(item.offer_amount) : "");
    setStatusDraft(item.status);
    setCustNote(item.customer_note || "");
    setIntNote(item.internal_note || "");
  }

  async function save(issuePromo = false) {
    if (!active) return;
    setBusy(true);
    try {
      await updateTradeInRequest({
        id: active.id,
        status: statusDraft,
        offerAmount: canManage ? (offerAmount.trim() === "" ? null : Math.max(0, Number(offerAmount))) : null,
        customerNote: custNote,
        internalNote: intNote,
        issuePromo: canManage && issuePromo,
      });
      void qc.invalidateQueries({ queryKey: ["admin", "trade-ins"] });
      toast.push(issuePromo ? t("Promo code generated!") : t("Saved."));
      setActive(null);
    } catch (err) {
      toast.push(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  }

  const pageSize = 20;
  const items = q.data || [];
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const visible = items.slice((page - 1) * pageSize, page * pageSize);

  const condLabel = (c: string) =>
    c === "used_working" ? t("Working — normal wear") : c === "used_cosmetic" ? t("Working — scratches") : t("Faulty / for parts");

  return (
    <div>
      <PageHeader
        title={t("Trade-in requests")}
        subtitle={t("Review customer trade-in submissions, send buyback offers and convert them into single-use promo codes.")}
        actions={
          <button type="button" className="adm-btn ghost" onClick={() => void q.refetch()}>
            <RefreshCw size={14} /> {t("Refresh")}
          </button>
        }
      />

      <div className="row wrap" style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
        {STATUSES.map((st) => (
          <button key={st || "all"} type="button" className={"adm-btn sm " + (statusFilter === st ? "primary" : "ghost")} onClick={() => { setStatusFilter(st); setPage(1); }}>
            {st === "" ? t("All") : st}
          </button>
        ))}
      </div>

      {q.isLoading ? (
        <LoadingBlock label={t("Loading…")} />
      ) : !items.length ? (
        <EmptyState title={t("No trade-in requests yet")} message={t("Customers submit their items from /reprise.")} />
      ) : (
        <div className="adm-card adm-table-card">
          <div className="adm-table-wrap" style={{ overflowX: "auto" }}>
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("Reference")}</th>
                  <th>{t("Customer")}</th>
                  <th>{t("Item")}</th>
                  <th>{t("Condition")}</th>
                  <th>{t("Offer")}</th>
                  <th>{t("Status")}</th>
                  <th>{t("Date")}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {visible.map((it) => (
                  <tr key={it.id}>
                    <td><b dir="ltr">{it.reference}</b></td>
                    <td><div>{it.full_name}</div><small dir="ltr">{it.phone}</small></td>
                    <td>
                      <b>{it.brand_model}</b>
                      <div className="adm-muted"><small>{it.item_type}{it.images.length ? ` · ${it.images.length} photo(s)` : ""}</small></div>
                    </td>
                    <td><small>{condLabel(it.condition_grade)}</small></td>
                    <td>{it.offer_amount !== null ? formatMoney(Number(it.offer_amount), adminLang()) : "—"}</td>
                    <td><Badge tone={it.status === "offered" ? "green" : it.status === "rejected" ? "gray" : "amber"}>{it.status}</Badge></td>
                    <td><small>{formatDateTime(it.created_at, adminLang())}</small></td>
                    <td><button type="button" className="adm-btn ghost sm" onClick={() => openItem(it)}>{t("Open")}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageCount={pageCount} total={items.length} onChange={setPage} />
        </div>
      )}

      <Drawer open={Boolean(active)} onClose={() => setActive(null)} title={active ? `${active.reference} — ${active.brand_model}` : ""} subtitle={active ? `${active.full_name} · ${active.phone}` : undefined}>
        {active && (
          <div className="adm-form" style={{ display: "grid", gap: 12 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <Badge tone="gray">{active.item_type}</Badge>
              <Badge tone="amber">{condLabel(active.condition_grade)}</Badge>
              {active.age_text && <small className="adm-muted">{active.age_text}</small>}
            </div>
            {active.defects && <div className="adm-card" style={{ padding: 10 }}><b>{t("Defects / notes")}:</b> {active.defects}</div>}
            {active.images.length > 0 ? (
              <div className="row wrap" style={{ gap: 8 }}>
                {active.images.map((u) => {
                  const s = safeImageUrl(u);
                  return s ? (
                    <a key={s} href={s} target="_blank" rel="noopener noreferrer">
                      <img src={s} alt="" style={{ width: 110, height: 110, objectFit: "cover", borderRadius: 8, border: "1px solid #ddd" }} />
                    </a>
                  ) : null;
                })}
              </div>
            ) : (
              <small className="adm-hint">{t("No photos attached — request photos from customer before final offer.")}</small>
            )}

            <label>{t("Status")}
              <select value={statusDraft} onChange={(e) => setStatusDraft(e.target.value)}>
                {STATUSES.filter(Boolean).map((st) => <option key={st} value={st}>{st}</option>)}
              </select>
            </label>
            <label>{t("Buyback offer amount (DZD)")}<input type="number" min={0} value={offerAmount} disabled={!canManage} onChange={(e) => setOfferAmount(e.target.value)} placeholder="35000" /></label>
            <label>{t("Customer note (visible to customer on lookup)")}<textarea rows={3} value={custNote} onChange={(e) => setCustNote(e.target.value)} maxLength={800} /></label>
            <label>{t("Internal staff note (never public)")}<textarea rows={2} value={intNote} onChange={(e) => setIntNote(e.target.value)} maxLength={1000} /></label>

            {active.offer_promo_code && (
              <div className="adm-card" style={{ padding: 12 }}>
                <small>{t("Active promo code issued")}:</small>
                <div style={{ fontSize: 18, fontWeight: 900, direction: "ltr" }}>{active.offer_promo_code}</div>
                <button type="button" className="adm-btn ghost sm" onClick={() => { void navigator.clipboard.writeText(active.offer_promo_code!).then(() => toast.push(t("Copied."))); }}>{t("Copy code")}</button>
              </div>
            )}

            <div className="row wrap" style={{ gap: 8 }}>
              <button type="button" className="adm-btn primary" disabled={busy} onClick={() => void save(false)}>{busy ? t("Saving…") : t("Save changes")}</button>
              {canManage && (
                <button type="button" className="adm-btn primary" disabled={busy} onClick={() => void save(true)} title={t("Creates a single-use fixed promo code equal to the buyback offer")}>
                  <Sparkles size={14} /> {t("Save & generate promo code")}
                </button>
              )}
              {active.offer_amount !== null && (
                <button
                  type="button"
                  className="adm-btn ghost"
                  onClick={() => {
                    const wa = "https://wa.me/" + active.phone.replace(/^0/, "213") + "?text=" + encodeURIComponent(
                      `Bonjour ${active.full_name}, concernant votre reprise ${active.reference} (${active.brand_model}), nous vous proposons ${Math.round(Number(active.offer_amount))} DA` +
                      (active.offer_promo_code ? ` — code promo: ${active.offer_promo_code}` : "") + ".",
                    );
                    window.open(wa, "_blank", "noopener,noreferrer");
                  }}
                >
                  <MessageCircle size={14} /> WhatsApp
                </button>
              )}
            </div>
            <small className="adm-hint"><ArrowLeftRight size={12} /> {t("Offer generation and promo codes require manager role. WhatsApp links open manually (never auto-sent).")}</small>
          </div>
        )}
      </Drawer>
    </div>
  );
}
