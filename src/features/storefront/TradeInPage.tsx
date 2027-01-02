import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeftRight, CheckCircle2, Copy, Search, Upload, MessageCircle } from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import { applySeoHead } from "../../lib/seoHead";
import { localizePath } from "../../lib/localeUrl";
import { submitTradeInRequest, lookupTradeIn } from "../../lib/storefrontExtrasApi";
import type { TradeInLookupResult } from "../../lib/types";
import { useToast } from "../../components/Toast";
import { errorMessage } from "../../lib/supabase";
import { safeImageUrl } from "../../lib/security";

const ITEM_TYPES: { value: string; fr: string; en: string; ar: string }[] = [
  { value: "gpu", fr: "Carte graphique", en: "Graphics card", ar: "كرت الشاشة" },
  { value: "cpu", fr: "Processeur", en: "CPU processor", ar: "معالج" },
  { value: "motherboard", fr: "Carte mère", en: "Motherboard", ar: "اللوحة الأم" },
  { value: "ram", fr: "Mémoire RAM", en: "RAM memory", ar: "ذاكرة RAM" },
  { value: "ssd", fr: "Disque SSD / Stockage", en: "SSD storage", ar: "وحدة تخزين SSD" },
  { value: "laptop", fr: "PC Portable", en: "Laptop", ar: "حاسوب محمول" },
  { value: "pc", fr: "PC complet", en: "Complete PC", ar: "حاسوب مكتبي كامل" },
  { value: "console", fr: "Console de jeu", en: "Game console", ar: "جهاز ألعاب" },
  { value: "other", fr: "Autre composant", en: "Other component", ar: "قطعة أخرى" },
];

