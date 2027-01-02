import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, Share2, ShoppingBag, Sparkles, Gamepad2, Wrench } from "lucide-react";
import { buildLinkForIds } from "../../../lib/buildShare";
import { useStorefront } from "../StorefrontContext";
import { ProductImage } from "../parts";
import { buildCompatibility, componentPowerDrawW, getProductAttributes } from "../../../lib/productSpecs";
import type { Product } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import GameFpsTab from "./GameFpsTab";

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
  const toast = useToast();
  const [tab, setTab] = useState<"parts" | "games">("parts");
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [linkCopied, setLinkCopied] = useState(false);
  const [hideIncompatible, setHideIncompatible] = useState(true);
  const [budgetInput, setBudgetInput] = useState("180000");
  const [autoNotice, setAutoNotice] = useState("");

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

  function slotCompatible(slotSlug: string, candidate: Product, sel: Record<string, string>): boolean {
    const slotMap: Record<string, Product | undefined> = {};
    for (const s of slots) slotMap[s.slug] = s.options.find((p) => p.id === sel[s.slug]);
    const cpuAttr = slotMap["processeurs"] ? getProductAttributes(slotMap["processeurs"]) : null;
    const moboAttr = slotMap["cartes-meres"] ? getProductAttributes(slotMap["cartes-meres"]) : null;
    const ramAttr = slotMap["memoire-ram"] ? getProductAttributes(slotMap["memoire-ram"]) : null;
    const attr = getProductAttributes(candidate);

    if (slotSlug === "processeurs") {
      if (moboAttr && moboAttr.socket && attr.socket && attr.socket !== moboAttr.socket) return false;
      if (moboAttr && moboAttr.socket && attr.sockets.length > 0 && !attr.sockets.includes(moboAttr.socket)) return false;
      return true;
    }
    if (slotSlug === "cartes-meres") {
      if (cpuAttr && cpuAttr.socket && attr.socket && attr.socket !== cpuAttr.socket) return false;
      if (cpuAttr && cpuAttr.socket && attr.sockets.length > 0 && !attr.sockets.includes(cpuAttr.socket)) return false;
      if (ramAttr && ramAttr.ramType && attr.ramType && attr.ramType !== ramAttr.ramType) return false;
      return true;
    }
    if (slotSlug === "memoire-ram") {
      if (moboAttr && moboAttr.ramType && attr.ramType && attr.ramType !== moboAttr.ramType) return false;
      return true;
    }
    return true;
  }

  // Initial default selection + auto-replacement of selections made incompatible by another slot change.
  useEffect(() => {
    if (!slots.length) return;
    let changed = false;
    const next = { ...selected };
    for (const slot of slots) {
      if (!slot.options.length) continue;
      const current = next[slot.slug];
      const currentProduct = slot.options.find((p) => p.id === current);
      const currentValid = Boolean(currentProduct && slotCompatible(slot.slug, currentProduct, next));
      if (!currentValid) {
        const compat = slot.options.filter((p) => slotCompatible(slot.slug, p, next));
        const preferred = compat.find((p) => p.stock > 0) || compat[0] || slot.options.find((p) => p.stock > 0) || slot.options[0];
        const target = preferred ? preferred.id : "";
        if (next[slot.slug] !== target) {
          next[slot.slug] = target;
          changed = true;
        }
      }
    }
    if (changed) {
      if (Object.values(selected).some(Boolean)) {
        setAutoNotice(t("Certaines pièces ont été ajustées automatiquement pour rester compatibles.", "Some parts were auto-adjusted to stay compatible.", "تم تعديل بعض القطع تلقائياً للحفاظ على التوافق."));
      }
      setSelected(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slots, selected]);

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

  const psuEntry = chosen.find((c) => c.slot.slug === "alimentations");
  const psuWatts = psuEntry ? getProductAttributes(psuEntry.product).powerW || 0 : 0;
  const estimatedDraw = chosen.length
    ? Math.round(chosen.reduce((s, c) => s + componentPowerDrawW(c.product), 0) + 70)
    : 0;
  const headroomPct = psuWatts > 0 ? Math.max(0, Math.round(((psuWatts - estimatedDraw) / psuWatts) * 100)) : null;
  const loadPct = psuWatts > 0 ? Math.min(100, Math.round((estimatedDraw / psuWatts) * 100)) : 0;

  function runAutoBudget() {
    const budget = Math.max(20000, Number(budgetInput) || 180000);
    const bySlot: Record<string, Product[]> = {};
    for (const s of slots) bySlot[s.slug] = s.options;
    const cpu = (bySlot["processeurs"] || []).filter((p) => p.stock > 0).sort((a, b) => a.price - b.price);
    const cpuTarget = budget * 0.26;
    const gpuBudget = budget * 0.44;
    const cpuPick = [...cpu].filter((p) => p.price <= cpuTarget).sort((a, b) => b.price - a.price)[0] || cpu[0];
    if (!cpuPick) {
      toast.push(t("Catalogue insuffisant pour composer automatiquement.", "Not enough catalog parts for auto-build.", "لا توجد قطع كافية للتجميع التلقائي."), "error");
      return;
    }
    const cpuSocket = getProductAttributes(cpuPick).socket;
    const next: Record<string, string> = { "processeurs": cpuPick.id };
    const moboPick = (bySlot["cartes-meres"] || [])
      .filter((p) => p.stock > 0 && (!cpuSocket || (getProductAttributes(p).socket === cpuSocket || getProductAttributes(p).sockets.includes(cpuSocket))))
      .sort((a, b) => a.price - b.price)[0];
    if (moboPick) next["cartes-meres"] = moboPick.id;
    const moboRam = moboPick ? getProductAttributes(moboPick).ramType : null;
    const ramPick = (bySlot["memoire-ram"] || [])
      .filter((p) => p.stock > 0 && (!moboRam || getProductAttributes(p).ramType === moboRam))
      .sort((a, b) => a.price - b.price)[0];
    if (ramPick) next["memoire-ram"] = ramPick.id;
    const ssdPick = (bySlot["stockage-ssd"] || []).filter((p) => p.stock > 0).sort((a, b) => a.price - b.price)[0];
    if (ssdPick) next["stockage-ssd"] = ssdPick.id;
    const casePick = (bySlot["boitiers"] || []).filter((p) => p.stock > 0).sort((a, b) => a.price - b.price)[0];
    if (casePick) next["boitiers"] = casePick.id;
    const baseNoPsuGpu = Object.entries(next).reduce((s, [k, id]) => s + ((slots.find((sl) => sl.slug === k)?.options.find((p) => p.id === id)?.price) || 0), 0);
    const psuBudgetLeft = Math.max(8000, budget - baseNoPsuGpu - gpuBudget * 0.5);
    const psuPool = (bySlot["alimentations"] || []).filter((p) => p.stock > 0).sort((a, b) => a.price - b.price);
    const psuPick = [...psuPool].reverse().find((p) => p.price <= psuBudgetLeft + 12000) || psuPool[0];
    if (psuPick) next["alimentations"] = psuPick.id;

    const fixedWithoutGpu = Object.entries(next).reduce((s, [k, id]) => s + ((slots.find((sl) => sl.slug === k)?.options.find((p) => p.id === id)?.price) || 0), 0);
    const maxGpuPrice = Math.min(gpuBudget * 1.25, budget - fixedWithoutGpu - 2000);
    const gpuPick = (bySlot["cartes-graphiques"] || [])
      .filter((p) => p.stock > 0 && p.price <= maxGpuPrice)
      .sort((a, b) => b.price - a.price)[0] || (bySlot["cartes-graphiques"] || []).filter((p) => p.stock > 0).sort((a, b) => a.price - b.price)[0];
    if (gpuPick) next["cartes-graphiques"] = gpuPick.id;

    setSelected(next);
    setAutoNotice(t("Configuration équilibrée générée selon votre budget — vous pouvez ajuster chaque pièce.", "Balanced build generated for your budget — adjust any part freely.", "تم إنشاء تجميعة متوازنة حسب ميزانيتك — يمكنك تعديل أي قطعة."));
  }

  return (
    <div className="stack build-panel">
      <div className="row wrap" style={{ gap: 6 }}>
        <button type="button" className={"chip sm " + (tab === "parts" ? "active" : "")} onClick={() => setTab("parts")}>
          <Wrench size={13} /> {t("Par pièce", "Parts builder", "تركيب القطع")}
        </button>
        <button type="button" className={"chip sm " + (tab === "games" ? "active" : "")} onClick={() => setTab("games")}>
          <Gamepad2 size={13} /> {t("Par jeu & FPS", "By game & FPS", "حسب اللعبة والأداء")}
        </button>
      </div>

      {tab === "games" ? (
        <GameFpsTab
          onLoadIntoParts={(nextMap) => {
            setSelected(nextMap);
            setAutoNotice(t("Configuration chargée dans le builder — personnalisez-la librement.", "Build loaded into parts builder — customize freely.", "تم تحميل التجميعة في أداة التركيب — عدّلها بحرية."));
            setTab("parts");
          }}
        />
      ) : (
        <>
          <p>
            {t(
              "Composez votre configuration pièce par pièce. Les composants incompatibles (socket / RAM) sont filtrés automatiquement.",
              "Plan your build part by part. Incompatible parts (socket / RAM) are filtered automatically.",
              "اختر تجميعتك قطعة بقطعة. يتم تصفية القطع غير المتوافقة (السوكت / الرام) تلقائياً.",
            )}
          </p>

          <div className="soft" style={{ padding: 10, borderRadius: 10, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <Sparkles size={15} />
            <span style={{ fontSize: 12, fontWeight: 700 }}>{t("Budget cible :", "Target budget:", "الميزانية المستهدفة:")}</span>
            <input type="number" min={20000} step={5000} value={budgetInput} onChange={(e) => setBudgetInput(e.target.value)} style={{ width: 110 }} aria-label={t("Budget en dinars", "Budget in DZD", "الميزانية بالدينار")} />
            <span style={{ fontSize: 12 }}>DA</span>
            <button type="button" className="chip sm active" onClick={runAutoBudget}>{t("Auto-composer", "Auto-build", "تجميع تلقائي")}</button>
            <label className="row" style={{ gap: 4, fontSize: 12, marginInlineStart: "auto" }}>
              <input type="checkbox" checked={hideIncompatible} onChange={(e) => setHideIncompatible(e.target.checked)} />
              {t("Masquer incompatibles", "Hide incompatible", "إخفاء غير المتوافق")}
            </label>
          </div>
          {autoNotice && <small className="soft-text" role="status">{autoNotice}</small>}

          {slots.map((slot) => {
            const product = slot.options.find((p) => p.id === selected[slot.slug]);
            const compatOptions = slot.options.filter((p) => slotCompatible(slot.slug, p, selected));
            const listToRender = hideIncompatible ? (compatOptions.length ? compatOptions : slot.options) : slot.options;
            if (!slot.options.length) return null;
            return (
              <div className="build-slot" key={slot.slug}>
                <div className="build-slot-img">{product ? <ProductImage product={product} /> : null}</div>
                <div className="build-slot-main">
                  <label>
                    <span>{t(slot.label[0], slot.label[1], slot.label[2])}</span>
                    <select
                      value={selected[slot.slug] ?? ""}
                      onChange={(e) => setSelected((prev) => ({ ...prev, [slot.slug]: e.target.value }))}
                    >
                      <option value="">{t("Aucun", "None", "بدون")}</option>
                      {listToRender.map((option) => (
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

          {psuWatts > 0 && (
            <div className="soft" style={{ padding: 10, borderRadius: 10 }}>
              <div className="spread" style={{ fontSize: 12 }}>
                <span>{t("Estimation consommation vs PSU", "Estimated power draw vs PSU", "الاستهلاك التقديري مقارنة بالمزود")}</span>
                <b>~{estimatedDraw} W / {psuWatts} W {headroomPct !== null ? `(${t("marge", "headroom", "هامش")} ${headroomPct}%)` : ""}</b>
              </div>
              <div style={{ height: 8, background: "rgba(0,0,0,.12)", borderRadius: 6, overflow: "hidden", marginTop: 6 }}>
                <div style={{ height: "100%", width: `${loadPct}%`, background: headroomPct !== null && headroomPct < 15 ? "#dc3545" : headroomPct !== null && headroomPct < 28 ? "#e6a700" : "#198754" }} />
              </div>
            </div>
          )}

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
              {t("Un composant sélectionné est en rupture de stock.", "One selected part is out of stock.", "إحدى القطع المختارة غير متوفرة في المخزون.")}
            </p>
          )}
          <div className="soft build-total">
            <div className="spread">
              <span>{chosen.length} {t("composants", "parts", "قطع")}</span>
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
              {linkCopied ? t("Lien copié !", "Link copied!", "تم نسخ الرابط!") : t("Partager la configuration", "Share build link", "مشاركة التجميعة")}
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
        </>
      )}
    </div>
  );
}
