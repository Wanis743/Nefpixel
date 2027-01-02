import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { listServiceCatalogAdmin, saveServiceCatalogAdmin } from "../../../lib/adminExtrasApi";
import type { ServiceItem } from "../../../lib/types";
import { useAdminAuth } from "../AdminAuth";
import { useToast } from "../../../components/Toast";
import { errorMessage } from "../../../lib/supabase";
import { t } from "../i18n";

export default function ServiceCatalogSettingsCard() {
  const { canManage } = useAdminAuth();
  const toast = useToast();
  const [items, setItems] = useState<ServiceItem[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void listServiceCatalogAdmin().then(setItems).catch(() => setItems([]));
  }, []);

  if (!items.length) return null;

  async function save() {
    setBusy(true);
    try {
      const saved = await saveServiceCatalogAdmin(items);
      setItems(saved);
      toast.push(t("Saved."));
    } catch (err) {
      toast.push(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="adm-card" style={{ padding: 12, marginTop: 10, display: "grid", gap: 8 }}>
      <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
        <b>{t("In-store service prices (assembly, Windows, BIOS, warranty)")}</b>
        {canManage && <button type="button" className="adm-btn primary sm" disabled={busy} onClick={() => void save()}><Save size={13} /> {t("Save service prices")}</button>}
      </div>
      <small className="adm-hint">{t("Active services appear as optional checkboxes on checkout and manual orders; prices are verified server-side and printed on invoices.")}</small>
      <div style={{ display: "grid", gap: 6 }}>
        {items.map((s, idx) => (
          <div key={s.code} className="row wrap" style={{ gap: 8, alignItems: "center" }}>
            <label className="row" style={{ gap: 6, minWidth: 240 }}>
              <input type="checkbox" checked={s.isActive} disabled={!canManage} onChange={(e) => setItems((prev) => prev.map((x, i) => (i === idx ? { ...x, isActive: e.target.checked } : x)))} />
              <span style={{ fontSize: 13 }}>{s.name.fr || s.name.en || s.code}</span>
            </label>
            <input type="number" min={0} value={s.price} disabled={!canManage} onChange={(e) => setItems((prev) => prev.map((x, i) => (i === idx ? { ...x, price: Math.max(0, Number(e.target.value) || 0) } : x)))} style={{ width: 110 }} aria-label={`${s.code} price`} />
            <span className="adm-hint">DZD</span>
          </div>
        ))}
      </div>
    </div>
  );
}
