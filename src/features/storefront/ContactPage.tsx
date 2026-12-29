import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Clock, Mail, MapPin, MessageCircle, Phone, ShoppingBag, Store } from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import { applySeoHead } from "../../lib/seoHead";

export default function ContactPage() {
  const { settings, t, langKey } = useStorefront();

  useEffect(() => {
    applySeoHead({ title: `${t("Contact & retrait en magasin", "Contact & store pickup", "الاتصال والاستلام من المحل")} — ${settings.storeName}`, canonicalPath: "/contact", lang: langKey });
  }, [settings.storeName, t, langKey]);

  const phone = settings.contactPhone || settings.legalPhone;
  const email = settings.contactEmail || settings.legalEmail;
  const waDigits = (settings.whatsapp || phone || "").replace(/\D/g, "");
  const waNormalized = waDigits.startsWith("213") ? waDigits : waDigits.startsWith("0") ? "213" + waDigits.slice(1) : waDigits;
  const mapUrl = settings.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(settings.storeName + " " + settings.address)}` : "";

  return (
    <main className="shell product-page">
      <div className="product-page-sheet" style={{ maxWidth: 860 }}>
        <Link to="/" className="row back-link" style={{ textDecoration: "none" }}>← {t("Retour à la boutique", "Back to shop", "العودة إلى المتجر")}</Link>
        <h1 style={{ margin: "18px 0 8px", fontSize: "clamp(26px, 4vw, 36px)" }}>{t("Contact & point de vente", "Contact & store location", "معلومات الاتصال ونقطة البيع")}</h1>
        <p className="soft-text">{t("Une question sur un produit, une commande ou un retrait en magasin ? Voici comment nous joindre directement.", "Questions about a product, an order, or in-store pickup? Reach us directly below.", "سؤال حول منتج أو طلب أو الاستلام من المحل؟ تواصل معنا مباشرة.")}</p>

        <div className="grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16, marginTop: 20 }}>
          <div className="soft" style={{ padding: 20, borderRadius: 14 }}>
            <h2 className="row" style={{ fontSize: 17, gap: 8, margin: "0 0 12px" }}><Phone size={18} /> {t("Téléphone & WhatsApp", "Phone & WhatsApp", "الهاتف وواتساب")}</h2>
            {phone ? <p dir="ltr" style={{ fontSize: 18, fontWeight: 700, margin: "0 0 10px", textAlign: "start" }}>{phone}</p> : <p className="soft-text">—</p>}
            <div className="row wrap" style={{ gap: 8 }}>
              {phone && <a className="chip" href={`tel:${phone.replace(/\s+/g, "")}`}>{t("Appeler", "Call", "اتصال")}</a>}
              {waNormalized.length >= 11 && (
                <a className="chip" href={`https://wa.me/${waNormalized}`} target="_blank" rel="noreferrer">
                  <MessageCircle size={14} /> WhatsApp
                </a>
              )}
            </div>
            {email && <p style={{ marginTop: 12 }} className="row"><Mail size={15} /> <a href={`mailto:${email}`}>{email}</a></p>}
            {(settings.instagram || settings.facebook) && (
              <p className="row wrap" style={{ gap: 8, marginTop: 8 }}>
                {settings.instagram && <a className="chip" href={settings.instagram} target="_blank" rel="noreferrer">Instagram</a>}
                {settings.facebook && <a className="chip" href={settings.facebook} target="_blank" rel="noreferrer">Facebook</a>}
              </p>
            )}
          </div>

          <div className="soft" style={{ padding: 20, borderRadius: 14 }}>
            <h2 className="row" style={{ fontSize: 17, gap: 8, margin: "0 0 12px" }}><MapPin size={18} /> {t("Adresse & horaires", "Address & hours", "العنوان والساعات")}</h2>
            <p>{settings.address || "Alger, Algérie"}</p>
            <p className="row" style={{ gap: 6 }}><Clock size={15} /> {settings.supportHours || t("Contactez-nous pour connaître les horaires.", "Contact us for opening hours.", "تواصل معنا لمعرفة أوقات العمل.")}</p>
            {mapUrl && <a className="chip" href={mapUrl} target="_blank" rel="noreferrer">{t("Ouvrir dans Google Maps", "Open in Google Maps", "فتح في خرائط جوجل")}</a>}
          </div>
        </div>

        {settings.pickupEnabled && (
          <div className="soft" style={{ padding: 20, borderRadius: 14, marginTop: 16 }}>
            <h2 className="row" style={{ fontSize: 18, gap: 8, margin: "0 0 8px" }}><Store size={20} /> {t("Retrait en magasin gratuit (Click & Collect)", "Free in-store pickup (Click & Collect)", "استلام مجاني من المحل")}</h2>
            <p>
              {t(
                "Choisissez « Retrait en magasin » lors de votre commande : aucune livraison à payer. Préparez votre numéro de commande à la présentation.",
                "Choose “Store pickup” at checkout: zero delivery fee. Bring your order number when collecting.",
                "اختر « الاستلام من المحل » عند الطلب: بدون رسوم توصيل. أحضر رقم طلبك عند الاستلام.",
              )}
            </p>
            {settings.pickupInstructions && <p className="soft-text">{settings.pickupInstructions}</p>}
          </div>
        )}

        <div className="row wrap" style={{ marginTop: 24, gap: 10 }}>
          <Link to="/" className="cta"><ShoppingBag size={16} /> {t("Voir les produits", "Browse products", "تصفح المنتجات")}</Link>
          <Link to="/track" className="chip">{t("Suivre une commande", "Track an order", "تتبع طلب")}</Link>
        </div>
      </div>
    </main>
  );
}
