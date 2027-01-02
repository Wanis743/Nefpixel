import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Save } from "lucide-react";
import { fetchAdminSettings, runExpirySweep, saveSettings, type SettingsInput } from "../../../lib/adminApi";
import { localized } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import type { Localized, StoreSettings } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import { ErrorBlock, LoadingBlock, PageHeader } from "../ui";
import { ImageUpload } from "../ImageUpload";
import { completeLocalized, LocaleFields } from "../LocaleFields";
import { adminLocale, t } from "../i18n";
import Landing from "./Landing";
import { MarketingSettingsPanel, SystemHealthPanel } from "../components/IntegrationsSettings";
import ServiceCatalogSettingsCard from "../components/ServiceCatalogSettingsCard";

type SettingsTab = "landing" | "store" | "legal" | "delivery" | "marketing" | "system";

export default function Settings() {
  const settingsQuery = useQuery({ queryKey: ["admin", "settings"], queryFn: fetchAdminSettings });
  const [tab, setTab] = useState<SettingsTab>("landing");

  const tabs: { id: SettingsTab; label: string }[] = [
    { id: "landing", label: t("Landing page & products") },
    { id: "store", label: t("Store & contact") },
    { id: "legal", label: t("Legal, invoices & tax") },
    { id: "delivery", label: t("Delivery, pickup & payments") },
    { id: "marketing", label: t("Marketing & tracking") },
    { id: "system", label: t("System & backups") },
  ];

  const header = (
    <>
      <PageHeader
        title={t("Settings")}
        subtitle={t("Choose which products and sections show on the landing page, or edit store contact details, legal invoicing, delivery and payment methods. To change your admin login password or 2FA, click your profile card at the bottom of the left menu.")}
      />
      <div className="row wrap" style={{ gap: 8, marginBottom: 18 }}>
        {tabs.map((tb) => (
          <button
            key={tb.id}
            type="button"
            className={"adm-btn sm " + (tab === tb.id ? "primary" : "ghost")}
            onClick={() => setTab(tb.id)}
          >
            {tb.label}
          </button>
        ))}
      </div>
    </>
  );

  if (settingsQuery.isLoading) {
    return (
      <>
        {header}
        <LoadingBlock label={t("Loading settings…")} variant="form" />
      </>
    );
  }
  if (settingsQuery.isError || !settingsQuery.data) {
    return (
      <>
        {header}
        <ErrorBlock message={errorMessage(settingsQuery.error)} onRetry={() => void settingsQuery.refetch()} />
      </>
    );
  }

  return (
    <>
      {header}
      {tab === "landing" && (
        <div className="adm-card adm-form-card" style={{ marginBottom: 16, borderLeft: "4px solid #ee2367" }}>
          <div className="adm-card-head">
            <div>
              <h3>{t("Homepage & landing page control")}</h3>
              <p>{t("This is where you decide which products show up on the landing page. Pick tabs, choose products by hand, reorder them, rename or hide tabs, and toggle homepage sections.")}</p>
            </div>
            <Link to="/admin/landing" className="adm-btn ghost sm">
              {t("Open full Landing page")} <ExternalLink size={14} />
            </Link>
          </div>
        </div>
      )}
      {/* Keep the store settings form mounted so switching tabs never loses unsaved input. */}
      <div style={{ display: tab === "landing" || tab === "marketing" || tab === "system" ? "none" : "block" }}>
        <StoreSettingsForm
          key={settingsQuery.data.updatedAt}
          settings={settingsQuery.data}
          activeTab={tab === "landing" || tab === "marketing" || tab === "system" ? "store" : tab}
          onTabChange={setTab}
        />
      </div>
      {tab === "landing" && <Landing embedded />}
      {tab === "marketing" && <MarketingSettingsPanel />}
      {tab === "system" && <SystemHealthPanel />}
    </>
  );
}

