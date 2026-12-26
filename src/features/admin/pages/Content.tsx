import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, FileText, Image as ImageIcon, Pencil, Plus, Scale, Trash2 } from "lucide-react";
import {
  deleteBuyingGuide,
  deleteHeroSlide,
  deleteLegalPage,
  fetchAllBrands,
  fetchAllBuyingGuides,
  fetchAllCategories,
  fetchAllHeroSlides,
  fetchAllLegalPages,
  fetchAllProducts,
  saveBuyingGuide,
  saveHeroSlide,
  saveLegalPage,
  type BuyingGuideInput,
  type HeroSlideInput,
  type LegalPageInput,
} from "../../../lib/adminApi";
import { formatDate, formatNumber, localized, slugify } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import type { BuyingGuide, Category, HeroSlide, LegalPage, Localized, Product } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import { Badge, ConfirmDialog, Drawer, EmptyState, ErrorBlock, LoadingBlock, PageHeader } from "../ui";
import { ImageUpload } from "../ImageUpload";
import { completeLocalized, EMPTY_LOCALIZED, LocaleFields } from "../LocaleFields";
import { adminLang, t } from "../i18n";

type Tab = "hero" | "legal" | "guides";

// Labels are English keys translated when rendered.
const THEMES: { value: HeroSlide["theme"]; label: string; gradient: string }[] = [
  { value: "pink", label: "Pink · banner", gradient: "linear-gradient(115deg,#fff0f4,#ffc7d8)" },
  { value: "violet", label: "Violet", gradient: "linear-gradient(115deg,#f8f6ff,#d8caff)" },
  { value: "blue", label: "Blue", gradient: "linear-gradient(115deg,#f1f8ff,#c7e3ff)" },
];

