import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Headphones, PackageSearch, Send, Truck } from "lucide-react";
import Logo from "../../components/Logo";
import { useToast } from "../../components/Toast";
import { subscribeNewsletter } from "../../lib/storefrontApi";
import { errorMessage } from "../../lib/supabase";
import { safeMailto, safeSocialUrl, safeTelHref, safeWhatsAppUrl } from "../../lib/security";
import { useStorefront } from "./StorefrontContext";
import { localized } from "../../lib/format";
import { trackMetaEvent } from "../../lib/metaPixel";

export default function Footer() {
  const { settings, t, langKey, openPanel, openTrack, legalPages, wilayas, to, categories } = useStorefront();
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [needConfirm, setNeedConfirm] = useState(false);

  const enabledPayments = [
    settings.codEnabled && t("Paiement à la livraison", "Cash on delivery", "الدفع عند الاستلام"),
    settings.cibEnabled && t("CIB", "CIB", "CIB"),
    settings.edahabiaEnabled && t("Edahabia", "Edahabia", "Edahabia"),
    settings.bankTransferEnabled && t("Virement bancaire", "Bank transfer", "تحويل بنكي"),
  ].filter(Boolean) as string[];

  async function subscribe(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setDone(false);
    try {
      const res = await subscribeNewsletter(email.trim(), langKey, "footer");
      setDone(true);
      setNeedConfirm(Boolean(res.requiresConfirmation));
      setEmail("");
      trackMetaEvent("Lead", { content_name: "newsletter_signup" });
      toast.push(
        res.requiresConfirmation
          ? t("Vérifiez votre boîte mail pour confirmer votre inscription.", "Check your inbox to confirm your subscription.", "تحقق من بريدك الإلكتروني لتأكيد اشتراكك.")
          : t("Inscription confirmée.", "You are subscribed.", "تم تأكيد الاشتراك."),
      );
    } catch (err) {
      toast.push(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  }

  const contacts = [
    safeTelHref(settings.contactPhone) && {
      label: settings.contactPhone,
      href: safeTelHref(settings.contactPhone)!,
    },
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

  return (
    <footer>
      <div className="shell">
        <div className="bottom">
          <div>
            <Logo name={settings.storeName} logoUrl={settings.logoUrl} to={to("/")} />
            <h3>{localized(settings.tagline, langKey)}</h3>
            <p>
              {t(
                "Matériel informatique et configurations personnalisées en Algérie.",
                "PC hardware and custom builds in Algeria.",
                "معدات وتجميعات حاسوب مخصصة في الجزائر.",
              )}
            </p>
          </div>
          <div className="stack">
            <button type="button" className="row" onClick={() => openPanel("delivery")}>
              <Truck />
              {t(`Livraison · ${wilayas.length} wilayas`, `Delivery · ${wilayas.length} wilayas`, `التوصيل · ${wilayas.length} ولاية`)}
            </button>
            <button type="button" className="row" onClick={openTrack}>
              <PackageSearch />
              {t("Suivre ma commande", "Track my order", "تتبع طلبي")}
            </button>
            <button type="button" className="row" onClick={() => openPanel("support")}>
              <Headphones />
              {t("Assistance", "Customer care", "المساعدة")}
            </button>
            <details>
              <summary>{t("Paiement", "Payment", "الدفع")}</summary>
              <p>
                {enabledPayments.length
                  ? enabledPayments.join(" · ")
                  : t(
                      "Aucun moyen de paiement actif pour le moment.",
                      "No active payment methods at the moment.",
                      "لا توجد طرق دفع نشطة حاليا.",
                    )}
              </p>
            </details>
            <details>
              <summary>
                {t("Authenticité, garantie et retours", "Authenticity, warranty & returns", "الأصالة والضمان والإرجاع")}
              </summary>
              <p>
                {t(
                  "Chaque commande est confirmée par notre équipe avant expédition. La garantie est précisée sur chaque fiche produit ; contactez-nous pour toute demande de retour.",
                  "Every order is confirmed by our team before dispatch. Warranty is shown on each product page; contact us for any return request.",
                  "يتم تأكيد كل طلب من طرف فريقنا قبل الإرسال. الضمان مذكور في صفحة كل منتج؛ اتصل بنا لأي طلب إرجاع.",
                )}
              </p>
            </details>
            {contacts.length > 0 && (
              <details>
                <summary>{t("Nous contacter", "Contact us", "اتصل بنا")}</summary>
                <div className="stack footer-contacts">
                  {contacts.map((contact) => (
                    <a key={contact.href} href={contact.href} target="_blank" rel="noopener noreferrer">
                      {contact.label}
                    </a>
                  ))}
                </div>
              </details>
            )}
          </div>
          <div>
            <h3>
              {t(`Les nouveautés ${settings.storeName}`, `${settings.storeName} updates`, `جديد ${settings.storeName}`)}
            </h3>
            <p>
              {t(
                "Nouveautés, guides d’achat et offres réservées aux abonnés.",
                "New arrivals, buying guides and subscriber-only offers.",
                "جديد المنتجات وأدلة الشراء وعروض خاصة للمشتركين.",
              )}
            </p>
            <form className="row" onSubmit={subscribe}>
              <input
                type="email"
                required
                value={email}
                maxLength={254}
                autoComplete="email"
                aria-label={t("E-mail", "Email", "البريد الإلكتروني")}
                placeholder={t("Votre e-mail", "Your email", "بريدك الإلكتروني")}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setDone(false);
                }}
              />
              <button className="cta" type="submit" disabled={busy} aria-busy={busy}>
                {busy ? t("Envoi…", "Joining…", "جارٍ الاشتراك…") : t("S’inscrire", "Join", "اشترك")}
                <Send />
              </button>
            </form>
            {done && (
              <small role="status">
                {needConfirm
                  ? t("Un e-mail de confirmation vous a été envoyé. Cliquez sur le lien dans le message pour activer votre inscription.", "A confirmation email has been sent — click the link inside to activate your subscription.", "تم إرسال رابط تأكيد إلى بريدك الإلكتروني — انقر عليه لتفعيل اشتراكك.")
                  : t("Merci, votre inscription est enregistrée.", "Thanks, your subscription is saved.", "شكرا، تم حفظ اشتراكك.")}
              </small>
            )}
          </div>
        </div>
        {categories.length > 0 && (
          <nav className="row wrap" aria-label={t("Catégories du catalogue", "Catalog categories", "فئات المتجر")} style={{ gap: 8, padding: "14px 0", borderTop: "1px solid rgba(0,0,0,.06)" }}>
            {categories.slice(0, 18).map((c) => (
              <Link key={c.id} className="chip sm" to={to(`/c/${c.slug}`)}>{catLabel(c.name, langKey)}</Link>
            ))}
          </nav>
        )}
        <div className="spread legal wrap">
          <small>
            © {new Date().getFullYear()} {settings.storeName}
          </small>
          <small className="row legal-links">
            {legalPages.map((page) => (
              <Link key={page.slug} to={to(`/legal/${page.slug}`)}>
                {localized(page.title, langKey)}
              </Link>
            ))}
            <Link to={to("/guides")}>{t("Guides d’achat", "Guides", "الأدلة")}</Link>
            <Link to={to("/contact")}>{t("Contact", "Contact", "اتصل بنا")}</Link>
            <Link to={to("/reprise")}>{t("Reprise", "Trade-in", "استبدال")}</Link>
            <Link to={to("/financement")}>{t("Financement", "Financing", "تمويل بنكي")}</Link>
            <Link to={to("/alerts")}>{t("Mes alertes", "My alerts", "تنبيهاتي")}</Link>
            <Link to={to("/gallery")}>{t("Montages clients", "Builds gallery", "تجميعات الزبائن")}</Link>
            <Link to={to("/compare")}>{t("Comparer", "Compare", "مقارنة")}</Link>
            <Link to="/admin" className="row">
              {t("Espace équipe", "Staff access", "فضاء الفريق")} <ArrowRight className="dir" />
            </Link>
          </small>
        </div>
      </div>
    </footer>
  );
}

function catLabel(name: { fr: string; en: string; ar: string }, langKey: string): string {
  return langKey === "ar" ? name.ar : langKey === "en" ? name.en : name.fr;
}
