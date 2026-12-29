import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  Heart,
  LayoutGrid,
  MapPin,
  Menu,
  PackageSearch,
  Search,
  ShoppingBag,
  Tags,
  X,
} from "lucide-react";
import Logo from "../../components/Logo";
import { useStorefront } from "./StorefrontContext";
import { CategoryChoices, MiniProduct } from "./parts";
import { localized } from "../../lib/format";

export default function Header() {
  const ctx = useStorefront();
  const {
    settings,
    categories,
    componentCategories,
    peripheralCategories,
    findCategory,
    catName,
    currentWilaya,
    langKey,
    lang,
    setLang,
    to,
    viewProduct,
    t,
    panel,
    openPanel,
    browse,
    query,
    setQuery,
    searchResults,
    wish,
    cartCount,
    openTrack,
  } = ctx;
  const [drop, setDrop] = useState("");
  const [activeIdx, setActiveIdx] = useState(-1);
  const headerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        const target = e.target as HTMLElement | null;
        const typing = target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
        if (typing) return;
        e.preventDefault();
        headerRef.current?.querySelector<HTMLInputElement>("input[type='search'], .search input")?.focus();
        setDrop("search");
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  useEffect(() => {
    function outside(e: PointerEvent) {
      if (!headerRef.current?.contains(e.target as Node)) setDrop("");
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") setDrop("");
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, []);

  const announcement = settings.announcementActive ? localized(settings.announcement, langKey) : "";
  const dropdown = (name: string) => setDrop((current) => (current === name ? "" : name));
  const closeDrop = () => setDrop("");
  const regionName = currentWilaya
    ? langKey === "ar"
      ? currentWilaya.nameAr
      : langKey === "en"
        ? currentWilaya.nameEn
        : currentWilaya.nameFr
    : "—";

  const cGamer = findCategory("pc-gamer");
  const cPortables = findCategory("pc-portables");
  const cMonitors = findCategory("ecrans");

  return (
    <>
      {announcement && (
        <div className="announcement">
          <div className="shell">{announcement}</div>
        </div>
      )}
      <header ref={headerRef}>
        <div className="shell topbar">
          <button type="button" className="mobile" aria-label={t("Menu", "Menu", "القائمة")} onClick={() => openPanel("menu")}>
            <Menu />
          </button>
          <Logo name={settings.storeName} logoUrl={settings.logoUrl} onClick={closeDrop} to={to("/")} />
          <form
            className="search"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              setDrop("");
              browse({ search: query });
            }}
          >
            <Search />
            <input
              value={query}
              aria-label={t("Rechercher", "Search", "ابحث")}
              placeholder={t(
                "Rechercher un produit, une marque...",
                "Search products, brands...",
                "ابحث عن منتج أو علامة...",
              )}
              onChange={(e) => {
                setQuery(e.target.value);
                setDrop("search");
              }}
              aria-expanded={drop === "search"}
              aria-autocomplete="list"
              aria-activedescendant={activeIdx >= 0 && searchResults[activeIdx] ? `np-sugg-${searchResults[activeIdx].id}` : undefined}
              onKeyDown={(e) => {
                const list = searchResults.slice(0, 5);
                if (e.key === "ArrowDown" && list.length) {
                  e.preventDefault();
                  setDrop("search");
                  setActiveIdx((i) => (i + 1) % list.length);
                } else if (e.key === "ArrowUp" && list.length) {
                  e.preventDefault();
                  setActiveIdx((i) => (i <= 0 ? list.length - 1 : i - 1));
                } else if (e.key === "Escape") {
                  setDrop("");
                  setActiveIdx(-1);
                } else if (e.key === "Enter" && drop === "search" && activeIdx >= 0 && list[activeIdx]) {
                  e.preventDefault();
                  setDrop("");
                  setActiveIdx(-1);
                  viewProduct(list[activeIdx].id);
                }
              }}
              onFocus={() => setDrop("search")}
              onClick={() => setDrop("search")}
            />
            {query ? (
              <button
                type="button"
                aria-label={t("Effacer", "Clear", "مسح")}
                onClick={() => {
                  setQuery("");
                  setDrop("search");
                }}
              >
                <X />
              </button>
            ) : (
              <kbd>Ctrl K</kbd>
            )}
            {drop === "search" && (
              <div className="popup suggestions" onClick={closeDrop}>
                <b>
                  {query
                    ? t("Résultats", "Results", "النتائج")
                    : t("Suggestions", "Suggestions", "اقتراحات")}
                </b>
                {searchResults.slice(0, 5).map((product, idx) => (
                  <div key={product.id} id={`np-sugg-${product.id}`} role="option" aria-selected={activeIdx === idx} className={activeIdx === idx ? "sugg-active" : ""} onMouseEnter={() => setActiveIdx(idx)}>
                    <MiniProduct product={product} />
                  </div>
                ))}
                {!searchResults.length ? (
                  <p>{t("Aucun produit trouvé", "No matches", "لا توجد نتائج")}</p>
                ) : (
                  <button type="button" className="link" onClick={() => browse({ search: query })}>
                    {t("Voir les résultats", "Show results", "عرض النتائج")} ({searchResults.length})
                    <ArrowRight className="dir" />
                  </button>
                )}
              </div>
            )}
          </form>
          <div className="region row">
            <button type="button" className="location" onClick={() => openPanel("delivery")}>
              <MapPin />
              <span>
                <small>{t("Livrer à", "Deliver to", "التوصيل إلى")}</small>
                {regionName} <ChevronDown size={13} />
              </span>
            </button>
            <label className="language">
              <svg viewBox="0 0 30 20" aria-hidden="true" className="flag">
                <path fill="#fff" d="M0 0h30v20H0z" />
                <path fill="#007748" d="M0 0h15v20H0z" />
                <path
                  fill="#d21034"
                  d="M19.8 5.6a6.5 6.5 0 1 0 0 8.8 5.2 5.2 0 1 1 0-8.8M15.6 10l6-2-3.7 5.1V6.9l3.7 5.1z"
                />
              </svg>
              {["FR", "EN", "عربي"][lang]}
              <ChevronDown size={14} />
              <select
                aria-label={t("Langue", "Language", "اللغة")}
                value={lang}
                onChange={(e) => setLang(Number(e.target.value))}
              >
                <option value={1}>English</option>
                <option value={0}>Français</option>
                <option value={2}>العربية</option>
              </select>
            </label>
          </div>
          <div className="actions">
            <button
              type="button"
              className="desktop"
              aria-label={t("Suivre ma commande", "Track my order", "تتبع طلبي")}
              title={t("Suivre ma commande — sans compte", "Track my order — no account needed", "تتبع طلبي — بدون حساب")}
              onClick={openTrack}
            >
              <PackageSearch />
            </button>
            <button type="button" className="counter" aria-label={t("Favoris", "Wishlist", "المفضلة")} onClick={() => openPanel("wish")}>
              <Heart />
              {wish.length > 0 && <i>{wish.length}</i>}
            </button>
            <button type="button" aria-label={t("Mon panier", "My bag", "سلتي")} className="counter" onClick={() => openPanel("cart")}>
              <ShoppingBag />
              {cartCount > 0 && <i>{cartCount}</i>}
            </button>
          </div>
        </div>
        <nav className="shell">
          <button type="button" onClick={() => dropdown("cats")}>
            <LayoutGrid />
            {t("Toutes les catégories", "All categories", "كل الفئات")}
            <ChevronDown />
          </button>
          <em />
          {cGamer && <button type="button" onClick={() => browse({ cats: [cGamer.id] })}>{catName(cGamer)}</button>}
          <button type="button" onClick={() => (panel ? browse({ cats: componentCategories.map((c) => c.id) }) : dropdown("parts"))}>
            {t("Composants", "Components", "المكونات")}
            <ChevronDown />
          </button>
          {cPortables && <button type="button" onClick={() => browse({ cats: [cPortables.id] })}>{catName(cPortables)}</button>}
          <button type="button" onClick={() => (panel ? browse({ cats: peripheralCategories.map((c) => c.id) }) : dropdown("accessories"))}>
            {t("Périphériques", "Peripherals", "الملحقات")}
            <ChevronDown />
          </button>
          {cMonitors && <button type="button" onClick={() => browse({ cats: [cMonitors.id] })}>{catName(cMonitors)}</button>}
          <button type="button" onClick={() => openPanel("build")}>
            {t("PC sur mesure", "Custom PC", "تجميعة مخصصة")}
          </button>
          <button type="button" className="deal" onClick={() => browse({ group: 3 })}>
            <Tags />
            {t("Promotions", "Deals", "العروض")}
          </button>
          {["cats", "parts", "accessories"].includes(drop) && (
            <div className="popup megamenu" onClick={closeDrop}>
              <CategoryChoices
                list={
                  drop === "cats"
                    ? categories
                    : drop === "parts"
                      ? componentCategories
                      : peripheralCategories
                }
              />
            </div>
          )}
        </nav>
      </header>
    </>
  );
}
