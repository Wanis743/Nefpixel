import { useEffect, useMemo } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, BookOpen } from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import { ProductCard } from "./parts";
import { localized } from "../../lib/format";

const SITE_ORIGIN = "https://nefpixel.vercel.app";

function setMeta(name: string, content: string, attr: "name" | "property" = "name") {
  let el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${name}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, name);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

export function GuidesPage() {
  const { guides, categories, t, langKey, settings } = useStorefront();
  const activeGuides = useMemo(() => guides.filter((g) => g.isActive !== false), [guides]);

  useEffect(() => {
    const title = `${t("Guides d’achat PC", "PC Buying Guides", "أدلة شراء الحاسوب")} — ${settings.storeName}`;
    document.title = title;
    setMeta("description", t("Conseils d’achat matériel PC en Algérie : processeurs, cartes graphiques, RAM, alimentations et budget.", "PC hardware buying guides in Algeria: CPUs, GPUs, RAM, power supplies and budgets.", "نصائح شراء قطع الحاسوب في الجزائر."));
  }, [settings.storeName, t]);

  return (
    <main className="shell product-page">
      <div className="product-page-sheet" style={{ maxWidth: 960 }}>
        <Link to="/" className="row back-link" style={{ textDecoration: "none" }}>
          <ArrowLeft className="dir" /> {t("Retour à la boutique", "Back to shop", "العودة إلى المتجر")}
        </Link>
        <div className="row" style={{ gap: 10, alignItems: "center", marginTop: 18 }}>
          <BookOpen />
          <h1 style={{ margin: 0, fontSize: "clamp(26px,4vw,36px)" }}>{t("Guides d’achat", "Buying guides", "أدلة الشراء")}</h1>
        </div>
        <p className="soft-text">{t("Nos conseils pratiques pour bien choisir votre configuration et votre matériel en Algérie.", "Practical advice to pick the right PC parts and builds in Algeria.", "نصائح عملية لاختيار قطع الحاسوب المناسبة في الجزائر.")}</p>

        <div className="guides-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(270px, 1fr))", gap: 16, marginTop: 20 }}>
          {activeGuides.map((g) => {
            const cat = g.categoryId ? categories.find((c) => c.id === g.categoryId) : undefined;
            const bodyText = localized(g.body, langKey);
            return (
              <Link key={g.id} to={`/guides/${encodeURIComponent(g.slug)}`} className="soft" style={{ display: "block", padding: 20, borderRadius: 14, textDecoration: "none", color: "inherit" }}>
                {cat && <span className="chip" style={{ marginBottom: 10 }}>{localized(cat.name, langKey)}</span>}
                <h2 style={{ fontSize: 18, margin: "6px 0 10px", lineHeight: 1.35 }}>{localized(g.title, langKey)}</h2>
                <p className="soft-text" style={{ fontSize: 14, margin: 0 }}>{bodyText.slice(0, 160)}{bodyText.length > 160 ? "…" : ""}</p>
                <span className="row" style={{ marginTop: 14, fontWeight: 600, color: "var(--brand, #5b5bd6)" }}>
                  {t("Lire le guide", "Read guide", "اقرأ الدليل")} <ArrowRight size={16} className="dir" />
                </span>
              </Link>
            );
          })}
        </div>

        <div style={{ marginTop: 32 }} className="row wrap">
          <Link to="/" className="cta">
            {t("Voir tout le catalogue", "Browse full catalog", "تصفح الكتالوج الكامل")}
          </Link>
        </div>
      </div>
    </main>
  );
}

