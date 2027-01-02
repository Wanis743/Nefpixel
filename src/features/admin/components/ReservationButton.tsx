import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, PhoneCall } from "lucide-react";
import { fetchAllProducts } from "../../../lib/adminApi";
import { createManualOrder } from "../../../lib/adminApi";
import { normalizeAlgerianPhone } from "../../../lib/security";
import { errorMessage } from "../../../lib/supabase";
import { useToast } from "../../../components/Toast";
import { Drawer } from "../ui";
import { t } from "../i18n";

export default function ReservationButton() {
  const toast = useToast();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [productId, setProductId] = useState("");
  const [qty, setQty] = useState(1);
  const [hours, setHours] = useState(48);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const productsQ = useQuery({
    queryKey: ["admin", "products"],
    queryFn: fetchAllProducts,
    enabled: open,
  });
  const candidates = (productsQ.data || []).filter((p) => p.stock > 0 && !p.isBundle && p.variants.length === 0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!productId) {
      setErr(t("Choose a product."));
      return;
    }
    const cleanPhone = phone.trim() ? normalizeAlgerianPhone(phone) : "0700000000";
    if (!cleanPhone) {
      setErr(t("Enter a valid Algerian mobile number (or leave empty for walk-in)."));
      return;
    }
    setBusy(true);
    try {
      const res = await createManualOrder({
        customer: {
          full_name: customerName.trim() || "Réservation téléphonique",
          phone: cleanPhone,
          wilaya_code: "16",
          address: "Réservation magasin",
        },
        delivery: { method: "pickup" },
        items: [{ product_id: productId, quantity: qty }],
        payment_method: "cod",
        payment_status: "unpaid",
        source: "phone",
        status: "pending",
        notes: `Réservation téléphonique (${hours}h)`,
        is_reservation: true,
        reservation_hours: hours,
      });
      toast.push(t("Sale recorded: {number}", { number: res.orderNumber }) || res.orderNumber);
      void qc.invalidateQueries({ queryKey: ["admin", "orders"] });
      void qc.invalidateQueries({ queryKey: ["admin"] });
      setOpen(false);
      setCustomerName("");
      setPhone("");
      setProductId("");
    } catch (ex) {
      setErr(errorMessage(ex));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="adm-btn ghost sm" onClick={() => setOpen(true)} title={t("Hold stock for a phone reservation")}>
        <PhoneCall size={14} /> {t("New reservation (hold stock)")}
      </button>
      <Drawer open={open} onClose={() => setOpen(false)} title={t("New stock reservation")} subtitle={t("Holds units as a pending order that auto-expires after the chosen duration. Confirm it to convert into a sale.")}>
        <form className="adm-form" onSubmit={submit} style={{ display: "grid", gap: 10 }}>
          <label>{t("Customer name (optional)")}<input value={customerName} onChange={(e) => setCustomerName(e.target.value)} maxLength={100} placeholder={t("Phone customer")} /></label>
          <label>{t("Phone (walk-in: empty)")}<input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} placeholder="0550 12 34 56" /></label>
          <label>{t("Choose a product.")}
            <select value={productId} onChange={(e) => setProductId(e.target.value)} required>
              <option value="">{t("Choose supplier…")}</option>
              {candidates.map((p) => <option key={p.id} value={p.id}>{p.name} — Stock: {p.stock}</option>)}
            </select>
          </label>
          <div className="adm-form-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label>{t("Count")}<input type="number" min={1} max={20} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))} /></label>
            <label>{t("Duration")} <Clock size={12} />
              <select value={hours} onChange={(e) => setHours(Number(e.target.value))}>
                <option value={24}>24h</option>
                <option value={48}>48h</option>
                <option value={72}>72h</option>
              </select>
            </label>
          </div>
          {err && <p className="adm-form-error" role="alert">{err}</p>}
          <button type="submit" className="adm-btn primary" disabled={busy}>{busy ? t("Processing…") : t("Save reservation")}</button>
        </form>
      </Drawer>
    </>
  );
}
