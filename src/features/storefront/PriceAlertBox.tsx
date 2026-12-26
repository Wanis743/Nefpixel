import { useState, type FormEvent } from "react";
import { BellRing, CheckCircle2 } from "lucide-react";
import { requestPriceAlert } from "../../lib/storefrontApi";
import { useStorefront } from "./StorefrontContext";
import { errorMessage } from "../../lib/supabase";
import { normalizeAlgerianPhone } from "../../lib/security";

export default function PriceAlertBox({ productId, currentPrice }: { productId: string; currentPrice: number }) {
  const { t, money } = useStorefront();
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [target, setTarget] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    const cleanPhone = normalizeAlgerianPhone(phone);
    if (!cleanPhone) {
      setError(t("Entrez un numéro mobile algérien valide.", "Enter a valid Algerian mobile number.", "أدخل رقم هاتف جزائري صحيح."));
      return;
    }
    const targetNum = target.trim() === "" ? null : Number(target);
    if (targetNum !== null && (!Number.isFinite(targetNum) || targetNum <= 0 || targetNum >= currentPrice)) {
      setError(t("Le prix cible doit être inférieur au prix actuel.", "Target price must be below the current price.", "السعر المستهدف يجب أن يكون أقل من السعر الحالي."));
      return;
    }
    setBusy(true);
    try {
      await requestPriceAlert({ productId, phone: cleanPhone, targetPrice: targetNum });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className="price-alert-toggle chip" onClick={() => setOpen(true)} style={{ alignSelf: "flex-start" }}>
        <BellRing size={14} /> {t("Alerte baisse de prix", "Price drop alert", "تنبيه انخفاض السعر")}
      </button>
    );
  }

  return (
    <div className="soft price-alert-box" style={{ padding: 14, borderRadius: 12 }}>
      {done ? (
        <p className="row restock-done" style={{ margin: 0, gap: 8 }}>
          <CheckCircle2 size={18} /> {t("Alerte activée — nous vous préviendrons si le prix baisse.", "Price alert active — we will notify you when the price drops.", "تم تفعيل التنبيه — سنبلغك عند انخفاض السعر.")}
        </p>
      ) : (
        <form className="stack" onSubmit={submit} style={{ display: "grid", gap: 8 }}>
          <b style={{ fontSize: 14 }}>{t("Surveiller le prix", "Track this price", "مراقبة السعر")} ({money(currentPrice)})</b>
          <div className="row wrap" style={{ gap: 8 }}>
            <input dir="ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0550 12 34 56" maxLength={20} required style={{ flex: "1 1 150px" }} aria-label={t("Téléphone", "Phone", "الهاتف")} />
            <input type="number" min="1" step="100" value={target} onChange={(e) => setTarget(e.target.value)} placeholder={t("Prix cible DZD (opt.)", "Target DZD (opt.)", "سعر مستهدف (اختياري)")} style={{ flex: "1 1 150px" }} aria-label={t("Prix cible", "Target price", "السعر المستهدف")} />
          </div>
          {error && <small style={{ color: "#d33" }}>{error}</small>}
          <div className="row" style={{ gap: 8 }}>
            <button type="submit" className="cta" disabled={busy} style={{ padding: "8px 14px", fontSize: 13 }}>{busy ? "…" : t("Activer l’alerte", "Activate alert", "تفعيل التنبيه")}</button>
            <button type="button" className="chip" onClick={() => setOpen(false)}>{t("Fermer", "Close", "إغلاق")}</button>
          </div>
        </form>
      )}
    </div>
  );
}
