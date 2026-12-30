import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, Barcode, CheckCircle2, CreditCard, Minus, Plus, Printer, Trash2, X } from "lucide-react";
import {
  fetchAllProducts,
  fetchAllActiveVariants,
  posCloseShift,
  posCreateOrder,
  posGetCurrentShift,
  posOpenShift,
  posScan,
} from "../../../lib/adminApi";
import type { PaymentMethod, PosScanResult, Product, ProductVariant } from "../../../lib/types";
import { formatMoney, formatNumber } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import { normalizeAlgerianPhone, stripControl } from "../../../lib/security";
import { useToast } from "../../../components/Toast";
import { Badge, Drawer, EmptyState, KpiCard, LoadingBlock, PageHeader } from "../ui";
import { adminLang, t } from "../i18n";
import { openOrderDocumentPrint, type OrderDocument } from "../../../lib/orderDoc";

interface PosCartLine {
  key: string;
  productId: string;
  variantId: string | null;
  label: string;
  variantLabel: string;
  sku: string;
  unitPrice: number;
  quantity: number;
  maxStock: number;
  preorder: boolean;
}

export default function Pos() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const scanRef = useRef<HTMLInputElement>(null);
  const printBtnRef = useRef<HTMLButtonElement>(null);

  const [scanText, setScanText] = useState("");
  const [lines, setLines] = useState<PosCartLine[]>([]);
  const [variantChoices, setVariantChoices] = useState<{ name: string; rows: PosScanResult[] } | null>(null);

  // Checkout controls
  const [payMethod, setPayMethod] = useState<PaymentMethod>("cod");
  const [isPaid, setIsPaid] = useState(true);
  const [handOverNow, setHandOverNow] = useState(true);
  const [discount, setDiscount] = useState("");
  const [tendered, setTendered] = useState("");
  const [notes, setNotes] = useState("");
  const [deliveryHome, setDeliveryHome] = useState(false);
  const [custName, setCustName] = useState("");
  const [custPhone, setCustPhone] = useState("");
  const [custAddress, setCustAddress] = useState("");
  const [wilayaCode, setWilayaCode] = useState("16");

  // Shift & receipt modals
  const [floatInput, setFloatInput] = useState("0");
  const [closeOpen, setCloseOpen] = useState(false);
  const [countedCash, setCountedCash] = useState("");
  const [shiftResult, setShiftResult] = useState<string | null>(null);
  const [receiptDoc, setReceiptDoc] = useState<OrderDocument | null>(null);
  const [lastCashReceived, setLastCashReceived] = useState<number | undefined>(undefined);

  const productsQuery = useQuery({ queryKey: ["admin", "products"], queryFn: fetchAllProducts });
  const shiftQuery = useQuery({ queryKey: ["admin", "pos-shift"], queryFn: posGetCurrentShift, refetchInterval: 30_000 });

  const variantsQuery = useQuery({ queryKey: ["admin", "active-variants-pos"], queryFn: fetchAllActiveVariants, retry: false });
  const products = useMemo(
    () =>
      (productsQuery.data ?? []).map((p) => ({
        ...p,
        variants: (variantsQuery.data ?? []).filter((v) => v.productId === p.id && v.isActive),
      })),
    [productsQuery.data, variantsQuery.data],
  );

  useEffect(() => {
    scanRef.current?.focus();
  }, []);

  useEffect(() => {
    if (receiptDoc) window.setTimeout(() => printBtnRef.current?.focus(), 80);
  }, [receiptDoc]);

  const matches = useMemo(() => {
    const q = scanText.trim().toLowerCase();
    if (!q) {
      return products
        .filter((p) => p.status === "active" && (p.stock > 0 || p.preorderEnabled))
        .slice(0, 16);
    }
    return products
      .filter((p) => {
        if (p.status !== "active") return false;
        return (
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q)) ||
          (p.gtin && p.gtin.toLowerCase().includes(q)) ||
          p.variants.some((v) => v.sku.toLowerCase().includes(q) || v.barcode.toLowerCase().includes(q))
        );
      })
      .slice(0, 20);
  }, [products, scanText]);

  function addLine(product: Product, variant: ProductVariant | null) {
    const unitPrice = variant ? variant.price : product.price;
    const stock = variant ? variant.stock : product.stock;
    const key = variant ? `${product.id}__${variant.id}` : product.id;
    const label = variant ? `${product.name} — ${variant.label}` : product.name;

    setLines((prev) => {
      const existing = prev.find((l) => l.key === key);
      if (existing) {
        const nextQty = existing.quantity + 1;
        if (nextQty > Math.max(1, stock) && !product.preorderEnabled) {
          toast.push(t("Stock limit reached for {name}.", { name: label }), "error");
          return prev;
        }
        return prev.map((l) => (l.key === key ? { ...l, quantity: nextQty } : l));
      }
      if (stock <= 0 && !product.preorderEnabled) {
        toast.push(t("{name} is out of stock.", { name: label }), "error");
        return prev;
      }
      return [
        ...prev,
        {
          key,
          productId: product.id,
          variantId: variant?.id ?? null,
          label: product.name,
          variantLabel: variant?.label ?? "",
          sku: variant?.sku ?? product.sku,
          unitPrice,
          quantity: 1,
          maxStock: stock,
          preorder: product.preorderEnabled,
        },
      ];
    });
    setScanText("");
    scanRef.current?.focus();
  }

  function productToVariantRows(product: Product): PosScanResult[] {
    return product.variants.map((v) => ({
      product_id: product.id,
      variant_id: v.id,
      variant_label: v.label,
      product_name: product.name,
      brand_name: "",
      image_url: v.imageUrl || product.imageUrl,
      sku: v.sku,
      price: v.price,
      stock: v.stock,
      preorder_enabled: product.preorderEnabled,
      exact_code_match: true,
    }));
  }

  function clickProduct(product: Product) {
    if (product.variants.length > 0) {
      setVariantChoices({ name: product.name, rows: productToVariantRows(product) });
      return;
    }
    addLine(product, null);
  }

  function addScannedLine(s: PosScanResult) {
    const key = s.variant_id ? `${s.product_id}__${s.variant_id}` : s.product_id;
    setLines((prev) => {
      const ex = prev.find((l) => l.key === key);
      if (ex) {
        if (ex.quantity >= ex.maxStock && !ex.preorder) {
          toast.push(t("Stock limit reached for {name}.", { name: s.product_name }), "error");
          return prev;
        }
        return prev.map((l) => (l.key === key ? { ...l, quantity: l.quantity + 1 } : l));
      }
      if (s.stock <= 0 && !s.preorder_enabled) {
        toast.push(t("{name} is out of stock.", { name: s.product_name }), "error");
        return prev;
      }
      return [
        ...prev,
        {
          key, productId: s.product_id, variantId: s.variant_id, label: s.product_name,
          variantLabel: s.variant_label, sku: s.sku, unitPrice: s.price, quantity: 1,
          maxStock: s.stock, preorder: s.preorder_enabled,
        },
      ];
    });
    setScanText("");
    scanRef.current?.focus();
  }

  async function handleScanEnter() {
    const term = scanText.trim();
    if (!term) return;
    try {
      const scanned = await posScan(term);
      if (scanned.length === 1) {
        addScannedLine(scanned[0]);
        return;
      }
      const exact = scanned.filter((s) => s.exact_code_match);
      if (exact.length === 1) {
        addScannedLine(exact[0]);
        return;
      }
      if (scanned.length > 1) {
        // Base SKU/barcode shared by multiple active variants -> let cashier pick the exact variant.
        setVariantChoices({ name: scanned[0].product_name, rows: scanned });
        setScanText("");
        return;
      }
    } catch {
      /* fall back to local match below */
    }
    if (matches.length >= 1) clickProduct(matches[0]);
    else toast.push(t("No product found for barcode / query."), "error");
  }

  function changeQty(key: string, delta: number) {
    setLines((prev) =>
      prev
        .map((l) => (l.key === key ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0),
    );
  }

  const subtotal = useMemo(() => lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0), [lines]);
  const discountNum = Math.max(0, Math.min(subtotal, Number(discount) || 0));
  const estimatedTotal = Math.max(0, subtotal - discountNum); // exact server total returned after creation
  const cashReceivedNum = tendered.trim() ? Number(tendered) : null;
  const changeDue = cashReceivedNum !== null && payMethod === "cod" ? cashReceivedNum - estimatedTotal : null;

  const saleMutation = useMutation({
    mutationFn: async (): Promise<Record<string, unknown>> => {
      const cleanPhone = custPhone.trim() ? normalizeAlgerianPhone(custPhone) : null;
      if (custPhone.trim() && !cleanPhone) throw new Error(t("Enter a valid Algerian mobile number (or leave empty for walk-in)."));
      if (deliveryHome) {
        if (stripControl(custAddress, 300).length < 5) throw new Error(t("Enter the delivery street address."));
      }
      const orderPayload: Record<string, unknown> = {
        items: lines.map((l) => ({
          product_id: l.productId,
          quantity: l.quantity,
          ...(l.variantId ? { variant_id: l.variantId } : {}),
        })),
        payment_method: payMethod,
        payment_status: isPaid ? "paid" : "unpaid",
        status: handOverNow ? "delivered" : "confirmed",
        delivery: { method: deliveryHome ? "home" : "pickup" },
        customer: {
          full_name: custName.trim() || "Client comptoir",
          phone: cleanPhone || "",
          wilaya_code: wilayaCode,
          ...(deliveryHome ? { address: stripControl(custAddress, 300) } : {}),
        },
        notes: stripControl(notes, 300) || undefined,
      };
      if (discountNum > 0) orderPayload.discount_override = discountNum;
      return posCreateOrder(orderPayload);
    },
    onSuccess: async (res, _vars, ctx) => {
      void ctx;
      const orderId = String(res.order_id || "");
      toast.push(t("Sale recorded: {number}", { number: String(res.order_number || "") }));
      setLines([]);
      setDiscount("");
      setTendered("");
      setNotes("");
      setReceiptDoc(null);
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
      void queryClient.invalidateQueries({ queryKey: ["storefront"] });
      if (orderId) {
        try {
          const { adminGetOrderDocumentTyped } = await import("../../../lib/adminApi");
          const doc = await adminGetOrderDocumentTyped(orderId, "receipt");
          setLastCashReceived(payMethod === "cod" && cashReceivedNum !== null ? cashReceivedNum : undefined);
          setReceiptDoc(doc);
        } catch (err) {
          toast.push(errorMessage(err), "error");
        }
      }
    },
    onError: (err) => toast.push(errorMessage(err), "error"),
  });

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "F9") {
        e.preventDefault();
        if (receiptDoc && !saleMutation.isPending) {
          openOrderDocumentPrint(receiptDoc, adminLang(), { thermal: true, cashReceived: lastCashReceived });
        } else if (lines.length && !saleMutation.isPending) {
          saleMutation.mutate();
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.length, receiptDoc, saleMutation.isPending, lastCashReceived]);

  const shift = shiftQuery.data?.shift ?? null;
  const summary = shiftQuery.data?.summary ?? null;

  return (
    <div>
      <PageHeader
        title={t("Point of sale (POS)")}
        subtitle={t("Counter sales with barcode scanning, cash-drawer shifts and 80mm thermal receipts.")}
        actions={
          <div className="row" style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <Badge tone={shift ? "green" : "amber"}>
              {shift ? t("Shift open since {time}", { time: new Date(shift.opened_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }) : t("No open shift")}
            </Badge>
            {shift ? (
              <button type="button" className="adm-btn ghost sm" onClick={() => { setShiftResult(null); setCountedCash(String(summary?.expected_cash ?? "")); setCloseOpen(true); }}>
                {t("Close shift")}
              </button>
            ) : (
              <div className="row" style={{ display: "flex", gap: 6 }}>
                <input type="number" min="0" value={floatInput} onChange={(e) => setFloatInput(e.target.value)} placeholder={t("Opening float")} aria-label={t("Opening float")} style={{ width: 110 }} />
                <button
                  type="button"
                  className="adm-btn primary sm"
                  disabled={shiftQuery.isLoading}
                  onClick={async () => {
                    try {
                      await posOpenShift(Math.max(0, Number(floatInput) || 0));
                      await shiftQuery.refetch();
                      toast.push(t("Cash shift opened."));
                    } catch (err) {
                      toast.push(errorMessage(err), "error");
                    }
                  }}
                >
                  {t("Open shift")}
                </button>
              </div>
            )}
          </div>
        }
      />

      {summary && (
        <div className="adm-kpi-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 0, marginBottom: 16 }}>
          <KpiCard label={t("Opening float")} value={formatMoney(Number(shift?.opening_float || 0), adminLang())} />
          <KpiCard label={t("Expected cash")} value={formatMoney(summary.expected_cash, adminLang())} hint={t("After cash refunds")} />
          <KpiCard label={t("Sales in shift")} value={formatNumber(summary.orders_count, adminLang())} hint={`${t("Total")}: ${formatMoney(summary.total_sales, adminLang())}`} />
          <KpiCard label={t("Cash refunds")} value={formatMoney(summary.cash_refunds, adminLang())} />
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16, alignItems: "start" }}>
        {/* Left: scan & product grid */}
        <div className="adm-card" style={{ padding: 14, display: "grid", gap: 12 }}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleScanEnter();
            }}
          >
            <label style={{ display: "grid", gap: 4 }}>
              <span style={{ fontWeight: 600, fontSize: 13 }}><Barcode size={15} style={{ verticalAlign: "middle", marginInlineEnd: 4 }} />{t("Scan barcode or search SKU / product (Enter to add)")}</span>
              <input
                ref={scanRef}
                value={scanText}
                onChange={(e) => setScanText(e.target.value)}
                placeholder={t("Scan barcode or type product name…")}
                dir="ltr"
                autoComplete="off"
                style={{ fontSize: 15, padding: "10px 12px" }}
              />
            </label>
          </form>

          {productsQuery.isLoading ? (
            <LoadingBlock label={t("Loading products…")} />
          ) : matches.length === 0 ? (
            <EmptyState title={t("No products found")} message={t("Try a different search or scan code.")} />
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))", gap: 8, maxHeight: 560, overflowY: "auto" }}>
              {matches.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="adm-card"
                  onClick={() => clickProduct(p)}
                  disabled={p.stock <= 0 && !p.preorderEnabled}
                  style={{ padding: 10, textAlign: "start", cursor: p.stock > 0 || p.preorderEnabled ? "pointer" : "not-allowed", display: "grid", gap: 4 }}
                >
                  <b style={{ fontSize: 13, lineHeight: 1.3 }}>{p.name}</b>
                  <small className="adm-hint" dir="ltr">{p.variants.length ? `${p.variants.length} options` : p.sku}</small>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong>{formatMoney(p.price, adminLang())}</strong>
                    <Badge tone={p.stock > 0 ? "green" : "amber"}>{p.stock > 0 ? p.stock : t("Pre-order")}</Badge>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right: cart & tender */}
        <div className="adm-card" style={{ padding: 14, display: "grid", gap: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <b>{t("Current sale")} ({lines.reduce((s, l) => s + l.quantity, 0)})</b>
            {lines.length > 0 && (
              <button type="button" className="adm-btn ghost sm" onClick={() => setLines([])}>{t("Clear")}</button>
            )}
          </div>

          {lines.length === 0 ? (
            <p className="adm-hint" style={{ padding: "16px 0" }}>{t("Scan an item or click a product card to start a sale.")}</p>
          ) : (
            <div style={{ display: "grid", gap: 8, maxHeight: 300, overflowY: "auto" }}>
              {lines.map((l) => (
                <div key={l.key} style={{ display: "grid", gap: 4, padding: 8, border: "1px solid var(--adm-border, #e6e6ea)", borderRadius: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                    <b style={{ fontSize: 13 }}>{l.label}</b>
                    <strong>{formatMoney(l.unitPrice * l.quantity, adminLang())}</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <small className="adm-hint" dir="ltr">{l.variantLabel ? `${l.variantLabel} · ` : ""}{l.sku} · {formatMoney(l.unitPrice, adminLang())}</small>
                    <div className="row" style={{ display: "flex", gap: 4, alignItems: "center" }}>
                      <button type="button" className="adm-icon-btn" aria-label="-" onClick={() => changeQty(l.key, -1)}><Minus size={13} /></button>
                      <b style={{ minWidth: 22, textAlign: "center" }}>{l.quantity}</b>
                      <button type="button" className="adm-icon-btn" aria-label="+" onClick={() => changeQty(l.key, 1)}><Plus size={13} /></button>
                      <button type="button" className="adm-icon-btn danger" aria-label={t("Remove")} onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}><Trash2 size={13} /></button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <details className="adm-card" style={{ padding: 8 }}>
            <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 600 }}>{t("Customer details (optional — walk-in by default)")}</summary>
            <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <input value={custName} onChange={(e) => setCustName(e.target.value)} placeholder={t("Customer name")} maxLength={120} />
                <input value={custPhone} onChange={(e) => setCustPhone(e.target.value)} placeholder={t("Phone (walk-in: empty)")} dir="ltr" maxLength={20} />
              </div>
              <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
                <input type="checkbox" checked={deliveryHome} onChange={(e) => setDeliveryHome(e.target.checked)} />
                {t("Delivery to customer address (instead of counter handover)")}
              </label>
              {deliveryHome && (
                <div style={{ display: "grid", gap: 6 }}>
                  <select value={wilayaCode} onChange={(e) => setWilayaCode(e.target.value)} aria-label={t("Wilaya code")}>
                    {Array.from({ length: 69 }, (_, i) => String(i + 1).padStart(2, "0")).map((code) => (
                      <option key={code} value={code}>{code}</option>
                    ))}
                  </select>
                  <input value={custAddress} onChange={(e) => setCustAddress(e.target.value)} placeholder={t("Full delivery address")} maxLength={300} />
                </div>
              )}
            </div>
          </details>

          <div style={{ display: "grid", gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 600 }}>{t("Payment method")}</span>
            <div className="row wrap" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {(
                [
                  ["cod", t("Cash")],
                  ["cib", t("Card (CIB)")],
                  ["edahabia", "Edahabia"],
                  ["bank_transfer", t("Bank transfer")],
                ] as [PaymentMethod, string][]
              ).map(([m, label]) => (
                <button key={m} type="button" className={"adm-btn sm " + (payMethod === m ? "primary" : "ghost")} onClick={() => setPayMethod(m)}>
                  {m === "cod" ? <Banknote size={14} /> : <CreditCard size={14} />} {label}
                </button>
              ))}
            </div>
            <div className="row" style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 13, marginTop: 4 }}>
              <label style={{ display: "flex", gap: 5, alignItems: "center" }}>
                <input type="checkbox" checked={isPaid} onChange={(e) => setIsPaid(e.target.checked)} /> {t("Paid")}
              </label>
              <label style={{ display: "flex", gap: 5, alignItems: "center" }}>
                <input type="checkbox" checked={handOverNow} onChange={(e) => setHandOverNow(e.target.checked)} /> {t("Handed over immediately")}
              </label>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label style={{ fontSize: 12, display: "grid", gap: 4 }}>
              {t("Discount (DZD)")}
              <input type="number" min="0" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" />
            </label>
            {payMethod === "cod" && (
              <label style={{ fontSize: 12, display: "grid", gap: 4 }}>
                {t("Cash tendered")}
                <input type="number" min="0" value={tendered} onChange={(e) => setTendered(e.target.value)} placeholder={String(Math.round(estimatedTotal))} />
              </label>
            )}
          </div>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("Receipt / sale note (optional)")} maxLength={300} aria-label={t("Sale note")} />

          <div className="adm-kpi" style={{ padding: 12, border: "1px solid var(--adm-border, #e6e6ea)", borderRadius: 10, display: "grid", gap: 4 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}><span>{t("Subtotal")}</span><span>{formatMoney(subtotal, adminLang())}</span></div>
            {discountNum > 0 && <div style={{ display: "flex", justifyContent: "space-between" }}><span>{t("Discount")}</span><span>−{formatMoney(discountNum, adminLang())}</span></div>}
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 18 }}><strong>{t("Estimated total")}</strong><strong>{formatMoney(estimatedTotal, adminLang())}</strong></div>
            {changeDue !== null && cashReceivedNum !== null && cashReceivedNum >= estimatedTotal && (
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 15, fontWeight: 700 }}>
                <span>{t("Change to return")}</span><span>{formatMoney(changeDue, adminLang())}</span>
              </div>
            )}
            <small className="adm-hint">{t("Exact totals (incl. delivery/tiers/timbre) are confirmed by the server on checkout.")}</small>
          </div>

          <button type="button" className="adm-btn primary" style={{ padding: 12, fontSize: 15 }} disabled={!lines.length || saleMutation.isPending} onClick={() => saleMutation.mutate()}>
            <CheckCircle2 size={17} /> {saleMutation.isPending ? t("Processing…") : t("Complete sale (F9)")}
          </button>

          {receiptDoc && (
            <div className="adm-card" style={{ padding: 12, background: "#f6f6f8", display: "grid", gap: 8 }}>
              <b><CheckCircle2 size={15} style={{ verticalAlign: "middle" }} /> {t("Last sale")}: {receiptDoc.order_number} — {formatMoney(receiptDoc.totals.total, adminLang())}</b>
              <button
                ref={printBtnRef}
                type="button"
                className="adm-btn primary"
                onClick={() => openOrderDocumentPrint(receiptDoc, adminLang(), { thermal: true, cashReceived: lastCashReceived })}
              >
                <Printer size={15} /> {t("Print 80mm receipt (F9)")}
              </button>
              <button
                type="button"
                className="adm-btn ghost sm"
                onClick={() => openOrderDocumentPrint(receiptDoc, adminLang())}
              >
                {t("Print A4 receipt")}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Variant picker modal (driven by concrete server/variant rows, never empty for scanned SKUs) */}
      {variantChoices && (
        <div className="adm-confirm-backdrop" style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.25)", zIndex: 60, display: "grid", placeItems: "center" }} onClick={(e) => { if (e.target === e.currentTarget) setVariantChoices(null); }}>
          <div className="adm-card" style={{ maxWidth: 520, width: "92vw", padding: 18, background: "#fff", display: "grid", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <b>{variantChoices.name} — {t("Choose option")}</b>
              <button type="button" className="adm-icon-btn" aria-label={t("Close")} onClick={() => setVariantChoices(null)}><X size={16} /></button>
            </div>
            <div style={{ display: "grid", gap: 6 }}>
              {variantChoices.rows.map((s) => (
                <button
                  key={`${s.product_id}__${s.variant_id || "base"}`}
                  type="button"
                  className="adm-card"
                  style={{ padding: 10, display: "flex", justifyContent: "space-between", cursor: "pointer", textAlign: "start" }}
                  onClick={() => {
                    addScannedLine(s);
                    setVariantChoices(null);
                  }}
                >
                  <b>{s.variant_label || s.sku || s.product_name}</b>
                  <span>{formatMoney(s.price, adminLang())} · <small>{t("Stock")}: {s.stock}</small></span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Close shift drawer */}
      <Drawer
        open={closeOpen}
        onClose={() => setCloseOpen(false)}
        title={t("Close cash shift")}
        subtitle={t("Count the cash in the drawer. Expected cash = opening float + cash sales − cash refunds.")}
        footer={
          <div className="adm-form-actions">
            <button type="button" className="adm-btn ghost" onClick={() => setCloseOpen(false)}>{t("Close")}</button>
            {!shiftResult && (
              <button
                type="button"
                className="adm-btn primary"
                disabled={!countedCash.trim() || Number.isNaN(Number(countedCash))}
                onClick={async () => {
                  if (!shift) return;
                  try {
                    const closed = await posCloseShift(shift.id, Number(countedCash), "");
                    await shiftQuery.refetch();
                    const variance = Number(closed.shift?.variance ?? 0);
                    setShiftResult(t("Shift closed. Expected: {expected} · Counted: {counted} · Variance: {variance}", {
                      expected: formatMoney(closed.summary?.expected_cash ?? 0, adminLang()),
                      counted: formatMoney(Number(countedCash), adminLang()),
                      variance: formatMoney(variance, adminLang()),
                    }));
                    void queryClient.invalidateQueries({ queryKey: ["admin", "pos-shift"] });
                  } catch (err) {
                    toast.push(errorMessage(err), "error");
                  }
                }}
              >
                {t("Confirm close shift")}
              </button>
            )}
          </div>
        }
      >
        {shiftResult ? (
          <p className="adm-hint" style={{ fontSize: 14 }}>{shiftResult}</p>
        ) : (
          <div style={{ display: "grid", gap: 10 }}>
            {summary && (
              <div className="adm-card" style={{ padding: 12, display: "grid", gap: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span>{t("Expected cash")}</span><b>{formatMoney(summary.expected_cash, adminLang())}</b></div>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span>{t("Card / CIB sales (terminal)")}</span><span>{formatMoney(summary.card_cib_sales, adminLang())}</span></div>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span>{t("Bank transfer sales")}</span><span>{formatMoney(summary.transfer_sales, adminLang())}</span></div>
              </div>
            )}
            <label style={{ display: "grid", gap: 4 }}>
              <span>{t("Counted cash in drawer (DZD)")}</span>
              <input type="number" min="0" value={countedCash} onChange={(e) => setCountedCash(e.target.value)} autoFocus />
            </label>
          </div>
        )}
      </Drawer>

    </div>
  );
}
