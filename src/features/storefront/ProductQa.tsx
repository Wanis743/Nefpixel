import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HelpCircle, Send } from "lucide-react";
import { fetchProductQuestions, submitProductQuestion } from "../../lib/storefrontApi";
import { useStorefront } from "./StorefrontContext";
import { formatDate } from "../../lib/format";
import { errorMessage } from "../../lib/supabase";
import { stripControl } from "../../lib/security";
import { useToast } from "../../components/Toast";

export default function ProductQa({ productId }: { productId: string }) {
  const { t, langKey } = useStorefront();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [author, setAuthor] = useState("");
  const [question, setQuestion] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");

  const listQuery = useQuery({
    queryKey: ["product-questions", productId],
    queryFn: () => fetchProductQuestions(productId),
    staleTime: 60_000,
  });

  const mutation = useMutation({
    mutationFn: submitProductQuestion,
    onSuccess: () => {
      setQuestion("");
      setError("");
      toast.push(t("Question envoyée — notre équipe vous répondra et la publiera ici.", "Question sent — our team will answer and publish it here.", "تم إرسال السؤال — سيرد فريقنا وينشره هنا."));
      void queryClient.invalidateQueries({ queryKey: ["product-questions", productId] });
    },
    onError: (err) => setError(errorMessage(err)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (stripControl(author, 80).length < 2) return setError(t("Veuillez saisir votre nom.", "Please enter your name.", "يرجى إدخال اسمك."));
    if (stripControl(question, 600).length < 5) return setError(t("Votre question doit contenir au moins 5 caractères.", "Please write at least 5 characters.", "يرجى كتابة 5 أحرف على الأقل."));
    mutation.mutate({ productId, authorName: stripControl(author, 80), question: stripControl(question, 600), phone: stripControl(phone, 20) || undefined });
  }

  const items = listQuery.data ?? [];

  return (
    <section className="product-qa" id="questions" style={{ marginTop: 28 }}>
      <div className="soft" style={{ padding: 20, borderRadius: 14 }}>
        <h2 className="row" style={{ fontSize: 20, gap: 8, margin: "0 0 14px" }}>
          <HelpCircle size={20} /> {t("Questions & réponses", "Questions & answers", "الأسئلة والأجوبة")} ({items.length})
        </h2>

        {listQuery.isLoading ? (
          <p className="soft-text">{t("Chargement…", "Loading…", "جارٍ التحميل…")}</p>
        ) : items.length === 0 ? (
          <p className="soft-text">{t("Aucune question pour le moment. Soyez le premier à poser une question sur ce produit.", "No questions yet. Be the first to ask about this product.", "لا توجد أسئلة حالياً. كن أول من يسأل عن هذا المنتج.")}</p>
        ) : (
          <div className="stack" style={{ display: "grid", gap: 12, marginBottom: 18 }}>
            {items.map((q) => (
              <div key={q.id} className="qa-item" style={{ borderBottom: "1px solid rgba(128,128,128,.18)", paddingBottom: 10 }}>
                <p style={{ margin: 0 }}><b>{q.author_name}</b> <small className="soft-text">· {formatDate(q.created_at, langKey)}</small></p>
                <p style={{ margin: "4px 0 8px" }}>{q.question}</p>
                <p className="qa-answer soft" style={{ margin: 0, padding: "10px 12px", borderRadius: 10, fontSize: 14 }}>
                  <b>{t("Réponse NEFPIXEL :", "Store answer:", "جواب المتجر:")}</b> {q.answer}
                </p>
              </div>
            ))}
          </div>
        )}

        <form className="stack" onSubmit={submit} style={{ display: "grid", gap: 10, marginTop: 14 }}>
          <b style={{ fontSize: 14 }}>{t("Poser une question", "Ask a question", "اطرح سؤالاً")}</b>
          <div className="form-grid two" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
            <input value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={80} placeholder={t("Votre nom", "Your name", "اسمك")} aria-label={t("Votre nom", "Your name", "اسمك")} required minLength={2} />
            <input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} inputMode="tel" placeholder={t("Téléphone (optionnel, non affiché)", "Phone (optional, hidden)", "الهاتف (اختياري، غير معروض)")} aria-label={t("Téléphone (optionnel)", "Phone (optional)", "الهاتف (اختياري)")} />
          </div>
          <textarea value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={600} rows={3} required minLength={5} placeholder={t("Ex : Compatible avec une alimentation 650W ?", "E.g.: Is a 650W power supply enough?", "مثال: هل تكفي علبة طاقة 650 واط؟")} />
          {error && <p className="form-error" style={{ color: "#d33", margin: 0 }}>{error}</p>}
          <div className="row spread wrap" style={{ gap: 8 }}>
            <small className="soft-text">{t("Votre numéro n’est jamais affiché publiquement.", "Your phone number is never shown publicly.", "رقم هاتفك لا يظهر أبداً علناً.")}</small>
            <button type="submit" className="cta" disabled={mutation.isPending}>
              <Send size={15} /> {mutation.isPending ? t("Envoi…", "Sending…", "جارٍ الإرسال…") : t("Envoyer la question", "Send question", "إرسال السؤال")}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