export default function Content() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("hero");
  const [slideForm, setSlideForm] = useState<HeroSlide | "new" | null>(null);
  const [legalForm, setLegalForm] = useState<LegalPage | "new" | null>(null);
  const [guideForm, setGuideForm] = useState<BuyingGuide | "new" | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: "slide"; slide: HeroSlide }
    | { kind: "legal"; page: LegalPage }
    | { kind: "guide"; guide: BuyingGuide }
    | null
  >(null);

  const slidesQuery = useQuery({ queryKey: ["admin", "hero-slides"], queryFn: fetchAllHeroSlides });
  const productsQuery = useQuery({ queryKey: ["admin", "products"], queryFn: fetchAllProducts });
  const legalQuery = useQuery({ queryKey: ["admin", "legal-pages"], queryFn: fetchAllLegalPages });
  const guidesQuery = useQuery({ queryKey: ["admin", "buying-guides"], queryFn: fetchAllBuyingGuides });
  const categoriesQuery = useQuery({ queryKey: ["admin", "categories"], queryFn: fetchAllCategories });
  const brandsQuery = useQuery({ queryKey: ["admin", "brands"], queryFn: fetchAllBrands });

  const productById = new Map((productsQuery.data ?? []).map((p) => [p.id, p]));
  const categoryById = new Map((categoriesQuery.data ?? []).map((c) => [c.id, c]));
  const slides = slidesQuery.data ?? [];
  const legalPages = legalQuery.data ?? [];
  const guides = guidesQuery.data ?? [];

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin"] });
    void queryClient.invalidateQueries({ queryKey: ["storefront"] });
  };

  const deleteMutation = useMutation({
    mutationFn: async (target: NonNullable<typeof deleteTarget>) => {
      if (target.kind === "slide") await deleteHeroSlide(target.slide.id);
      else if (target.kind === "legal") await deleteLegalPage(target.page.slug);
      else await deleteBuyingGuide(target.guide.id);
    },
    onSuccess: (_data, target) => {
      toast.push(target.kind === "slide" ? t("Hero slide deleted.") : target.kind === "legal" ? t("Legal page deleted.") : t("Buying guide deleted."));
      setDeleteTarget(null);
      invalidate();
    },
    onError: (err) => {
      setDeleteTarget(null);
      toast.push(errorMessage(err), "error");
    },
  });

  const header = (
    <PageHeader
      title={t("Storefront content")}
      subtitle={t("Hero carousel, legal pages and buying guides — everything the storefront shows beyond the catalog.")}
      actions={
        <button
          type="button"
          className="adm-btn primary"
          onClick={() => {
            if (tab === "hero") setSlideForm("new");
            else if (tab === "legal") setLegalForm("new");
            else setGuideForm("new");
          }}
          disabled={tab === "hero" && !(productsQuery.data ?? []).length}
        >
          <Plus /> {t("Add")}{" "}{tab === "hero" ? "hero slide" : tab === "legal" ? "legal page" : "buying guide"}
        </button>
      }
    />
  );

  if (slidesQuery.isLoading || productsQuery.isLoading || legalQuery.isLoading || guidesQuery.isLoading || categoriesQuery.isLoading) {
    return (
      <>
        {header}
        <LoadingBlock label={t("Loading storefront content…")} variant="cards" />
      </>
    );
  }
  const loadError = slidesQuery.error ?? productsQuery.error ?? legalQuery.error ?? guidesQuery.error ?? categoriesQuery.error;
  if (loadError) {
    return (
      <>
        {header}
        <ErrorBlock
          message={errorMessage(loadError)}
          onRetry={() => {
            void slidesQuery.refetch();
            void productsQuery.refetch();
            void legalQuery.refetch();
            void guidesQuery.refetch();
            void categoriesQuery.refetch();
          }}
        />
      </>
    );
  }

  return (
    <>
      {header}

      <div className="adm-card adm-toolbar-card">
        <div className="adm-tabs">
          <button type="button" className={tab === "hero" ? "active" : ""} onClick={() => setTab("hero")}>
            <ImageIcon /> {t("Hero slides")}{" "}<i>{slides.length}</i>
          </button>
          <button type="button" className={tab === "legal" ? "active" : ""} onClick={() => setTab("legal")}>
            <Scale /> {t("Legal pages")}{" "}<i>{legalPages.length}</i>
          </button>
          <button type="button" className={tab === "guides" ? "active" : ""} onClick={() => setTab("guides")}>
            <BookOpen /> {t("Buying guides")}{" "}<i>{guides.length}</i>
          </button>
        </div>
      </div>

      {tab === "hero" && (
        <>
          <div className="adm-content-note">
            <div>
              <b>{t("How the homepage is assembled")}</b>
              <p>
                {t("Hero slides come from this page. Category tiles show categories marked “Show on homepage tiles” in")}{" "}
                <Link to="/admin/catalog">{t("Catalog → Categories")}</Link>{t(". Featured, New and Deals tabs are driven by product flags and compare-at prices.")}</p>
            </div>
          </div>

          {slides.length === 0 ? (
            <div className="adm-card">
              <EmptyState
                icon={<ImageIcon />}
                title={t("No hero slides")}
                message={t("Add a slide to feature a product in the homepage carousel.")}
                action={
                  <button type="button" className="adm-btn primary" onClick={() => setSlideForm("new")}>
                    <Plus /> {t("Add hero slide")}</button>
                }
              />
            </div>
          ) : (
            <div className="adm-slide-grid">
              {slides.map((slide) => {
                const product = productById.get(slide.productId);
                const theme = THEMES.find((t) => t.value === slide.theme) ?? THEMES[0];
                return (
                  <article className="adm-slide-card" key={slide.id}>
                    <div className="adm-slide-preview" style={{ background: theme.gradient }}>
                      {slide.imageUrl ? (
                        <img src={slide.imageUrl} alt="" />
                      ) : product?.imageUrl ? (
                        <img className="product" src={product.imageUrl} alt="" />
                      ) : null}
                      <span className="adm-slide-order">#{slide.sortOrder}</span>
                    </div>
                    <div className="adm-slide-body">
                      <div className="spread">
                        <div>
                          <small>{slide.eyebrow || t("No eyebrow")}</small>
                          <h3>{product?.name ?? t("Product removed")}</h3>
                        </div>
                        <Badge tone={slide.isActive ? "green" : "gray"}>{slide.isActive ? t("Live") : t("Hidden")}</Badge>
                      </div>
                      <p>
                        {product
                          ? localized(product.shortDescription, adminLang()) || product.specs.slice(0, 3).join(" · ")
                          : t("Select a product for this slide.")}
                      </p>
                      <div className="spread">
                        <span className="adm-muted">{t("Theme: {theme}", { theme: t(theme.label) })}</span>
                        <div className="row">
                          <button type="button" className="adm-btn ghost sm" onClick={() => setSlideForm(slide)}>
                            <Pencil /> {t("Edit")}</button>
                          <button
                            type="button"
                            className="adm-btn ghost sm danger-text"
                            onClick={() => setDeleteTarget({ kind: "slide", slide })}
                          >
                            <Trash2 /> {t("Delete")}</button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          <div className="adm-mini-stats">
            <div>
              <small>{t("Hero slides")}</small>
              <b>{formatNumber(slides.length, adminLang())}</b>
            </div>
            <div>
              <small>{t("Live slides")}</small>
              <b>{formatNumber(slides.filter((s) => s.isActive).length, adminLang())}</b>
            </div>
            <div>
              <small>{t("Products in catalog")}</small>
              <b>{formatNumber((productsQuery.data ?? []).length, adminLang())}</b>
            </div>
            <div>
              <small>{t("Brands")}</small>
              <b>{formatNumber((brandsQuery.data ?? []).length, adminLang())}</b>
            </div>
          </div>
        </>
      )}

      {tab === "legal" && (
        <div className="adm-card adm-table-card">
          {legalPages.length === 0 ? (
            <EmptyState
              icon={<Scale />}
              title={t("No legal pages")}
              message={t("Add privacy, terms, shipping or returns pages. They appear in the storefront footer and at /legal/<slug>.")}
              action={
                <button type="button" className="adm-btn primary" onClick={() => setLegalForm("new")}>
                  <Plus /> {t("Add legal page")}</button>
              }
            />
          ) : (
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>{t("Page")}</th>
                    <th>{t("URL")}</th>
                    <th>{t("Order")}</th>
                    <th>{t("Status")}</th>
                    <th>{t("Updated")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {legalPages.map((page) => (
                    <tr key={page.slug}>
                      <td>
                        <div className="adm-person">
                          <span className="adm-thumb">
                            <FileText />
                          </span>
                          <div>
                            <b>{localized(page.title, adminLang()) || page.slug}</b>
                            <small>{localized(page.summary, adminLang()) || "—"}</small>
                          </div>
                        </div>
                      </td>
                      <td dir="ltr">{t("/legal/")}{page.slug}</td>
                      <td>{page.sortOrder}</td>
                      <td>{page.isActive ? <Badge tone="green">{t("Published")}</Badge> : <Badge tone="gray">{t("Hidden")}</Badge>}</td>
                      <td>{formatDate(page.updatedAt, adminLang())}</td>
                      <td className="adm-cell-actions">
                        <button type="button" className="adm-icon-btn" aria-label={`Edit ${page.slug}`} onClick={() => setLegalForm(page)}>
                          <Pencil />
                        </button>
                        <button
                          type="button"
                          className="adm-icon-btn danger"
                          aria-label={`Delete ${page.slug}`}
                          onClick={() => setDeleteTarget({ kind: "legal", page })}
                        >
                          <Trash2 />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "guides" && (
        <div className="adm-card adm-table-card">
          {guides.length === 0 ? (
            <EmptyState
              icon={<BookOpen />}
              title={t("No buying guides")}
              message={t("Guides appear on the homepage to help shoppers choose a category.")}
              action={
                <button type="button" className="adm-btn primary" onClick={() => setGuideForm("new")}>
                  <Plus /> {t("Add buying guide")}</button>
              }
            />
          ) : (
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>{t("Guide")}</th>
                    <th>{t("Links to")}</th>
                    <th>{t("Order")}</th>
                    <th>{t("Status")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {guides.map((guide) => {
                    const category = guide.categoryId ? categoryById.get(guide.categoryId) : undefined;
                    return (
                      <tr key={guide.id}>
                        <td>
                          <b>{localized(guide.title, adminLang()) || t("Untitled")}</b>
                          <small>{localized(guide.body, adminLang())}</small>
                        </td>
                        <td>{category ? localized(category.name, adminLang()) : <span className="adm-muted">{t("No category link")}</span>}</td>
                        <td>{guide.sortOrder}</td>
                        <td>{guide.isActive ? <Badge tone="green">{t("Live")}</Badge> : <Badge tone="gray">{t("Hidden")}</Badge>}</td>
                        <td className="adm-cell-actions">
                          <button type="button" className="adm-icon-btn" aria-label={t("Edit guide")} onClick={() => setGuideForm(guide)}>
                            <Pencil />
                          </button>
                          <button
                            type="button"
                            className="adm-icon-btn danger"
                            aria-label={t("Delete guide")}
                            onClick={() => setDeleteTarget({ kind: "guide", guide })}
                          >
                            <Trash2 />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <Drawer
        open={Boolean(slideForm)}
        onClose={() => setSlideForm(null)}
        title={slideForm === "new" ? t("Add hero slide") : t("Edit hero slide")}
        subtitle={t("The carousel order follows the sort order (lowest first).")}
      >
        {slideForm && (
          <SlideForm
            slide={slideForm === "new" ? null : slideForm}
            products={productsQuery.data ?? []}
            onCancel={() => setSlideForm(null)}
            onSaved={() => {
              setSlideForm(null);
              invalidate();
              toast.push(slideForm === "new" ? t("Hero slide created.") : t("Hero slide updated."));
            }}
          />
        )}
      </Drawer>

      <Drawer
        open={Boolean(legalForm)}
        onClose={() => setLegalForm(null)}
        title={legalForm === "new" ? t("Add legal page") : t("Edit legal page")}
        subtitle={t("Published at /legal/<slug> and linked from the storefront footer.")}
        wide
      >
        {legalForm && (
          <LegalForm
            page={legalForm === "new" ? null : legalForm}
            onCancel={() => setLegalForm(null)}
            onSaved={() => {
              setLegalForm(null);
              invalidate();
              toast.push(legalForm === "new" ? t("Legal page created.") : t("Legal page updated."));
            }}
          />
        )}
      </Drawer>

      <Drawer
        open={Boolean(guideForm)}
        onClose={() => setGuideForm(null)}
        title={guideForm === "new" ? t("Add buying guide") : t("Edit buying guide")}
        subtitle={t("Shown in the homepage “Buying guides” block.")}
      >
        {guideForm && (
          <GuideForm
            guide={guideForm === "new" ? null : guideForm}
            categories={categoriesQuery.data ?? []}
            onCancel={() => setGuideForm(null)}
            onSaved={() => {
              setGuideForm(null);
              invalidate();
              toast.push(guideForm === "new" ? t("Buying guide created.") : t("Buying guide updated."));
            }}
          />
        )}
      </Drawer>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={
          deleteTarget?.kind === "slide"
            ? t("Delete hero slide?")
            : deleteTarget?.kind === "legal"
              ? t("Delete legal page?")
              : t("Delete buying guide?")
        }
        message={
          deleteTarget?.kind === "slide"
            ? t("The slide will be removed from the homepage carousel. The featured product itself is not affected.")
            : deleteTarget?.kind === "legal"
              ? t("“{slug}” will be removed from the storefront and its /legal/{slug} link will stop working.", { slug: deleteTarget.page.slug })
              : t("The guide will be removed from the homepage.")
        }
        confirmLabel={t("Delete")}
        busy={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget);
        }}
      />
    </>
  );
}

function SlideForm({
  slide,
  products,
  onCancel,
  onSaved,
}: {
  slide: HeroSlide | null;
  products: Product[];
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [productId, setProductId] = useState(slide?.productId ?? products.find((p) => p.status === "active")?.id ?? "");
  const [eyebrow, setEyebrow] = useState(slide?.eyebrow ?? "");
  const [theme, setTheme] = useState<HeroSlide["theme"]>(slide?.theme ?? "pink");
  const [imageUrl, setImageUrl] = useState(slide?.imageUrl ?? "");
  const [sortOrder, setSortOrder] = useState(String(slide?.sortOrder ?? 1));
  const [isActive, setIsActive] = useState(slide?.isActive ?? true);
  const [error, setError] = useState("");

  const mutation = useMutation({
    mutationFn: (input: HeroSlideInput) => saveHeroSlide(input, slide?.id),
    onSuccess: onSaved,
    onError: (err) => setError(errorMessage(err)),
  });

  const selected = products.find((p) => p.id === productId);

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!productId) return setError(t("Choose a product to feature."));
    if (eyebrow.trim().length > 40) return setError(t("Eyebrow must be 40 characters or fewer."));
    mutation.mutate({
      productId,
      eyebrow: eyebrow.trim(),
      theme,
      imageUrl: imageUrl.trim() || null,
      sortOrder: Number(sortOrder || 0),
      isActive,
    });
  }

  return (
    <form className="adm-form" onSubmit={submit}>
      <label>
        {t("Featured product *")}<select className="adm-select" value={productId} onChange={(e) => setProductId(e.target.value)}>
          {products.map((product) => (
            <option key={product.id} value={product.id}>
              {product.name} {product.status !== "active" ? `(${product.status})` : ""}
            </option>
          ))}
        </select>
      </label>
      {selected && (
        <div className="adm-slide-hint">
          <span className="adm-thumb">
            {selected.imageUrl ? <img src={selected.imageUrl} alt="" /> : <ImageIcon />}
          </span>
          <div>
            <b>{selected.name}</b>
            <small>{selected.specs.slice(0, 3).join(" · ")}</small>
          </div>
        </div>
      )}
      <div className="adm-form-row">
        <label>
          {t("Eyebrow label")}<input value={eyebrow} onChange={(e) => setEyebrow(e.target.value)} placeholder={t("GAMING WEEK")} maxLength={40} />
        </label>
        <label>
          {t("Theme")}<select className="adm-select" value={theme} onChange={(e) => setTheme(e.target.value as HeroSlide["theme"])}>
            {THEMES.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.label)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ImageUpload
        value={imageUrl}
        onChange={setImageUrl}
        folder="hero"
        shape="wide"
        label={t("Background banner (optional)")}
        hint={t("Leave empty to show the product cut-out on the theme colour.")}
      />
      <p className="adm-hint">
        {t("When a background image is set, the slide uses it as a full-width banner and shows the “Explore the PC” call to action. Leave it empty to use the product image on the theme colour.")}</p>
      <div className="adm-form-row">
        <label>
          {t("Sort order")}<input type="number" step="1" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
        </label>
        <div className="adm-field">
          <span>{t("Visibility")}</span>
          <label className="adm-check-row">
            <input type="checkbox" checked={isActive} onChange={() => setIsActive((v) => !v)} /> {t("Active on homepage")}</label>
        </div>
      </div>
      {error && (
        <p className="adm-form-error" role="alert">
          {error}
        </p>
      )}
      <div className="adm-form-actions">
        <button type="button" className="adm-btn ghost" onClick={onCancel} disabled={mutation.isPending}>
          {t("Cancel")}</button>
        <button type="submit" className="adm-btn primary" disabled={mutation.isPending}>
          {mutation.isPending ? t("Saving…") : slide ? t("Save changes") : t("Create slide")}
        </button>
      </div>
    </form>
  );
}

function LegalForm({ page, onCancel, onSaved }: { page: LegalPage | null; onCancel: () => void; onSaved: () => void }) {
  const [slug, setSlug] = useState(page?.slug ?? "");
  const [title, setTitle] = useState<Localized>(page?.title ?? { ...EMPTY_LOCALIZED });
  const [summary, setSummary] = useState<Localized>(page?.summary ?? { ...EMPTY_LOCALIZED });
  const [body, setBody] = useState<Localized>(page?.body ?? { ...EMPTY_LOCALIZED });
  const [sortOrder, setSortOrder] = useState(String(page?.sortOrder ?? 0));
  const [isActive, setIsActive] = useState(page?.isActive ?? true);
  const [error, setError] = useState("");

  const mutation = useMutation({
    mutationFn: (input: LegalPageInput) => saveLegalPage(input, !page),
    onSuccess: onSaved,
    onError: (err) => setError(errorMessage(err)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.trim())) return setError(t("Slug must use lowercase letters, numbers and hyphens."));
    if (title.en.trim().length < 2) return setError(t("English title is required."));
    if (body.en.trim().length < 20) return setError(t("English body text is required (at least 20 characters)."));
    mutation.mutate({
      slug: slug.trim(),
      title: completeLocalized(title, slug.trim()),
      summary: completeLocalized(summary, ""),
      body: completeLocalized(body, ""),
      sortOrder: Number(sortOrder || 0),
      isActive,
    });
  }

  return (
    <form className="adm-form" onSubmit={submit}>
      <div className="adm-form-row">
        <label>
          {t("Slug (URL) *")}<input
            value={slug}
            onChange={(e) => setSlug(slugify(e.target.value))}
            required
            dir="ltr"
            disabled={Boolean(page)}
            placeholder="privacy"
          />
          <small className="adm-hint">
            {page ? t("Published at /legal/{slug}", { slug: page.slug }) : t("Lowercase letters, numbers and hyphens. Cannot be changed later.")}
          </small>
        </label>
        <label>
          {t("Sort order")}<input type="number" step="1" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
        </label>
      </div>
      <LocaleFields label={t("Title")} value={title} onChange={setTitle} required />
      <LocaleFields label={t("Summary (one line under the title)")} value={summary} onChange={setSummary} />
      <LocaleFields
        label={t("Body")}
        value={body}
        onChange={setBody}
        multiline
        rows={12}
        required
        hint={t("Formatting: leave a blank line between blocks, start a heading with “## ”, a bullet with “- ”, and wrap bold text in **double asterisks**. French and Arabic fall back to English when empty.")}
      />
      <label className="adm-check-row">
        <input type="checkbox" checked={isActive} onChange={() => setIsActive((v) => !v)} /> {t("Published on the storefront")}</label>
      {error && (
        <p className="adm-form-error" role="alert">
          {error}
        </p>
      )}
      <div className="adm-form-actions">
        <button type="button" className="adm-btn ghost" onClick={onCancel} disabled={mutation.isPending}>
          {t("Cancel")}</button>
        <button type="submit" className="adm-btn primary" disabled={mutation.isPending}>
          {mutation.isPending ? t("Saving…") : page ? t("Save changes") : t("Create page")}
        </button>
      </div>
    </form>
  );
}

function GuideForm({
  guide,
  categories,
  onCancel,
  onSaved,
}: {
  guide: BuyingGuide | null;
  categories: Category[];
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState<Localized>(guide?.title ?? { ...EMPTY_LOCALIZED });
  const [body, setBody] = useState<Localized>(guide?.body ?? { ...EMPTY_LOCALIZED });
  const [categoryId, setCategoryId] = useState(guide?.categoryId ?? "");
  const [sortOrder, setSortOrder] = useState(String(guide?.sortOrder ?? 0));
  const [slug, setSlug] = useState(guide?.slug ?? "");
  const [isActive, setIsActive] = useState(guide?.isActive ?? true);
  const [error, setError] = useState("");

  const mutation = useMutation({
    mutationFn: (input: BuyingGuideInput) => saveBuyingGuide(input, guide?.id),
    onSuccess: onSaved,
    onError: (err) => setError(errorMessage(err)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (title.en.trim().length < 2) return setError(t("English title is required."));
    if (body.en.trim().length < 10) return setError(t("English guide text is required."));
    mutation.mutate({
      slug: slug.trim() || undefined,
      title: completeLocalized(title, ""),
      body: completeLocalized(body, ""),
      categoryId: categoryId || null,
      sortOrder: Number(sortOrder || 0),
      isActive,
    });
  }

  return (
    <form className="adm-form" onSubmit={submit}>
      <LocaleFields label={t("Guide title")} value={title} onChange={setTitle} required />
      <LocaleFields label={t("Guide text")} value={body} onChange={setBody} multiline rows={4} required />
      <label>
        {t("URL slug (leave blank to auto-generate)")}
        <input className="adm-input" dir="ltr" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"))} placeholder="auto-from-english-title" />
        <small className="adm-muted">/guides/{slug || "auto"} {guide?.slug ? ` · ${t("Public URL")}: /guides/${guide.slug}` : ""}</small>
      </label>
      <div className="adm-form-row">
        <label>
          {t("“Explore” button links to")}<select className="adm-select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">{t("No link")}</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {localized(category.name, "en")}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Sort order")}<input type="number" step="1" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
        </label>
      </div>
      <label className="adm-check-row">
        <input type="checkbox" checked={isActive} onChange={() => setIsActive((v) => !v)} /> {t("Show on the homepage")}</label>
      {error && (
        <p className="adm-form-error" role="alert">
          {error}
        </p>
      )}
      <div className="adm-form-actions">
        <button type="button" className="adm-btn ghost" onClick={onCancel} disabled={mutation.isPending}>
          {t("Cancel")}</button>
        <button type="submit" className="adm-btn primary" disabled={mutation.isPending}>
          {mutation.isPending ? t("Saving…") : guide ? t("Save changes") : t("Create guide")}
        </button>
      </div>
    </form>
  );
}
