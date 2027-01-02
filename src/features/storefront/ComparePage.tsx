import { useEffect, useMemo, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { Columns3, Copy, Printer, X, Plus, ShoppingBag } from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import { applySeoHead } from "../../lib/seoHead";
import { localizePath } from "../../lib/localeUrl";
import { compareRowsForProducts } from "../../lib/productSpecs";
import { openPrintHtml } from "../../lib/printHtml";
import { escapeLabelHtml } from "../../lib/shippingLabels";
import { useToast } from "../../components/Toast";
import { Price, ProductImage, StockLabel } from "./parts";

export default function ComparePage() {
  const { t, langKey, settings, products, money, to, addToCart } = useStorefront();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [pickerSearch, setPickerSearch] = useState("");

  const slugs = useMemo(
    () => (params.get("items") || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 4),
    [params],
  );

  const items = useMemo(() => {
    const out = slugs
      .map((slug) => products.find((p) => p.slug.toLowerCase() === slug.toLowerCase() || p.id === slug))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));
    return Array.from(new Map(out.map((p) => [p.id, p])).values()).slice(0, 4);
  }, [slugs, products]);

  useEffect(() => {
    applySeoHead({
      title: `${t("Comparateur de produits", "Product comparison", "مقارنة المنتجات")} — ${settings.storeName}`,
      canonicalPath: "/compare",
      lang: langKey,
      noindex: true,
    });
  }, [t, langKey, settings.storeName]);

  function updateSlugs(nextSlugs: string[]) {
    const clean = Array.from(new Set(nextSlugs.filter(Boolean))).slice(0, 4);
    const next = new URLSearchParams(params);
    if (clean.length) next.set("items", clean.map((s) => encodeURIComponent(s)).join(","));
    else next.delete("items");
    setParams(next, { replace: true });
  }

  const suggestions = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    const ids = new Set(items.map((p) => p.id));
    if (!q) return products.filter((p) => !ids.has(p.id)).slice(0, 8);
    return products.filter((p) => !ids.has(p.id) && (p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q))).slice(0, 8);
  }, [pickerSearch, products, items]);

  const rows = compareRowsForProducts(items, money, t);

  function copyLink() {
    const url = `${window.location.origin}${localizePath("/compare", langKey)}?items=${items.map((p) => encodeURIComponent(p.slug)).join(",")}`;
    void navigator.clipboard.writeText(url).then(
      () => toast.push(t("Lien de comparaison copié !", "Comparison link copied!", "تم نسخ رابط المقارنة!")),
      () => window.prompt("URL", url),
    );
  }

  function printComparison() {
    if (!items.length) return;
    const headCells = items.map((p) => `<th><div style="font-size:11px">${escapeLabelHtml(p.name)}</div><div style="font-weight:900;font-size:13px">${escapeLabelHtml(money(p.price))}</div></th>`).join("");
    const bodyRows = rows.map((r) => `<tr><th style="text-align:start">${escapeLabelHtml(r.label)}</th>${r.values.map((v) => `<td>${escapeLabelHtml(v)}</td>`).join("")}</tr>`).join("");
    const html = `<!doctype html><html lang="${langKey}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'"><title>Comparison — ${escapeLabelHtml(settings.storeName)}</title>
<style>body{font:12px Arial,sans-serif;margin:16px;color:#111}h1{font-size:18px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:6px}th{background:#f1f1f1}</style></head><body>
<h1>${escapeLabelHtml(settings.storeName)} — ${escapeLabelHtml(t("Comparatif technique", "Technical comparison", "مقارنة تقنية"))}</h1>
<table><thead><tr><th>Caractéristiques</th>${headCells}</tr></thead><tbody>${bodyRows}</tbody></table>
</body></html>`;
    openPrintHtml(html, "width=900,height=800");
  }

  return (
    <main className="shell product-page" style={{ maxWidth: 1180, margin: "0 auto", padding: "20px 16px 40px" }}>
      <p><Link to={to("/")} className="link">{settings.storeName}</Link> / {t("Comparateur", "Compare", "المقارنة")}</p>
      <section className="soft" style={{ padding: 20, borderRadius: 16, marginBottom: 16 }}>
        <div className="spread wrap" style={{ gap: 10 }}>
          <div className="row" style={{ gap: 8 }}><Columns3 size={24} />
            <h1 style={{ margin: 0, fontSize: "clamp(20px, 3vw, 28px)" }}>{t("Comparer des produits côte à côte", "Compare products side by side", "مقارنة المنتجات جنباً إلى جنب")}</h1>
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="chip" disabled={!items.length} onClick={copyLink}><Copy size={14} /> {t("Copier le lien à partager", "Copy share link", "نسخ رابط للمشاركة")}</button>
            <button type="button" className="chip" disabled={!items.length} onClick={printComparison}><Printer size={14} /> {t("Imprimer", "Print", "طباعة")}</button>
          </div>
        </div>

        <div style={{ marginTop: 14 }}>
          <input value={pickerSearch} onChange={(e) => setPickerSearch(e.target.value)} placeholder={t("Rechercher un produit à ajouter à la comparaison…", "Search a product to add to compare…", "ابحث عن منتج لإضافته للمقارنة…")} aria-label={t("Rechercher un produit", "Search product", "ابحث عن منتج")} style={{ width: "100%" }} />
          {suggestions.length > 0 && items.length < 4 && (
            <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
              {suggestions.map((p) => (
                <button key={p.id} type="button" className="chip sm" onClick={() => { updateSlugs([...slugs, p.slug]); setPickerSearch(""); }}>
                  <Plus size={12} /> {p.name.slice(0, 46)}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {items.length === 0 ? (
        <div className="soft" style={{ padding: 28, borderRadius: 14, textAlign: "center" }}>
          <p style={{ margin: 0 }}>{t("Sélectionnez au moins un produit ci-dessus pour lancer la comparaison.", "Pick at least one product above to start comparing.", "اختر منتجاً واحداً على الأقل من الأعلى لبدء المقارنة.")}</p>
        </div>
      ) : (
        <div className="soft" style={{ padding: 12, borderRadius: 14, overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: items.length * 200 }}>
            <thead>
              <tr>
                <th style={{ textAlign: "start", padding: 10, verticalAlign: "top", width: 170 }}>{t("Caractéristique", "Specification", "المواصفة")}</th>
                {items.map((p) => (
                  <th key={p.id} style={{ verticalAlign: "top", padding: 10, borderInlineStart: "1px solid rgba(0,0,0,.08)", textAlign: "start", minWidth: 190 }}>
                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <span className="chip sm">{items.indexOf(p) + 1}</span>
                      <button type="button" className="chip sm" aria-label={t("Retirer", "Remove", "حذف")} onClick={() => updateSlugs(slugs.filter((s) => s !== p.slug && s.toLowerCase() !== p.slug.toLowerCase()))}><X size={13} /></button>
                    </div>
                    <Link to={to(`/product/${encodeURIComponent(p.slug)}`)} style={{ display: "block", width: 120, height: 100, margin: "8px auto" }}><ProductImage product={p} /></Link>
                    <Link to={to(`/product/${encodeURIComponent(p.slug)}`)} style={{ fontWeight: 700, fontSize: 13, display: "block", color: "inherit", textDecoration: "none" }}>{p.name}</Link>
                    <div style={{ marginTop: 6 }}><Price product={p} /></div>
                    <div style={{ marginTop: 4, fontSize: 12 }}><StockLabel product={p} /></div>
                    <button type="button" className="cta sm" style={{ marginTop: 8, width: "100%", justifyContent: "center" }} disabled={p.stock <= 0 && !p.preorderEnabled} onClick={() => addToCart([p.id], true)}>
                      <ShoppingBag size={14} /> {t("Ajouter", "Add to bag", "أضف للسلة")}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, idx) => (
                <tr key={r.key} style={{ background: idx % 2 ? "rgba(0,0,0,.025)" : "transparent" }}>
                  <th scope="row" style={{ textAlign: "start", padding: "9px 10px", fontWeight: 600, fontSize: 12.5 }}>{r.label}</th>
                  {r.values.map((val, j) => (
                    <td key={j} style={{ padding: "9px 10px", fontSize: 12.5, borderInlineStart: "1px solid rgba(0,0,0,.06)" }}>{val || "—"}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