function StoreSettingsForm({
  settings,
  activeTab,
  onTabChange,
}: {
  settings: StoreSettings;
  activeTab: Exclude<SettingsTab, "landing">;
  onTabChange: (tab: SettingsTab) => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [storeName, setStoreName] = useState(settings.storeName);
  const [logoUrl, setLogoUrl] = useState(settings.logoUrl ?? "");
  const [tagline, setTagline] = useState<Localized>(settings.tagline);
  const [contactEmail, setContactEmail] = useState(settings.contactEmail);
  const [contactPhone, setContactPhone] = useState(settings.contactPhone);
  const [whatsapp, setWhatsapp] = useState(settings.whatsapp);
  const [instagram, setInstagram] = useState(settings.instagram);
  const [facebook, setFacebook] = useState(settings.facebook);
  const [currency, setCurrency] = useState(settings.currency);
  const [defaultLang, setDefaultLang] = useState<"fr" | "en" | "ar">(settings.defaultLang);
  const [freeShippingThreshold, setFreeShippingThreshold] = useState(String(settings.freeShippingThreshold));
  const [pendingExpiry, setPendingExpiry] = useState(String(settings.pendingOrderExpiryHours || 48));
  const [pickupEnabled, setPickupEnabled] = useState(settings.pickupEnabled);
  const [pickupInstructions, setPickupInstructions] = useState(settings.pickupInstructions || "");
  const [taxEnabled, setTaxEnabled] = useState(settings.taxEnabled);
  const [timbreEnabled, setTimbreEnabled] = useState(settings.timbreEnabled);
  const [timbreThreshold, setTimbreThreshold] = useState(String(settings.timbreThreshold ?? 0));
  const [timbreRatePercent, setTimbreRatePercent] = useState(String(settings.timbreRatePercent ?? 0));
  const [timbreFixedAmount, setTimbreFixedAmount] = useState(String(settings.timbreFixedAmount ?? 0));
  const [timbreMaxAmount, setTimbreMaxAmount] = useState(String(settings.timbreMaxAmount ?? 0));
  const [financeMarginPercent, setFinanceMarginPercent] = useState(String(settings.financeMarginPercent ?? 8.5));
  const [financeInsurancePercent, setFinanceInsurancePercent] = useState(String(settings.financeInsurancePercent ?? 0.5));
  const [taxRatePercent, setTaxRatePercent] = useState(String(settings.taxRatePercent || 19));
  const [quoteValidityHours, setQuoteValidityHours] = useState(String(settings.quoteValidityHours || 48));
  const [nisNumber, setNisNumber] = useState(settings.nisNumber || "");
  const [sweepBusy, setSweepBusy] = useState(false);
  const [sweepMsg, setSweepMsg] = useState("");
  const [codEnabled, setCodEnabled] = useState(settings.codEnabled);
  const [cibEnabled, setCibEnabled] = useState(settings.cibEnabled);
  const [edahabiaEnabled, setEdahabiaEnabled] = useState(settings.edahabiaEnabled);
  const [bankTransferEnabled, setBankTransferEnabled] = useState(settings.bankTransferEnabled);
  const [announcement, setAnnouncement] = useState<Localized>(settings.announcement);
  const [announcementActive, setAnnouncementActive] = useState(settings.announcementActive);
  const [legalName, setLegalName] = useState(settings.legalName);
  const [legalEmail, setLegalEmail] = useState(settings.legalEmail);
  const [legalPhone, setLegalPhone] = useState(settings.legalPhone);
  const [address, setAddress] = useState(settings.address);
  const [rcNumber, setRcNumber] = useState(settings.rcNumber);
  const [nifNumber, setNifNumber] = useState(settings.nifNumber);
  const [aiNumber, setAiNumber] = useState(settings.aiNumber);
  const [supportHours, setSupportHours] = useState(settings.supportHours);
  const [error, setError] = useState("");

  const mutation = useMutation({
    mutationFn: (input: SettingsInput) => saveSettings(input),
    onSuccess: () => {
      toast.push(t("Store settings saved."));
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
      void queryClient.invalidateQueries({ queryKey: ["storefront"] });
      void queryClient.invalidateQueries({ queryKey: ["public-settings"] });
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const threshold = Number(freeShippingThreshold || 0);
    if (storeName.trim().length < 2) {
      onTabChange("store");
      return setError(t("Store name is required."));
    }
    if (tagline.en.trim().length < 2) {
      onTabChange("store");
      return setError(t("English tagline is required."));
    }
    if (contactEmail.trim() && !EMAIL_RE.test(contactEmail.trim())) {
      onTabChange("store");
      return setError(t("Enter a valid contact email."));
    }
    if (legalEmail.trim() && !EMAIL_RE.test(legalEmail.trim())) {
      onTabChange("legal");
      return setError(t("Enter a valid legal email."));
    }
    if (!/^[A-Za-z]{3}$/.test(currency.trim())) {
      onTabChange("store");
      return setError(t("Currency must be a 3-letter code (e.g. DZD)."));
    }
    if (!Number.isFinite(threshold) || threshold < 0) {
      onTabChange("delivery");
      return setError(t("Free shipping threshold must be zero or more."));
    }
    if (!codEnabled && !cibEnabled && !edahabiaEnabled && !bankTransferEnabled) {
      onTabChange("delivery");
      return setError(t("Enable at least one payment method so customers can check out."));
    }
    const cleanAnnouncement = completeLocalized(announcement, "");
    mutation.mutate({
      storeName: storeName.trim(),
      logoUrl: logoUrl.trim() || null,
      tagline: completeLocalized(tagline, ""),
      contactEmail: contactEmail.trim(),
      contactPhone: contactPhone.trim(),
      whatsapp: whatsapp.trim(),
      instagram: instagram.trim(),
      facebook: facebook.trim(),
      currency: currency.trim().toUpperCase(),
      defaultLang,
      freeShippingThreshold: threshold,
      pendingOrderExpiryHours: Math.max(1, Math.min(720, Math.round(Number(pendingExpiry) || 48))),
      pickupEnabled,
      pickupInstructions: pickupInstructions.trim(),
      taxEnabled,
      timbreEnabled,
      timbreThreshold: Number(timbreThreshold || 0),
      timbreRatePercent: Number(timbreRatePercent || 0),
      timbreFixedAmount: Number(timbreFixedAmount || 0),
      timbreMaxAmount: Number(timbreMaxAmount || 0),
      financeMarginPercent: Number(financeMarginPercent || 0),
      financeInsurancePercent: Number(financeInsurancePercent || 0),
      taxRatePercent: Math.min(100, Math.max(0, Number(taxRatePercent) || 0)),
      quoteValidityHours: Math.max(1, Math.min(720, Math.round(Number(quoteValidityHours) || 48))),
      nisNumber: nisNumber.trim(),
      codEnabled,
      cibEnabled,
      edahabiaEnabled,
      bankTransferEnabled,
      announcement: cleanAnnouncement,
      announcementActive: announcementActive && Boolean(cleanAnnouncement.en),
      legalName: legalName.trim(),
      legalEmail: legalEmail.trim(),
      legalPhone: legalPhone.trim(),
      address: address.trim(),
      rcNumber: rcNumber.trim(),
      nifNumber: nifNumber.trim(),
      aiNumber: aiNumber.trim(),
      supportHours: supportHours.trim(),
    });
  }

  const previewTagline = localized(tagline, "en") || "Build Beyond Limits.";
  const previewAnnouncement = localized(announcement, "en");

  return (
    <form onSubmit={submit} noValidate className="adm-stack" style={{ maxWidth: 980 }}>
      {activeTab === "store" && (
        <>
          <section className="adm-card adm-form-card">
            <div className="adm-card-head">
              <div>
                <h3>{t("Store identity")}</h3>
                <p>{t("Public shop name, logo and slogan shown to shoppers on the storefront. This never changes your admin login username or password — for that, click your profile card at the bottom-left and choose Login & security.")}</p>
              </div>
            </div>
            <div className="adm-form">
              <ImageUpload
                value={logoUrl}
                onChange={setLogoUrl}
                folder="store"
                shape="logo"
                label={t("Store logo")}
                hint={t("Shown in the header, footer, sign-in screen and admin. Leave empty to use the built-in wordmark.")}
              />
              <div className="adm-form-row">
                <label>
                  {t("Store name *")}<input value={storeName} onChange={(e) => setStoreName(e.target.value)} maxLength={60} />
                </label>
                <label>
                  {t("Currency *")}<input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} maxLength={3} dir="ltr" />
                </label>
              </div>
              <label>
                {t("Default storefront language")}<select className="adm-select" value={defaultLang} onChange={(e) => setDefaultLang(e.target.value as "fr" | "en" | "ar")}>
                  <option value="en">English</option>
                  <option value="fr">Français</option>
                  <option value="ar">العربية</option>
                </select>
                <small className="adm-hint">{t("Used for first-time visitors; shoppers can still switch language in the header.")}</small>
              </label>
              <LocaleFields label={t("Tagline")} value={tagline} onChange={setTagline} hint={t("Shown under your store name in the footer and preview. French and Arabic fall back to English when empty.")} />
            </div>
          </section>

          <section className="adm-card adm-form-card">
            <div className="adm-card-head">
              <div>
                <h3>{t("Customer contact details")}</h3>
                <p>{t("Used on the Contact page, footer, WhatsApp button and order messages.")}</p>
              </div>
            </div>
            <div className="adm-form">
              <div className="adm-form-row">
                <label>
                  {t("Contact email")}<input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} dir="ltr" placeholder="contact@nefpixel.dz" />
                </label>
                <label>
                  {t("Contact phone")}<input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} dir="ltr" placeholder="+213 …" />
                </label>
              </div>
              <div className="adm-form-row three">
                <label>
                  {t("WhatsApp number")}<input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} dir="ltr" placeholder="0550 12 34 56" />
                </label>
                <label>
                  {t("Instagram")}<input value={instagram} onChange={(e) => setInstagram(e.target.value)} dir="ltr" placeholder={t("@nefpixel.dz or URL")} />
                </label>
                <label>
                  {t("Facebook")}<input value={facebook} onChange={(e) => setFacebook(e.target.value)} dir="ltr" placeholder={t("page name or URL")} />
                </label>
              </div>
              <label>
                {t("Support hours")}<input value={supportHours} onChange={(e) => setSupportHours(e.target.value)} maxLength={80} placeholder={t("Sun–Thu · 9:00–18:00")} />
                <small className="adm-hint">{t("Shown on the Contact page and in-store pickup information.")}</small>
              </label>
            </div>
          </section>

          <section className="adm-card adm-form-card">
            <div className="adm-card-head">
              <div>
                <h3>{t("Announcement bar")}</h3>
                <p>{t("Displayed above the storefront header when active.")}</p>
              </div>
            </div>
            <div className="adm-form">
              <LocaleFields label={t("Announcement text")} value={announcement} onChange={setAnnouncement} multiline />
              <label className="adm-check-row">
                <input type="checkbox" checked={announcementActive} onChange={() => setAnnouncementActive((v) => !v)} /> {t("Show announcement bar on the storefront")}</label>
            </div>
          </section>
        </>
      )}

      {activeTab === "legal" && (
        <>
          <section className="adm-card adm-form-card">
            <div className="adm-card-head">
              <div>
                <h3>{t("Legal & company details")}</h3>
                <p>{t("Printed on invoices, quotes and payment receipts, and shown on your legal pages and store pickup info. Empty fields are hidden.")}</p>
              </div>
            </div>
            <div className="adm-form">
              <div className="adm-form-row">
                <label>
                  {t("Legal name")}<input value={legalName} onChange={(e) => setLegalName(e.target.value)} maxLength={120} placeholder={t("Company or sole trader name")} />
                </label>
                <label>
                  {t("Business address")}<input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={200} placeholder={t("Street, city, wilaya")} />
                </label>
              </div>
              <div className="adm-form-row">
                <label>
                  {t("Legal email")}<input type="email" value={legalEmail} onChange={(e) => setLegalEmail(e.target.value)} dir="ltr" placeholder="legal@nefpixel.dz" />
                </label>
                <label>
                  {t("Legal phone")}<input value={legalPhone} onChange={(e) => setLegalPhone(e.target.value)} dir="ltr" placeholder="+213 …" />
                </label>
              </div>
              <div className="adm-form-row">
                <label>
                  {t("RC number")}<input value={rcNumber} onChange={(e) => setRcNumber(e.target.value)} dir="ltr" maxLength={40} placeholder="Registre de commerce" />
                </label>
                <label>
                  {t("NIF")}<input value={nifNumber} onChange={(e) => setNifNumber(e.target.value)} dir="ltr" maxLength={40} placeholder="Numéro d’identification fiscale" />
                </label>
              </div>
              <div className="adm-form-row">
                <label>
                  {t("Tax article (AI)")}<input value={aiNumber} onChange={(e) => setAiNumber(e.target.value)} dir="ltr" maxLength={40} placeholder="Article d’imposition" />
                </label>
                <label>
                  {t("NIS (statistical number)")}<input value={nisNumber} onChange={(e) => setNisNumber(e.target.value)} dir="ltr" maxLength={40} />
                </label>
              </div>
            </div>
          </section>

          <section className="adm-card adm-form-card">
            <div className="adm-card-head">
              <div>
                <h3>{t("Invoices, quotes & TVA")}</h3>
                <p>{t("Controls the HT / TVA / TTC breakdown and quote validity on printed documents. Sequential FA invoice numbers are always assigned automatically when an order is confirmed.")}</p>
              </div>
            </div>
            <div className="adm-form">
              <label className="adm-check-row">
                <input type="checkbox" checked={taxEnabled} onChange={(e) => setTaxEnabled(e.target.checked)} /> {t("Show HT / TVA breakdown on invoices")}
              </label>
              <small className="adm-hint">{t("Leave this off if you invoice without VAT (franchise / non-TVA). Turn it on only if your tax regime charges TVA.")}</small>
              <div className="adm-form-row">
                <label>
                  {t("VAT rate (%)")}<input type="number" min="0" max="100" step="0.01" value={taxRatePercent} onChange={(e) => setTaxRatePercent(e.target.value)} disabled={!taxEnabled} />
                </label>
                <label>
                  {t("Quote validity (hours)")}<input type="number" min="1" max="720" value={quoteValidityHours} onChange={(e) => setQuoteValidityHours(e.target.value)} />
                  <small className="adm-hint">{t("How long a printed Devis price quote stays valid (hardware prices change quickly). Default 48h.")}</small>
                </label>
              </div>
              <div className="adm-card" style={{ padding: 12, marginTop: 8, display: "grid", gap: 8 }}>
                <label className="adm-check-row">
                  <input type="checkbox" checked={timbreEnabled} onChange={(e) => setTimbreEnabled(e.target.checked)} /> <b>{t("Enable stamp duty (Timbre fiscal) on cash / COD orders")}</b>
                </label>
                <small className="adm-hint">{t("Added to order totals at checkout and printed as a separate line on invoices, receipts and Avoirs. Electronic payments (CIB / Edahabia / transfer) are exempt.")}</small>
                <div className="adm-form-row" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8 }}>
                  <label>{t("Minimum total to apply (DZD, 0 = all)")}<input type="number" min="0" value={timbreThreshold} onChange={(e) => setTimbreThreshold(e.target.value)} disabled={!timbreEnabled} /></label>
                  <label>{t("Rate (%) — 0 to use fixed amount")}<input type="number" min="0" step="0.01" value={timbreRatePercent} onChange={(e) => setTimbreRatePercent(e.target.value)} disabled={!timbreEnabled} /></label>
                  <label>{t("Fixed duty amount (DZD)")}<input type="number" min="0" value={timbreFixedAmount} onChange={(e) => setTimbreFixedAmount(e.target.value)} disabled={!timbreEnabled || Number(timbreRatePercent) > 0} /></label>
                  <label>{t("Max duty cap (DZD, 0 = no cap)")}<input type="number" min="0" value={timbreMaxAmount} onChange={(e) => setTimbreMaxAmount(e.target.value)} disabled={!timbreEnabled} /></label>
                </div>
                <small className="adm-hint">{t("Set your exact statutory threshold/rate with your accountant; duty is rounded to whole dinars and snapshotted on the order.")}</small>
              </div>
              <div className="adm-card" style={{ padding: 12, marginTop: 8, display: "grid", gap: 8 }}>
                <b>{t("Credit conso default simulation rates (indicative)")}</b>
                <div className="adm-form-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <label>{t("Annual margin rate (%)")}<input type="number" step="0.1" min="0" value={financeMarginPercent} onChange={(e) => setFinanceMarginPercent(e.target.value)} /></label>
                  <label>{t("Annual insurance rate (%)")}<input type="number" step="0.1" min="0" value={financeInsurancePercent} onChange={(e) => setFinanceInsurancePercent(e.target.value)} /></label>
                </div>
              </div>
              <ServiceCatalogSettingsCard />
            </div>
          </section>
        </>
      )}

      {activeTab === "delivery" && (
        <>
          <section className="adm-card adm-form-card">
            <div className="adm-card-head">
              <div>
                <h3>{t("Shipping")}</h3>
                <p>{t("Free delivery threshold and automatic release of unpaid reservations. Per-wilaya fees are managed on the Delivery page.")}</p>
              </div>
            </div>
            <div className="adm-form">
              <label>
                {t("Free shipping threshold (DA)")}<input type="number" min="0" step="1" value={freeShippingThreshold} onChange={(e) => setFreeShippingThreshold(e.target.value)} />
                <small className="adm-hint">{t("Set to 0 to disable free shipping.")}</small>
              </label>
              <label>
                {t("Auto-release pending reservations after (hours)")}
                <input type="number" min="1" max="720" step="1" value={pendingExpiry} onChange={(e) => setPendingExpiry(e.target.value)} />
                <small className="adm-hint">{t("Unconfirmed unpaid pending orders older than this window are cancelled automatically (stock released) — also runs automatically when new orders arrive.")}</small>
              </label>
              <div>
                <button
                  type="button"
                  className="adm-btn ghost sm"
                  disabled={sweepBusy}
                  onClick={async () => {
                    setSweepBusy(true);
                    setSweepMsg("");
                    try {
                      const n = await runExpirySweep();
                      setSweepMsg(t("{n} stale pending order(s) released.", { n }));
                    } catch (e) {
                      setSweepMsg(errorMessage(e));
                    } finally {
                      setSweepBusy(false);
                    }
                  }}
                >
                  {sweepBusy ? t("Running…") : t("Run expiry sweep now")}
                </button>
                {sweepMsg && <p className="adm-hint">{sweepMsg}</p>}
              </div>
            </div>
          </section>

          <section className="adm-card adm-form-card">
            <div className="adm-card-head">
              <div>
                <h3>{t("In-store pickup (Click & Collect)")}</h3>
                <p>{t("Lets customers choose free store pickup at checkout instead of paying for delivery.")}</p>
              </div>
            </div>
            <div className="adm-form">
              <label className="adm-check-row">
                <input type="checkbox" checked={pickupEnabled} onChange={(e) => setPickupEnabled(e.target.checked)} /> {t("Enable in-store pickup (Click & Collect)")}
              </label>
              <label>
                {t("Pickup instructions")}<input value={pickupInstructions} onChange={(e) => setPickupInstructions(e.target.value)} maxLength={200} placeholder={t("Counter, floor, landmark…")} />
                <small className="adm-hint">{t("Store address comes from Business address (Legal tab) and opening times from Support hours (Store & contact tab).")}</small>
              </label>
            </div>
          </section>

          <section className="adm-card adm-form-card">
            <div className="adm-card-head">
              <div>
                <h3>{t("Payment methods")}</h3>
                <p>{t("Only enabled methods are offered at checkout.")}</p>
              </div>
            </div>
            <div className="adm-toggle-list">
              {[
                ["cod", t("Cash on delivery"), t("Customer pays the courier on delivery."), codEnabled, setCodEnabled],
                ["cib", "CIB", t("Card payment — confirm with the customer after ordering."), cibEnabled, setCibEnabled],
                ["edahabia", t("Edahabia"), t("Algérie Poste card — confirm after ordering."), edahabiaEnabled, setEdahabiaEnabled],
                ["bank_transfer", t("Bank transfer"), t("Share bank details with the customer after ordering."), bankTransferEnabled, setBankTransferEnabled],
              ].map(([key, label, help, value, setter]) => (
                <label key={String(key)} className="adm-toggle-row">
                  <div>
                    <b>{String(label)}</b>
                    <small>{String(help)}</small>
                  </div>
                  <input
                    type="checkbox"
                    className="adm-switch"
                    checked={Boolean(value)}
                    onChange={() => (setter as (value: boolean) => void)(!value)}
                  />
                </label>
              ))}
            </div>
            <p className="adm-hint">{t("No payment gateway is connected. Online methods create an unpaid order and your team confirms payment manually.")}</p>
          </section>
        </>
      )}

      <section className="adm-card adm-form-card adm-preview-card">
        <div className="adm-card-head">
          <div>
            <h3>{t("Storefront preview")}</h3>
            <p>{t("Quick look at how your brand reads on the storefront.")}</p>
          </div>
        </div>
        <div className="adm-announce-preview">{announcementActive && previewAnnouncement ? previewAnnouncement : t("Announcement bar hidden")}</div>
        <div className="adm-brand-preview">
          <small>{storeName || t("Store name")}</small>
          <b>{previewTagline}</b>
          <span>
            {currency} · {thresholdLabel(freeShippingThreshold)} · {defaultLang.toUpperCase()}
          </span>
        </div>
      </section>

      {error && (
        <p className="adm-form-error" role="alert">
          {error}
        </p>
      )}
      <div>
        <button type="submit" className="adm-btn primary lg" disabled={mutation.isPending}>
          <Save /> {mutation.isPending ? t("Saving…") : t("Save store settings")}
        </button>
      </div>
    </form>
  );
}

function thresholdLabel(value: string): string {
  const n = Number(value);
  return n > 0 ? t("Free delivery from {amount} DA", { amount: n.toLocaleString(adminLocale()) }) : t("Free delivery threshold off");
}
