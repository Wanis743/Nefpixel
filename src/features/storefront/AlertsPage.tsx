import { useEffect, useState, type FormEvent } from "react";
import { BellRing, CheckCircle2, ShoppingBag, TrendingDown } from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import { applySeoHead } from "../../lib/seoHead";
import { localizePath } from "../../lib/localeUrl";
import { getMyAlerts } from "../../lib/customerRequestsApi";
import type { MyAlertItem } from "../../lib/types";
import { errorMessage } from "../../lib/supabase";
import { ProductImage } from "./parts";

export default function AlertsPage() {
  const { t, langKey, settings, money, productById, viewProduct, addVariantToCart } = useStorefront();
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [items, setItems] = useState<MyAlertItem[] | null>(null);

  useEffect(() => {
    applySeoHead({
      title: `${t("Mes alertes stock et baisse de prix", "My stock & price alerts", "تنبيهات توفر المنتجات وانخفاض السعر")} — ${settings.storeName}`,
      description: t("Consultez les produits dont vous avez demandé une alerte et qui sont maintenant disponibles ou en baisse de prix.", "Check your subscribed products that are now back in stock or on price drop.", "اطّلع على المنتجات التي طلبت تنبيهها وأصبحت متوفرة أو انخفض سعرها."),
      canonicalPath: "/alerts",
      lang: langKey,
      noindex: true,
    });
  }, [t, langKey, settings.storeName]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      setItems(await getMyAlerts(phone));
    } catch (ex) {
      setErr(errorMessage(ex));
      setItems(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="shell product-page" style={{ maxWidth: 960, margin: "0 auto", padding: "20px 16px 40px" }}>
      <p><a href={localizePath("/", langKey)} className="link">{settings.storeName}</a> / {t("Mes alertes", "My alerts", "تنبيهاتي")}</p>
      <section className="soft" style={{ padding: 22, borderRadius: 16 }}>
        <div className="row" style={{ gap: 10 }}><BellRing size={24} />
          <h1 style={{ margin: 0, fontSize: "clamp(21px, 3vw, 29px)" }}>{t("Mes alertes stock & baisse de prix", "My stock & price drop alerts", "تنبيهات التوفر وانخفاض السعر")}</h1>
        </div>
        <p className="soft-text" style={{ marginTop: 6 }}>
          {t(
            "Entrez le numéro de téléphone que vous avez utilisé pour demander une alerte sur un produit. Nous affichons ici en direct ceux qui sont de nouveau disponibles ou moins chers.",
            "Enter the phone number you used to subscribe to product alerts. We show live which items are now back in stock or cheaper.",
            "أدخل رقم الهاتف الذي استخدمته للاشتراك في تنبيهات المنتجات لنرى لك فوراً ما أصبح متوفراً أو أرخص الآن.",
          )}
        </p>
        <form className="row wrap" style={{ gap: 8, marginTop: 12 }} onSubmit={submit}>
          <input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} required maxLength={20} placeholder="0550 12 34 56" aria-label={t("Téléphone", "Phone", "الهاتف")} style={{ flex: "1 1 220px" }} />
          <button type="submit" className="cta" disabled={busy}>{busy ? t("Vérification…", "Checking…", "جارٍ الفحص…") : t("Voir mes alertes", "Show my alerts", "عرض تنبيهاتي")}</button>
        </form>
        {err && <p role="alert" style={{ color: "#d33", marginTop: 10 }}>{err}</p>}
      </section>

      {items !== null && (
        <section style={{ marginTop: 18, display: "grid", gap: 10 }}>
          {items.length === 0 ? (
            <div className="soft" style={{ padding: 20, borderRadius: 14, textAlign: "center" }}>
              <p style={{ margin: 0 }}>{t("Aucune alerte active trouvée pour ce numéro.", "No active alerts found for this number.", "لا توجد تنبيهات مسجلة لهذا الرقم.")}</p>
              <p className="soft-text" style={{ fontSize: 13, marginTop: 6 }}>{t("Sur une fiche produit en rupture, utilisez le bloc d'alerte retour en stock ou de baisse de prix pour vous inscrire.", "On an out-of-stock or expensive product page, use the restock or price-drop alert box to subscribe.", "من صفحة المنتج غير المتوفر استخدم خانة تنبيه توفر المنتج أو انخفاض السعر للاشتراك.")}</p>
            </div>
          ) : (
            items.map((it) => {
              const prod = productById.get(it.product_id);
              return (
                <div key={`${it.kind}-${it.product_id}`} className="soft" style={{ padding: 14, borderRadius: 14, display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
                  {prod ? <div style={{ width: 76, height: 76, flexShrink: 0 }}><ProductImage product={prod} /></div> : null}
                  <div style={{ flex: "1 1 240px" }}>
                    <div className="row wrap" style={{ gap: 6 }}>
                      <span className="chip sm">{it.kind === "restock" ? <BellRing size={12} /> : <TrendingDown size={12} />} {it.kind === "restock" ? t("Alerte stock", "Stock alert", "تنبيه توفر") : t("Baisse de prix", "Price drop", "انخفاض سعر")}</span>
                      {it.is_ready && <span className="chip sm active"><CheckCircle2 size={12} /> {it.kind === "restock" ? t("Disponible maintenant !", "Available now!", "متوفر الآن!") : t("Prix cible atteint !", "Target price hit!", "وصل السعر المطلوب!")}</span>}
                    </div>
                    <button type="button" className="link" style={{ textAlign: "start", fontWeight: 800, fontSize: 15, marginTop: 5 }} onClick={() => viewProduct(it.product_id)}>{it.product_name}</button>
                    <div className="soft-text" style={{ fontSize: 12 }}>
                      {it.brand_name && <span>{it.brand_name} · </span>}
                      <b>{money(it.price)}</b>
                      {it.kind === "price_drop" && it.target_price ? <span> · {t("Prix souhaité :", "Target:", "السعر المطلوب:")} {money(it.target_price)}</span> : null}
                      {it.kind === "price_drop" && it.reference_price ? <span> · {t("Ancien prix repère :", "Reference:", "السعر المرجعي:")} {money(it.reference_price)}</span> : null}
                    </div>
                  </div>
                  <div className="row wrap" style={{ gap: 6 }}>
                    <button type="button" className="chip" onClick={() => viewProduct(it.product_id)}>{t("Voir", "View", "عرض")}</button>
                    {prod && (prod.stock > 0 || prod.preorderEnabled) && (
                      <button type="button" className="cta sm" onClick={() => addVariantToCart(prod.id, null, 1, true)}><ShoppingBag size={14} /> {t("Ajouter au panier", "Add to bag", "أضف للسلة")}</button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </section>
      )}
    </main>
  );
}
