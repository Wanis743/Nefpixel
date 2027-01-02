import { useMemo, useState } from "react";
import { ShoppingBag, Wrench } from "lucide-react";
import { findRecommendedBuilds, GAME_PROFILES, type Resolution } from "../../../lib/fpsEstimator";
import type { Category, Product } from "../../../lib/types";
import { useStorefront } from "../StorefrontContext";

export default function GameFpsTab({ onLoadIntoParts }: { onLoadIntoParts: (map: Record<string, string>) => void }) {
  const { products, categories, money, t, addToCart } = useStorefront();
  const [gameIds, setGameIds] = useState<string[]>(["valorant", "gta5"]);
  const [resolution, setResolution] = useState<Resolution>("1080p");
  const [targetFps, setTargetFps] = useState(120);
  const [budgetStr, setBudgetStr] = useState("200000");

  const slugByCatId = useMemo(
    () => new Map<string, string>(categories.map((c: Category) => [c.id, c.slug])),
    [categories],
  );
  const builds = useMemo(
    () =>
      findRecommendedBuilds(
        products,
        slugByCatId,
        gameIds,
        resolution,
        targetFps,
        Math.max(0, Number(budgetStr) || 0),
        3,
      ),
    [products, slugByCatId, gameIds, resolution, targetFps, budgetStr],
  );

  return (
    <div className="stack" style={{ display: "grid", gap: 12 }}>
      <p className="soft-text" style={{ margin: 0, fontSize: 13 }}>
        {t(
          "Choisissez vos jeux et résolution : nous proposons des configurations compatibles en stock avec une estimation de FPS par jeu.",
          "Pick your games and resolution: we suggest compatible in-stock builds with estimated FPS per game.",
          "اختر ألعابك ودقة الشاشة لنقترح عليك تجميعات متوافقة متوفرة في المخزون مع تقدير الإطارات لكل لعبة.",
        )}
      </p>
      <div className="row wrap" style={{ gap: 6 }}>
        {GAME_PROFILES.map((g) => {
          const active = gameIds.includes(g.id);
          return (
            <button
              key={g.id}
              type="button"
              className={"chip sm " + (active ? "active" : "")}
              aria-pressed={active}
              onClick={() => setGameIds((prev) => (prev.includes(g.id) ? (prev.length > 1 ? prev.filter((x) => x !== g.id) : prev) : [...prev, g.id]))}
            >
              {g.label}
            </button>
          );
        })}
      </div>
      <div className="row wrap" style={{ gap: 10 }}>
        <label style={{ fontSize: 12 }}>{t("Résolution", "Resolution", "الدقة")}
          <select value={resolution} onChange={(e) => setResolution(e.target.value as Resolution)}>
            <option value="1080p">Full HD 1080p</option>
            <option value="1440p">QHD 1440p</option>
            <option value="4K">4K UHD</option>
          </select>
        </label>
        <label style={{ fontSize: 12 }}>{t("FPS visés", "Target FPS", "الإطارات المستهدفة")}
          <select value={targetFps} onChange={(e) => setTargetFps(Number(e.target.value))}>
            {[60, 100, 144, 165, 240].map((f) => <option key={f} value={f}>{f} FPS</option>)}
          </select>
        </label>
        <label style={{ fontSize: 12 }}>{t("Budget max (DA, 0 = illimité)", "Max budget (DA, 0 = any)", "أقصى ميزانية (دج، 0 = بلا حد)")}
          <input type="number" min={0} step={10000} value={budgetStr} onChange={(e) => setBudgetStr(e.target.value)} style={{ width: 120 }} />
        </label>
      </div>

      {builds.length === 0 ? (
        <p className="soft-text">{t("Aucune combinaison disponible en stock pour ces critères. Essayez un budget plus large.", "No in-stock combination matches these criteria. Try a wider budget.", "لا توجد تجميعة متوفرة بهذه المعايير. جرب ميزانية أوسع.")}</p>
      ) : (
        builds.map((b, idx) => {
          const allInStock = b.parts.every((x) => x.product.stock > 0 || x.product.preorderEnabled);
          return (
            <div key={idx} className="soft" style={{ padding: 12, borderRadius: 12, display: "grid", gap: 8 }} data-testid="fps-build-card">
              <div className="spread">
                <b style={{ fontSize: 14 }}>{t("Config", "Build", "تجميعة")} #{idx + 1} · {money(b.total)}</b>
                <span className={"chip sm " + (b.meetsTarget ? "active" : "")}>
                  {b.meetsTarget ? t("Objectif FPS atteint ✓", "Target FPS met ✓", "الأداء المستهدف محقق ✓") : t("Meilleur choix dans le budget", "Best within budget", "أفضل اختيار حسب الميزانية")}
                </span>
              </div>
              <div style={{ display: "grid", gap: 3, fontSize: 12 }}>
                {b.parts.map((part: { slotSlug: string; product: Product }) => (
                  <div key={part.slotSlug} className="spread">
                    <span>{part.product.name}</span>
                    <small>{money(part.product.price)}</small>
                  </div>
                ))}
              </div>
              <div className="row wrap" style={{ gap: 6 }}>
                {Object.entries(b.fpsByGame).map(([gid, fps]) => {
                  const game = GAME_PROFILES.find((g) => g.id === gid);
                  return <span key={gid} className="chip sm" style={{ fontWeight: 700 }}>{game?.label || gid}: ~{fps} FPS</span>;
                })}
              </div>
              <div className="row wrap" style={{ gap: 8 }}>
                <button type="button" className="chip sm" onClick={() => onLoadIntoParts(Object.fromEntries(b.parts.map((x: { slotSlug: string; product: Product }) => [x.slotSlug, x.product.id])))}>
                  <Wrench size={13} /> {t("Ajuster les pièces", "Customize parts", "تعديل القطع")}
                </button>
                <button type="button" className="cta sm" disabled={!allInStock} onClick={() => addToCart(b.parts.map((x: { product: Product }) => x.product.id), true)}>
                  <ShoppingBag size={14} /> {t("Ajouter la config", "Add full build", "أضف التجميعة")}
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
