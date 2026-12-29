import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, Play, Plus, RefreshCw, Send, Trash2, XCircle } from "lucide-react";
import type { NewsletterCampaign } from "../../../lib/types";
import {
  cancelCampaign,
  countCampaignRecipients,
  createTestDelivery,
  deleteCampaign,
  getEmailSettings,
  invokeNewsletterWorker,
  listCampaignDeliveries,
  listCampaigns,
  listEmailOutbox,
  saveCampaign,
  saveEmailSettings,
  startCampaign,
} from "../../../lib/adminApi";
import { formatDateTime, formatNumber } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import { useToast } from "../../../components/Toast";
import { Badge, ConfirmDialog, Drawer, EmptyState, KpiCard, LoadingBlock } from "../ui";
import { adminLang, t } from "../i18n";

const LANGS: { code: string; label: string; dir: "ltr" | "rtl" }[] = [
  { code: "fr", label: "Français", dir: "ltr" },
  { code: "en", label: "English", dir: "ltr" },
  { code: "ar", label: "العربية", dir: "rtl" },
];

function campStatusLabel(st: string): string {
  const map: Record<string, string> = {
    draft: t("Draft"),
    scheduled: t("Scheduled"),
    sending: t("Sending"),
    sent: t("Sent"),
    cancelled: t("Cancelled"),
  };
  return map[st] || st;
}

const STATUS_TONE: Record<string, "neutral" | "pink" | "green" | "amber" | "red"> = {
  draft: "neutral",
  scheduled: "amber",
  sending: "pink",
  sent: "green",
  cancelled: "red",
};

