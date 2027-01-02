import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Gpu,
  MemoryStick,
  MoveRight,
  Scale,
  SlidersHorizontal,
  Star,
  X,
} from "lucide-react";
import CategoryIcon from "../../components/CategoryIcon";
import { EMPTY_BROWSE, useStorefront } from "./StorefrontContext";
import { MiniProduct, Price, ProductCard } from "./parts";
import { safeImageUrl } from "../../lib/security";
import { localized } from "../../lib/format";
import { CustomerBuildsStrip } from "./GalleryPage";
import { computeSpecFacets, formatSpecValueLabel, type SpecFacetKey, type SpecFilters } from "../../lib/specFacets";

import { Link } from "react-router-dom";
const SPEC_ICONS = [Cpu, Gpu, MemoryStick];
const PAGE_SIZE = 24;
const RATINGS = [4, 3];

export default function Home() {
  const ctx = useStorefront();
  const {
    products,
    categories,
    brands,
    slides,
    productById,
    brandName,
    catName,
    t,
    langKey,
    browse,
    browseState,
    setBrowse,
    catalogItems,
    catalogRef,
    openPanel,
    viewProduct,
    compare,
    recent,
    guides,
    settings,
    categoryCount,
    brandCount,
    to,
    match,
  } = ctx;
  const [slide, setSlide] = useState(0);
  const pageSize = settings?.landingConfig?.pageSize ?? PAGE_SIZE;
  const [visibleCount, setVisibleCount] = useState(pageSize);

  useEffect(() => {
    if (slide >= slides.length) setSlide(0);
  }, [slides.length, slide]);

  // Reset the catalog page size whenever the active tab, filters or search change.
  useEffect(() => {
    setVisibleCount(pageSize);
  }, [browseState, pageSize]);

  const defaultTabs = [
    t("Notre sélection", "Featured", "اختياراتنا"),
    t("Meilleures ventes", "Bestsellers", "الأكثر مبيعا"),
    t("Nouveautés", "New arrivals", "وصل حديثا"),
    t("Promotions", "Deals", "العروض"),
    t("Tous les produits", "All products", "كل المنتجات"),
  ];
  const landingTabs = settings?.landingConfig?.tabs;
  const tabs = defaultTabs.map((def, i) => landingTabs?.[String(i)]?.label?.trim() || def);
  const visibleTabIndices = [0, 1, 2, 3, 4].filter(
    (i) => (landingTabs?.[String(i)]?.show ?? true) || i === browseState.group,
  );
  const useCases = [
    ["Gaming", "Gaming", "الألعاب"],
    ["Création", "Creative work", "التصميم"],
    ["Travail & études", "Work & study", "العمل والدراسة"],
  ];
  const sortOptions = [
    t("Pertinence", "Recommended", "الأنسب"),
    t("Prix croissant", "Price: low to high", "السعر: من الأقل"),
    t("Prix décroissant", "Price: high to low", "السعر: من الأعلى"),
    t("Nouveautés", "Newest first", "الأحدث أولا"),
    t("Meilleures remises", "Biggest discount", "أكبر خصم"),
    t("Mieux notés", "Top rated", "الأعلى تقييما"),
    t("Nom (A–Z)", "Name (A–Z)", "الاسم (أ–ي)"),
  ];

  const activeSlide = slides[slide] ?? slides[0];
  const hero = activeSlide ? productById.get(activeSlide.productId) : undefined;
  const slideImage = safeImageUrl(activeSlide?.imageUrl);
  const heroImage = safeImageUrl(hero?.imageUrl);
  const themeClass = activeSlide?.theme === "violet" ? "slide1" : activeSlide?.theme === "blue" ? "slide2" : "slide0";
  const featuredCategories = categories.filter((c) => c.isFeatured);
  const selectedCategory =
    browseState.cats.length === 1 ? categories.find((c) => c.id === browseState.cats[0]) : undefined;
  const heading = browseState.search
    ? `“${browseState.search}”`
    : selectedCategory
      ? catName(selectedCategory)
      : browseState.cats.length > 1
        ? t("Sélection", "Selection", "مجموعة")
        : browseState.brand || tabs[browseState.group] || tabs[0];

  const patch = (next: Partial<typeof browseState>) =>
    setBrowse((prev) => ({ ...prev, ...next, filtersOpen: prev.filtersOpen }));

  const brandOptions = useMemo(
    () => brands.filter((b) => brandCount(b.id) > 0).sort((a, b) => a.name.localeCompare(b.name)),
    [brands, brandCount],
  );

  const activeChips: { key: string; label: string; clear: () => void }[] = [];
  if (browseState.search) {
    activeChips.push({
      key: "search",
      label: `“${browseState.search}”`,
      clear: () => patch({ search: "" }),
    });
  }
  if (selectedCategory) {
    activeChips.push({ key: "cat", label: catName(selectedCategory), clear: () => patch({ cats: [] }) });
  }
  if (browseState.brand) {
    activeChips.push({ key: "brand", label: browseState.brand, clear: () => patch({ brand: "" }) });
  }
  if (browseState.useCase >= 0) {
    const uc = useCases[browseState.useCase];
    activeChips.push({ key: "use", label: t(uc[0], uc[1], uc[2]), clear: () => patch({ useCase: -1 }) });
  }
  if (browseState.priceMin.trim() || browseState.priceMax.trim()) {
    const min = browseState.priceMin.trim();
    const max = browseState.priceMax.trim();
    activeChips.push({
      key: "price",
      label: min && max ? `${min} – ${max} DA` : min ? `≥ ${min} DA` : `≤ ${max} DA`,
      clear: () => patch({ priceMin: "", priceMax: "" }),
    });
  }
  if (browseState.rating > 0) {
    activeChips.push({
      key: "rating",
      label: `${browseState.rating}★ +`,
      clear: () => patch({ rating: 0 }),
    });
  }
  for (const key of Object.keys(browseState.specFilters || {}) as SpecFacetKey[]) {
    for (const val of browseState.specFilters[key] || []) {
      activeChips.push({
        key: `spec-${key}-${val}`,
        label: formatSpecValueLabel(key, val, langKey),
        clear: () => toggleSpec(key, val),
      });
    }
  }
  if (browseState.available) {
    activeChips.push({
      key: "stock",
      label: t("En stock", "In stock", "متوفر"),
      clear: () => patch({ available: false }),
    });
  }
  const hasFilters =
    activeChips.length > 0 ||
    browseState.group !== 0 ||
    browseState.sort !== 0 ||
    browseState.cats.length > 0;

  const resetAll = () => setBrowse({ ...EMPTY_BROWSE, group: 4 });

  const specScopedProducts = useMemo(() => {
    return products.filter(
      (p) =>
        (!browseState.cats.length || browseState.cats.includes(p.categoryId)) &&
        (!browseState.brand || brandName(p.brandId) === browseState.brand) &&
        match(p, browseState.search),
    );
  }, [products, browseState.cats, browseState.brand, browseState.search, brandName, match]);

  const specFacetGroups = useMemo(
    () => computeSpecFacets(specScopedProducts, t, langKey),
    [specScopedProducts, t, langKey],
  );

  function toggleSpec(key: SpecFacetKey, value: string) {
    const current = (browseState.specFilters || {})[key] || [];
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
    const nextFilters: SpecFilters = { ...(browseState.specFilters || {}) };
    if (next.length) nextFilters[key] = next;
    else delete nextFilters[key];
    patch({ specFilters: nextFilters });
  }

  return (
    <main className="shell">
      {settings?.landingConfig?.showHero !== false && activeSlide && hero && (
        <section className={`hero ${themeClass}`} aria-label={tabs[0]}>
          {slideImage ? (
            <img className="hero-bg" src={slideImage} alt="" fetchPriority="high" referrerPolicy="no-referrer" />
          ) : (
            <div className="alternate" key={activeSlide.id}>
              {heroImage ? (
                <img className="photo" src={heroImage} alt="" referrerPolicy="no-referrer" />
              ) : (
                <CategoryIcon name="pc" />
              )}
            </div>
          )}
          <div className="copy" key={`${activeSlide.id}-${hero.id}`} aria-live="polite">
            <div className="eyebrow">
              <i />
              {activeSlide.eyebrow ||
                `${brandName(hero.brandId)} • ${catName(categories.find((c) => c.id === hero.categoryId)!)}`}
            </div>
            <h1 dir="ltr">
              {hero.name}
              <span>.</span>
            </h1>
            <div className="specs">
              {hero.specs.slice(0, 3).map((spec, index) => {
                const Icon = SPEC_ICONS[index] ?? Cpu;
                return (
                  <span key={spec}>
                    <Icon />
                    <bdi>{spec}</bdi>
                  </span>
                );
              })}
            </div>
            <Price product={hero} />
            <button type="button" className="cta" onClick={() => viewProduct(hero.id)}>
              {activeSlide.imageUrl
                ? t("Découvrir le PC", "Explore the PC", "اكتشف الحاسوب")
                : t("Découvrir", "Discover", "اكتشف")}
              <ArrowRight className="dir" />
            </button>
          </div>
          {slides.length > 1 && (
            <>
              <div className="dots">
                {slides.map((item, index) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-label={productById.get(item.productId)?.name || `Slide ${index + 1}`}
                    aria-pressed={slide === index}
                    onClick={() => setSlide(index)}
                  />
                ))}
              </div>
              <div className="arrows">
                <button
                  type="button"
                  aria-label={t("Précédent", "Previous", "السابق")}
                  onClick={() => setSlide((slide - 1 + slides.length) % slides.length)}
                >
                  <ChevronLeft className="dir" />
                </button>
                <button
                  type="button"
                  aria-label={t("Suivant", "Next", "التالي")}
                  onClick={() => setSlide((slide + 1) % slides.length)}
                >
                  <ChevronRight className="dir" />
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {settings?.landingConfig?.showCategories !== false && featuredCategories.length > 0 && (
        <section className="category">
          <div className="spread heading">
            <h2>{t("Explorer par catégorie", "Explore by category", "تصفح حسب الفئة")}</h2>
            <button type="button" className="link" onClick={() => openPanel("all")}>
              {t("Tout voir", "View all", "عرض الكل")}
              <MoveRight className="dir" />
            </button>
          </div>
          <div className="tiles">
            {featuredCategories.map((category) => {
              const tileImage = safeImageUrl(category.imageUrl);
              return (
                <button type="button" key={category.id} onClick={() => browse({ cats: [category.id] })}>
                  {tileImage ? (
                    <img className="photo" src={tileImage} alt="" loading="lazy" referrerPolicy="no-referrer" />
                  ) : (
                    <span className="tile-icon" aria-hidden="true">
                      <CategoryIcon name={category.icon} />
                    </span>
                  )}
                  <span>{catName(category)}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <section className="catalog" id="catalog" ref={catalogRef}>
        <div className="spread heading wrap catalog-head">
          <div>
            <h2>{heading}</h2>
            <p className="catalog-count">
              {t(
                `${catalogItems.length} produit${catalogItems.length === 1 ? "" : "s"} sur ${products.length}`,
                `${catalogItems.length} of ${products.length} products`,
                `${catalogItems.length} من ${products.length} منتجات`,
              )}
            </p>
          </div>
          <button
            type="button"
            className={"chip catalog-filter-toggle " + (browseState.filtersOpen ? "active" : "")}
            aria-expanded={browseState.filtersOpen}
            onClick={() => setBrowse((prev) => ({ ...prev, filtersOpen: !prev.filtersOpen }))}
          >
            <SlidersHorizontal />
            {t("Filtrer & trier", "Filter & sort", "تصفية وترتيب")}
          </button>
        </div>

        <div className="row wrap catalog-tabs">
          {visibleTabIndices.map((index) => (
            <button
              type="button"
              className={"chip " + (index === browseState.group ? "active" : "")}
              key={index}
              onClick={() => setBrowse((prev) => ({ ...EMPTY_BROWSE, group: index, filtersOpen: prev.filtersOpen }))}
            >
              {tabs[index]}
            </button>
          ))}
        </div>

        <div className="catalog-layout">
          <aside className={"catalog-filters soft " + (browseState.filtersOpen ? "open" : "")}>
            <div className="catalog-filter-head">
              <b>{t("Filtres", "Filters", "التصفية")}</b>
              {hasFilters && (
                <button type="button" className="link" onClick={resetAll}>
                  {t("Tout effacer", "Clear all", "مسح الكل")}
                </button>
              )}
            </div>

            <div className="catalog-filter-group">
              <span>{t("Catégorie", "Category", "الفئة")}</span>
              <div className="catalog-cat-list">
                <button
                  type="button"
                  className={browseState.cats.length === 0 ? "active" : ""}
                  onClick={() => patch({ cats: [] })}
                >
                  <span>{t("Toutes les catégories", "All categories", "كل الفئات")}</span>
                  <i>{products.length}</i>
                </button>
                {categories.map((category) => (
                  <button
                    type="button"
                    key={category.id}
                    className={browseState.cats.length === 1 && browseState.cats[0] === category.id ? "active" : ""}
                    onClick={() =>
                      patch({
                        cats: browseState.cats.length === 1 && browseState.cats[0] === category.id ? [] : [category.id],
                      })
                    }
                  >
                    <span>{catName(category)}</span>
                    <i>{categoryCount(category.id)}</i>
                  </button>
                ))}
              </div>
            </div>

            <div className="catalog-filter-group">
              <span>{t("Marque", "Brand", "العلامة")}</span>
              <select
                aria-label={t("Marque", "Brand", "علامة")}
                value={browseState.brand}
                onChange={(e) => patch({ brand: e.target.value })}
              >
                <option value="">{t("Toutes les marques", "All brands", "كل العلامات")}</option>
                {brandOptions.map((brand) => (
                  <option key={brand.id} value={brand.name}>
                    {brand.name} ({brandCount(brand.id)})
                  </option>
                ))}
              </select>
            </div>

            <div className="catalog-filter-group">
              <span>{t("Prix (DA)", "Price (DA)", "السعر (دج)")}</span>
              <div className="catalog-price-row">
                <input
                  type="number"
                  min="0"
                  inputMode="numeric"
                  placeholder={t("Min", "Min", "الأدنى")}
                  aria-label={t("Prix minimum", "Minimum price", "السعر الأدنى")}
                  value={browseState.priceMin}
                  onChange={(e) => patch({ priceMin: e.target.value.replace(/[^\d]/g, "").slice(0, 8) })}
                />
                <span>—</span>
                <input
                  type="number"
                  min="0"
                  inputMode="numeric"
                  placeholder={t("Max", "Max", "الأقصى")}
                  aria-label={t("Prix maximum", "Maximum price", "السعر الأقصى")}
                  value={browseState.priceMax}
                  onChange={(e) => patch({ priceMax: e.target.value.replace(/[^\d]/g, "").slice(0, 8) })}
                />
              </div>
            </div>

            {specFacetGroups.map((group) => (
              <div className="catalog-filter-group" key={group.key}>
                <span>{group.label}</span>
                <div className="row wrap catalog-chip-row">
                  {group.options.map((opt) => {
                    const active = (browseState.specFilters[group.key] || []).includes(opt.value);
                    return (
                      <button
                        type="button"
                        key={opt.value}
                        className={"chip sm " + (active ? "active" : "")}
                        aria-pressed={active}
                        onClick={() => toggleSpec(group.key, opt.value)}
                      >
                        {opt.label} <small>({opt.count})</small>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

            <div className="catalog-filter-group">
              <span>{t("Usage", "Use case", "الاستخدام")}</span>
              <div className="row wrap catalog-chip-row">
                <button
                  type="button"
                  className={"chip sm " + (browseState.useCase === -1 ? "active" : "")}
                  onClick={() => patch({ useCase: -1 })}
                >
                  {t("Tous", "All", "الكل")}
                </button>
                {useCases.map(([fr, en, ar], index) => (
                  <button
                    type="button"
                    key={index}
                    className={"chip sm " + (browseState.useCase === index ? "active" : "")}
                    onClick={() => patch({ useCase: browseState.useCase === index ? -1 : index })}
                  >
                    {t(fr, en, ar)}
                  </button>
                ))}
              </div>
            </div>

            <div className="catalog-filter-group">
              <span>{t("Note client", "Customer rating", "تقييم العملاء")}</span>
              <div className="row wrap catalog-chip-row">
                <button
                  type="button"
                  className={"chip sm " + (browseState.rating === 0 ? "active" : "")}
                  onClick={() => patch({ rating: 0 })}
                >
                  {t("Toutes", "Any", "الكل")}
                </button>
                {RATINGS.map((value) => (
                  <button
                    type="button"
                    key={value}
                    className={"chip sm " + (browseState.rating === value ? "active" : "")}
                    onClick={() => patch({ rating: browseState.rating === value ? 0 : value })}
                  >
                    <Star size={13} fill="currentColor" /> {value}+
                  </button>
                ))}
              </div>
            </div>

            <label className="catalog-stock-check">
              <input
                type="checkbox"
                checked={browseState.available}
                onChange={() => patch({ available: !browseState.available })}
              />
              {t("En stock uniquement", "In stock only", "المتوفر فقط")}
            </label>

            <button type="button" className="cta catalog-apply" onClick={() => patch({ filtersOpen: false })}>
              {t("Voir les résultats", "Show results", "عرض النتائج")}
            </button>
          </aside>

          <div className="catalog-main">
            <div className="catalog-bar soft">
              <span>
                {t(
                  `${catalogItems.length} produit${catalogItems.length === 1 ? "" : "s"}`,
                  `${catalogItems.length} product${catalogItems.length === 1 ? "" : "s"}`,
                  `${catalogItems.length} منتج`,
                )}
              </span>
              <label className="catalog-sort">
                <span>{t("Trier par", "Sort by", "ترتيب حسب")}</span>
                <select
                  aria-label={t("Tri", "Sort", "ترتيب")}
                  value={browseState.sort}
                  onChange={(e) => patch({ sort: Number(e.target.value) })}
                >
                  {sortOptions.map((label, index) => (
                    <option key={label} value={index}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {activeChips.length > 0 && (
              <div className="row wrap catalog-active">
                {activeChips.map((chip) => (
                  <button type="button" key={chip.key} className="chip sm active" onClick={chip.clear}>
                    {chip.label}
                    <X size={14} />
                  </button>
                ))}
                <button type="button" className="link" onClick={resetAll}>
                  {t("Tout effacer", "Clear all", "مسح الكل")}
                </button>
              </div>
            )}

            {catalogItems.length > 0 ? (
              <div className="cards catalog-cards">
                {catalogItems.slice(0, visibleCount).map((product) => (
                  <ProductCard key={product.id} product={product} />
                ))}
              </div>
            ) : (
              <div className="empty catalog-empty">
                <SlidersHorizontal />
                <p>
                  {t(
                    "Aucun produit ne correspond à ces critères.",
                    "No products match these filters.",
                    "لا توجد منتجات مطابقة.",
                  )}
                </p>
                <button type="button" className="chip" onClick={resetAll}>
                  {t("Réinitialiser les filtres", "Reset filters", "إعادة ضبط التصفية")}
                </button>
              </div>
            )}

            {visibleCount < catalogItems.length && (
              <div className="more-row">
                <button type="button" className="cta" onClick={() => setVisibleCount((n) => n + pageSize)}>
                  {t(
                    `Voir plus (${catalogItems.length - visibleCount})`,
                    `Show more (${catalogItems.length - visibleCount})`,
                    `عرض المزيد (${catalogItems.length - visibleCount})`,
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        {compare.length > 0 && (
          <button type="button" className="cta floating" onClick={() => openPanel("compare")}>
            <Scale />
            {t("Comparateur", "Compare", "المقارنة")} ({compare.length})
          </button>
        )}
      </section>

      {settings?.landingConfig?.showBrands !== false && brands.length > 0 && (
        <section>
          <h2>{t("Nos marques", "Shop by brand", "تسوق حسب العلامة")}</h2>
          <div className="brands">
            {brands.map((brand) => (
              <button type="button" key={brand.id} onClick={() => browse({ brand: brand.name })}>
                {brand.name}
              </button>
            ))}
          </div>
        </section>
      )}

      {settings?.landingConfig?.showRecent !== false && recent.length > 0 && (
        <section>
          <h2>{t("Consultés récemment", "Recently viewed", "شوهدت مؤخرا")}</h2>
          <div className="recents">
            {recent
              .slice(0, 3)
              .map((id) => products.find((p) => p.id === id))
              .filter((p): p is NonNullable<typeof p> => Boolean(p))
              .map((product) => (
                <MiniProduct key={product.id} product={product} />
              ))}
          </div>
        </section>
      )}

      {(settings?.landingConfig?.showGuides !== false || settings?.landingConfig?.showBuilderBanner !== false) && (
      <section
        className="guides"
        style={{
          gridTemplateColumns:
            settings?.landingConfig?.showGuides !== false && settings?.landingConfig?.showBuilderBanner !== false
              ? undefined
              : "1fr",
        }}
      >
        {settings?.landingConfig?.showGuides !== false && (
        <div>
          <h2>{t("Guides d’achat", "Buying guides", "أدلة الشراء")}</h2>
          {guides.map((guide) => (
            <details key={guide.id}>
              <summary>{localized(guide.title, langKey)}</summary>
              <p>{localized(guide.body, langKey)}</p>
              <Link to={`/guides/${encodeURIComponent(guide.slug)}`} className="link">{t("Ouvrir la page du guide", "Open guide page", "فتح صفحة الدليل")}</Link>
              {guide.categoryId && categories.some((c) => c.id === guide.categoryId) && (
                <button type="button" className="link" onClick={() => browse({ cats: [guide.categoryId as string] })}>
                  {t("Explorer", "Explore", "استكشف")} <ArrowRight className="dir" />
                </button>
              )}
            </details>
          ))}
        </div>
        )}
        {settings?.landingConfig?.showBuilderBanner !== false && (
        <div className="builder">
          <SlidersHorizontal />
          <h2>{t("Votre PC, pièce par pièce.", "Your PC, part by part.", "حاسوبك، قطعة بقطعة.")}</h2>
          <button type="button" className="cta" onClick={() => openPanel("build")}>
            {t("Composer mon PC", "Plan my PC", "تجميع حاسوبي")}
            <ArrowRight className="dir" />
          </button>
        </div>
        )}
      </section>
      )}
    
      <CustomerBuildsStrip />
      <section className="soft" style={{ marginTop: 24, padding: 16, borderRadius: 14 }} aria-label={t("Explorer le catalogue", "Browse the catalog", "تصفح الكتالوج")}>
        <b style={{ display: "block", marginBottom: 8, fontSize: 13 }}>{t("Toutes les catégories", "All categories", "كل الفئات")}</b>
        <div className="row wrap" style={{ gap: 6, marginBottom: 14 }}>
          {categories.map((c) => (
            <Link key={c.id} className="chip sm" to={to(`/c/${c.slug}`)}>{catName(c)}</Link>
          ))}
        </div>
        <b style={{ display: "block", marginBottom: 8, fontSize: 13 }}>{t("Marques populaires", "Popular brands", "العلامات الشهيرة")}</b>
        <div className="row wrap" style={{ gap: 6 }}>
          {brands.slice(0, 48).map((b) => (
            <Link key={b.id} className="chip sm" to={to(`/brand/${encodeURIComponent(b.slug || b.name.toLowerCase())}`)}>{b.name}</Link>
          ))}
        </div>
      </section>
    </main>
  );
}
