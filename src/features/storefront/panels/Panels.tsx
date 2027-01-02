import { useEffect, useRef } from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  Headphones,
  Heart,
  History,
  Minus,
  PackageSearch,
  Plus,
  Scale,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import { useStorefront, type PanelName } from "../StorefrontContext";
import { CategoryChoices, FavButton, MiniProduct, Price, ProductImage, StockLabel } from "../parts";
import DeliveryFields from "../DeliveryFields";
import ProductPanel from "./ProductPanel";
import CheckoutPanel from "./CheckoutPanel";
import BuildPanel from "./BuildPanel";
import { safeMailto, safeSocialUrl, safeTelHref, safeWhatsAppUrl } from "../../../lib/security";
import { compareRowsForProducts } from "../../../lib/productSpecs";
import { cartCapFor, nextPriceTier, unitPriceFor } from "../../../lib/pricing";
import SaveCartBox from "../SaveCartBox";
export { statusLabel, paymentLabel } from "../orderStatus";

function AccountPanel() {
  const { t, openPanel, openTrack, browse, settings } = useStorefront();
  const contacts = [
    safeTelHref(settings.contactPhone) && { label: settings.contactPhone, href: safeTelHref(settings.contactPhone)! },
    safeMailto(settings.contactEmail) && { label: settings.contactEmail, href: safeMailto(settings.contactEmail)! },
  ].filter(Boolean) as { label: string; href: string }[];

  return (
    <div className="stack">
      <div className="guest-note">
        <ShieldCheck />
        <div>
          <b>{t("Commande sans compte", "Guest checkout only", "الطلب بدون حساب")}</b>
          <p>
            {t(
              "Aucun compte client n’est créé. Vos favoris, comparaisons et historique restent sur cet appareil ; votre commande se suit avec son numéro et votre téléphone.",
              "No customer account is created. Your wishlist, comparisons and history stay on this device; track your order with its number and your phone.",
              "لا يتم إنشاء أي حساب عميل. تبقى المفضلة والمقارنات والسجل على هذا الجهاز؛ وتتبع طلبك برقمه ورقم هاتفك.",
            )}
          </p>
        </div>
      </div>
      <button type="button" className="cta" onClick={openTrack}>
        <PackageSearch /> {t("Suivre ma commande", "Track my order", "تتبع طلبي")}
      </button>
      <div className="account-links">
        {[
          [Heart, t("Favoris", "Wishlist", "المفضلة"), "wish"],
          [Scale, t("Comparateur", "Compare", "المقارنة"), "compare"],
          [History, t("Consultés récemment", "Recently viewed", "شوهدت مؤخرا"), "recent"],
          [Truck, t("Livraison", "Delivery", "التوصيل"), "delivery"],
          [Headphones, t("Service client", "Customer care", "دعم العملاء"), "support"],
        ].map(([Icon, label, key]) => {
          const IconComponent = Icon as typeof Heart;
          return (
            <button key={String(key)} type="button" className="row soft" onClick={() => openPanel(key as PanelName)}>
              <IconComponent />
              {String(label)}
              <ChevronRight className="dir end" />
            </button>
          );
        })}
      </div>
      {contacts.length > 0 && (
        <div className="row wrap">
          {contacts.map((contact) => (
            <a className="chip" key={contact.href} href={contact.href}>
              {contact.label}
            </a>
          ))}
        </div>
      )}
      <button type="button" className="chip" onClick={() => browse()}>
        {t("Retour au catalogue", "Back to catalog", "العودة إلى الكتالوج")}
      </button>
    </div>
  );
}

