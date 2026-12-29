import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CheckCircle2, MailCheck, XCircle } from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import { confirmNewsletter } from "../../lib/storefrontApi";
import { applySeoHead } from "../../lib/seoHead";

export default function NewsletterConfirmPage() {
  const { t, settings, to, langKey } = useStorefront();
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const [status, setStatus] = useState<"loading" | "ok" | "error">(token ? "loading" : "error");
  const ranRef = useRef(false);

  useEffect(() => {
    applySeoHead({
      title: `${t("Confirmation newsletter", "Newsletter confirmation", "تأكيد الاشتراك في النشرة")} — ${settings.storeName}`,
      canonicalPath: "/newsletter-confirm",
      lang: langKey,
      noindex: true,
    });
  }, [t, settings.storeName, langKey]);

  useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;
    if (!token) {
      setStatus("error");
      return;
    }
    confirmNewsletter(token)
      .then((ok) => setStatus(ok ? "ok" : "error"))
      .catch(() => setStatus("error"));
  }, [token]);

  return (
    <main className="shell product-page">
      <div className="product-page-sheet soft" style={{ maxWidth: 560, textAlign: "center", padding: 32, borderRadius: 14, marginTop: 40 }}>
        {status === "loading" && (
          <>
            <MailCheck size={36} />
            <h1 style={{ fontSize: 22 }}>{t("Confirmation en cours…", "Confirming your subscription…", "جارٍ تأكيد اشتراكك…")}</h1>
          </>
        )}
        {status === "ok" && (
          <>
            <CheckCircle2 size={40} color="#0f7a55" />
            <h1 style={{ fontSize: 24 }}>{t("Inscription confirmée !", "Subscription confirmed!", "تم تأكيد اشتراكك!")}</h1>
            <p>
              {t(
                `Merci ! Vous recevrez désormais les nouveautés et offres ${settings.storeName} par e-mail.`,
                `Thank you! You will now receive ${settings.storeName} new arrivals and offers by email.`,
                `شكراً لك! ستصلك الآن عروض ومنتجات ${settings.storeName} الجديدة عبر البريد الإلكتروني.`,
              )}
            </p>
          </>
        )}
        {status === "error" && (
          <>
            <XCircle size={36} color="#d33" />
            <h1 style={{ fontSize: 24 }}>{t("Lien invalide", "Invalid link", "رابط غير صالح")}</h1>
            <p>{t("Ce lien de confirmation est invalide ou incomplet. Vous pouvez vous réinscrire depuis le bas de page.", "This confirmation link is invalid or incomplete. You can subscribe again from the footer.", "رابط التأكيد غير صالح أو غير كامل. يمكنك الاشتراك مجدداً من أسفل الصفحة.")}</p>
          </>
        )}
        <div style={{ marginTop: 20 }}>
          <Link className="cta" to={to("/")} style={{ display: "inline-block", textDecoration: "none" }}>
            {t("Retour à la boutique", "Back to shop", "العودة للمتجر")}
          </Link>
        </div>
      </div>
    </main>
  );
}