export function CampaignsPanel({ canManage }: { canManage: boolean }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<NewsletterCampaign | null>(null);
  const [deliveriesFor, setDeliveriesFor] = useState<NewsletterCampaign | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [pumpingId, setPumpingId] = useState<string | null>(null);
  const [pumpProgress, setPumpProgress] = useState<{ processed: number; remaining: number } | null>(null);

  const campaignsQuery = useQuery({
    queryKey: ["admin", "newsletter-campaigns"],
    queryFn: listCampaigns,
    retry: false,
    refetchInterval: 15_000,
  });
  const emailSettingsQuery = useQuery({
    queryKey: ["admin", "email-settings"],
    queryFn: getEmailSettings,
    retry: false,
  });

  const campaigns = campaignsQuery.data ?? [];
  const emailMode = emailSettingsQuery.data?.mode || "log";

  async function pumpCampaign(campaignId: string) {
    setPumpingId(campaignId);
    setPumpProgress(null);
    let totalProcessed = 0;
    try {
      for (let iter = 0; iter < 40; iter++) {
        const res = await invokeNewsletterWorker({ mode: "batch", campaign_id: campaignId });
        if (!res.ok && res.error) throw new Error(res.error);
        totalProcessed += Number(res.processed || 0);
        setPumpProgress({ processed: totalProcessed, remaining: Number(res.remaining || 0) });
        void campaignsQuery.refetch();
        if (res.done || Number(res.remaining || 0) <= 0) break;
      }
      void qc.invalidateQueries({ queryKey: ["admin", "newsletter-campaigns"] });
      toast.push(t("Campaign worker finished — processed {n} messages ({mode} mode).", { n: totalProcessed, mode: emailMode }));
    } catch (err) {
      toast.push(errorMessage(err), "error");
    } finally {
      setPumpingId(null);
    }
  }

  async function handleSendNow(c: NewsletterCampaign) {
    if (!canManage || pumpingId) return;
    setPumpingId(c.id);
    try {
      if (c.status === "draft" || c.status === "scheduled") {
        await startCampaign(c.id);
      }
      setPumpingId(null);
      await pumpCampaign(c.id);
    } catch (err) {
      setPumpingId(null);
      toast.push(errorMessage(err), "error");
    }
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="row wrap" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div className="row" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <Badge tone={emailMode === "live" ? "green" : "amber"}>
            {emailMode === "live" ? t("Live sending via Resend") : t("Log mode — emails recorded in outbox, nothing sent externally")}
          </Badge>
          {!canManage && <span className="adm-hint">{t("Campaign creation & sending requires manager permissions.")}</span>}
        </div>
        {canManage && (
          <button type="button" className="adm-btn primary" onClick={() => { setEditTarget(null); setEditOpen(true); }}>
            <Plus size={15} /> {t("New campaign")}
          </button>
        )}
      </div>

      <section className="adm-kpi-grid">
        <KpiCard label={t("Total campaigns")} value={formatNumber(campaigns.length, adminLang())} />
        <KpiCard label={t("Sending now")} value={formatNumber(campaigns.filter((c) => c.status === "sending").length, adminLang())} />
        <KpiCard label={t("Scheduled")} value={formatNumber(campaigns.filter((c) => c.status === "scheduled").length, adminLang())} />
        <KpiCard label={t("Sent")} value={formatNumber(campaigns.filter((c) => c.status === "sent").length, adminLang())} />
      </section>

      {campaignsQuery.isLoading ? (
        <LoadingBlock label={t("Loading campaigns…")} />
      ) : campaignsQuery.isError ? (
        <div className="adm-card" style={{ padding: 14 }}>
          <p className="adm-form-error">{errorMessage(campaignsQuery.error)}</p>
          <small className="adm-hint">{t("Apply the platform DB migrations to enable newsletter campaigns.")}</small>
        </div>
      ) : campaigns.length === 0 ? (
        <EmptyState title={t("No newsletter campaigns yet")} message={t("Create your first campaign with localized subjects and body text per language, segment subscribers and schedule or send it.")} />
      ) : (
        <div className="adm-card adm-table-card">
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("Campaign")}</th>
                  <th>{t("Status")}</th>
                  <th>{t("Progress")}</th>
                  <th>{t("Audience")}</th>
                  <th>{t("Schedule")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {campaigns.map((c) => {
                  const pct = c.total_recipients ? Math.round(((c.sent_count + c.failed_count) / c.total_recipients) * 100) : 0;
                  const isPumping = pumpingId === c.id;
                  return (
                    <tr key={c.id}>
                      <td>
                        <b>{c.title}</b>
                        <small className="adm-hint" style={{ display: "block" }}>{c.subjects.fr || c.subjects.en}</small>
                      </td>
                      <td>
                        <Badge tone={STATUS_TONE[c.status] || "neutral"}>{campStatusLabel(c.status)}</Badge>
                        {c.mode === "log" && (c.status === "sent" || c.status === "sending") && <small className="adm-hint" style={{ display: "block" }}>log</small>}
                      </td>
                      <td>
                        <b>{c.sent_count}</b> / {c.total_recipients}
                        {c.failed_count > 0 && <small style={{ color: "#c62828", display: "block" }}>{t("{n} failed", { n: c.failed_count })}</small>}
                        <progress value={pct} max={100} style={{ width: 90, height: 5, display: "block", marginTop: 3 }} />
                        {isPumping && pumpProgress && <small className="adm-hint">{t("Working… {n} done", { n: pumpProgress.processed })}</small>}
                      </td>
                      <td><small>{c.segment.locale && c.segment.locale !== "all" ? c.segment.locale.toUpperCase() : t("All locales")} · {c.segment.source || "all"}</small></td>
                      <td><small>{c.scheduled_at ? formatDateTime(c.scheduled_at, adminLang()) : c.sent_count || c.status === "sent" ? (c.started_at ? formatDateTime(c.started_at, adminLang()) : "—") : "—"}</small></td>
                      <td className="adm-cell-actions">
                        <button type="button" className="adm-btn ghost sm" onClick={() => setDeliveriesFor(c)}>{t("Deliveries")}</button>
                        {canManage && (c.status === "draft" || c.status === "scheduled") && (
                          <>
                            <button type="button" className="adm-btn ghost sm" onClick={() => { setEditTarget(c); setEditOpen(true); }}>{t("Edit")}</button>
                            <button type="button" className="adm-btn primary sm" disabled={Boolean(pumpingId)} onClick={() => void handleSendNow(c)}>
                              <Play size={12} /> {t("Send now")}
                            </button>
                          </>
                        )}
                        {canManage && c.status === "sending" && (
                          <button type="button" className="adm-btn primary sm" disabled={isPumping} onClick={() => void pumpCampaign(c.id)}>
                            {isPumping ? t("Sending…") : t("Continue sending")}
                          </button>
                        )}
                        {canManage && (c.status === "draft" || c.status === "scheduled" || c.status === "sending") && (
                          <button
                            type="button"
                            className="adm-icon-btn"
                            aria-label={t("Cancel campaign")}
                            onClick={async () => {
                              try {
                                await cancelCampaign(c.id);
                                void campaignsQuery.refetch();
                              } catch (e) {
                                toast.push(errorMessage(e), "error");
                              }
                            }}
                          >
                            <XCircle size={14} />
                          </button>
                        )}
                        {canManage && (c.status === "draft" || c.status === "scheduled" || c.status === "cancelled") && (
                          <button type="button" className="adm-icon-btn danger" aria-label={t("Delete campaign")} onClick={() => setDeleteId(c.id)}>
                            <Trash2 size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <CampaignEditorDrawer
        open={editOpen}
        campaign={editTarget}
        canManage={canManage}
        onClose={() => setEditOpen(false)}
        onSaved={() => {
          setEditOpen(false);
          void campaignsQuery.refetch();
        }}
        onStartAndPump={(id) => {
          setEditOpen(false);
          void campaignsQuery.refetch().then(() => pumpCampaign(id));
        }}
      />

      <CampaignDeliveriesDrawer campaign={deliveriesFor} onClose={() => setDeliveriesFor(null)} />

      <ConfirmDialog
        open={Boolean(deleteId)}
        title={t("Delete campaign?")}
        message={t("This deletes the draft campaign and its queued delivery records. Sent campaigns are never deleted.")}
        confirmLabel={t("Delete")}
        onCancel={() => setDeleteId(null)}
        onConfirm={async () => {
          if (!deleteId) return;
          try {
            await deleteCampaign(deleteId);
            setDeleteId(null);
            void campaignsQuery.refetch();
          } catch (e) {
            toast.push(errorMessage(e), "error");
          }
        }}
      />
    </div>
  );
}

function renderBoldText(text: string) {
  const parts = String(text || "").split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
      <strong key={idx}>{part.slice(2, -2)}</strong>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

function CampaignEditorDrawer({
  open,
  campaign,
  canManage,
  onClose,
  onSaved,
  onStartAndPump,
}: {
  open: boolean;
  campaign: NewsletterCampaign | null;
  canManage: boolean;
  onClose: () => void;
  onSaved: () => void;
  onStartAndPump: (campaignId: string) => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [subjects, setSubjects] = useState<Record<string, string>>({ fr: "", en: "", ar: "" });
  const [bodies, setBodies] = useState<Record<string, string>>({ fr: "", en: "", ar: "" });
  const [ctaLabels, setCtaLabels] = useState<Record<string, string>>({ fr: "", en: "", ar: "" });
  const [ctaUrl, setCtaUrl] = useState("");
  const [localeSeg, setLocaleSeg] = useState("all");
  const [sourceSeg, setSourceSeg] = useState("all");
  const [scheduledLocal, setScheduledLocal] = useState("");
  const [editLang, setEditLang] = useState("fr");
  const [previewLang, setPreviewLang] = useState("fr");
  const [recCount, setRecCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [testBusy, setTestBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setTitle(campaign?.title || "");
    setSubjects({ fr: "", en: "", ar: "", ...(campaign?.subjects || {}) });
    setBodies({ fr: "", en: "", ar: "", ...(campaign?.bodies || {}) });
    setCtaLabels({ fr: "", en: "", ar: "", ...(campaign?.cta_labels || {}) });
    setCtaUrl(campaign?.cta_url || "");
    setLocaleSeg(campaign?.segment?.locale || "all");
    setSourceSeg(campaign?.segment?.source || "all");
    setScheduledLocal(campaign?.scheduled_at ? new Date(campaign.scheduled_at).toISOString().slice(0, 16) : "");
    setEditLang("fr");
    setPreviewLang("fr");
    setError("");
  }, [open, campaign]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      countCampaignRecipients({ locale: localeSeg, source: sourceSeg })
        .then((n) => { if (!cancelled) setRecCount(n); })
        .catch(() => { if (!cancelled) setRecCount(null); });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [open, localeSeg, sourceSeg]);

  async function persist(): Promise<string> {
    const saved = await saveCampaign({
      ...(campaign ? { id: campaign.id } : {}),
      title: title.trim() || "Newsletter",
      subjects,
      bodies,
      cta_labels: ctaLabels,
      cta_url: ctaUrl.trim(),
      segment: { locale: localeSeg, source: sourceSeg },
      scheduled_at: scheduledLocal ? new Date(scheduledLocal).toISOString() : null,
    });
    return saved.id;
  }

  function validate(): boolean {
    if (!title.trim()) return setError(t("Enter a campaign title.")), false;
    if (!(subjects.fr || subjects.en || subjects.ar || "").trim()) return setError(t("Enter at least one email subject.")), false;
    if (!(bodies.fr || bodies.en || bodies.ar || "").trim()) return setError(t("Enter email body text.")), false;
    setError("");
    return true;
  }

  async function handleSave() {
    if (!validate() || busy) return;
    setBusy(true);
    try {
      await persist();
      toast.push(scheduledLocal ? t("Campaign scheduled.") : t("Campaign draft saved."));
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAndSend() {
    if (!validate() || busy) return;
    setBusy(true);
    try {
      // Save as draft (clear schedule) then start immediately.
      const id = await (async () => {
        const saved = await saveCampaign({
          ...(campaign ? { id: campaign.id } : {}),
          title: title.trim() || "Newsletter",
          subjects, bodies, cta_labels: ctaLabels, cta_url: ctaUrl.trim(),
          segment: { locale: localeSeg, source: sourceSeg },
          scheduled_at: null,
        });
        return saved.id;
      })();
      onStartAndPump(id);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  async function sendTest() {
    if (!testEmail.trim()) return setError(t("Enter a test recipient email."));
    setTestBusy(true);
    setError("");
    try {
      const lang = editLang in subjects ? editLang : "fr";
      const subj = subjects[lang] || subjects.fr || subjects.en || "Test NEFPIXEL";
      const body = bodies[lang] || bodies.fr || bodies.en || "Test body";
      const created = await createTestDelivery({ email: testEmail.trim(), subject: subj, body, locale: lang });
      const res = await invokeNewsletterWorker({ mode: "test", delivery_id: created.id });
      if (!res.ok) throw new Error(res.error || "Test email failed");
      toast.push(
        res.mode === "live"
          ? t("Test email sent via Resend.")
          : t("Test email recorded in Outbox (log mode — configure Resend API key for live delivery)."),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setTestBusy(false);
    }
  }

  const pl = previewLang === "ar" ? "ar" : previewLang === "en" ? "en" : "fr";
  const previewBody = bodies[pl] || bodies.en || bodies.fr || "";
  const previewSubj = subjects[pl] || subjects.en || subjects.fr || "";

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={campaign ? t("Edit campaign") : t("New newsletter campaign")}
      subtitle={t("Only confirmed, subscribed recipients matching the segment receive the campaign. Unsubscribed or unconfirmed addresses are always excluded.")}
      wide
      footer={
        <div className="adm-form-actions" style={{ flexWrap: "wrap" }}>
          <button type="button" className="adm-btn ghost" onClick={onClose}>{t("Close")}</button>
          <button type="button" className="adm-btn ghost" disabled={busy || !canManage} onClick={() => void handleSave()}>
            {scheduledLocal ? t("Save scheduled") : t("Save draft")}
          </button>
          <button type="button" className="adm-btn primary" disabled={busy || !canManage} onClick={() => void handleSaveAndSend()}>
            <Send size={14} /> {t("Save & send now")}
          </button>
        </div>
      }
    >
      <div style={{ display: "grid", gap: 12 }}>
        <label style={{ display: "grid", gap: 4 }}>{t("Internal campaign name")}<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder={t("e.g. January GPU deals")} /></label>

        <div className="adm-card" style={{ padding: 12, display: "grid", gap: 8 }}>
          <b>{t("Audience segment")}</b>
          <div className="row" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <select value={localeSeg} onChange={(e) => setLocaleSeg(e.target.value)} aria-label={t("Locale segment")}>
              <option value="all">{t("All locales")}</option>
              <option value="fr">Français</option>
              <option value="en">English</option>
              <option value="ar">العربية</option>
            </select>
            <select value={sourceSeg} onChange={(e) => setSourceSeg(e.target.value)} aria-label={t("Source segment")}>
              <option value="all">{t("All sources")}</option>
              <option value="footer">{t("Footer sign-up")}</option>
              <option value="checkout">{t("Checkout")}</option>
              <option value="admin">{t("Admin")}</option>
            </select>
            <Badge tone="green">{recCount !== null ? t("{n} eligible recipients", { n: recCount }) : t("Counting…")}</Badge>
          </div>
          <label style={{ display: "grid", gap: 4, maxWidth: 320 }}>
            {t("Schedule send (optional — leave empty for draft / send now)")}
            <input type="datetime-local" value={scheduledLocal} onChange={(e) => setScheduledLocal(e.target.value)} />
          </label>
        </div>

        <div className="row" style={{ display: "flex", gap: 6 }}>
          {LANGS.map((l) => (
            <button key={l.code} type="button" className={"adm-btn sm " + (editLang === l.code ? "primary" : "ghost")} onClick={() => setEditLang(l.code)}>
              {l.label} {(subjects[l.code] || bodies[l.code]) ? "✓" : ""}
            </button>
          ))}
          <small className="adm-hint" style={{ alignSelf: "center" }}>{t("Missing translations fall back to English or French automatically.")}</small>
        </div>

        <label style={{ display: "grid", gap: 4 }}>
          {t("Email subject")} ({editLang})
          <input value={subjects[editLang] || ""} onChange={(e) => setSubjects({ ...subjects, [editLang]: e.target.value })} maxLength={200} dir={LANGS.find((x) => x.code === editLang)?.dir} />
        </label>
        <label style={{ display: "grid", gap: 4 }}>
          {t("Body text (paragraph breaks supported, **bold** supported)")}
          <textarea rows={6} value={bodies[editLang] || ""} onChange={(e) => setBodies({ ...bodies, [editLang]: e.target.value })} dir={LANGS.find((x) => x.code === editLang)?.dir} />
        </label>
        <div className="adm-form-row" style={{ display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: 10 }}>
          <label>{t("Button label (optional)")}<input value={ctaLabels[editLang] || ""} onChange={(e) => setCtaLabels({ ...ctaLabels, [editLang]: e.target.value })} maxLength={80} /></label>
          <label>{t("Button link URL (https:// or /path)")}<input value={ctaUrl} onChange={(e) => setCtaUrl(e.target.value)} dir="ltr" placeholder="https://nefpixel.vercel.app/c/cartes-graphiques" /></label>
        </div>

        <div className="adm-card" style={{ padding: 12, display: "grid", gap: 8 }}>
          <div className="row" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <b style={{ fontSize: 13 }}><Eye size={14} style={{ verticalAlign: "middle" }} /> {t("Safe preview")}</b>
            <select value={previewLang} onChange={(e) => setPreviewLang(e.target.value)} aria-label={t("Preview language")}>
              <option value="fr">FR</option><option value="en">EN</option><option value="ar">AR</option>
            </select>
          </div>
          <div dir={pl === "ar" ? "rtl" : "ltr"} style={{ background: "#f6f6f8", borderRadius: 8, padding: 14 }}>
            <small style={{ color: "#ee2367", fontWeight: 800 }}>NEFPIXEL</small>
            <h4 style={{ margin: "6px 0 10px" }}>{previewSubj || "—"}</h4>
            {previewBody.split(/\n\s*\n/).map((para, i) => (
              <p key={i} style={{ margin: "0 0 10px", lineHeight: 1.6, fontSize: 14 }}>{renderBoldText(para)}</p>
            ))}
            {ctaLabels[pl] && <span className="adm-btn primary sm">{ctaLabels[pl]}</span>}
          </div>
        </div>

        {canManage && (
          <div className="adm-card" style={{ padding: 12, display: "grid", gap: 6 }}>
            <b style={{ fontSize: 13 }}>{t("Send a test email")}</b>
            <div className="row" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <input type="email" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} placeholder="you@example.dz" dir="ltr" style={{ flex: "1 1 220px" }} />
              <button type="button" className="adm-btn ghost sm" disabled={testBusy} onClick={() => void sendTest()}>
                {testBusy ? t("Sending…") : t("Send test")}
              </button>
            </div>
          </div>
        )}
        {error && <p className="adm-form-error" role="alert">{error}</p>}
      </div>
    </Drawer>
  );
}

function CampaignDeliveriesDrawer({ campaign, onClose }: { campaign: NewsletterCampaign | null; onClose: () => void }) {
  const [statusFilter, setStatusFilter] = useState("");
  const listQuery = useQuery({
    queryKey: ["admin", "campaign-deliveries", campaign?.id, statusFilter],
    queryFn: () => listCampaignDeliveries(campaign!.id, statusFilter),
    enabled: Boolean(campaign),
  });

  return (
    <Drawer open={Boolean(campaign)} onClose={onClose} title={campaign ? `${t("Deliveries")} — ${campaign.title}` : t("Deliveries")} wide>
      <div style={{ display: "grid", gap: 10 }}>
        <div className="row" style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label={t("Delivery status filter")}>
            <option value="">{t("All statuses")}</option>
            <option value="queued">{t("Queued")}</option>
            <option value="sent">{t("Sent")}</option>
            <option value="failed">{t("Failed")}</option>
            <option value="skipped">{t("Skipped")}</option>
          </select>
          <button type="button" className="adm-icon-btn" aria-label={t("Refresh")} onClick={() => void listQuery.refetch()}><RefreshCw size={14} /></button>
        </div>
        {listQuery.isLoading ? (
          <LoadingBlock label={t("Loading…")} />
        ) : !(listQuery.data || []).length ? (
          <p className="adm-hint">{t("No delivery records for this filter.")}</p>
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{t("Email")}</th><th>{t("Status")}</th><th>{t("Attempts")}</th><th>{t("Error")}</th></tr></thead>
              <tbody>
                {(listQuery.data || []).map((d) => (
                  <tr key={d.id}>
                    <td dir="ltr">{d.email}</td>
                    <td><Badge tone={d.status === "sent" ? "green" : d.status === "failed" ? "red" : "neutral"}>{d.status}</Badge></td>
                    <td>{d.attempts}</td>
                    <td><small>{d.error || "—"}</small></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Drawer>
  );
}

export function EmailSettingsOutboxPanel({ canManage }: { canManage: boolean }) {
  const toast = useToast();
  const qc = useQueryClient();
  const settingsQuery = useQuery({ queryKey: ["admin", "email-settings"], queryFn: getEmailSettings, retry: false });
  const outboxQuery = useQuery({ queryKey: ["admin", "email-outbox"], queryFn: () => listEmailOutbox(60), retry: false });
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState("");

  const s = settingsQuery.data;
  const [loaded, setLoaded] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [fromEmail, setFromEmail] = useState("");
  const [fromName, setFromName] = useState("NEFPIXEL");
  const [replyTo, setReplyTo] = useState("");
  const [siteOrigin, setSiteOrigin] = useState("https://nefpixel.vercel.app");
  const [doubleOptIn, setDoubleOptIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (s && !loaded) {
      setEnabled(s.enabled);
      setFromEmail(s.from_email);
      setFromName(s.from_name || "NEFPIXEL");
      setReplyTo(s.reply_to);
      setSiteOrigin(s.site_origin || "https://nefpixel.vercel.app");
      setDoubleOptIn(s.double_opt_in);
      setLoaded(true);
    }
  }, [s, loaded]);

  async function save() {
    if (!canManage) return;
    setBusy(true);
    setError("");
    try {
      await saveEmailSettings({
        enabled, from_email: fromEmail.trim(), from_name: fromName.trim(), reply_to: replyTo.trim(),
        site_origin: siteOrigin.trim(), double_opt_in: doubleOptIn, api_key: apiKey.trim() || undefined,
      });
      setApiKey("");
      void qc.invalidateQueries({ queryKey: ["admin", "email-settings"] });
      void qc.invalidateQueries({ queryKey: ["storefront"] });
      toast.push(t("Email delivery settings saved."));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <section className="adm-card adm-form-card">
        <div className="adm-card-head">
          <div>
            <h3>{t("Email delivery (Resend) & double opt-in")}</h3>
            <p>{t("Until a Resend API key is saved and live sending enabled, everything runs in safe log mode: emails are rendered and saved in the outbox below for inspection without sending externally.")}</p>
          </div>
        </div>
        <div className="row wrap" style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          {s ? (
            <Badge tone={s.mode === "live" ? "green" : "amber"}>
              {s.mode === "live" ? t("Live mode — Resend active") : t("Log mode — dry run")}
            </Badge>
          ) : null}
          {s?.has_api_key && <Badge tone="green">{t("API key saved (hidden)")}</Badge>}
          {!canManage && <span className="adm-hint">{t("Email provider settings are manager-only.")}</span>}
        </div>

        {settingsQuery.isError ? (
          <p className="adm-form-error">{errorMessage(settingsQuery.error)}</p>
        ) : (
          <div className="adm-form" style={{ display: "grid", gap: 10 }}>
            <label className="adm-check-row">
              <input type="checkbox" disabled={!canManage} checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              {t("Enable live external email sending via Resend")}
            </label>
            <div className="adm-form-row" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
              <label>
                {t("Resend API key")} {s?.has_api_key ? `(✓ ${t("saved")})` : ""}
                <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} dir="ltr" placeholder={s?.has_api_key ? t("Leave blank to keep saved key") : "re_..."} autoComplete="new-password" disabled={!canManage} />
              </label>
              <label>{t("From email (verified sender domain)")}<input type="email" value={fromEmail} onChange={(e) => setFromEmail(e.target.value)} dir="ltr" placeholder="newsletter@nefpixel.dz" disabled={!canManage} /></label>
              <label>{t("From display name")}<input value={fromName} onChange={(e) => setFromName(e.target.value)} maxLength={80} disabled={!canManage} /></label>
              <label>{t("Reply-to email (optional)")}<input type="email" value={replyTo} onChange={(e) => setReplyTo(e.target.value)} dir="ltr" placeholder="contact@nefpixel.dz" disabled={!canManage} /></label>
              <label>{t("Public site origin (for unsubscribe & confirm links)")}<input value={siteOrigin} onChange={(e) => setSiteOrigin(e.target.value)} dir="ltr" maxLength={100} disabled={!canManage} /></label>
            </div>
            <label className="adm-check-row">
              <input type="checkbox" disabled={!canManage} checked={doubleOptIn} onChange={(e) => setDoubleOptIn(e.target.checked)} />
              {t("Double opt-in: new newsletter subscribers must click an email confirmation link before receiving campaigns")}
            </label>
            {canManage && (
              <div>
                <button type="button" className="adm-btn primary sm" disabled={busy} onClick={() => void save()}>
                  {busy ? t("Saving…") : t("Save email settings")}
                </button>
              </div>
            )}
            {error && <p className="adm-form-error" role="alert">{error}</p>}
          </div>
        )}
      </section>

      <section className="adm-card adm-table-card">
        <div className="adm-card-head" style={{ padding: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%" }}>
            <div>
              <h3 style={{ margin: 0 }}>{t("Email outbox & log-mode messages")}</h3>
              <p className="adm-hint" style={{ margin: 0 }}>{t("Shows confirmation emails, test sends and all log-mode emails with their full rendered content.")}</p>
            </div>
            <button type="button" className="adm-icon-btn" aria-label={t("Refresh")} onClick={() => void outboxQuery.refetch()}><RefreshCw size={14} /></button>
          </div>
        </div>
        {outboxQuery.isLoading ? (
          <LoadingBlock label={t("Loading outbox…")} />
        ) : !(outboxQuery.data || []).length ? (
          <p className="adm-hint" style={{ padding: 12 }}>{t("No logged messages yet.")}</p>
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{t("Type")}</th><th>{t("Recipient")}</th><th>{t("Subject")}</th><th>{t("Status")}</th><th>{t("Date")}</th><th /></tr></thead>
              <tbody>
                {(outboxQuery.data || []).map((m) => (
                  <tr key={m.id}>
                    <td><Badge tone="neutral">{m.kind}</Badge></td>
                    <td dir="ltr">{m.email}</td>
                    <td>{m.subject}</td>
                    <td><Badge tone={m.status === "sent" ? "green" : m.status === "failed" ? "red" : "amber"}>{m.status}</Badge>{m.error && <small className="adm-hint" style={{ display: "block" }}>{m.error}</small>}</td>
                    <td><small>{formatDateTime(m.created_at, adminLang())}</small></td>
                    <td>
                      {m.body_html && (
                        <button
                          type="button"
                          className="adm-btn ghost sm"
                          onClick={() => {
                            // Extract text safely via DOMParser (no script execution, no iframe).
                            const parsed = new DOMParser().parseFromString(m.body_html, "text/html");
                            setPreviewTitle(`${m.subject} — ${m.email}`);
                            setPreviewText(parsed.body.textContent || "");
                          }}
                        >
                          {t("View")}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Drawer open={previewText !== null} onClose={() => setPreviewText(null)} title={previewTitle || t("Email preview")}>
        <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", lineHeight: 1.6, margin: 0 }}>{previewText}</pre>
      </Drawer>
    </div>
  );
}
