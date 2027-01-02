import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Printer, FileSpreadsheet } from "lucide-react";
import { requireSupabase } from "../../../lib/supabase";
import { mapOrder } from "../../../lib/mappers";
import type { Order } from "../../../lib/types";
import { renderCourierManifestHtml, renderParcelLabelsHtml } from "../../../lib/shippingLabels";
import { formatMoney } from "../../../lib/format";
import { Badge, LoadingBlock } from "../ui";
import { useToast } from "../../../components/Toast";
import { useLabelStoreInfo, orderToShippingInfo, usePrintBlockedToast } from "./AdminPrintHelpers";
import { openPrintHtml } from "../../../lib/printHtml";
import { adminLang, t } from "../i18n";

const CARRIERS = ["Yalidine", "ZR Express", "Maystro", "Noest", "Ecotrack", "Autre transporteur"];

export default function DeliveryDispatchPanel() {
  const storeInfo = useLabelStoreInfo();
  const toast = useToast();
  const onPrintBlocked = usePrintBlockedToast();

  const [statusFilter, setStatusFilter] = useState("confirmed");
  const [carrier, setCarrier] = useState("Yalidine");
  const [onlyAssignedCarrier, setOnlyAssignedCarrier] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[] | null>(null);

  const q = useQuery({
    queryKey: ["admin", "dispatch-orders", statusFilter],
    queryFn: async () => {
      const { data, error } = await requireSupabase()
        .from("orders")
        .select("*")
        .eq("status", statusFilter)
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw new Error(error.message);
      return ((data || []) as Record<string, unknown>[]).map(mapOrder) as Order[];
    },
    retry: false,
  });

  const list = useMemo(() => {
    const all = q.data || [];
    return onlyAssignedCarrier && carrier
      ? all.filter((o) => (o.carrier || "").toLowerCase().includes(carrier.toLowerCase()))
      : all;
  }, [q.data, onlyAssignedCarrier, carrier]);

  const ids = selectedIds ?? list.map((o) => o.id);
  const selectedOrders = list.filter((o) => ids.includes(o.id));
  const totalCod = selectedOrders.reduce((s, o) => s + Number(o.total || 0), 0);

  function toggle(id: string, checked: boolean) {
    setSelectedIds((prev) => {
      const base = prev ?? list.map((o) => o.id);
      return checked ? Array.from(new Set([...base, id])) : base.filter((x) => x !== id);
    });
  }

  function printLabels() {
    if (!selectedOrders.length) {
      toast.push(t("Choose a supplier."));
      return;
    }
    onPrintBlocked(openPrintHtml(renderParcelLabelsHtml(selectedOrders.map(orderToShippingInfo), storeInfo, adminLang()), "width=600,height=920"));
  }

  function printManifest() {
    if (!selectedOrders.length) return;
    onPrintBlocked(openPrintHtml(renderCourierManifestHtml(selectedOrders.map(orderToShippingInfo), carrier, storeInfo, adminLang()), "width=1100,height=850"));
  }

  return (
    <section className="adm-card" style={{ padding: 14, marginBottom: 16, display: "grid", gap: 10 }}>
      <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
        <b>{t("Batch dispatch labels & COD manifest")}</b>
        <div className="row wrap" style={{ gap: 6 }}>
          <button type="button" className="adm-btn primary sm" disabled={!selectedOrders.length} onClick={printLabels}>
            <Printer size={14} /> {t("Print 10x15 labels")} ({selectedOrders.length})
          </button>
          <button type="button" className="adm-btn ghost sm" disabled={!selectedOrders.length} onClick={printManifest}>
            <FileSpreadsheet size={14} /> {t("Print COD manifest")}
          </button>
        </div>
      </div>
      <p className="adm-hint" style={{ margin: 0 }}>
        {t("Select orders to print parcel shipping stickers (10x15 cm with barcode) and a signed courier COD handover sheet — no courier API required.")}
      </p>

      <div className="row wrap" style={{ gap: 10, alignItems: "center" }}>
        <label>{t("Status")}{" "}
          <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setSelectedIds(null); }}>
            <option value="confirmed">{t("Confirmed")}</option>
            <option value="processing">{t("Processing")}</option>
            <option value="shipped">{t("Shipped")}</option>
          </select>
        </label>
        <label>{t("Carrier")}{" "}
          <input list="np-carrier-list" value={carrier} onChange={(e) => setCarrier(e.target.value)} style={{ width: 170 }} />
          <datalist id="np-carrier-list">{CARRIERS.map((c) => <option key={c} value={c} />)}</datalist>
        </label>
        <label className="row" style={{ gap: 6, fontSize: 12 }}>
          <input type="checkbox" checked={onlyAssignedCarrier} onChange={(e) => { setOnlyAssignedCarrier(e.target.checked); setSelectedIds(null); }} />
          {t("Only assigned to this carrier")}
        </label>
        <Badge tone={selectedOrders.length ? "green" : "neutral"}>{selectedOrders.length} {t("selected")} · {formatMoney(totalCod, adminLang())} COD</Badge>
      </div>

      {q.isLoading ? (
        <LoadingBlock label={t("Loading…")} />
      ) : list.length === 0 ? (
        <small className="adm-hint">{t("No orders for this filter.")}</small>
      ) : (
        <div style={{ maxHeight: 260, overflowY: "auto", border: "1px solid #ececef", borderRadius: 8 }}>
          <table className="adm-table">
            <thead>
              <tr>
                <th><input type="checkbox" aria-label={t("Select all")} checked={ids.length > 0 && ids.length === list.length} onChange={(e) => setSelectedIds(e.target.checked ? list.map((o) => o.id) : [])} /></th>
                <th>{t("Order")}</th>
                <th>{t("Phone")}</th>
                <th>{t("Wilaya")}</th>
                <th>{t("Carrier")}</th>
                <th>{t("COD")}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((o) => (
                <tr key={o.id}>
                  <td><input type="checkbox" aria-label={o.orderNumber} checked={ids.includes(o.id)} onChange={(e) => toggle(o.id, e.target.checked)} /></td>
                  <td><b>{o.orderNumber}</b></td>
                  <td dir="ltr">{o.customerPhone}</td>
                  <td>{o.wilayaCode} {o.wilayaName}</td>
                  <td>{o.carrier || "—"}</td>
                  <td>{formatMoney(o.total, adminLang())}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
