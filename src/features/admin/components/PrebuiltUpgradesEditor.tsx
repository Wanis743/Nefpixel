import { useEffect, useState } from "react";
import { Plus, Save, Trash2 } from "lucide-react";
import { listPrebuiltUpgradesAdmin, savePrebuiltUpgradesAdmin, type PrebuiltUpgradeDraft } from "../../../lib/adminExtrasApi";
import type { Product } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import { errorMessage } from "../../../lib/supabase";
import { t } from "../i18n";

export default function PrebuiltUpgradesEditor({ productId, allProducts }: { productId?: string; allProducts: Product[] }) {
  const toast = useToast();
  const [rows, setRows] = useState<PrebuiltUpgradeDraft[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!productId) {
      setRows([]);
      return;
    }
    void listPrebuiltUpgradesAdmin(productId).then((list) => {
      setRows(list.map((o) => ({
        slotLabel: o.slotLabel,
        label: o.label,
        componentProductId: o.componentProductId,
        priceDelta: o.priceDelta,
        isDefault: o.isDefault,
        isActive: o.isActive,
        sortOrder: o.sortOrder,
      })));
    });
  }, [productId]);

  if (!productId) {
    return (
      <p className="adm-hint">{t("Save the product first to add prebuilt PC upgrade options (RAM/SSD/PSU upgrades linked to components).")}</p>
    );
  }

  async function save() {
    const pid = productId;
    if (!pid) return;
    setBusy(true);
    try {
      const clean = rows
        .map((r, i) => ({ ...r, sortOrder: i }))
        .filter((r) => r.slotLabel.trim() && r.label.trim());
      await savePrebuiltUpgradesAdmin(pid, clean);
      toast.push(t("Prebuilt upgrade options saved."));
    } catch (err) {
      toast.push(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  }

  const update = (idx: number, patch: Partial<PrebuiltUpgradeDraft>) =>
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));

  return (
    <div className="adm-card" style={{ padding: 12, marginTop: 10, display: "grid", gap: 8 }}>
      <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
        <b>{t("Prebuilt PC upgrade options (customizable prebuilt configs)")}</b>
        <div className="row wrap" style={{ gap: 6 }}>
          <button type="button" className="adm-btn ghost sm" onClick={() => setRows((prev) => [...prev, { slotLabel: "RAM", label: "", componentProductId: null, priceDelta: 0, isDefault: false, isActive: true, sortOrder: prev.length }])}>
            <Plus size={13} /> {t("Add line")}
          </button>
          <button type="button" className="adm-btn primary sm" disabled={busy} onClick={() => void save()}>
            <Save size={13} /> {busy ? t("Saving…") : t("Save upgrade options")}
          </button>
        </div>
      </div>
      <small className="adm-hint">
        {t("Each row is one selectable upgrade (e.g. slot 'RAM', label '32 Go DDR5 (+)'). Buyers pick at most one option per slot on the prebuilt product page; the server adds price_delta to unit price and records component SKU for assembly.")}
      </small>

      {rows.map((r, idx) => (
        <div key={idx} className="adm-form-row" style={{ display: "grid", gridTemplateColumns: "120px 1.4fr 110px 1.4fr auto", gap: 6, alignItems: "end" }}>
          <label>{t("Slot")}<input value={r.slotLabel} onChange={(e) => update(idx, { slotLabel: e.target.value })} placeholder="RAM" /></label>
          <label>{t("Label")}<input value={r.label} onChange={(e) => update(idx, { label: e.target.value })} placeholder="32 Go DDR5" /></label>
          <label>{t("+ Price delta (DA)")}<input type="number" min={0} value={r.priceDelta} onChange={(e) => update(idx, { priceDelta: Math.max(0, Number(e.target.value) || 0) })} /></label>
          <label>{t("Linked component SKU (assembly picklist)")}
            <select value={r.componentProductId || ""} onChange={(e) => update(idx, { componentProductId: e.target.value || null })}>
              <option value="">{t("None (label only)")}</option>
              {allProducts.filter((p) => p.id !== productId).map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name.slice(0, 34)}</option>)}
            </select>
          </label>
          <button type="button" className="adm-icon-btn danger" aria-label={t("Remove line")} onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}><Trash2 size={14} /></button>
        </div>
      ))}
    </div>
  );
}