function ComparePanel() {
  const ctx = useStorefront();
  const { compare, products, viewProduct, toggleCompare, addToCart, t, brandName, browse, to } = ctx;
  const items = compare
    .map((id) => products.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  if (!items.length) {
    return (
      <div className="empty">
        <Scale />
        {t("Votre comparateur est vide.", "Your comparison list is empty.", "قائمة المقارنة فارغة.")}
        <button type="button" className="cta" onClick={() => browse()}>
          {t("Voir les produits", "Browse products", "تصفح المنتجات")}
        </button>
      </div>
    );
  }
  const moneyRow = (n: number) => ctx.money(n);
  const rows = compareRowsForProducts(items, moneyRow, t);
  return (
    <div className="stack compare-panel">
      <p>
        {t(
          "Comparez jusqu’à 4 produits côte à côte.",
          "Compare up to 4 products side by side.",
          "قارن حتى 4 منتجات جنبا إلى جنب.",
        )}
      </p>
      <a className="chip" href={to('/compare') + '?items=' + encodeURIComponent(items.map((p) => p.slug).join(','))} target="_self">
        {t("Ouvrir en page partageable", "Open shareable page", "فتح صفحة قابلة للمشاركة")}
      </a>
      <div className="compare-grid" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((product) => (
          <article key={product.id} className="compare-card">
            <button type="button" className="product-img" onClick={() => viewProduct(product.id)}>
              <ProductImage product={product} />
            </button>
            <small>{brandName(product.brandId)}</small>
            <h3>
              <button type="button" onClick={() => viewProduct(product.id)}>
                {product.name}
              </button>
            </h3>
            <StockLabel product={product} />
            <Price product={product} />
            <button type="button" className="cta" disabled={product.stock <= 0} onClick={() => addToCart([product.id])}>
              <ShoppingBag />
              {t("Ajouter", "Add", "أضف")}
            </button>
            <button type="button" className="chip" onClick={() => toggleCompare(product.id)}>
              <X /> {t("Retirer", "Remove", "إزالة")}
            </button>
          </article>
        ))}
      </div>
      <div className="compare-table soft">
        {rows.map((row) => (
          <div
            className="compare-row"
            key={row.key}
            style={{ gridTemplateColumns: `minmax(96px, 1fr) repeat(${items.length}, minmax(96px, 1.2fr))` }}
          >
            <span className="compare-label">{row.label}</span>
            {row.values.map((value, idx) => (
              <span key={items[idx].id} dir="ltr" className={value === "—" ? "missing" : "has"}>
                {value}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function Panels() {
  const ctx = useStorefront();
  const {
    panel,
    closePanel,
    openPanel,
    productId,
    currentProduct,
    brandName,
    t,
    settings,
    lang,
    setLang,
    langKey,
    money,
    categories,
    componentCategories,
    peripheralCategories,
    findCategory,
    browse,
    catName,
    bag,
    cartCount,
    cartSubtotal,
    updateQuantity,
    openPanel: open,
    openTrack,
    wish,
    recent,
    products,
    freeShippingRemaining,
    productById,
  } = ctx;
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (panel) {
      if (!dialog.open) dialog.showModal();
      dialog.scrollTop = 0;
    } else if (dialog.open) {
      dialog.close();
    }
    document.body.style.overflow = panel ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [panel, productId]);

  const titles: Record<string, string> = {
    cart: t("Mon panier", "My bag", "سلتي"),
    wish: t("Favoris", "Wishlist", "المفضلة"),
    compare: t("Comparateur", "Compare", "المقارنة"),
    recent: t("Consultés récemment", "Recently viewed", "شوهدت مؤخرا"),
    delivery: t("Livraison", "Delivery", "التوصيل"),
    account: t("Suivre ma commande", "Track my order", "تتبع طلبي"),
    build: t("PC sur mesure", "Custom PC", "تجميعة مخصصة"),
    all: t("Toutes les catégories", "All categories", "كل الفئات"),
    menu: settings.storeName,
    product: currentProduct ? `${brandName(currentProduct.brandId)} · ${currentProduct.name}` : "",
    checkout: t("Passer commande", "Checkout", "إتمام الطلب"),
    support: t("Service client", "Customer care", "دعم العملاء"),
  };
  const title = titles[panel] || settings.storeName;
  const close = t("Fermer", "Close", "إغلاق");
  const remove = t("Retirer", "Remove", "إزالة");

  const emptyList = (icon: React.ReactNode, message: string) => (
    <div className="empty">
      {icon}
      {message}
      <button type="button" className="cta" onClick={() => browse()}>
        {t("Tous les produits", "All products", "كل المنتجات")}
      </button>
    </div>
  );

  const contactLinks = [
    safeTelHref(settings.contactPhone) && { label: settings.contactPhone, href: safeTelHref(settings.contactPhone)! },
    safeMailto(settings.contactEmail) && { label: settings.contactEmail, href: safeMailto(settings.contactEmail)! },
    safeWhatsAppUrl(settings.whatsapp) && { label: "WhatsApp", href: safeWhatsAppUrl(settings.whatsapp)! },
    safeSocialUrl(settings.instagram, "instagram.com", /^@/) && {
      label: "Instagram",
      href: safeSocialUrl(settings.instagram, "instagram.com", /^@/)!,
    },
    safeSocialUrl(settings.facebook, "facebook.com", /^\//) && {
      label: "Facebook",
      href: safeSocialUrl(settings.facebook, "facebook.com", /^\//)!,
    },
  ].filter(Boolean) as { label: string; href: string }[];

  const cGamer = findCategory("pc-gamer");
  const cPortables = findCategory("pc-portables");
  const cMonitors = findCategory("ecrans");

  return (
    <dialog
      ref={dialogRef}
      className="np-dialog"
      data-lenis-prevent
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        closePanel();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) closePanel();
      }}
    >
      <div className="inside">
        <div className="spread modalhead">
          <h2>{title}</h2>
          <button type="button" className="round" aria-label={close} onClick={closePanel}>
            <X />
          </button>
        </div>

        {panel === "menu" && (
          <div className="menu stack">
            <div className="spread">
              <button type="button" className="chip" onClick={() => openPanel("delivery")}>
                <Truck />
                {ctx.currentWilaya
                  ? langKey === "ar"
                    ? ctx.currentWilaya.nameAr
                    : langKey === "en"
                      ? ctx.currentWilaya.nameEn
                      : ctx.currentWilaya.nameFr
                  : "—"}
              </button>
              <label className="language menu-language">
                {["FR", "EN", "عربي"][lang]}
                <select value={lang} onChange={(e) => setLang(Number(e.target.value))} aria-label={t("Langue", "Language", "اللغة")}>
                  <option value={1}>English</option>
                  <option value={0}>Français</option>
                  <option value={2}>العربية</option>
                </select>
              </label>
            </div>
            <button type="button" onClick={openTrack}>
              {t("Suivre ma commande", "Track my order", "تتبع طلبي")}
            </button>
            <button type="button" onClick={() => openPanel("all")}>
              {t("Toutes les catégories", "All categories", "كل الفئات")}
            </button>
            {cGamer && <button type="button" onClick={() => browse({ cats: [cGamer.id] })}>{catName(cGamer)}</button>}
            <button type="button" onClick={() => browse({ cats: componentCategories.map((c) => c.id) })}>
              {t("Composants", "Components", "المكونات")}
            </button>
            {cPortables && <button type="button" onClick={() => browse({ cats: [cPortables.id] })}>{catName(cPortables)}</button>}
            <button type="button" onClick={() => browse({ cats: peripheralCategories.map((c) => c.id) })}>
              {t("Périphériques", "Peripherals", "الملحقات")}
            </button>
            {cMonitors && <button type="button" onClick={() => browse({ cats: [cMonitors.id] })}>{catName(cMonitors)}</button>}
            <button type="button" onClick={() => openPanel("build")}>
              {t("PC sur mesure", "Custom PC", "تجميعة مخصصة")}
            </button>
            <button type="button" onClick={() => browse({ group: 3 })}>
              {t("Promotions", "Deals", "العروض")}
            </button>
            <button type="button" onClick={() => openPanel("support")}>
              {t("Service client", "Customer care", "دعم العملاء")}
            </button>
          </div>
        )}

        {panel === "all" && <CategoryChoices list={categories} />}
        {panel === "account" && <AccountPanel />}

        {panel === "support" && (
          <div className="stack">
            <p>
              {t(
                "Une question sur une commande, une compatibilité ou une livraison ? Notre équipe vous répond.",
                "A question about an order, compatibility or delivery? Our team is here to help.",
                "لديك سؤال حول طلب أو توافق أو توصيل؟ فريقنا هنا لمساعدتك.",
              )}
            </p>
            {contactLinks.length > 0 ? (
              <div className="stack">
                {contactLinks.map((link) => (
                  <a key={link.href} className="row soft support-link" href={link.href} target="_blank" rel="noreferrer">
                    <Headphones />
                    {link.label}
                    <ChevronRight className="dir end" />
                  </a>
                ))}
              </div>
            ) : (
              <p className="soft">
                {t(
                  "Les coordonnées de contact sont en cours de mise à jour.",
                  "Contact details are being updated.",
                  "يتم تحديث بيانات الاتصال.",
                )}
              </p>
            )}
            <button type="button" className="cta" onClick={openTrack}>
              <PackageSearch />
              {t("Suivre ma commande", "Track my order", "تتبع طلبي")}
            </button>
            <button type="button" className="chip" onClick={() => openPanel("delivery")}>
              {t("Voir les tarifs de livraison", "View delivery rates", "عرض أسعار التوصيل")}
            </button>
          </div>
        )}

        {["wish", "recent"].includes(panel) &&
          (() => {
            const ids = panel === "wish" ? wish : recent;
            const items = ids
              .map((id) => products.find((p) => p.id === id))
              .filter((p): p is NonNullable<typeof p> => Boolean(p));
            if (!items.length) {
              return emptyList(
                panel === "wish" ? <Heart /> : <History />,
                panel === "wish"
                  ? t("Votre liste de favoris est vide.", "Your wishlist is empty.", "قائمة المفضلة فارغة.")
                  : t("Aucun produit consulté récemment.", "No recently viewed products.", "لا توجد منتجات شوهدت مؤخرا."),
              );
            }
            return (
              <div className="stack">
                {items.map((product) => (
                  <div key={product.id} className="entry row">
                    <MiniProduct product={product} />
                    <FavButton product={product} />
                  </div>
                ))}
              </div>
            );
          })()}

        {panel === "compare" && <ComparePanel />}

        {panel === "product" && <ProductPanel />}
        {panel === "build" && <BuildPanel />}
        {panel === "checkout" && <CheckoutPanel />}

        {panel === "cart" &&
          (cartCount ? (
            <div className="stack">
              {freeShippingRemaining > 0 && (
                <p className="soft free-shipping-note">
                  {t(
                    `Encore ${money(freeShippingRemaining)} pour bénéficier de la livraison offerte.`,
                    `Add ${money(freeShippingRemaining)} more to unlock free delivery.`,
                    `أضف ${money(freeShippingRemaining)} للاستفادة من التوصيل المجاني.`,
                  )}
                </p>
              )}
              {bag.map((entry) => {
                const { product, quantity, variant, unitPrice, key, upgradeLabels } = entry;
                const cap = cartCapFor(product, variant, productById);
                const nextTier = nextPriceTier(product, quantity);
                const tierHint = nextTier
                  ? t(
                      `Encore ${nextTier.minQty - quantity} pour le prix palier de ${money(unitPriceFor(product, variant, nextTier.minQty))}/u`,
                      `Add ${nextTier.minQty - quantity} more for ${money(unitPriceFor(product, variant, nextTier.minQty))}/unit`,
                      `أضف ${nextTier.minQty - quantity} للحصول على سعر ${money(unitPriceFor(product, variant, nextTier.minQty))}/وحدة`,
                    )
                  : null;
                return (
                  <div key={key} className="entry stack" style={{ gap: 6, borderBottom: "1px solid rgba(0,0,0,.07)", paddingBottom: 10 }}>
                    <div className="row" style={{ justifyContent: "space-between", gap: 8, width: "100%" }}>
                      <MiniProduct product={product} />
                    </div>
                    {upgradeLabels ? <small style={{ fontSize: 11, fontWeight: 600 }}>{upgradeLabels}</small> : null}
                    {(variant || tierHint || product.isBundle || upgradeLabels) && (
                      <small className="soft-text" style={{ fontSize: 12 }}>
                        {variant ? <><b>{variant.label}</b> · </> : null}
                        <span>{money(unitPrice)} / {t("unité", "unit", "وحدة")}</span>
                      </small>
                    )}
                    {tierHint && <small style={{ color: "#b82255", fontSize: 11 }}>{tierHint}</small>}
                    <div className="row cart-controls">
                      <button
                        type="button"
                        className="round"
                        aria-label="−"
                        onClick={() => updateQuantity(key, quantity - 1)}
                      >
                        <Minus />
                      </button>
                      <b>{quantity}</b>
                      <button
                        type="button"
                        className="round"
                        aria-label="+"
                        disabled={quantity >= cap}
                        onClick={() => updateQuantity(key, quantity + 1)}
                      >
                        <Plus />
                      </button>
                      <button
                        type="button"
                        className="end round"
                        aria-label={remove}
                        onClick={() => updateQuantity(key, 0)}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </div>
                );
              })}
              <CartCrossSell />
              <div className="spread">
                <b>{t("Sous-total", "Subtotal", "المجموع الجزئي")}</b>
                <strong>{money(cartSubtotal)}</strong>
              </div>
              <small>
                {t(
                  "Frais de livraison calculés à l’étape suivante selon votre wilaya.",
                  "Delivery fees are calculated in the next step based on your wilaya.",
                  "تحسب رسوم التوصيل في الخطوة التالية حسب ولايتك.",
                )}
              </small>
              <SaveCartBox />
              <button type="button" className="cta" onClick={() => open("checkout")}>
                {t("Passer commande", "Proceed to checkout", "إتمام الطلب")}
                <ArrowRight className="dir" />
              </button>
              <button type="button" onClick={closePanel}>
                {t("Continuer mes achats", "Keep shopping", "متابعة التسوق")}
              </button>
            </div>
          ) : (
            emptyList(
              <ShoppingBag />,
              t("Votre panier est vide.", "Your bag is empty.", "سلتك فارغة."),
            )
          ))}

        {panel === "delivery" && (
          <div className="stack">
            <p>
              {t(
                "Choisissez votre wilaya et votre commune pour connaître les frais et le délai de livraison.",
                "Choose your wilaya and municipality to see delivery fees and timing.",
                "اختر ولايتك وبلديتك لمعرفة رسوم ومدة التوصيل.",
              )}
            </p>
            <DeliveryFields />
            <button type="button" className="cta" onClick={closePanel}>
              <Check />
              {t("Confirmer", "Confirm", "تأكيد")}
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}

function CartCrossSell() {
  const { bag, products, addVariantToCart, t, money, viewProduct } = useStorefront();
  const suggestions = pickCrossSell(bag.map((b) => b.product), products);
  if (!suggestions.length) return null;
  return (
    <div className="soft" style={{ padding: 12, borderRadius: 12, display: "grid", gap: 8 }}>
      <b style={{ fontSize: 13 }}>{t("Complétez votre configuration", "Complete your setup", "أكمل تجهيزاتك")}</b>
      {suggestions.map((p) => (
        <div key={p.id} className="spread" style={{ gap: 8 }}>
          <div style={{ minWidth: 0 }}>
            <button type="button" className="link" style={{ textAlign: "start", fontWeight: 600, fontSize: 13 }} onClick={() => viewProduct(p.id)}>
              {p.name}
            </button>
            <div><small className="soft-text">{money(p.price)}</small></div>
          </div>
          <button
            type="button"
            className="chip sm"
            aria-label={`${t("Ajouter", "Add", "أضف")} ${p.name}`}
            onClick={() => addVariantToCart(p.id, null, 1, false)}
          >
            <Plus size={14} /> {t("Ajouter", "Add", "أضف")}
          </button>
        </div>
      ))}
    </div>
  );
}

function pickCrossSell(bagProducts: import("../../../lib/types").Product[], products: import("../../../lib/types").Product[]) {
  const ids = new Set(bagProducts.map((p) => p.id));
  const catIds = new Set(bagProducts.map((p) => p.categoryId));
  return products
    .filter((p) => !ids.has(p.id) && p.stock > 0 && !p.isBundle && p.variants.length === 0 && p.status === "active")
    .map((p) => ({
      p,
      score: (catIds.has(p.categoryId) ? 4 : 0) + (p.isFeatured ? 2 : 0) + Math.max(0, 6 - p.price / 20000),
    }))
    .sort((a, b) => b.score - a.score || a.p.price - b.p.price)
    .slice(0, 3)
    .map((x) => x.p);
}
