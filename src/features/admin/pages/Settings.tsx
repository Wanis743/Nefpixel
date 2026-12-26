import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Save } from "lucide-react";
import { fetchAdminSettings, runExpirySweep, saveSettings, type SettingsInput } from "../../../lib/adminApi";
import { localized } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import type { Localized, StoreSettings } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import { ErrorBlock, LoadingBlock, PageHeader } from "../ui";
import { ImageUpload } from "../ImageUpload";
import { completeLocalized, LocaleFields } from "../LocaleFields";
import { adminLocale, t } from "../i18n";

export default function Settings() {
  const settingsQuery = useQuery({ queryKey: ["admin", "settings"], queryFn: fetchAdminSettings });

  const header = (
    <PageHeader
      title={t("Settings")}
      subtitle={t("Store identity, legal details, payments, shipping threshold and announcements — used across the storefront, legal pages and order communications.")}
    />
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
      <StoreSettingsForm key={settingsQuery.data.updatedAt} settings={settingsQuery.data} />
    </>
  );
}

function StoreSettingsForm({ settings }: { settings: StoreSettings }) {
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
    if (storeName.trim().length < 2) return setError(t("Store name is required."));
    if (tagline.en.trim().length < 2) return setError(t("English tagline is required."));
    if (contactEmail.trim() && !EMAIL_RE.test(contactEmail.trim())) return setError(t("Enter a valid contact email."));
    if (legalEmail.trim() && !EMAIL_RE.test(legalEmail.trim())) return setError(t("Enter a valid legal email."));
    if (!/^[A-Za-z]{3}$/.test(currency.trim())) return setError(t("Currency must be a 3-letter code (e.g. DZD)."));
    if (!Number.isFinite(threshold) || threshold < 0) return setError(t("Free shipping threshold must be zero or more."));
    if (!codEnabled && !cibEnabled && !edahabiaEnabled && !bankTransferEnabled) {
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
    <form className="adm-settings-grid" onSubmit={submit}>
      <div className="adm-stack">
        <section className="adm-card adm-form-card">
          <div className="adm-card-head">
            <div>
              <h3>{t("Store identity")}</h3>
              <p>{t("Drives the storefront header, footer, page titles, favicon and order communications.")}</p>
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
                {t("Store name *")}<input value={storeName} onChange={(e) => setStoreName(e.target.value)} required maxLength={60} />
              </label>
              <label>
                {t("Currency *")}<input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} maxLength={3} dir="ltr" required />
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
            <LocaleFields label={t("Tagline")} value={tagline} onChange={setTagline} required hint={t("English is required; French and Arabic fall back to English when empty.")} />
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
          </div>
        </section>

        <section className="adm-card adm-form-card">
          <div className="adm-card-head">
            <div>
              <h3>{t("Legal & company details")}</h3>
              <p>{t("Shown in the legal information block on every legal page. Empty fields are hidden.")}</p>
            </div>
          </div>
          <div className="adm-form">
            <div className="adm-form-row">
              <label>
                {t("Legal name")}<input value={legalName} onChange={(e) => setLegalName(e.target.value)} maxLength={120} placeholder={t("Company or sole trader name")} />
              </label>
              <label>
                {t("Support hours")}<input value={supportHours} onChange={(e) => setSupportHours(e.target.value)} maxLength={80} placeholder={t("Sun–Thu · 9:00–18:00")} />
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
            <label>
              {t("Business address")}<input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={200} placeholder={t("Street, city, wilaya")} />
            </label>
            <div className="adm-form-row three">
              <label>
                {t("RC number")}<input value={rcNumber} onChange={(e) => setRcNumber(e.target.value)} dir="ltr" maxLength={40} placeholder="Registre de commerce" />
              </label>
              <label>
                {t("NIF")}<input value={nifNumber} onChange={(e) => setNifNumber(e.target.value)} dir="ltr" maxLength={40} placeholder="Numéro d’identification fiscale" />
              </label>
              <label>
                {t("Tax article (AI)")}<input value={aiNumber} onChange={(e) => setAiNumber(e.target.value)} dir="ltr" maxLength={40} placeholder="Article d’imposition" />
              </label>
            </div>
            <div className="adm-form-row three">
              <label>
                {t("NIS (statistical number)")}<input value={nisNumber} onChange={(e) => setNisNumber(e.target.value)} dir="ltr" maxLength={40} />
              </label>
              <label className="adm-check-label">
                <input type="checkbox" checked={taxEnabled} onChange={(e) => setTaxEnabled(e.target.checked)} /> {t("Show HT / TVA breakdown on invoices")}
              </label>
              <label>
                {t("VAT rate (%)")}<input type="number" min="0" max="100" step="0.01" value={taxRatePercent} onChange={(e) => setTaxRatePercent(e.target.value)} disabled={!taxEnabled} />
              </label>
            </div>
            <div className="adm-form-row three">
              <label className="adm-check-label">
                <input type="checkbox" checked={pickupEnabled} onChange={(e) => setPickupEnabled(e.target.checked)} /> {t("Enable in-store pickup (Click & Collect)")}
              </label>
              <label>
                {t("Quote validity (hours)")}<input type="number" min="1" max="720" value={quoteValidityHours} onChange={(e) => setQuoteValidityHours(e.target.value)} />
              </label>
              <label>
                {t("Pickup instructions")}<input value={pickupInstructions} onChange={(e) => setPickupInstructions(e.target.value)} maxLength={200} placeholder={t("Counter, floor, landmark…")} />
              </label>
            </div>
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
      </div>

      <div className="adm-stack">
        <section className="adm-card adm-form-card">
          <div className="adm-card-head">
            <div>
              <h3>{t("Shipping")}</h3>
              <p>{t("Free delivery threshold applies to the bag subtotal before discounts.")}</p>
            </div>
          </div>
          <div className="adm-form">
            <label>
              {t("Free shipping threshold (DA)")}<input type="number" min="0" step="1" value={freeShippingThreshold} onChange={(e) => setFreeShippingThreshold(e.target.value)} />
            </label>
            <p className="adm-hint">{t("Set to 0 to disable free shipping. Per-wilaya fees are managed on the Delivery page.")}</p>
            <label>
              {t("Auto-release pending reservations after (hours)")}
              <input type="number" min="1" max="720" step="1" value={pendingExpiry} onChange={(e) => setPendingExpiry(e.target.value)} />
            </label>
            <p className="adm-hint">{t("Unconfirmed unpaid pending orders older than this window are cancelled automatically (stock released) — also runs automatically when new orders arrive.")}</p>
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
