import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search, Trash2 } from "lucide-react";
import {
  createManualOrder,
  fetchAllCities,
  fetchAllProducts,
  fetchAllWilayas,
  type ManualOrderPayload,
} from "../../../lib/adminApi";
import { formatMoney } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import { normalizeAlgerianPhone } from "../../../lib/security";
import type { Product } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import { Drawer } from "../ui";
import { adminLang, t } from "../i18n";
import { listServiceCatalogAdmin } from "../../../lib/adminExtrasApi";

export function ManualOrderDrawer({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (orderNumber: string) => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const productsQuery = useQuery({ queryKey: ["admin", "products"], queryFn: fetchAllProducts, enabled: open });
  const wilayasQuery = useQuery({ queryKey: ["admin", "wilayas"], queryFn: fetchAllWilayas, enabled: open });
  const citiesQuery = useQuery({ queryKey: ["admin", "cities"], queryFn: fetchAllCities, enabled: open });

  const [source, setSource] = useState<"phone" | "walk-in">("phone");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [wilayaCode, setWilayaCode] = useState("16");
  const [cityId, setCityId] = useState<number | "">("");
  const [address, setAddress] = useState("");
  const [method, setMethod] = useState<"home" | "relay" | "pickup">("home");
  const [payMethod, setPayMethod] = useState("cod");
  const [payStatus, setPayStatus] = useState("unpaid");
  const [serviceCodes, setServiceCodes] = useState<string[]>([]);
  const servicesQ = useQuery({ queryKey: ["admin", "service-catalog"], queryFn: listServiceCatalogAdmin, retry: false });
  const [orderStatus, setOrderStatus] = useState<"pending" | "confirmed">("confirmed");
  const [notes, setNotes] = useState("");
  const [feeOverride, setFeeOverride] = useState("");
  const [search, setSearch] = useState("");
  const [lines, setLines] = useState<{ product: Product; quantity: number }[]>([]);
  const [error, setError] = useState("");

  const wilayas = useMemo(() => wilayasQuery.data ?? [], [wilayasQuery.data]);
  const cities = useMemo(
    () => (citiesQuery.data ?? []).filter((c) => c.wilayaCode === wilayaCode),
    [citiesQuery.data, wilayaCode],
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (productsQuery.data ?? []).filter((p) => p.status === "active");
    if (!q) return list.slice(0, 8);
    return list.filter((p) => `${p.name} ${p.sku}`.toLowerCase().includes(q)).slice(0, 10);
  }, [productsQuery.data, search]);

  const wilaya = wilayas.find((w) => w.code === wilayaCode);
  const subtotal = lines.reduce((sum, l) => sum + l.product.price * l.quantity, 0);
  const deliveryFee = feeOverride.trim() !== ""
    ? Number(feeOverride)
    : wilaya
      ? method === "pickup"
        ? 0
        : method === "relay"
        ? (wilaya.relayFee ?? wilaya.homeFee)
        : wilaya.homeFee
      : 0;

  function addProduct(p: Product) {
    setLines((prev) => {
      const found = prev.find((l) => l.product.id === p.id);
      if (found) {
        return prev.map((l) => (l.product.id === p.id ? { ...l, quantity: Math.min(Math.max(1, p.stock), l.quantity + 1) } : l));
      }
      return [...prev, { product: p, quantity: 1 }];
    });
  }

  const mutation = useMutation({
    mutationFn: (payload: ManualOrderPayload) => createManualOrder(payload),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "inventory"] });
      toast.push(t("Order {number} created.", { number: res.orderNumber }));
      resetForm();
      onClose();
      onCreated(res.orderNumber);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  function resetForm() {
    setFullName("");
    setPhone("");
    setAddress("");
    setNotes("");
    setLines([]);
    setSearch("");
    setError("");
    setFeeOverride("");
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const cleanPhone = normalizeAlgerianPhone(phone);
    if (fullName.trim().length < 2) return setError(t("Customer name is required."));
    if (!cleanPhone) return setError(t("Enter a valid Algerian mobile number."));
    if (!lines.length) return setError(t("Add at least one product to the order."));
    if (method === "home" && address.trim().length < 4) return setError(t("Enter a delivery street address."));

    const cityToSend = cityId === "" ? cities[0]?.id : Number(cityId);
    const payload: ManualOrderPayload = {
      customer: {
        full_name: fullName.trim(),
        phone: cleanPhone,
        wilaya_code: wilayaCode,
        ...(cityToSend ? { city_id: cityToSend } : {}),
        address: method === "home" ? address.trim() : method === "pickup" ? "Retrait en magasin" : `Relay pickup — ${wilaya?.nameEn || wilayaCode}`,
      },
      delivery: { method },
      items: lines.map((l) => ({ product_id: l.product.id, quantity: l.quantity })),
      payment_method: payMethod,
      payment_status: payStatus,
      ...(serviceCodes.length ? { services: serviceCodes } : {}),
      source,
      status: orderStatus,
      notes: notes.trim(),
      ...(feeOverride.trim() !== "" ? { delivery_fee_override: Math.max(0, Number(feeOverride)) } : {}),
    };
    mutation.mutate(payload);
  }

  return (
    <Drawer open={open} onClose={onClose} title={t("New phone / walk-in order")} wide>
      <form className="adm-form stack" onSubmit={submit}>
        <div className="adm-filter-pills">
          {(["phone", "walk-in"] as const).map((s) => (
            <button key={s} type="button" className={`adm-filter-pill ${source === s ? "active" : ""}`} onClick={() => setSource(s)}>
              {s === "phone" ? t("Phone order") : t("Walk-in (in store)")}
            </button>
          ))}
        </div>

        <div className="adm-form-row">
          <label>
            {t("Customer name *")}<input value={fullName} onChange={(e) => setFullName(e.target.value)} required maxLength={120} />
          </label>
          <label>
            {t("Phone *")}<input value={phone} onChange={(e) => setPhone(e.target.value)} dir="ltr" placeholder="0550 12 34 56" required maxLength={20} />
          </label>
        </div>

        <div className="adm-form-row three">
          <label>
            {t("Wilaya")}<select
              value={wilayaCode}
              onChange={(e) => {
                setWilayaCode(e.target.value);
                setCityId("");
              }}
            >
              {wilayas.map((w) => (
                <option key={w.code} value={w.code}>{w.code} · {w.nameFr}</option>
              ))}
            </select>
          </label>
          <label>
            {t("City")}<select value={cityId} onChange={(e) => setCityId(e.target.value ? Number(e.target.value) : "")}>
              <option value="">{t("First city (default)")}</option>
              {cities.map((c) => (
                <option key={c.id} value={c.id}>{c.nameFr}</option>
              ))}
            </select>
          </label>
          <label>
            {t("Delivery method")}<select value={method} onChange={(e) => setMethod(e.target.value as "home" | "relay" | "pickup")}>
              <option value="home">{t("Home delivery")}</option>
              <option value="relay">{t("Relay office")}</option>
              <option value="pickup">{t("Store pickup")}</option>
            </select>
          </label>
        </div>

        {method === "home" && (
          <label>
            {t("Street address")}<input value={address} onChange={(e) => setAddress(e.target.value)} placeholder={t("Street, building, neighborhood…")} maxLength={300} />
          </label>
        )}

        <div className="adm-panel">
          <b>{t("Items")}</b>
          <div className="adm-search" style={{ margin: "8px 0" }}>
            <Search size={15} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("Type product name or SKU (scanner friendly)…")}
            />
          </div>
          {search.trim() && (
            <div className="stack" style={{ gap: 4, marginBottom: 10 }}>
              {filteredProducts.map((p) => (
                <button key={p.id} type="button" className="adm-btn ghost sm" style={{ justifyContent: "space-between" }} onClick={() => addProduct(p)} disabled={p.stock <= 0}>
                  <span>{p.name} ({p.sku})</span>
                  <span>{formatMoney(p.price, adminLang())} · {p.stock}</span>
                </button>
              ))}
            </div>
          )}
          {lines.map((l) => (
            <div key={l.product.id} className="row" style={{ justifyContent: "space-between", gap: 8, padding: "6px 0", borderTop: "1px solid #eee" }}>
              <span style={{ flex: 1 }}>{l.product.name}</span>
              <input
                type="number"
                min={1}
                max={l.product.stock || 1}
                value={l.quantity}
                style={{ width: 64 }}
                onChange={(e) => {
                  const q = Math.max(1, Number(e.target.value) || 1);
                  setLines((prev) => prev.map((x) => (x.product.id === l.product.id ? { ...x, quantity: q } : x)));
                }}
              />
              <strong>{formatMoney(l.product.price * l.quantity, adminLang())}</strong>
              <button type="button" className="adm-btn ghost sm" aria-label="Remove" onClick={() => setLines((prev) => prev.filter((x) => x.product.id !== l.product.id))}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>

        {(servicesQ.data || []).length > 0 && (
            <div className="adm-card" style={{ padding: 10, marginBottom: 8, gridColumn: "1 / -1" }}>
              <b style={{ fontSize: 13 }}>{t("In-store service add-ons")}</b>
              <div className="row wrap" style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 6 }}>
                {(servicesQ.data || []).map((srv) => (
                  <label key={srv.code} className="row" style={{ display: "flex", gap: 5, fontSize: 12, cursor: "pointer" }}>
                    <input type="checkbox" checked={serviceCodes.includes(srv.code)} onChange={(e) => setServiceCodes((prev) => (e.target.checked ? [...prev, srv.code] : prev.filter((x) => x !== srv.code)))} />
                    {t(srv.name[adminLang()] || srv.name.fr || srv.code)} (+{srv.price} DA)
                  </label>
                ))}
              </div>
            </div>
          )}
          <div className="adm-form-row three">
          <label>
            {t("Payment method")}<select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
              <option value="cod">{t("Cash on delivery")}</option>
              <option value="cib">CIB</option>
              <option value="edahabia">Edahabia</option>
              <option value="bank_transfer">{t("Bank transfer")}</option>
              <option value="credit_conso">{t("Bank credit (crédit conso)")}</option>
            </select>
          </label>
          <label>
            {t("Payment status")}<select value={payStatus} onChange={(e) => setPayStatus(e.target.value)}>
              <option value="unpaid">{t("Unpaid")}</option>
              <option value="paid">{t("Paid")}</option>
            </select>
          </label>
          <label>
            {t("Initial status")}<select value={orderStatus} onChange={(e) => setOrderStatus(e.target.value as "pending" | "confirmed")}>
              <option value="confirmed">{t("Confirmed")}</option>
              <option value="pending">{t("Pending")}</option>
            </select>
          </label>
        </div>

        <div className="adm-form-row">
          <label>
            {t("Delivery fee override (DA)")}<input type="number" min="0" step="1" value={feeOverride} onChange={(e) => setFeeOverride(e.target.value)} placeholder={String(deliveryFee)} />
          </label>
          <label>
            {t("Notes")}<input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} placeholder={t("Optional note")} />
          </label>
        </div>

        <div className="adm-totals" style={{ fontWeight: 700 }}>
          <div><span>{t("Subtotal")}</span><span>{formatMoney(subtotal, adminLang())}</span></div>
          <div><span>{t("Estimated delivery")}</span><span>{formatMoney(deliveryFee, adminLang())}</span></div>
          <div><span>{t("Total")}</span><span>{formatMoney(subtotal + deliveryFee, adminLang())}</span></div>
        </div>

        {error && <p className="adm-form-error" role="alert">{error}</p>}
        <button type="submit" className="adm-btn primary" disabled={mutation.isPending} aria-busy={mutation.isPending}>
          <Plus size={16} /> {mutation.isPending ? t("Saving…") : t("Create order")}
        </button>
      </form>
    </Drawer>
  );
}
