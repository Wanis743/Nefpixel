import { useState, type FormEvent } from "react";
import { Bookmark, CheckCircle2, Copy } from "lucide-react";
import { saveCartSnapshot } from "../../lib/storefrontApi";
import { normalizeAlgerianPhone, stripControl } from "../../lib/security";
import { errorMessage } from "../../lib/supabase";
import { useStorefront } from "./StorefrontContext";

export default function SaveCartBox() {
  const { bag, t, langKey } = useStorefront();
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [savedUrl, setSavedUrl] = useState("");
  const [copied, setCopied] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !bag.length) return;
    setError("");
    const clean = normalizeAlgerianPhone(phone);
    if (!clean) return setError(t("Numéro mobile invalide.", "Invalid mobile number.", "رقم هاتف غير صالح."));
    setBusy(true);
    try {
      const res = await saveCartSnapshot({
        phone: clean,
        customerName: stripControl(name, 120),
        items: bag.map((b) => ({ product_id: b.product.id, quantity: b.quantity, ...(b.variant ? { variant_id: b.variant.id } : {}) })),
      });
      const { localizePath } = await import("../../lib/localeUrl");
      const url = `${window.location.origin}${localizePath(res.cartPath, langKey)}`;
      setSavedUrl(url);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(savedUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  if (!bag.length) return null;

  if (!open) {
    return (
      <button type="button" className="chip save-cart-toggle" onClick={() => setOpen(true)}>
        <Bookmark size={14} /> {t("Sauvegarder mon panier", "Save my bag for later", "حفظ السلة لوقت لاحق")}
      </button>
    );
  }

  return (
    <div className="soft save-cart-box" style={{ padding: 12, borderRadius: 12 }}>
      {savedUrl ? (
        <div className="stack" style={{ display: "grid", gap: 8 }}>
          <p className="row" style={{ margin: 0, gap: 6, fontSize: 13 }}>
            <CheckCircle2 size={16} /> {t("Panier sauvegardé pendant 14 jours !", "Bag saved for 14 days!", "تم حفظ السلة لمدة 14 يوماً!")}
          </p>
          <small className="soft-text">{t("Gardez ce lien pour la retrouver quand vous voulez :", "Keep this link to reopen it anytime:", "احتفظ بهذا الرابط لاستعادتها في أي وقت:")}</small>
          <div className="row wrap" style={{ gap: 6 }}>
            <button type="button" className="chip" onClick={copy}><Copy size={13} /> {copied ? t("Copié !", "Copied!", "تم النسخ!") : t("Copier le lien", "Copy link", "نسخ الرابط")}</button>
            <a className="chip" href={savedUrl}>{t("Ouvrir", "Open", "فتح")}</a>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="stack" style={{ display: "grid", gap: 8 }}>
          <small>{t("Laissez votre numéro : nous gardons votre panier 14 jours (sans créer de commande).", "Leave your phone number: we keep your bag for 14 days without placing an order.", "اترك رقم هاتفك: نحتفظ بسلتك لمدة 14 يوماً دون إنشاء طلب.")}</small>
          <div className="row wrap" style={{ gap: 6 }}>
            <input dir="ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0550 12 34 56" maxLength={20} required style={{ flex: "1 1 130px" }} />
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={t("Prénom (opt.)", "Name (opt.)", "الاسم (اختياري)")} style={{ flex: "1 1 110px" }} />
          </div>
          {error && <small style={{ color: "#d33" }}>{error}</small>}
          <div className="row" style={{ gap: 6 }}>
            <button type="submit" className="chip active" disabled={busy}>{busy ? "…" : t("Sauvegarder", "Save bag", "حفظ السلة")}</button>
            <button type="button" className="chip" onClick={() => setOpen(false)}>{t("Fermer", "Close", "إغلاق")}</button>
          </div>
        </form>
      )}
    </div>
  );
}
