import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useStorefront } from "./StorefrontContext";
import { unsubscribeNewsletter } from "../../lib/storefrontApi";
import { errorMessage } from "../../lib/supabase";

export default function UnsubscribePage() {
  const { t } = useStorefront();
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const [status, setStatus] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [error, setError] = useState("");

  useEffect(() => {
    document.title = `Newsletter — ${t("Se désabonner", "Unsubscribe", "إلغاء الاشتراك")}`;
  }, [t]);

  async function confirm() {
    setStatus("busy");
    try {
      await unsubscribeNewsletter(token);
      setStatus("done");
    } catch (err) {
      setError(errorMessage(err));
      setStatus("error");
    }
  }

  return (
    <main className="shell product-page">
      <div className="product-page-sheet soft" style={{ maxWidth: 560, textAlign: "center", padding: 32, borderRadius: 14, marginTop: 40 }}>
        <h1 style={{ fontSize: 24 }}>{t("Désinscription newsletter", "Newsletter unsubscribe", "إلغاء الاشتراك في النشرة")}</h1>
        {status === "done" ? (
          <p>{t("Vous êtes désinscrit. Vous ne recevrez plus notre newsletter.", "You have been unsubscribed and will no longer receive our newsletter.", "تم إلغاء اشتراكك ولن تصلك نشرتنا البريدية بعد الآن.")}</p>
        ) : !token ? (
          <p>{t("Lien de désinscription invalide ou incomplet.", "Invalid or incomplete unsubscribe link.", "رابط إلغاء الاشتراك غير صالح.")}</p>
        ) : (
          <>
            <p>{t("Confirmez que vous ne souhaitez plus recevoir nos nouveautés et offres par e-mail.", "Confirm you no longer want to receive our news and offers by email.", "أكّد أنك لا تريد تلقي عروضنا وأخبارنا عبر البريد الإلكتروني.")}</p>
            {status === "error" && <p style={{ color: "#d33" }}>{error}</p>}
            <button type="button" className="cta" onClick={confirm} disabled={status === "busy"}>
              {status === "busy" ? "…" : t("Confirmer la désinscription", "Confirm unsubscribe", "تأكيد إلغاء الاشتراك")}
            </button>
          </>
        )}
        <div style={{ marginTop: 20 }}><Link to="/">{t("Retour à la boutique", "Back to shop", "العودة للمتجر")}</Link></div>
      </div>
    </main>
  );
}