export default function TradeInPage() {
  const { t, langKey, settings, to, money } = useStorefront();
  const toast = useToast();

  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [itemType, setItemType] = useState("gpu");
  const [brandModel, setBrandModel] = useState("");
  const [conditionGrade, setConditionGrade] = useState<"used_working" | "used_cosmetic" | "faulty">("used_working");
  const [ageText, setAgeText] = useState("");
  const [defects, setDefects] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<{ reference: string } | null>(null);

  const [refLookup, setRefLookup] = useState("");
  const [phoneLookup, setPhoneLookup] = useState("");
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupErr, setLookupErr] = useState("");
  const [found, setFound] = useState<TradeInLookupResult | null>(null);

  useEffect(() => {
    applySeoHead({
      title: `${t("Reprise de votre ancien matériel PC", "Trade in your used PC hardware", "استبدال أو إعادة شراء قطعك القديمة")} — ${settings.storeName}`,
      description: t(
        "Échangez votre ancienne carte graphique, processeur ou PC portable contre un bon d'achat immédiat chez NEFPIXEL en Algérie. Estimation rapide par photos.",
        "Trade in your old GPU, CPU or laptop for store value toward an upgrade at NEFPIXEL Algeria. Fast photo-based quote.",
        "استبدل كرت الشاشة أو المعالج أو الحاسوب المحمول القديم بقسيمة شراء نحو قطعة أحدث من NEFPIXEL.",
      ),
      canonicalPath: "/reprise",
      lang: langKey,
      type: "website",
    });
  }, [t, langKey, settings.storeName]);

  const statusLabel = (st: string) => {
    const m: Record<string, [string, string, string]> = {
      submitted: ["Demande reçue", "Request received", "تم استلام الطلب"],
      reviewing: ["En cours d'estimation", "Being reviewed", "قيد التقييم"],
      offered: ["Offre disponible !", "Offer ready!", "العرض جاهز!"],
      accepted: ["Offre acceptée", "Offer accepted", "تم قبول العرض"],
      completed: ["Transaction terminée", "Completed", "اكتملت العملية"],
      rejected: ["Offre non retenue", "Offer declined", "لم يتم قبول العرض"],
    };
    const row = m[st] || [st, st, st];
    return t(row[0], row[1], row[2]);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const r = await submitTradeInRequest({
        fullName, phone, itemType, brandModel, conditionGrade, ageText, defects, files,
      });
      setResult({ reference: r.reference });
      setRefLookup(r.reference);
      setPhoneLookup(phone);
      toast.push(t("Demande de reprise envoyée ! Conservez votre référence.", "Trade-in request sent! Keep your reference.", "تم إرسال طلب الاستبدال! احتفظ برقم المرجع."));
      setBrandModel("");
      setDefects("");
      setFiles([]);
    } catch (ex) {
      setErr(errorMessage(ex));
    } finally {
      setBusy(false);
    }
  }

  async function doLookup(e: FormEvent) {
    e.preventDefault();
    setLookupErr("");
    setLookupBusy(true);
    try {
      setFound(await lookupTradeIn(refLookup, phoneLookup));
    } catch (ex) {
      setLookupErr(errorMessage(ex));
      setFound(null);
    } finally {
      setLookupBusy(false);
    }
  }

  const waText = result
    ? `Bonjour ${settings.storeName}, voici ma référence de reprise : ${result.reference}`
    : found
      ? `Bonjour ${settings.storeName}, concernant ma reprise ${found.reference}`
      : "";

  return (
    <main className="shell product-page" style={{ maxWidth: 1060, margin: "0 auto", padding: "20px 16px 40px" }}>
      <p><a href={localizePath("/", langKey)} className="link">{settings.storeName}</a> / {t("Reprise", "Trade-in", "الاستبدال")}</p>
      <header className="soft" style={{ padding: 22, borderRadius: 16, marginBottom: 18 }}>
        <div className="row" style={{ gap: 10, alignItems: "center" }}>
          <ArrowLeftRight size={26} />
          <h1 style={{ margin: 0, fontSize: "clamp(22px, 3.5vw, 32px)" }}>{t("Reprise de votre ancien matériel", "Trade in your old PC hardware", "استبدال قطعك القديمة بقسيمة شراء")}</h1>
        </div>
        <p className="soft-text" style={{ marginTop: 8 }}>
          {t(
            "Envoyez photos et état de votre pièce. Notre équipe vous propose une valeur de reprise convertie en code promo à usage unique utilisable immédiatement sur notre boutique.",
            "Send photos and condition details. Our team sends you a buyback value converted into a single-use promo code you can use right away on our store.",
            "أرسل صور وحالة القطعة، ويقترح عليك فريقنا قيمة استبدال تُحوّل إلى كوبون خصم لمرة واحدة يمكنك استخدامه فوراً في متجرنا.",
          )}
        </p>
      </header>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 18, alignItems: "start" }}>
        <section className="soft" style={{ padding: 20, borderRadius: 14 }}>
          <h2 style={{ fontSize: 19, marginTop: 0 }}>{t("1. Décrire mon matériel", "1. Describe my item", "1. صف القطعة")}</h2>
          {result ? (
            <div className="card-soft" role="status" style={{ display: "grid", gap: 10 }}>
              <div className="row" style={{ gap: 8 }}><CheckCircle2 color="#198754" /> <b>{t("Demande enregistrée !", "Request saved!", "تم تسجيل الطلب!")}</b></div>
              <p style={{ margin: 0 }}>{t("Votre référence de suivi :", "Your tracking reference:", "رقم المرجع الخاص بك:")}</p>
              <div className="chip" style={{ fontSize: 20, justifyContent: "center", padding: 12, direction: "ltr" }}>{result.reference}</div>
              <p className="soft-text" style={{ fontSize: 13, margin: 0 }}>
                {t("Utilisez le suivi ci-contre pour consulter notre offre et récupérer votre code promo dès qu'il est prêt.", "Use the tracking box to check our offer and copy your promo code once ready.", "استخدم خانة التتبع للاطلاع على العرض ونسخ كوبون الخصم فور جاهزيته.")}
              </p>
              <button type="button" className="cta" onClick={() => setResult(null)}>{t("Faire une autre demande", "Submit another item", "إرسال طلب آخر")}</button>
            </div>
          ) : (
            <form className="stack" style={{ display: "grid", gap: 10 }} onSubmit={submit}>
              <label>{t("Nom complet", "Full name", "الاسم الكامل")}<input value={fullName} onChange={(e) => setFullName(e.target.value)} required minLength={2} maxLength={80} /></label>
              <label>{t("Téléphone", "Phone", "الهاتف")}<input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} required placeholder="0550 12 34 56" maxLength={20} /></label>
              <label>{t("Type de produit", "Item type", "نوع المنتج")}
                <select value={itemType} onChange={(e) => setItemType(e.target.value)}>
                  {ITEM_TYPES.map((it) => <option key={it.value} value={it.value}>{t(it.fr, it.en, it.ar)}</option>)}
                </select>
              </label>
              <label>{t("Marque et modèle exact", "Exact brand & model", "الماركة والموديل الدقيق")}<input value={brandModel} onChange={(e) => setBrandModel(e.target.value)} required minLength={2} maxLength={140} placeholder="ASUS RTX 3060 Ti 8GB" /></label>
              <label>{t("État général", "Condition", "الحالة العامة")}
                <select value={conditionGrade} onChange={(e) => setConditionGrade(e.target.value as typeof conditionGrade)}>
                  <option value="used_working">{t("Fonctionnel — usure normale", "Fully working — normal wear", "يعمل بشكل جيد — استخدام عادي")}</option>
                  <option value="used_cosmetic">{t("Fonctionnel — rayures marquées", "Working — visible scratches", "يعمل — خدوش ظاهرة")}</option>
                  <option value="faulty">{t("Défectueux / panne partielle", "Faulty / partially working", "به عطل / للقطع")}</option>
                </select>
              </label>
              <label>{t("Âge approximatif (optionnel)", "Approximate age (optional)", "العمر التقريبي (اختياري)")}<input value={ageText} onChange={(e) => setAgeText(e.target.value)} maxLength={60} placeholder={t("2 ans", "2 years", "سنتان")} /></label>
              <label>{t("Défauts, accessoires manquants, remarques", "Defects, missing accessories, notes", "العيوب، الملحقات الناقصة، ملاحظات")}<textarea value={defects} onChange={(e) => setDefects(e.target.value)} rows={3} maxLength={800} /></label>
              <label>
                {t("Photos (jusqu'à 4, fortement recommandées)", "Photos (up to 4, highly recommended)", "صور (حتى 4 صور، يُنصح بها بشدة)")}
                <input type="file" accept="image/png,image/jpeg,image/webp,image/avif" multiple onChange={(e) => setFiles(Array.from(e.target.files || []).slice(0, 4))} />
              </label>
              {files.length > 0 && <small className="soft-text"><Upload size={13} /> {files.length} photo(s)</small>}
              {err && <p role="alert" style={{ color: "#d33", margin: 0 }}>{err}</p>}
              <button type="submit" className="cta" disabled={busy}>{busy ? t("Envoi…", "Submitting…", "جارٍ الإرسال…") : t("Envoyer pour estimation", "Submit for estimation", "إرسال للتقييم")}</button>
            </form>
          )}
        </section>

        <section className="soft" style={{ padding: 20, borderRadius: 14 }}>
          <h2 style={{ fontSize: 19, marginTop: 0 }}>{t("2. Suivre mon offre & code promo", "2. Track my offer & promo code", "2. تتبع العرض وكوبون الخصم")}</h2>
          <form className="stack" style={{ display: "grid", gap: 10 }} onSubmit={doLookup}>
            <label>{t("Référence de reprise", "Trade-in reference", "مرجع الاستبدال")}<input dir="ltr" value={refLookup} onChange={(e) => setRefLookup(e.target.value.toUpperCase())} required placeholder="TRD-..." maxLength={30} /></label>
            <label>{t("Téléphone utilisé", "Phone used", "رقم الهاتف المستخدم")}<input dir="ltr" value={phoneLookup} onChange={(e) => setPhoneLookup(e.target.value)} required placeholder="0550 12 34 56" maxLength={20} /></label>
            <button type="submit" className="chip" disabled={lookupBusy}><Search size={15} /> {lookupBusy ? t("Recherche…", "Checking…", "جارٍ البحث…") : t("Consulter mon dossier", "Check my request", "عرض حالة الطلب")}</button>
          </form>
          {lookupErr && <p role="alert" style={{ color: "#d33", fontSize: 13 }}>{lookupErr}</p>}

          {found && (
            <div className="soft" style={{ marginTop: 16, padding: 14, borderRadius: 12, display: "grid", gap: 10 }} role="status">
              <div className="spread">
                <b dir="ltr">{found.reference}</b>
                <span className="chip sm active">{statusLabel(found.status)}</span>
              </div>
              <div><b>{found.brand_model}</b></div>
              {found.images && found.images.length > 0 && (
                <div className="row wrap" style={{ gap: 6 }}>
                  {found.images.map((u) => { const s = safeImageUrl(u); return s ? <img key={s} src={s} alt="" style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 8 }} /> : null; })}
                </div>
              )}
              {found.offer_amount !== null && found.offer_amount > 0 && (
                <div className="card-soft" style={{ padding: 12, borderRadius: 10, textAlign: "center" }}>
                  <div className="soft-text" style={{ fontSize: 12 }}>{t("Valeur de reprise proposée", "Proposed trade-in value", "قيمة الاستبدال المقترحة")}</div>
                  <div style={{ fontSize: 24, fontWeight: 900 }}>{money(found.offer_amount)}</div>
                </div>
              )}
              {found.offer_promo_code && (
                <div className="soft" style={{ padding: 12, borderRadius: 10, border: "2px dashed #d63384", textAlign: "center" }}>
                  <small>{t("Votre code promo à usage unique (à coller au panier) :", "Your single-use promo code (apply in bag):", "كوبون الخصم لمرة واحدة (ضعه في السلة):")}</small>
                  <div style={{ fontSize: 20, fontWeight: 900, direction: "ltr", margin: "6px 0" }}>{found.offer_promo_code}</div>
                  <button type="button" className="chip" onClick={() => { void navigator.clipboard.writeText(found.offer_promo_code!).then(() => toast.push(t("Code copié !", "Code copied!", "تم نسخ الكود!"))); }}>
                    <Copy size={14} /> {t("Copier le code", "Copy code", "نسخ الكود")}
                  </button>
                </div>
              )}
              {found.customer_note && <p style={{ margin: 0, fontSize: 13 }}>{found.customer_note}</p>}
              {settings.whatsapp && waText && (
                <a className="chip" href={`https://wa.me/${settings.whatsapp.replace(/\D/g, "").replace(/^0/, "213")}?text=${encodeURIComponent(waText)}`} target="_blank" rel="noopener noreferrer" style={{ justifyContent: "center" }}>
                  <MessageCircle size={15} /> {t("Discuter sur WhatsApp", "Discuss on WhatsApp", "تواصل عبر واتساب")}
                </a>
              )}
              {found.offer_promo_code && (
                <a className="cta" href={localizePath("/", langKey)} style={{ textAlign: "center", textDecoration: "none" }}>
                  {t("Choisir mon upgrade en boutique", "Shop for my upgrade", "تصفح المتجر لشراء التحديث")}
                </a>
              )}
            </div>
          )}

          <div className="soft-text" style={{ marginTop: 20, fontSize: 13, lineHeight: 1.6 }}>
            <b>{t("Comment ça marche ?", "How does it work?", "كيف يعمل ذلك؟")}</b>
            <ol style={{ paddingInlineStart: 18, margin: "6px 0 0" }}>
              <li>{t("Décrivez votre pièce et ajoutez des photos nettes.", "Describe your item and add clear photos.", "صف قطعتك وأضف صوراً واضحة.")}</li>
              <li>{t("Nous vérifions l'état et vous faisons une offre.", "We review condition and send a buyback offer.", "نراجع الحالة ونقترح عليك عرضاً.")}</li>
              <li>{t("Acceptez le code promo d'achat ou discutez avec nous sur WhatsApp.", "Accept via a promo code or chat on WhatsApp to finalize.", "استخدم كوبون الشراء أو تواصل عبر واتساب لإتمام الاستلام.")}</li>
            </ol>
            <small>{t("Note : la reprise finale est confirmée après vérification physique de la pièce en magasin.", "Note: final trade-in is confirmed after physical inspection in store.", "ملاحظة: يتم تأكيد قيمة الاستبدال النهائية بعد فحص القطعة فعلياً في المحل.")}</small>
          </div>
        </section>
      </div>
      <div style={{ marginTop: 16 }}><a className="link" href={to("/financement")}>{t("Besoin d'un financement bancaire ?", "Need bank financing?", "هل تحتاج إلى قرض بنكي؟")}</a></div>
    </main>
  );
}
