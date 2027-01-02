import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Copy, Printer, Save, Upload, Trash2, Truck, Landmark } from "lucide-react";
import type { Order } from "../../../lib/types";
import {
  setOrderFinanceDetails,
  updateOrderDeliveryExtras,
  uploadAssemblyPhotos,
  setOrderAssemblyPhotos,
} from "../../../lib/adminExtrasApi";
import { renderParcelLabelsHtml } from "../../../lib/shippingLabels";
import { useAdminAuth } from "../AdminAuth";
import { useLabelStoreInfo, orderToShippingInfo, usePrintBlockedToast, openAdminPrint } from "./AdminPrintHelpers";
import { Badge, LoadingBlock } from "../ui";
import { useToast } from "../../../components/Toast";
import { errorMessage } from "../../../lib/supabase";
import { formatMoney, formatDateTime } from "../../../lib/format";
import { adminLang, t } from "../i18n";

export default function OrderExtrasPanel({ order }: { order: Order }) {
  const { canManage } = useAdminAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const storeInfo = useLabelStoreInfo();
  const onPrintBlocked = usePrintBlockedToast();

  const [landmark, setLandmark] = useState(order.deliveryLandmark || "");
  const [timeSlot, setTimeSlot] = useState(order.deliveryTimeSlot || "");
  const [parcelCount, setParcelCount] = useState(order.parcelCount || 1);
  const [isFragile, setIsFragile] = useState(Boolean(order.isFragile));
  const [cashTendered, setCashTendered] = useState(order.cashTendered ? String(order.cashTendered) : "");

  const [payMethod, setPayMethod] = useState<string>(order.paymentMethod);
  const [bank, setBank] = useState(order.financeBank || "");
  const [dossierRef, setDossierRef] = useState(order.financeDossierRef || "");

  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["admin", "orders"] });
    void qc.invalidateQueries({ queryKey: ["admin", "order"] });
    void qc.invalidateQueries({ queryKey: ["admin", "order-items"] });
  };

  const slotLabel = (slot: string) => {
    if (slot === "morning") return t("Morning (9h–12h)");
    if (slot === "afternoon") return t("Afternoon (14h–18h)");
    if (slot === "call_before") return t("Call before arrival");
    return t("Standard courier route");
  };

  const changeDue = order.cashTendered ? Math.max(0, Number(order.cashTendered) - Number(order.total)) : 0;

  async function saveDelivery() {
    setBusy(true);
    try {
      await updateOrderDeliveryExtras(order.id, {
        landmark: landmark.trim(),
        time_slot: timeSlot,
        parcel_count: Math.max(1, Math.min(20, Math.floor(Number(parcelCount) || 1))),
        fragile: isFragile,
        cash_tendered: cashTendered.trim() === "" ? null : Math.max(0, Number(cashTendered)),
      });
      refresh();
      toast.push(t("Delivery notes saved."));
    } catch (err) {
      toast.push(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function saveFinance() {
    setBusy(true);
    try {
      await setOrderFinanceDetails({
        orderId: order.id,
        paymentMethod: payMethod,
        bank: bank.trim(),
        dossierRef: dossierRef.trim(),
      });
      refresh();
      toast.push(t("Saved."));
    } catch (err) {
      toast.push(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  }

  function copyCourierText() {
    const lines = [
      `${storeInfo.storeName} — ${order.orderNumber}`,
      `${order.customerName} | ${order.customerPhone}`,
      `${order.wilayaCode} ${order.wilayaName}${order.cityName ? " - " + order.cityName : ""}`,
      order.address,
      order.deliveryLandmark ? `Repère: ${order.deliveryLandmark}` : "",
      order.deliveryTimeSlot ? `Créneau: ${slotLabel(order.deliveryTimeSlot)}` : "",
      `Total à encaisser: ${Math.round(Number(order.total)).toLocaleString("fr-FR")} DA`,
      order.cashTendered ? `Le client paie avec: ${Math.round(Number(order.cashTendered))} DA (monnaie à rendre: ${Math.round(changeDue)} DA)` : "",
      `${t("Parcels")}: ${order.parcelCount || 1}${order.isFragile ? " — FRAGILE" : ""}`,
    ].filter(Boolean).join("\n");
    void navigator.clipboard.writeText(lines).then(
      () => toast.push(t("Copied.")),
      () => window.prompt("Copier le texte", lines),
    );
  }

  function printLabel() {
    onPrintBlocked(openAdminPrint(renderParcelLabelsHtml([orderToShippingInfo(order)], storeInfo, adminLang()), "width=560,height=900"));
  }

  async function handleAssemblyFiles(files: FileList | null) {
    if (!files || !files.length) return;
    setUploading(true);
    try {
      const uploaded = await uploadAssemblyPhotos(Array.from(files), order.id);
      const next = [...(order.assemblyPhotos || []), ...uploaded].slice(0, 6);
      await setOrderAssemblyPhotos(order.id, next);
      refresh();
      toast.push(t("Saved."));
    } catch (err) {
      toast.push(errorMessage(err), "error");
    } finally {
      setUploading(false);
    }
  }

  async function removeAssemblyPhoto(url: string) {
    setUploading(true);
    try {
      await setOrderAssemblyPhotos(order.id, (order.assemblyPhotos || []).filter((u) => u !== url));
      refresh();
    } catch (err) {
      toast.push(errorMessage(err), "error");
    } finally {
      setUploading(false);
    }
  }

  return (
    <section className="adm-card" style={{ padding: 14, display: "grid", gap: 14 }}>
      <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
        <b className="row" style={{ gap: 6 }}><Truck size={16} /> {t("Delivery / courier notes & COD")}</b>
        <div className="row wrap" style={{ gap: 6 }}>
          <button type="button" className="adm-btn ghost sm" onClick={copyCourierText}><Copy size={13} /> {t("Copy courier text")}</button>
          <button type="button" className="adm-btn ghost sm" onClick={printLabel}><Printer size={13} /> {t("Print 10x15 label")}</button>
        </div>
      </div>

      {order.isReservation && (
        <div className="adm-hint" role="status">
          <Badge tone="amber">{t("Reservation (stock held)")}</Badge>{" "}
          {order.reservationExpiresAt ? `${t("Expires")}: ${formatDateTime(order.reservationExpiresAt, adminLang())}` : ""} —{" "}
          {t("Pending hold auto-releases stock on expiry. Use Confirm above to convert it into a confirmed order.")}
        </div>
      )}

      {order.paymentMethod === "cod" && order.cashTendered ? (
        <small className="adm-hint">
          {t("Customer prepares cash")}: <b>{formatMoney(Number(order.cashTendered), adminLang())}</b> — {t("Change due")}: <b>{formatMoney(changeDue, adminLang())}</b>
        </small>
      ) : null}

      <div className="adm-form-row" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8 }}>
        <label>{t("Landmark")}<input value={landmark} onChange={(e) => setLandmark(e.target.value)} maxLength={160} /></label>
        <label>{t("Time window")}
          <select value={timeSlot} onChange={(e) => setTimeSlot(e.target.value)}>
            <option value="">{t("Standard courier route")}</option>
            <option value="morning">{t("Morning (9h–12h)")}</option>
            <option value="afternoon">{t("Afternoon (14h–18h)")}</option>
            <option value="call_before">{t("Call before arrival")}</option>
          </select>
        </label>
        <label>{t("Parcels")}<input type="number" min={1} max={20} value={parcelCount} onChange={(e) => setParcelCount(Number(e.target.value))} /></label>
        {order.paymentMethod === "cod" && <label>{t("Cash customer pays (DA)")}<input type="number" min={0} value={cashTendered} onChange={(e) => setCashTendered(e.target.value)} /></label>}
      </div>
      <label className="adm-check-row row" style={{ gap: 8 }}>
        <input type="checkbox" checked={isFragile} onChange={(e) => setIsFragile(e.target.checked)} /> {t("Fragile package")}
      </label>
      <div><button type="button" className="adm-btn ghost sm" disabled={busy} onClick={() => void saveDelivery()}><Save size={13} /> {t("Save delivery notes")}</button></div>

      <hr style={{ width: "100%", border: "none", borderTop: "1px solid #e5e5e8" }} />

      <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
        <b className="row" style={{ gap: 6 }}><Landmark size={16} /> {t("Bank financing / credit conso")}</b>
        {canManage ? <Badge tone="neutral">{t("Manager editable")}</Badge> : <small className="adm-hint">{t("Manager only")}</small>}
      </div>
      <div className="adm-form-row" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
        <label>{t("Payment method")}
          <select value={payMethod} disabled={!canManage} onChange={(e) => setPayMethod(e.target.value)}>
            <option value="cod">{t("Cash on delivery")}</option>
            <option value="cib">CIB</option>
            <option value="edahabia">Edahabia</option>
            <option value="bank_transfer">{t("Bank transfer")}</option>
            <option value="credit_conso">{t("Bank credit (crédit conso)")}</option>
          </select>
        </label>
        <label>{t("Bank (CPA, BDL, BEA…)")}<input value={bank} disabled={!canManage} onChange={(e) => setBank(e.target.value)} maxLength={80} placeholder="CPA" /></label>
        <label>{t("Financing file / dossier ref")}<input value={dossierRef} disabled={!canManage} onChange={(e) => setDossierRef(e.target.value)} maxLength={60} /></label>
      </div>
      {canManage && <div><button type="button" className="adm-btn ghost sm" disabled={busy} onClick={() => void saveFinance()}><Save size={13} /> {t("Save finance tag")}</button></div>}

      <hr style={{ width: "100%", border: "none", borderTop: "1px solid #e5e5e8" }} />

      <div>
        <b>{t("Assembly / inspection photos (staff only)")}</b>
        <p className="adm-hint" style={{ margin: "2px 0 8px" }}>{t("Stored for staff verification before delivery — never displayed on the public customer tracking page.")}</p>
        <label className="adm-btn ghost sm" style={{ cursor: "pointer" }}>
          <Upload size={13} /> {uploading ? t("Uploading…") : t("Upload photos")}
          <input type="file" accept="image/*" multiple hidden disabled={uploading} onChange={(e) => void handleAssemblyFiles(e.target.files)} />
        </label>
        {uploading && <LoadingBlock label={t("Uploading…")} />}
        {order.assemblyPhotos && order.assemblyPhotos.length > 0 && (
          <div className="row wrap" style={{ gap: 8, marginTop: 8 }}>
            {order.assemblyPhotos.map((url) => (
              <div key={url} style={{ position: "relative", width: 84, height: 84 }}>
                <a href={url} target="_blank" rel="noopener noreferrer">
                  <img src={url} alt="" loading="lazy" style={{ width: 84, height: 84, objectFit: "cover", borderRadius: 8, border: "1px solid #ddd" }} />
                </a>
                <button type="button" className="adm-icon-btn danger" aria-label={t("Remove")} onClick={() => void removeAssemblyPhoto(url)} style={{ position: "absolute", top: 2, right: 2, background: "#fff" }}>
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
