import { useEffect, useMemo } from "react";
import { Link } from "react-router-dom";
import { Camera, ShoppingBag } from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import { applySeoHead } from "../../lib/seoHead";
import { safeImageUrl } from "../../lib/security";
import { ProductImage } from "./parts";

export function CustomerBuildsStrip() {
  const { t, allReviews: reviews, productById, to, money } = useStorefront();
  const featured = useMemo(
    () => reviews.filter((r) => r.status === "approved" && r.featuredInGallery && r.images.length > 0).slice(0, 8),
    [reviews],
  );
  if (!featured.length) return null;

  return (
    <section style={{ marginTop: 28 }} aria-label={t("Nos montages clients", "Customer builds", "تجميعات زبائننا")}>
      <div className="spread wrap" style={{ marginBottom: 12 }}>
        <div className="row" style={{ gap: 8 }}><Camera size={20} />
          <h2 style={{ margin: 0, fontSize: 20 }}>{t("Vos montages PC avec NEFPIXEL", "Your setups built with NEFPIXEL", "تجميعاتكم الحقيقية مع NEFPIXEL")}</h2>
        </div>
        <Link to={to("/gallery")} className="chip sm">{t("Voir toute la galerie", "View full gallery", "عرض المعرض كاملاً")}</Link>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 14 }}>
        {featured.map((r) => {
          const prod = productById.get(r.productId);
          const img = safeImageUrl(r.images[0]);
          return (
            <article key={r.id} className="soft" style={{ borderRadius: 14, overflow: "hidden", display: "flex", flexDirection: "column" }}>
              {img && (
                <a href={prod ? to(`/product/${encodeURIComponent(prod.slug)}`) : to("/gallery")} style={{ display: "block", height: 170, overflow: "hidden", background: "#fff" }}>
                  <img src={img} alt={r.title || r.authorName} loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                </a>
              )}
              <div style={{ padding: 12, display: "grid", gap: 4, flex: 1 }}>
                <div style={{ color: "#e6a700", fontSize: 12 }}>{"★".repeat(r.rating)}</div>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{r.title || r.authorName}</div>
                <p style={{ margin: 0, fontSize: 12, color: "#555" }}>{r.body.slice(0, 90)}{r.body.length > 90 ? "…" : ""}</p>
                {prod && (
                  <Link to={to(`/product/${encodeURIComponent(prod.slug)}`)} className="chip sm" style={{ marginTop: "auto", justifyContent: "center" }}>
                    {t("Produit associé", "Shop component", "شراء القطعة")} · {money(prod.price)}
                  </Link>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export default function GalleryPage() {
  const { t, langKey, settings, allReviews: reviews, productById, addToCart, money, to } = useStorefront();

  useEffect(() => {
    applySeoHead({
      title: `${t("Galerie des montages de nos clients", "Customer PC builds gallery", "معرض تجميعات زبائننا")} — ${settings.storeName}`,
      description: t(
        "Découvrez de vraies configurations PC montées par nos clients en Algérie avec photos et composants à la vente.",
        "Browse real PC builds assembled by our customers in Algeria with photos and linked parts.",
        "اكتشف تجميعات حاسوب حقيقية ركّبها زبائننا في الجزائر مع الصور والمكونات المرتبطة.",
      ),
      canonicalPath: "/gallery",
      lang: langKey,
      type: "website",
    });
  }, [t, langKey, settings.storeName]);

  const items = useMemo(
    () => reviews.filter((r) => r.status === "approved" && r.featuredInGallery && r.images.length > 0),
    [reviews],
  );

  return (
    <main className="shell product-page" style={{ maxWidth: 1120, margin: "0 auto", padding: "20px 16px 40px" }}>
      <p><Link to={to("/")} className="link">{settings.storeName}</Link> / {t("Galerie clients", "Customer gallery", "معرض الزبائن")}</p>
      <header className="soft" style={{ padding: 22, borderRadius: 16, marginBottom: 18 }}>
        <div className="row" style={{ gap: 10 }}><Camera size={24} />
          <h1 style={{ margin: 0, fontSize: "clamp(22px, 3.2vw, 30px)" }}>{t("Les montages de nos clients", "Built by our community", "تجميعات زبائننا")}</h1>
        </div>
        <p className="soft-text" style={{ margin: "8px 0 0", fontSize: 14 }}>
          {t(
            "Photos réelles envoyées par nos clients et sélectionnées par notre équipe. Cliquez sur le produit lié pour retrouver le même composant ou similaire en boutique.",
            "Real photos shared by our customers and curated by our team. Click the linked product to shop that component.",
            "صور حقيقية أرسلها زبائننا واختارها فريقنا. انقر على المنتج المرتبط لشراء نفس القطعة.",
          )}
        </p>
      </header>

      {items.length === 0 ? (
        <div className="soft" style={{ padding: 30, borderRadius: 14, textAlign: "center" }}>
          <p style={{ margin: 0, fontWeight: 700 }}>{t("Notre galerie est en cours de préparation !", "Our gallery is filling up — check back soon!", "معرضنا قيد الإعداد — عد قريباً!")}</p>
          <p className="soft-text" style={{ fontSize: 13, marginTop: 8 }}>
            {t("Envoyez vos photos de montage avec votre avis produit pour apparaître ici et partager votre configuration.", "Attach photos to your product review to share your setup with the community.", "أرفق صور تجميعتك مع تقييمك للمنتج لمشاركتها مع باقي الزبائن.")}
          </p>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 16 }}>
          {items.map((r) => {
            const prod = productById.get(r.productId);
            return (
              <article key={r.id} className="soft" style={{ borderRadius: 16, overflow: "hidden", display: "flex", flexDirection: "column" }}>
                <div style={{ background: "#fff", padding: 8, display: "grid", gap: 8 }}>
                  {r.images.slice(0, 4).map((raw, idx) => {
                    const src = safeImageUrl(raw);
                    return src ? <img key={src + idx} src={src} alt={`${r.authorName} setup ${idx + 1}`} loading="lazy" style={{ width: "100%", maxHeight: 280, objectFit: "contain", borderRadius: 10 }} /> : null;
                  })}
                </div>
                <div style={{ padding: 14, display: "grid", gap: 8 }}>
                  <div className="row wrap" style={{ justifyContent: "space-between" }}>
                    <b>{r.authorName}</b>
                    <span style={{ color: "#e6a700" }}>{"★".repeat(r.rating)}</span>
                  </div>
                  {r.title && <b style={{ fontSize: 14 }}>{r.title}</b>}
                  <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>{r.body}</p>
                  {prod && (
                    <div className="soft" style={{ padding: 10, borderRadius: 12, display: "flex", gap: 10, alignItems: "center" }}>
                      <div style={{ width: 52, height: 52, flexShrink: 0 }}><ProductImage product={prod} /></div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <Link to={to(`/product/${encodeURIComponent(prod.slug)}`)} style={{ fontWeight: 700, fontSize: 12.5, display: "block", color: "inherit", textDecoration: "none" }}>{prod.name}</Link>
                        <small>{money(prod.price)}</small>
                      </div>
                      <button type="button" className="cta sm" aria-label={t("Ajouter", "Add", "أضف")} disabled={prod.stock <= 0 && !prod.preorderEnabled} onClick={() => addToCart([prod.id], true)}><ShoppingBag size={14} /></button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
}
