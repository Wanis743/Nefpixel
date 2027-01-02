import { useRef, useState } from "react";
import { Download, Upload, X, Printer } from "lucide-react";
import { renderShelfBarcodeLabelsHtml } from "../../../lib/shippingLabels";
import { openPrintHtml } from "../../../lib/printHtml";
import type { Brand, Category, Product } from "../../../lib/types";
import {
  bulkAdjustStock,
  bulkUpdateProducts,
  importProductsCsv,
  type ImportProductsResult,
} from "../../../lib/adminApi";
import { formatMoney } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import { useToast } from "../../../components/Toast";
import { Badge, Drawer } from "../ui";
import { adminLang, t } from "../i18n";

function escapeCsvCell(value: unknown): string {
  const s = String(value ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: unknown[][]): string {
  return rows.map((r) => r.map(escapeCsvCell).join(",")).join("\r\n");
}

function downloadCsv(filename: string, content: string) {
  const blob = new Blob(["﻿" + content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** RFC-style CSV parser supporting quoted fields, escaped quotes and embedded newlines. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, "");
  const out: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((c) => c.trim() !== "")) out.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length) {
    row.push(field);
    if (row.some((c) => c.trim() !== "")) out.push(row);
  }
  return out;
}

export function BulkProductBar({
  selectedIds,
  setSelectedIds,
  filteredProducts,
  allProducts,
  categories,
  brands,
  onOpenImport,
}: {
  selectedIds: string[];
  setSelectedIds: (ids: string[]) => void;
  filteredProducts: Product[];
  allProducts: Product[];
  categories: Category[];
  brands: Brand[];
  onOpenImport: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [statusValue, setStatusValue] = useState("");
  const [categoryValue, setCategoryValue] = useState("");
  const [priceMode, setPriceMode] = useState<"percent" | "fixed">("percent");
  const [priceValue, setPriceValue] = useState("");
  const [stockDelta, setStockDelta] = useState("");
  const [stockReason, setStockReason] = useState("restock");

  const selectedSet = new Set(selectedIds);
  const targets = allProducts.filter((p) => selectedSet.has(p.id));

  function exportProducts(list: Product[]) {
    const brandName = (id: string) => brands.find((b) => b.id === id)?.name || "";
    const catSlug = (id: string) => categories.find((c) => c.id === id)?.slug || "";
    const rows: unknown[][] = [
      ["sku", "name", "brand", "category", "price", "compare_at_price", "cost_price", "stock", "status", "image_url", "gtin", "mpn", "warranty_months", "short_description"],
      ...list.map((p) => [
        p.sku,
        p.name,
        brandName(p.brandId),
        catSlug(p.categoryId),
        p.price,
        p.compareAtPrice ?? "",
        p.costPrice,
        p.stock,
        p.status,
        p.imageUrl || "",
        p.gtin || "",
        p.mpn || "",
        p.warrantyMonths,
        p.shortDescription.en || p.shortDescription.fr || "",
      ]),
    ];
    downloadCsv(`nefpixel-catalog-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows));
    toast.push(t("{n} product(s) exported to CSV.", { n: list.length }));
  }

  async function runBulk(fn: () => Promise<string>, confirmText?: string) {
    if (busy) return;
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    try {
      const msg = await fn();
      toast.push(msg);
      void refreshAll();
    } catch (err) {
      toast.push(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  }

  function refreshAll() {
    // Trigger a custom event so parent queryClient invalidates; parent also watches selection.
    window.dispatchEvent(new CustomEvent("np-catalog-bulk-done"));
  }

  return (
    <div className="adm-card" style={{ padding: "10px 14px", marginBottom: 12, display: "grid", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div className="adm-row" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <Badge tone={selectedIds.length ? "green" : "neutral"}>
            {selectedIds.length ? t("{n} selected", { n: selectedIds.length }) : t("Bulk tools & CSV")}
          </Badge>
          <button
            type="button"
            className="adm-btn ghost sm"
            onClick={() => {
              const ids = filteredProducts.map((p) => p.id);
              setSelectedIds(ids);
            }}
            disabled={!filteredProducts.length}
          >
            {t("Select all filtered ({n})", { n: filteredProducts.length })}
          </button>
          {selectedIds.length > 0 && (
            <button type="button" className="adm-btn ghost sm" onClick={() => setSelectedIds([])}>
              <X size={13} /> {t("Clear selection")}
            </button>
          )}
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="adm-btn ghost sm" onClick={() => exportProducts(targets.length ? targets : filteredProducts)}>
            <Download size={14} /> {targets.length ? t("Export selected CSV") : t("Export filtered CSV")}
          </button>
          <button type="button" className="adm-btn ghost sm" disabled={!selectedIds.length} onClick={() => {
            const chosen = allProducts.filter((p) => selectedIds.includes(p.id));
            if (!chosen.length) return;
            const html = renderShelfBarcodeLabelsHtml(chosen.map((p) => ({ name: p.name, sku: p.sku, price: p.price, barcode: p.barcode })), "NEFPIXEL", { layout: "sheet" });
            if (!openPrintHtml(html, "width=980,height=920")) window.alert(t("Allow pop-ups to print."));
          }}>
            <Printer size={14} /> {t("Print barcode labels")}
          </button>
          <button type="button" className="adm-btn primary sm" onClick={onOpenImport}>
            <Upload size={14} /> {t("Import CSV")}
          </button>
        </div>
      </div>

      {selectedIds.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", paddingTop: 8, borderTop: "1px solid var(--adm-border, #e6e6ea)" }}>
          <div style={{ display: "flex", gap: 4 }}>
            <select value={statusValue} onChange={(e) => setStatusValue(e.target.value)} aria-label={t("Bulk status")}>
              <option value="">{t("Set status…")}</option>
              <option value="active">{t("Active")}</option>
              <option value="draft">{t("Draft")}</option>
              <option value="archived">{t("Archived")}</option>
            </select>
            <button
              type="button"
              className="adm-btn ghost sm"
              disabled={!statusValue || busy}
              onClick={() =>
                void runBulk(async () => {
                  const r = await import("../../../lib/adminApi").then(({ bulkUpdateProducts }) =>
                    bulkUpdateProducts(selectedIds, { status: statusValue }),
                  );
                  return t("Updated {n} product(s).", { n: r });
                })
              }
            >
              {t("Apply")}
            </button>
          </div>

          <div style={{ display: "flex", gap: 4 }}>
            <select value={categoryValue} onChange={(e) => setCategoryValue(e.target.value)} aria-label={t("Bulk category")}>
              <option value="">{t("Move to category…")}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name.fr || c.name.en}</option>
              ))}
            </select>
            <button
              type="button"
              className="adm-btn ghost sm"
              disabled={!categoryValue || busy}
              onClick={() =>
                void runBulk(async () => {
                  const r = await bulkUpdateProducts(selectedIds, { category_id: categoryValue });
                  return t("Updated {n} product(s).", { n: r });
                })
              }
            >
              {t("Move")}
            </button>
          </div>

          <div style={{ display: "flex", gap: 4 }}>
            <select value={priceMode} onChange={(e) => setPriceMode(e.target.value as "percent" | "fixed")} aria-label={t("Price change mode")}>
              <option value="percent">%</option>
              <option value="fixed">DZD</option>
            </select>
            <input
              type="number"
              value={priceValue}
              onChange={(e) => setPriceValue(e.target.value)}
              placeholder={priceMode === "percent" ? "+10 / -15" : "+500"}
              style={{ width: 100 }}
              aria-label={t("Price change value")}
            />
            <button
              type="button"
              className="adm-btn ghost sm"
              disabled={!priceValue.trim() || Number.isNaN(Number(priceValue)) || busy}
              onClick={() =>
                void runBulk(
                  async () => {
                    const num = Number(priceValue);
                    const patch = priceMode === "percent" ? { price_percent_delta: num } : { price_delta: num };
                    const r = await bulkUpdateProducts(selectedIds, patch);
                    return t("Updated prices on {n} product(s).", { n: r });
                  },
                  t("Apply price change ({mode} {value}) to {n} selected products?", { mode: priceMode, value: priceValue, n: selectedIds.length }),
                )
              }
            >
              {t("Apply price")}
            </button>
          </div>

          <div style={{ display: "flex", gap: 4 }}>
            <input
              type="number"
              value={stockDelta}
              onChange={(e) => setStockDelta(e.target.value)}
              placeholder="+10 / -5"
              style={{ width: 90 }}
              aria-label={t("Stock delta")}
            />
            <select value={stockReason} onChange={(e) => setStockReason(e.target.value)} aria-label={t("Stock reason")}>
              <option value="restock">{t("Restock")}</option>
              <option value="correction">{t("Correction")}</option>
              <option value="damage">{t("Damage")}</option>
            </select>
            <button
              type="button"
              className="adm-btn ghost sm"
              disabled={!stockDelta.trim() || !Number.isInteger(Number(stockDelta)) || busy}
              onClick={() =>
                void runBulk(async () => {
                  const delta = Number(stockDelta);
                  const r = await bulkAdjustStock(
                    selectedIds.map((id) => ({ product_id: id, delta })),
                    stockReason,
                    `Bulk stock ${delta > 0 ? "+" : ""}${delta}`,
                  );
                  return t("Adjusted stock on {n} line(s) with ledger entries.", { n: r });
                })
              }
            >
              {t("Adjust stock")}
            </button>
          </div>
          <small className="adm-hint">{formatMoney(targets.reduce((s, p) => s + p.price, 0), adminLang())} {t("selected retail sum")}</small>
        </div>
      )}
    </div>
  );
}

export function ProductImportModal({
  open,
  onClose,
  brands,
  categories,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  brands: Brand[];
  categories: Category[];
  onDone: () => void;
}) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [fileName, setFileName] = useState("");
  const [result, setResult] = useState<ImportProductsResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function downloadTemplate() {
    const brandName = brands[0]?.name || "ASUS";
    const catSlug = categories[0]?.slug || "claviers";
    const sample = toCsv([
      ["sku", "name", "brand", "category", "price", "compare_at_price", "cost_price", "stock", "status", "image_url", "gtin", "mpn", "warranty_months", "short_description"],
      ["NP-KB-DEMO", "Mechanical Keyboard AZERTY", brandName, catSlug, 8500, 9500, 6000, 20, "draft", "", "", "", 12, "AZERTY mechanical keyboard"],
      ["NP-KB-ISO", "Wireless Keyboard", brandName, catSlug, 6500, "", 4500, 15, "draft", "", "", "", 12, "Wireless keyboard"],
    ]);
    downloadCsv("nefpixel-catalog-import-template.csv", sample);
  }

  async function onFile(file: File) {
    setError("");
    setResult(null);
    setFileName(file.name);
    if (file.size > 5 * 1024 * 1024) {
      setError(t("CSV file is larger than 5 MB."));
      return;
    }
    const text = await file.text();
    const table = parseCsv(text);
    if (table.length < 2) {
      setError(t("CSV file must contain a header row and at least one product row."));
      setRows([]);
      return;
    }
    const headers = table[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, "_"));
    const out: Record<string, unknown>[] = [];
    for (const line of table.slice(1, 2000)) {
      const obj: Record<string, unknown> = {};
      headers.forEach((key, idx) => {
        if (key) obj[key] = (line[idx] ?? "").trim();
      });
      if (String(obj.sku || "").trim()) out.push(obj);
    }
    setRows(out);
  }

  async function runImport() {
    if (!rows.length || busy) return;
    setBusy(true);
    setError("");
    const totals: ImportProductsResult = { ok: true, total: 0, created: 0, updated: 0, failed: 0, errors: [] };
    try {
      for (let i = 0; i < rows.length; i += 200) {
        const chunk = rows.slice(i, i + 200);
        const res = await importProductsCsv(chunk);
        totals.total += res.total;
        totals.created += res.created;
        totals.updated += res.updated;
        totals.failed += res.failed;
        totals.errors.push(...res.errors.map((e) => ({ ...e, row: e.row + i })));
      }
      setResult(totals);
      toast.push(t("Import finished: {created} created, {updated} updated, {failed} failed.", { created: totals.created, updated: totals.updated, failed: totals.failed }));
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={t("Import catalog CSV")}
      subtitle={t("Upsert products by SKU (create new or update existing). Import is atomic per row and stock changes are recorded in the ledger.")}
      wide
      footer={
        <div className="adm-form-actions">
          <button type="button" className="adm-btn ghost" onClick={onClose}>{t("Close")}</button>
          <button type="button" className="adm-btn primary" disabled={!rows.length || busy} onClick={() => void runImport()}>
            {busy ? t("Importing…") : t("Import {n} rows", { n: rows.length })}
          </button>
        </div>
      }
    >
      <div className="stack" style={{ display: "grid", gap: 14 }}>
        <div className="adm-card" style={{ padding: 14, display: "grid", gap: 8 }}>
          <b>{t("1 · Upload CSV file")}</b>
          <p className="adm-hint" style={{ margin: 0 }}>
            {t("Columns: sku (required, unique key), name, brand (existing brand name), category (slug or name), price, compare_at_price, cost_price, stock, status (active/draft/archived), image_url, gtin, mpn, warranty_months, short_description.")}
          </p>
          <div className="row" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input ref={inputRef} type="file" accept=".csv,text/csv" onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])} />
            <button type="button" className="adm-btn ghost sm" onClick={downloadTemplate}>
              <Download size={14} /> {t("Download template CSV")}
            </button>
          </div>
          {fileName && <small className="adm-hint">{fileName} — {t("{n} valid SKU rows detected", { n: rows.length })}</small>}
          {error && <p className="adm-form-error" role="alert">{error}</p>}
        </div>

        {rows.length > 0 && (
          <div className="adm-card adm-table-card" style={{ padding: 10 }}>
            <b>{t("Preview (first 10 rows)")}</b>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr><th>SKU</th><th>{t("Name")}</th><th>{t("Brand")}</th><th>{t("Category")}</th><th>{t("Price")}</th><th>{t("Stock")}</th><th>{t("Status")}</th></tr>
                </thead>
                <tbody>
                  {rows.slice(0, 10).map((r, idx) => (
                    <tr key={idx}>
                      <td dir="ltr">{String(r.sku || "")}</td>
                      <td>{String(r.name || "")}</td>
                      <td>{String(r.brand || "")}</td>
                      <td>{String(r.category || "")}</td>
                      <td>{String(r.price || "")}</td>
                      <td>{String(r.stock ?? "")}</td>
                      <td>{String(r.status || "draft")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {result && (
          <div className="adm-card" style={{ padding: 14, display: "grid", gap: 8 }}>
            <div className="row" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Badge tone="green">{t("{n} created", { n: result.created })}</Badge>
              <Badge tone="green">{t("{n} updated", { n: result.updated })}</Badge>
              <Badge tone={result.failed ? "red" : "neutral"}>{t("{n} failed", { n: result.failed })}</Badge>
            </div>
            {result.errors.length > 0 && (
              <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 13, maxHeight: 200, overflow: "auto" }}>
                {result.errors.slice(0, 50).map((e, idx) => (
                  <li key={idx}>{t("Row {row} ({sku}): {msg}", { row: e.row, sku: e.sku || "—", msg: e.message })}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Drawer>
  );
}
