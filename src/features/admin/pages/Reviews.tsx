import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, MessageSquareText, Search, Trash2, X } from "lucide-react";
import {
  deleteReview,
  fetchAllReviews,
  fetchReviewProductNames,
  fetchReviewImagesMap,
  updateReviewStatus,
} from "../../../lib/adminApi";
import { formatDate, formatNumber, timeAgo } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import type { Review, ReviewStatus } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import { useAdminAuth } from "../AdminAuth";
import { Badge, ConfirmDialog, EmptyState, ErrorBlock, KpiCard, LoadingBlock, PageHeader, Stars } from "../ui";
import { REVIEW_STATUS_LABEL, REVIEW_STATUS_TONE } from "../status";
import { adminLang, t } from "../i18n";
import { setReviewGalleryFeatured } from "../../../lib/adminExtrasApi";

import QuestionsPanel from "../components/QuestionsPanel";
export default function Reviews() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [topTab, setTopTab] = useState<"reviews" | "qa">("reviews");
  const { profile } = useAdminAuth();
  const [status, setStatus] = useState<ReviewStatus | "all">("pending");
  const [search, setSearch] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Review | null>(null);

  const reviewsQuery = useQuery({ queryKey: ["admin", "reviews"], queryFn: fetchAllReviews });
  const reviewImagesQuery = useQuery({ queryKey: ["admin", "review-images"], queryFn: fetchReviewImagesMap });
  const productsQuery = useQuery({ queryKey: ["admin", "review-product-names"], queryFn: fetchReviewProductNames });

  const productById = useMemo(
    () => new Map((productsQuery.data ?? []).map((product) => [product.id, product])),
    [productsQuery.data],
  );
  const reviews = reviewsQuery.data ?? [];

  const statusMutation = useMutation({
    mutationFn: (input: { id: string; status: ReviewStatus }) =>
      updateReviewStatus(input.id, input.status, profile?.id ?? null),
    onSuccess: (_data, input) => {
      toast.push(t("Review {status}.", { status: REVIEW_STATUS_LABEL[input.status].toLowerCase() }));
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
      void queryClient.invalidateQueries({ queryKey: ["storefront"] });
    },
    onError: (err) => toast.push(errorMessage(err), "error"),
  });

  const galleryMutation = useMutation({
    mutationFn: (input: { id: string; featured: boolean }) => setReviewGalleryFeatured(input.id, input.featured),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
      void queryClient.invalidateQueries({ queryKey: ["storefront"] });
      toast.push(t("Gallery feature updated."));
    },
    onError: (err) => toast.push(errorMessage(err), "error"),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteReview(id),
    onSuccess: () => {
      toast.push(t("Review deleted."));
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
      void queryClient.invalidateQueries({ queryKey: ["storefront"] });
    },
    onError: (err) => {
      setDeleteTarget(null);
      toast.push(errorMessage(err), "error");
    },
  });

  const counts = useMemo(() => {
    const base: Record<string, number> = { all: reviews.length, pending: 0, approved: 0, rejected: 0 };
    for (const review of reviews) base[review.status] = (base[review.status] ?? 0) + 1;
    return base;
  }, [reviews]);

  const approved = reviews.filter((r) => r.status === "approved");
  const avgRating = approved.length ? approved.reduce((sum, r) => sum + r.rating, 0) / approved.length : 0;

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const order: Record<ReviewStatus, number> = { pending: 0, approved: 1, rejected: 2 };
    return reviews
      .filter((review) => {
        if (status !== "all" && review.status !== status) return false;
        if (!term) return true;
        const product = productById.get(review.productId);
        return [review.authorName, review.title, review.body, product?.name ?? ""].join(" ").toLowerCase().includes(term);
      })
      .sort((a, b) => order[a.status] - order[b.status] || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [reviews, status, search, productById]);

  const header = (
    <PageHeader
      title={t("Reviews")}
      subtitle={t("Moderate customer reviews before they appear on the storefront. Only approved reviews are public.")}
    />
  );

  if (reviewsQuery.isLoading || productsQuery.isLoading) {
    return (
      <>
        {header}
        <LoadingBlock label={t("Loading reviews…")} variant="kpi-cards" />
      </>
    );
  }
  if (reviewsQuery.isError || productsQuery.isError) {
    return (
      <>
        {header}
        <ErrorBlock
          message={errorMessage(reviewsQuery.error ?? productsQuery.error)}
          onRetry={() => {
            void reviewsQuery.refetch();
            void productsQuery.refetch();
          }}
        />
      </>
    );
  }

  const topBar = (
    <div className="row wrap" style={{ gap: 8, margin: "8px 0 16px" }}>
      <button type="button" className={"adm-filter-pill " + (topTab === "reviews" ? "active" : "")} onClick={() => setTopTab("reviews")}>{t("Customer reviews")}</button>
      <button type="button" className={"adm-filter-pill " + (topTab === "qa" ? "active" : "")} onClick={() => setTopTab("qa")}>{t("Questions & answers")}</button>
    </div>
  );

  if (topTab === "qa") {
    return (
      <>
        {header}
        {topBar}
        <QuestionsPanel />
      </>
    );
  }

  return (
    <>
      {header}
      {topBar}
      <section className="adm-kpi-grid">
        <KpiCard label={t("Pending moderation")} value={formatNumber(counts.pending, adminLang())} hint={t("Waiting for a decision")} />
        <KpiCard label={t("Approved reviews")} value={formatNumber(counts.approved, adminLang())} hint={t("Visible on storefront")} />
        <KpiCard label={t("Rejected reviews")} value={formatNumber(counts.rejected, adminLang())} hint={t("Hidden from customers")} />
        <KpiCard label={t("Average rating")} value={avgRating ? `${avgRating.toFixed(2)} / 5` : "—"} hint={t("{n} approved review(s)", { n: approved.length })} />
      </section>

      <div className="adm-card adm-toolbar-card">
        <div className="adm-tabs-row">
          {(["pending", "approved", "rejected", "all"] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={"adm-filter-pill " + (status === value ? "active" : "")}
              onClick={() => setStatus(value)}
            >
              {value === "all" ? t("All") : REVIEW_STATUS_LABEL[value]} <i>{counts[value] ?? 0}</i>
            </button>
          ))}
        </div>
        <div className="adm-toolbar">
          <div className="adm-search">
            <Search />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("Search product, author or text…")} aria-label={t("Search reviews")} />
            {search && (
              <button type="button" aria-label={t("Clear search")} onClick={() => setSearch("")}>
                <X />
              </button>
            )}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="adm-card">
          <EmptyState
            icon={<MessageSquareText />}
            title={status === "pending" ? t("No reviews waiting for moderation") : t("No reviews found")}
            message={status === "pending" ? t("New customer submissions will appear here.") : t("Try another status or clear the search.")}
          />
        </div>
      ) : (
        <div className="adm-review-list">
          {filtered.map((review) => {
            const product = productById.get(review.productId);
            return (
              <article className="adm-card adm-review-card" key={review.id}>
                <div className="adm-review-head">
                  <div>
                    <div className="row wrap">
                      <Stars rating={review.rating} />
                      <Badge tone={REVIEW_STATUS_TONE[review.status]}>{REVIEW_STATUS_LABEL[review.status]}</Badge>
                      {review.isVerified && <Badge tone="neutral">{t("Verified buyer")}</Badge>}
                    </div>
                    <h3>{review.title || t("Untitled review")}</h3>
                    <small>
                      {review.authorName} · {product?.name ?? t("Unknown product")} · {formatDate(review.createdAt, adminLang())} ({timeAgo(review.createdAt, adminLang())})
                    </small>
                  </div>
                  <div className="adm-review-actions">
                    <button type="button" className={"adm-btn ghost sm " + (review.featuredInGallery ? "primary" : "")}
                      disabled={galleryMutation.isPending || !(review.images && review.images.length) && !(reviewImagesQuery.data?.get(review.id)?.length)}
                      title={t("Feature on the public customer builds gallery (requires photos)")}
                      onClick={() => galleryMutation.mutate({ id: review.id, featured: !review.featuredInGallery })}>
                      {review.featuredInGallery ? "★ " : "☆ "}{t("Gallery")}
                    </button>
                    {review.status !== "approved" && (
                      <button
                        type="button"
                        className="adm-btn primary sm"
                        disabled={statusMutation.isPending}
                        onClick={() => statusMutation.mutate({ id: review.id, status: "approved" })}
                      >
                        <Check /> {t("Approve")}</button>
                    )}
                    {review.status !== "rejected" && (
                      <button
                        type="button"
                        className="adm-btn ghost sm"
                        disabled={statusMutation.isPending}
                        onClick={() => statusMutation.mutate({ id: review.id, status: "rejected" })}
                      >
                        <X /> {t("Reject")}</button>
                    )}
                    <button type="button" className="adm-btn ghost sm danger-text" onClick={() => setDeleteTarget(review)}>
                      <Trash2 /> {t("Delete")}</button>
                  </div>
                </div>
                <p className="adm-review-body">{review.body}</p>
                {(() => {
                  const imgs = (review.images && review.images.length ? review.images : reviewImagesQuery.data?.get(review.id) || []);
                  if (!imgs.length) return null;
                  return (
                    <div className="row wrap" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                      {imgs.map((src) => (
                        <a key={src} href={src} target="_blank" rel="noopener noreferrer">
                          <img src={src} alt="" loading="lazy" style={{ width: 56, height: 56, objectFit: "cover", borderRadius: 6, border: "1px solid #e5e5e8" }} />
                        </a>
                      ))}
                    </div>
                  );
                })()}
              </article>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t("Delete review?")}
        message={t("The review by {name} will be permanently removed.", { name: deleteTarget?.authorName || t("this customer") })}
        confirmLabel={t("Delete review")}
        busy={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
      />
    </>
  );
}