export function GuidePage() {
  const { slug } = useParams<{ slug: string }>();
  const { guides, categories, products, t, langKey, settings } = useStorefront();

  const guide = useMemo(() => guides.find((g) => g.slug === slug && g.isActive !== false), [guides, slug]);
  const category = guide?.categoryId ? categories.find((c) => c.id === guide.categoryId) : undefined;
  const relatedProducts = useMemo(() => {
    if (!guide?.categoryId) return [];
    return products.filter((p) => p.categoryId === guide.categoryId && p.status === "active").slice(0, 4);
  }, [products, guide?.categoryId]);

  useEffect(() => {
    if (!guide) return;
    const titleText = localized(guide.title, langKey);
    const bodyText = localized(guide.body, langKey);
    const desc = bodyText.replace(/\s+/g, " ").trim().slice(0, 160);
    document.title = `${titleText} — ${settings.storeName}`;
    setMeta("description", desc);
    setMeta("og:title", titleText, "property");
    setMeta("og:type", "article", "property");
    setMeta("og:description", desc, "property");
    setMeta("og:url", `${SITE_ORIGIN}/guides/${encodeURIComponent(guide.slug)}`, "property");

    let link = document.querySelector<HTMLLinkElement>("link[rel='canonical']");
    if (!link) {
      link = document.createElement("link");
      link.rel = "canonical";
      document.head.appendChild(link);
    }
    link.href = `${SITE_ORIGIN}/guides/${encodeURIComponent(guide.slug)}`;

    const schema = {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: titleText,
      description: desc,
      inLanguage: langKey === "ar" ? "ar" : langKey,
      dateModified: guide.updatedAt,
      mainEntityOfPage: `${SITE_ORIGIN}/guides/${encodeURIComponent(guide.slug)}`,
      author: { "@type": "Organization", name: settings.storeName },
      publisher: { "@type": "Organization", name: settings.storeName },
    };
    let script = document.getElementById("guide-jsonld") as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement("script");
      script.type = "application/ld+json";
      script.id = "guide-jsonld";
      document.head.appendChild(script);
    }
    script.textContent = JSON.stringify(schema).replace(/</g, "\\u003c");
  }, [guide, langKey, settings.storeName]);

  if (!guide) {
    return (
      <main className="shell product-page">
        <div className="product-page-sheet legal-missing soft" style={{ textAlign: "center", padding: "48px 24px", marginTop: 24 }}>
          <h1>{t("Guide introuvable", "Guide not found", "الدليل غير موجود")}</h1>
          <p>{t("Ce guide n’existe plus ou a été déplacé.", "This guide no longer exists or was moved.", "هذا الدليل لم يعد موجوداً.")}</p>
          <Link to="/guides" className="cta">{t("Voir tous les guides", "Browse all guides", "تصفح كل الأدلة")}</Link>
        </div>
      </main>
    );
  }

  const paragraphs = localized(guide.body, langKey).split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);

  return (
    <main className="shell product-page">
      <article className="product-page-sheet" style={{ maxWidth: 820 }}>
        <div className="spread wrap">
          <Link to="/guides" className="row back-link" style={{ textDecoration: "none" }}>
            <ArrowLeft className="dir" /> {t("Tous les guides", "All guides", "كل الأدلة")}
          </Link>
          {category && <Link to={`/?cat=${encodeURIComponent(category.id)}`} className="chip">{localized(category.name, langKey)}</Link>}
        </div>
        <h1 style={{ margin: "16px 0 14px", fontSize: "clamp(26px, 3.5vw, 36px)", lineHeight: 1.25 }}>{localized(guide.title, langKey)}</h1>
        <div className="soft" style={{ padding: "20px 22px", borderRadius: 14, marginTop: 10 }}>
          {paragraphs.map((p, i) => (
            <p key={i} style={{ lineHeight: 1.8, margin: i === 0 ? 0 : "14px 0 0", whiteSpace: "pre-line" }}>{p}</p>
          ))}
        </div>

        {category && (
          <div className="row wrap" style={{ marginTop: 18, gap: 10 }}>
            <Link to={`/?cat=${encodeURIComponent(category.id)}`} className="cta">
              {t("Explorer la catégorie", "Browse this category", "تصفح الفئة")} <ArrowRight size={16} className="dir" />
            </Link>
          </div>
        )}

        {relatedProducts.length > 0 && (
          <section style={{ marginTop: 32 }}>
            <h2 style={{ fontSize: 20, marginBottom: 14 }}>{t("Produits sélectionnés", "Selected products", "منتجات مختارة")}</h2>
            <div className="grid products" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 14 }}>
              {relatedProducts.map((p) => <ProductCard key={p.id} product={p} />)}
            </div>
          </section>
        )}
      </article>
    </main>
  );
}
