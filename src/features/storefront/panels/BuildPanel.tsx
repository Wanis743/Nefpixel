import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, Share2, ShoppingBag } from "lucide-react";
import { buildLinkForIds } from "../../../lib/buildShare";
import { useStorefront } from "../StorefrontContext";
import { ProductImage } from "../parts";
import { buildCompatibility } from "../../../lib/productSpecs";

const SLOTS: { slug: string; label: [string, string, string] }[] = [
  { slug: "processeurs", label: ["Processeur", "Processor", "المعالج"] },
  { slug: "cartes-meres", label: ["Carte mère", "Motherboard", "اللوحة الأم"] },
  { slug: "memoire-ram", label: ["Mémoire RAM", "Memory", "الذاكرة"] },
  { slug: "stockage-ssd", label: ["Stockage SSD", "SSD storage", "التخزين"] },
  { slug: "alimentations", label: ["Alimentation", "Power supply", "مزود الطاقة"] },
  { slug: "boitiers", label: ["Boîtier", "Case", "الصندوق"] },
  { slug: "refroidissement", label: ["Refroidissement", "Cooling", "التبريد"] },
  { slug: "cartes-graphiques", label: ["Carte graphique", "Graphics card", "بطاقة الرسوميات"] },
];

export default function BuildPanel() {
  const { categories, products, brandName, money, addToCart, t } = useStorefront();
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [linkCopied, setLinkCopied] = useState(false);

  const slots = useMemo(
    () =>
      SLOTS.map((slot) => {
        const category = categories.find((c) => c.slug === slot.slug);
        const options = category
          ? products.filter((p) => p.categoryId === category.id).sort((a, b) => a.sortOrder - b.sortOrder)
          : [];
        return { ...slot, category, options };
      }),
    [categories, products],
  );

  useEffect(() => {
    setSelected((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const slot of slots) {
        if (!slot.options.length) continue;
        const current = next[slot.slug];
        const stillValid = current === "" || slot.options.some((p) => p.id === current);
        if (!stillValid || current === undefined) {
          const preferred = slot.options.find((p) => p.stock > 0) ?? slot.options[0];
          if (next[slot.slug] !== preferred.id) {
            next[slot.slug] = preferred.id;
            changed = true;
          }
        }
      }
      return changed ? next : prev;
    });
  }, [slots]);

  const chosen = slots.flatMap((slot) => {
    const product = slot.options.find((p) => p.id === selected[slot.slug]);
    return product ? [{ slot, product }] : [];
  });

  const total = chosen.reduce((sum, entry) => sum + entry.product.price, 0);
  const { warnings, notes } = buildCompatibility(
    chosen.map((entry) => ({ slotSlug: entry.slot.slug, product: entry.product })),
    t,
  );
  const hasStockIssue = chosen.some((entry) => entry.product.stock <= 0);
  const canAdd = chosen.length > 0 && warnings.length === 0 && !hasStockIssue;

  return (
    <div className="stack build-panel">
      <p>
        {t(
          "Composez votre configuration pièce par pièce. Les composants et les prix proviennent du catalogue en direct.",
          "Plan your build part by part. Parts and prices come straight from the live catalog.",
          "اختر تجميعتك قطعة بقطعة. القطع والأسعار مأخوذة مباشرة من الكتالوج.",
        )}
      </p>
      {slots.map((slot) => {
        const product = slot.options.find((p) => p.id === selected[slot.slug]);
        if (!slot.options.length) return null;
        return (
          <div className="build-slot" key={slot.slug}>
            <div className="build-slot-img">
              {product ? <ProductImage product={product} /> : null}
            </div>
            <div className="build-slot-main">
              <label>
                <span>{t(slot.label[0], slot.label[1], slot.label[2])}</span>
                <select
                  value={selected[slot.slug] ?? ""}
                  onChange={(e) => setSelected((prev) => ({ ...prev, [slot.slug]: e.target.value }))}
                >
                  <option value="">{t("Aucun", "None", "بدون")}</option>
                  {slot.options.map((option) => (
                    <option key={option.id} value={option.id}>
                      {brandName(option.brandId)} {option.name}
                      {option.stock <= 0 ? ` — ${t("rupture", "out of stock", "غير متوفر")}` : ""}
                    </option>
                  ))}
                </select>
              </label>
              {product && (
                <div className="spread build-slot-meta">
                  <small>{product.specs.slice(0, 2).join(" · ")}</small>
                  <b>{money(product.price)}</b>
                </div>
              )}
            </div>
          </div>
        );
      })}
      {warnings.map((warning) => (
        <p key={warning} className="build-warning row">
          <AlertTriangle />
          {warning}
        </p>
      ))}
      {notes.map((note) => (
        <p key={note} className="soft row build-note">
          <Check />
          {note}
        </p>
      ))}
      {hasStockIssue && (
        <p className="build-warning row">
          <AlertTriangle />
          {t(
            "Un composant sélectionné est en rupture de stock.",
            "One selected part is out of stock.",
            "إحدى القطع المختارة غير متوفرة في المخزون.",
          )}
        </p>
      )}
      <div className="soft build-total">
        <div className="spread">
          <span>
            {chosen.length} {t("composants", "parts", "قطع")}
          </span>
          <strong>{money(total)}</strong>
        </div>
        <button
          type="button"
          className="chip"
          disabled={!chosen.length}
          onClick={async () => {
            const url = buildLinkForIds(chosen.map((e) => e.product.id));
            try {
              await navigator.clipboard.writeText(url);
              setLinkCopied(true);
              window.setTimeout(() => setLinkCopied(false), 2500);
            } catch {
              window.prompt("Share build link", url);
            }
          }}
        >
          <Share2 />
          {linkCopied
            ? t("Lien copié !", "Link copied!", "تم نسخ الرابط!")
            : t("Partager la configuration", "Share build link", "مشاركة التجميعة")}
        </button>
        <button type="button" className="cta" disabled={!canAdd} onClick={() => addToCart(chosen.map((e) => e.product.id))}>
          <ShoppingBag />
          {t("Ajouter la configuration", "Add build to bag", "أضف التجميعة إلى السلة")}
        </button>
        {canAdd && (
          <small className="row">
            <Check /> {t("Composants disponibles ajoutés au panier.", "Available parts are added to your bag.", "تتم إضافة القطع المتوفرة إلى سلتك.")}
          </small>
        )}
      </div>
    </div>
  );
}
