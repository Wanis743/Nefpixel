import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, MessageSquare } from "lucide-react";
import { answerQuestion, fetchAdminQuestions, type AdminQuestionRow } from "../../../lib/adminApi";
import { errorMessage } from "../../../lib/supabase";
import { Badge, LoadingBlock, ErrorBlock, EmptyState } from "../ui";
import { t } from "../i18n";
import { useToast } from "../../../components/Toast";

function waLink(phone: string): string | null {
  const d = phone.replace(/\D/g, "");
  if (!d) return null;
  const full = d.startsWith("213") ? d : d.startsWith("0") ? "213" + d.slice(1) : d;
  return full.length >= 11 ? `https://wa.me/${full}` : null;
}

export default function QuestionsPanel() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [filter, setFilter] = useState<string>("pending");
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const query = useQuery({
    queryKey: ["admin", "questions", filter],
    queryFn: () => fetchAdminQuestions(filter),
  });

  const mutation = useMutation({
    mutationFn: (input: { id: string; answer: string; status: "pending" | "answered" | "hidden" }) => answerQuestion(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "questions"] });
      toast.push(t("Saved."));
    },
    onError: (err) => toast.push(errorMessage(err), "error"),
  });

  function renderCard(q: AdminQuestionRow) {
    const draft = drafts[q.id] ?? q.answer ?? "";
    const wa = waLink(q.phone);
    return (
      <div key={q.id} className="adm-card" style={{ padding: 16 }}>
        <div className="spread wrap" style={{ gap: 8 }}>
          <div>
            <b>{q.author_name}</b>{" "}
            {q.phone && (
              <small className="adm-muted" dir="ltr">
                {" "}· {q.phone}{" "}
              </small>
            )}
            {wa && (
              <a href={wa} target="_blank" rel="noreferrer" className="adm-btn ghost sm" style={{ marginInlineStart: 6 }}>
                WhatsApp <ExternalLink size={12} />
              </a>
            )}
          </div>
          <Badge tone={q.status === "answered" ? "green" : q.status === "hidden" ? "red" : "amber"}>{q.status}</Badge>
        </div>
        <p className="adm-muted" style={{ margin: "6px 0", fontSize: 12 }}>
          {t("Product")}: <a href={`/product/${encodeURIComponent(q.product_slug)}`} target="_blank" rel="noreferrer">{q.product_name}</a>
        </p>
        <p style={{ margin: "8px 0", fontWeight: 600 }}>{q.question}</p>
        <textarea
          className="adm-textarea"
          rows={3}
          value={draft}
          onChange={(e) => setDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))}
          placeholder={t("Write a public answer…")}
          style={{ width: "100%" }}
        />
        <div className="row wrap" style={{ gap: 8, marginTop: 8 }}>
          <button
            type="button"
            className="adm-btn primary sm"
            disabled={mutation.isPending || draft.trim().length < 2}
            onClick={() => mutation.mutate({ id: q.id, answer: draft.trim(), status: "answered" })}
          >
            {t("Publish answer")}
          </button>
          {q.status !== "hidden" && (
            <button
              type="button"
              className="adm-btn ghost sm"
              disabled={mutation.isPending}
              onClick={() => mutation.mutate({ id: q.id, answer: draft, status: "hidden" })}
            >
              {t("Hide")}
            </button>
          )}
          {q.status === "hidden" && (
            <button
              type="button"
              className="adm-btn ghost sm"
              disabled={mutation.isPending}
              onClick={() => mutation.mutate({ id: q.id, answer: draft, status: "pending" })}
            >
              {t("Move to pending")}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <section className="adm-stack">
      <div className="adm-card adm-toolbar-card" style={{ padding: 12 }}>
        <div className="row wrap" style={{ gap: 8, alignItems: "center" }}>
          <MessageSquare size={16} />
          {(["pending", "answered", "hidden", "all"] as const).map((s) => (
            <button key={s} type="button" className={"adm-filter-pill " + (filter === s ? "active" : "")} onClick={() => setFilter(s)}>
              {t(s === "pending" ? "Pending" : s === "answered" ? "Answered" : s === "hidden" ? "Hidden" : "All")}
            </button>
          ))}
        </div>
      </div>
      {query.isLoading && <LoadingBlock />}
      {query.error && <ErrorBlock message={errorMessage(query.error)} />}
      {!query.isLoading && !(query.data ?? []).length && <EmptyState title={t("No questions in this filter")} />}
      {(query.data ?? []).map(renderCard)}
    </section>
  );
}
