import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  ImageOff,
  Package,
  Pencil,
  Plus,
  Search,
  Shapes,
  Tags,
  Trash2,
  X,
} from "lucide-react";
import {
  fetchSuppliers,
  deleteBrand,
  deleteCategory,
  deleteProduct,
  fetchAllBrands,
  fetchAllCategories,
  fetchAllProducts,
  saveBrand,
  saveCategory,
  saveProduct,
  listProductVariants,
  listPriceTiers,
  listBundleItems,
  saveProductVariants,
  savePriceTiers,
  saveBundleItems,
  type VariantDraftInput,
  type BrandInput,
  type CategoryInput,
  type ProductInput,
} from "../../../lib/adminApi";
import { formatMoney, formatNumber, localized, slugify } from "../../../lib/format";
import { errorMessage } from "../../../lib/supabase";
import type { Brand, Category, Localized, PriceTier, Product, ProductStatus, UseCase } from "../../../lib/types";
import ProductPricingAndBundles from "../components/ProductPricingAndBundles";
import PrebuiltUpgradesEditor from "../components/PrebuiltUpgradesEditor";
import { BulkProductBar, ProductImportModal } from "../components/BulkProductTools";
import { useToast } from "../../../components/Toast";
import CategoryIcon, { CATEGORY_ICON_KEYS } from "../../../components/CategoryIcon";
import { Badge, ConfirmDialog, Drawer, EmptyState, ErrorBlock, LoadingBlock, PageHeader, Pagination } from "../ui";
import { stockTone } from "../status";
import { ImageUpload, GalleryUpload } from "../ImageUpload";
import { completeLocalized, EMPTY_LOCALIZED, LocaleFields } from "../LocaleFields";
import { adminLang, t } from "../i18n";

type Tab = "products" | "categories" | "brands";
type StockFilter = "all" | "in" | "low" | "out";
type ProductSort = "default" | "name" | "price-asc" | "price-desc" | "stock-asc" | "newest";

const PAGE_SIZE = 12;
const STATUSES: ProductStatus[] = ["active", "draft", "archived"];
// Labels are English keys translated when rendered.
const USE_CASES: { key: UseCase; label: string }[] = [
  { key: "gaming", label: "Gaming" },
  { key: "creative", label: "Creative work" },
  { key: "work", label: "Work & study" },
];

export default function Catalog() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("products");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [brandFilter, setBrandFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<ProductStatus | "all">("all");
  const [stockFilter, setStockFilter] = useState<StockFilter>("all");
  const [sort, setSort] = useState<ProductSort>("default");
  const [page, setPage] = useState(1);

  const [productForm, setProductForm] = useState<Product | "new" | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  useEffect(() => {
    const handler = () => {
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
      void queryClient.invalidateQueries({ queryKey: ["storefront"] });
    };
    window.addEventListener("np-catalog-bulk-done", handler);
    return () => window.removeEventListener("np-catalog-bulk-done", handler);
  }, [queryClient]);
  const [categoryForm, setCategoryForm] = useState<Category | "new" | null>(null);
  const [brandForm, setBrandForm] = useState<Brand | "new" | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ type: Tab; id: string; name: string; note?: string } | null>(null);

  const productsQuery = useQuery({ queryKey: ["admin", "products"], queryFn: fetchAllProducts });
  const categoriesQuery = useQuery({ queryKey: ["admin", "categories"], queryFn: fetchAllCategories });
  const brandsQuery = useQuery({ queryKey: ["admin", "brands"], queryFn: fetchAllBrands });

  const categoryById = useMemo(
    () => new Map((categoriesQuery.data ?? []).map((c) => [c.id, c])),
    [categoriesQuery.data],
  );
  const brandById = useMemo(() => new Map((brandsQuery.data ?? []).map((b) => [b.id, b])), [brandsQuery.data]);

  const resetPage = () => setPage(1);

  const filteredProducts = useMemo(() => {
    const term = search.trim().toLowerCase();
    const list = (productsQuery.data ?? []).filter((product) => {
      if (categoryFilter !== "all" && product.categoryId !== categoryFilter) return false;
      if (brandFilter !== "all" && product.brandId !== brandFilter) return false;
      if (statusFilter !== "all" && product.status !== statusFilter) return false;
      if (stockFilter === "in" && product.stock <= 0) return false;
      if (stockFilter === "out" && product.stock > 0) return false;
      if (stockFilter === "low" && !(product.stock > 0 && product.stock <= product.lowStockThreshold)) return false;
      if (!term) return true;
      const category = categoryById.get(product.categoryId);
      return [
        product.name,
        product.sku,
        brandById.get(product.brandId)?.name ?? "",
        category ? Object.values(category.name).join(" ") : "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
    switch (sort) {
      case "name":
        return [...list].sort((a, b) => a.name.localeCompare(b.name));
      case "price-asc":
        return [...list].sort((a, b) => a.price - b.price);
      case "price-desc":
        return [...list].sort((a, b) => b.price - a.price);
      case "stock-asc":
        return [...list].sort((a, b) => a.stock - b.stock);
      case "newest":
        return [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      default:
        return list;
    }
  }, [productsQuery.data, categoryFilter, brandFilter, statusFilter, stockFilter, sort, search, brandById, categoryById]);

  const pageCount = Math.max(1, Math.ceil(filteredProducts.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visibleProducts = filteredProducts.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const hasProductFilters =
    search.trim() !== "" ||
    categoryFilter !== "all" ||
    brandFilter !== "all" ||
    statusFilter !== "all" ||
    stockFilter !== "all" ||
    sort !== "default";

  const productCountByCategory = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of productsQuery.data ?? []) counts.set(p.categoryId, (counts.get(p.categoryId) ?? 0) + 1);
    return counts;
  }, [productsQuery.data]);
  const productCountByBrand = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of productsQuery.data ?? []) counts.set(p.brandId, (counts.get(p.brandId) ?? 0) + 1);
    return counts;
  }, [productsQuery.data]);

  const deleteMutation = useMutation({
    mutationFn: async (target: { type: Tab; id: string }) => {
      if (target.type === "products") await deleteProduct(target.id);
      else if (target.type === "categories") await deleteCategory(target.id);
      else await deleteBrand(target.id);
    },
    onSuccess: () => {
      toast.push(`${deleteTarget?.type === "products" ? t("Product") : deleteTarget?.type === "categories" ? t("Category") : t("Brand")} deleted.`);
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
      void queryClient.invalidateQueries({ queryKey: ["storefront"] });
    },
    onError: (err) => {
      setDeleteTarget(null);
      toast.push(errorMessage(err), "error");
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: (product: Product) => {
      const suffix = Date.now().toString(36).slice(-4);
      const input: ProductInput = {
        sku: `${product.sku.slice(0, 24)}-C${suffix.toUpperCase()}`,
        slug: `${product.slug.slice(0, 52)}-copy-${suffix}`,
        name: `${product.name} (copy)`,
        brandId: product.brandId,
        categoryId: product.categoryId,
        shortDescription: product.shortDescription,
        description: product.description,
        specs: product.specs,
        price: product.price,
        compareAtPrice: product.compareAtPrice,
        costPrice: product.costPrice,
        stock: 0,
        lowStockThreshold: product.lowStockThreshold,
        imageUrl: product.imageUrl,
        gallery: product.gallery,
        useCases: product.useCases,
        status: "draft",
        isFeatured: false,
        isNew: false,
        warrantyMonths: product.warrantyMonths,
        sortOrder: product.sortOrder,
      };
      return saveProduct(input);
    },
    onSuccess: (saved) => {
      toast.push(t("Duplicated as draft “{name}”. Add stock from Inventory before publishing.", { name: saved.name }));
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (err) => toast.push(errorMessage(err), "error"),
  });

  const header = (
    <PageHeader
      title={t("Catalog")}
      subtitle={t("Products, categories and brands powering the storefront. Upload any photo and it is converted to WebP automatically.")}
      actions={
        <button
          type="button"
          className="adm-btn primary"
          onClick={() => {
            if (tab === "products") setProductForm("new");
            else if (tab === "categories") setCategoryForm("new");
            else setBrandForm("new");
          }}
        >
          <Plus /> {tab === "products" ? t("Add product") : tab === "categories" ? t("Add category") : t("Add brand")}
        </button>
      }
    />
  );

  if (productsQuery.isLoading || categoriesQuery.isLoading || brandsQuery.isLoading) {
    return (
      <>
        {header}
        <LoadingBlock label={t("Loading catalog…")} variant="table" />
      </>
    );
  }
  if (productsQuery.isError || categoriesQuery.isError || brandsQuery.isError) {
    return (
      <>
        {header}
        <ErrorBlock
          message={errorMessage(productsQuery.error ?? categoriesQuery.error ?? brandsQuery.error)}
          onRetry={() => {
            void productsQuery.refetch();
            void categoriesQuery.refetch();
            void brandsQuery.refetch();
          }}
        />
      </>
    );
  }

  const products = productsQuery.data ?? [];
  const categories = categoriesQuery.data ?? [];
  const brands = brandsQuery.data ?? [];

  return (
    <>
      {header}
      <section className="adm-mini-stats">
        <div>
          <small>{t("Active products")}</small>
          <b>{formatNumber(products.filter((p) => p.status === "active").length, adminLang())}</b>
        </div>
        <div>
          <small>{t("Drafts")}</small>
          <b>{formatNumber(products.filter((p) => p.status === "draft").length, adminLang())}</b>
        </div>
        <div>
          <small>{t("Out of stock")}</small>
          <b>{formatNumber(products.filter((p) => p.stock <= 0).length, adminLang())}</b>
        </div>
        <div>
          <small>{t("Categories / Brands")}</small>
          <b>
            {formatNumber(categories.length, adminLang())} / {formatNumber(brands.length, adminLang())}
          </b>
        </div>
      </section>

      <div className="adm-card adm-toolbar-card">
        <div className="adm-tabs">
          {(
            [
              ["products", t("Products"), Package],
              ["categories", t("Categories"), Shapes],
              ["brands", t("Brands"), Tags],
            ] as const
          ).map(([key, label, Icon]) => (
            <button key={key} type="button" className={tab === key ? "active" : ""} onClick={() => setTab(key)}>
              <Icon /> {label}
            </button>
          ))}
        </div>

        {tab === "products" && (
          <>
            <div className="adm-toolbar">
              <div className="adm-search">
                <Search />
                <input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    resetPage();
                  }}
                  placeholder={t("Search product, SKU, brand…")}
                  aria-label={t("Search products")}
                />
                {search && (
                  <button
                    type="button"
                    aria-label={t("Clear search")}
                    onClick={() => {
                      setSearch("");
                      resetPage();
                    }}
                  >
                    <X />
                  </button>
                )}
              </div>
              <select
                className="adm-select"
                value={categoryFilter}
                aria-label={t("Filter by category")}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  resetPage();
                }}
              >
                <option value="all">{t("All categories")}</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {localized(category.name, adminLang())}
                  </option>
                ))}
              </select>
              <select
                className="adm-select"
                value={brandFilter}
                aria-label={t("Filter by brand")}
                onChange={(e) => {
                  setBrandFilter(e.target.value);
                  resetPage();
                }}
              >
                <option value="all">{t("All brands")}</option>
                {brands.map((brand) => (
                  <option key={brand.id} value={brand.id}>
                    {brand.name}
                  </option>
                ))}
              </select>
              <select
                className="adm-select"
                value={statusFilter}
                aria-label={t("Filter by status")}
                onChange={(e) => {
                  setStatusFilter(e.target.value as ProductStatus | "all");
                  resetPage();
                }}
              >
                <option value="all">{t("All statuses")}</option>
                {STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {status[0].toUpperCase() + status.slice(1)}
                  </option>
                ))}
              </select>
              <select
                className="adm-select"
                value={stockFilter}
                aria-label={t("Filter by stock")}
                onChange={(e) => {
                  setStockFilter(e.target.value as StockFilter);
                  resetPage();
                }}
              >
                <option value="all">{t("Any stock")}</option>
                <option value="in">{t("In stock")}</option>
                <option value="low">{t("Low stock")}</option>
                <option value="out">{t("Out of stock")}</option>
              </select>
              <select
                className="adm-select"
                value={sort}
                aria-label={t("Sort products")}
                onChange={(e) => {
                  setSort(e.target.value as ProductSort);
                  resetPage();
                }}
              >
                <option value="default">{t("Default order")}</option>
                <option value="name">{t("Name A–Z")}</option>
                <option value="price-asc">{t("Price: low to high")}</option>
                <option value="price-desc">{t("Price: high to low")}</option>
                <option value="stock-asc">{t("Stock: lowest first")}</option>
                <option value="newest">{t("Newest first")}</option>
              </select>
              {hasProductFilters && (
                <button
                  type="button"
                  className="adm-btn ghost sm"
                  onClick={() => {
                    setSearch("");
                    setCategoryFilter("all");
                    setBrandFilter("all");
                    setStatusFilter("all");
                    setStockFilter("all");
                    setSort("default");
                    resetPage();
                  }}
                >
                  {t("Clear filters")}</button>
              )}
            </div>
          </>
        )}
      </div>

      {tab === "products" && (
        <>
        <BulkProductBar
          selectedIds={selectedIds}
          setSelectedIds={setSelectedIds}
          filteredProducts={filteredProducts}
          allProducts={productsQuery.data ?? []}
          categories={categories}
          brands={brands}
          onOpenImport={() => setImportOpen(true)}
        />
        <div className="adm-card adm-table-card">
          {visibleProducts.length === 0 ? (
            <EmptyState
              icon={<Package />}
              title={t("No products found")}
              message={t("Try another filter or add a new product.")}
              action={
                <button type="button" className="adm-btn primary" onClick={() => setProductForm("new")}>
                  <Plus /> {t("Add product")}</button>
              }
            />
          ) : (
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th style={{ width: 36 }}>
                      <input
                        type="checkbox"
                        aria-label={t("Select page products")}
                        checked={visibleProducts.length > 0 && visibleProducts.every((p) => selectedIds.includes(p.id))}
                        onChange={(e) => {
                          const pageIds = visibleProducts.map((p) => p.id);
                          setSelectedIds(e.target.checked ? Array.from(new Set([...selectedIds, ...pageIds])) : selectedIds.filter((id) => !pageIds.includes(id)));
                        }}
                      />
                    </th>
                    <th>{t("Product")}</th>
                    <th>{t("SKU")}</th>
                    <th>{t("Category")}</th>
                    <th>{t("Price")}</th>
                    <th>{t("Stock")}</th>
                    <th>{t("Status")}</th>
                    <th>{t("Flags")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {visibleProducts.map((product) => {
                    const stock = stockTone(product.stock, product.lowStockThreshold);
                    const category = categoryById.get(product.categoryId);
                    return (
                      <tr key={product.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${product.name}`}
                            checked={selectedIds.includes(product.id)}
                            onChange={(e) => setSelectedIds(e.target.checked ? [...selectedIds, product.id] : selectedIds.filter((id) => id !== product.id))}
                          />
                        </td>
                        <td>
                          <div className="adm-person">
                            <span className="adm-thumb">
                              {product.imageUrl ? <img src={product.imageUrl} alt="" /> : <ImageOff />}
                            </span>
                            <div>
                              <b>{product.name}</b>
                              <small>
                                {brandById.get(product.brandId)?.name ?? "—"}
                                {product.gallery.length > 0 ? ` · ${t("{n} gallery", { n: product.gallery.length })}` : ""}
                                {product.isBundle ? ` · ${t("Bundle")}` : ""}
                              </small>
                            </div>
                          </div>
                        </td>
                        <td dir="ltr">{product.sku}</td>
                        <td>{category ? localized(category.name, adminLang()) : "—"}</td>
                        <td>
                          <b>{formatMoney(product.price, adminLang())}</b>
                          {product.compareAtPrice && product.compareAtPrice > product.price && (
                            <small className="adm-strike">{formatMoney(product.compareAtPrice, adminLang())}</small>
                          )}
                        </td>
                        <td>
                          <Badge tone={stock.tone}>
                            {product.stock} · {stock.label}
                          </Badge>
                        </td>
                        <td>
                          <Badge tone={product.status === "active" ? "green" : product.status === "draft" ? "amber" : "gray"}>
                            {product.status === "active" ? t("Active") : product.status === "draft" ? t("Draft") : t("Archived")}
                          </Badge>
                        </td>
                        <td>
                          <div className="adm-flag-list">
                            {product.isFeatured && <span>{t("Featured")}</span>}
                            {product.isNew && <span>{t("New")}</span>}
                            {product.compareAtPrice && product.compareAtPrice > product.price && <span className="pink">{t("Deal")}</span>}
                          </div>
                        </td>
                        <td className="adm-cell-actions">
                          <button
                            type="button"
                            className="adm-icon-btn"
                            aria-label={`Duplicate ${product.name}`}
                            title={t("Duplicate as draft")}
                            disabled={duplicateMutation.isPending}
                            onClick={() => duplicateMutation.mutate(product)}
                          >
                            <Copy />
                          </button>
                          <button type="button" className="adm-icon-btn" aria-label={`Edit ${product.name}`} onClick={() => setProductForm(product)}>
                            <Pencil />
                          </button>
                          <button
                            type="button"
                            className="adm-icon-btn danger"
                            aria-label={`Delete ${product.name}`}
                            onClick={() =>
                              setDeleteTarget({
                                type: "products",
                                id: product.id,
                                name: product.name,
                                note: t("Reviews, hero slides and stock history for this product will also be removed."),
                              })
                            }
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
          <Pagination page={currentPage} pageCount={pageCount} total={filteredProducts.length} onChange={setPage} />
        </div>
        </>
      )}

      {tab === "categories" && (
        <div className="adm-card adm-table-card">
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("Category")}</th>
                  <th>{t("Slug")}</th>
                  <th>{t("Products")}</th>
                  <th>{t("Sort")}</th>
                  <th>{t("Featured")}</th>
                  <th>{t("Active")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {categories.map((category) => (
                  <tr key={category.id}>
                    <td>
                      <div className="adm-person">
                        <span className="adm-thumb">
                          {category.imageUrl ? <img src={category.imageUrl} alt="" /> : <CategoryIcon name={category.icon} />}
                        </span>
                        <div>
                          <b>{category.name.en || category.name.fr}</b>
                          <small>
                            {category.name.fr} · {category.name.ar}
                          </small>
                        </div>
                      </div>
                    </td>
                    <td dir="ltr">{category.slug}</td>
                    <td>{productCountByCategory.get(category.id) ?? 0}</td>
                    <td>{category.sortOrder}</td>
                    <td>{category.isFeatured ? <Badge tone="pink">{t("Featured")}</Badge> : <span className="adm-muted">—</span>}</td>
                    <td>{category.isActive ? <Badge tone="green">{t("Active")}</Badge> : <Badge tone="gray">{t("Hidden")}</Badge>}</td>
                    <td className="adm-cell-actions">
                      <button
                        type="button"
                        className="adm-icon-btn"
                        aria-label={`Edit ${category.name.en || category.name.fr}`}
                        onClick={() => setCategoryForm(category)}
                      >
                        <Pencil />
                      </button>
                      <button
                        type="button"
                        className="adm-icon-btn danger"
                        aria-label={`Delete ${category.name.en || category.name.fr}`}
                        onClick={() =>
                          setDeleteTarget({
                            type: "categories",
                            id: category.id,
                            name: category.name.en || category.name.fr,
                            note: t("Products must be moved to another category before it can be deleted."),
                          })
                        }
                      >
                        <Trash2 />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "brands" && (
        <div className="adm-card adm-table-card">
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t("Brand")}</th>
                  <th>{t("Slug")}</th>
                  <th>{t("Products")}</th>
                  <th>{t("Sort")}</th>
                  <th>{t("Active")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {brands.map((brand) => (
                  <tr key={brand.id}>
                    <td>
                      <div className="adm-person">
                        <span className="adm-thumb">
                          {brand.logoUrl ? <img src={brand.logoUrl} alt="" /> : <Tags />}
                        </span>
                        <div>
                          <b>{brand.name}</b>
                        </div>
                      </div>
                    </td>
                    <td dir="ltr">{brand.slug}</td>
                    <td>{productCountByBrand.get(brand.id) ?? 0}</td>
                    <td>{brand.sortOrder}</td>
                    <td>{brand.isActive ? <Badge tone="green">{t("Active")}</Badge> : <Badge tone="gray">{t("Hidden")}</Badge>}</td>
                    <td className="adm-cell-actions">
                      <button type="button" className="adm-icon-btn" aria-label={`Edit ${brand.name}`} onClick={() => setBrandForm(brand)}>
                        <Pencil />
                      </button>
                      <button
                        type="button"
                        className="adm-icon-btn danger"
                        aria-label={`Delete ${brand.name}`}
                        onClick={() =>
                          setDeleteTarget({
                            type: "brands",
                            id: brand.id,
                            name: brand.name,
                            note: t("Products must be moved to another brand before it can be deleted."),
                          })
                        }
                      >
                        <Trash2 />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Drawer
        open={Boolean(productForm)}
        onClose={() => setProductForm(null)}
        title={productForm === "new" ? t("Add product") : t("Edit product")}
        subtitle={productForm === "new" ? t("Create a product and publish it to the storefront.") : productForm ? `SKU ${productForm.sku}` : undefined}
        wide
      >
        {productForm && (
          <ProductForm
            product={productForm === "new" ? null : productForm}
            categories={categories}
            brands={brands}
            allProducts={productsQuery.data ?? []}
            onCancel={() => setProductForm(null)}
            onSaved={(saved) => {
              setProductForm(null);
              void queryClient.invalidateQueries({ queryKey: ["admin"] });
              void queryClient.invalidateQueries({ queryKey: ["storefront"] });
              toast.push(productForm === "new" ? t("Product created.") : t("Product updated."));
              if (productForm === "new" && saved) setTab("products");
            }}
          />
        )}
      </Drawer>

      <ProductImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        brands={brands}
        categories={categories}
        onDone={() => {
          void queryClient.invalidateQueries({ queryKey: ["admin"] });
          void queryClient.invalidateQueries({ queryKey: ["storefront"] });
        }}
      />

      <Drawer
        open={Boolean(categoryForm)}
        onClose={() => setCategoryForm(null)}
        title={categoryForm === "new" ? t("Add category") : t("Edit category")}
        subtitle={t("Category names are stored in English, French and Arabic.")}
      >
        {categoryForm && (
          <CategoryForm
            category={categoryForm === "new" ? null : categoryForm}
            onCancel={() => setCategoryForm(null)}
            onSaved={() => {
              setCategoryForm(null);
              void queryClient.invalidateQueries({ queryKey: ["admin"] });
              void queryClient.invalidateQueries({ queryKey: ["storefront"] });
              toast.push(categoryForm === "new" ? t("Category created.") : t("Category updated."));
            }}
          />
        )}
      </Drawer>

      <Drawer
        open={Boolean(brandForm)}
        onClose={() => setBrandForm(null)}
        title={brandForm === "new" ? t("Add brand") : t("Edit brand")}
      >
        {brandForm && (
          <BrandForm
            brand={brandForm === "new" ? null : brandForm}
            onCancel={() => setBrandForm(null)}
            onSaved={() => {
              setBrandForm(null);
              void queryClient.invalidateQueries({ queryKey: ["admin"] });
              void queryClient.invalidateQueries({ queryKey: ["storefront"] });
              toast.push(brandForm === "new" ? t("Brand created.") : t("Brand updated."));
            }}
          />
        )}
      </Drawer>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={
          deleteTarget?.type === "products"
            ? t("Delete product?")
            : deleteTarget?.type === "categories"
              ? t("Delete category?")
              : t("Delete brand?")
        }
        message={t("“{name}” will be permanently removed. {note}", {
          name: deleteTarget?.name ?? "",
          note: deleteTarget?.note ?? "",
        }).trim()}
        confirmLabel={t("Delete permanently")}
        busy={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate({ type: deleteTarget.type, id: deleteTarget.id });
        }}
      />
    </>
  );
}

function ProductForm({
  product,
  categories,
  brands,
  allProducts,
  onCancel,
  onSaved,
}: {
  product: Product | null;
  categories: Category[];
  brands: Brand[];
  allProducts: Product[];
  onCancel: () => void;
  onSaved: (saved: Product | null) => void;
}) {
  const [name, setName] = useState(product?.name ?? "");
  const [slug, setSlug] = useState(product?.slug ?? "");
  const [sku, setSku] = useState(product?.sku ?? "");
  const [gtin, setGtin] = useState(product?.gtin ?? "");
  const [mpn, setMpn] = useState(product?.mpn ?? "");
  const [barcode, setBarcode] = useState(product?.barcode ?? "");
  const [conditionGrade, setConditionGrade] = useState<Product["conditionGrade"]>(product?.conditionGrade || "new");
  const [variants, setVariants] = useState<VariantDraftInput[]>([]);
  const [tiers, setTiers] = useState<PriceTier[]>([]);
  const [isBundle, setIsBundle] = useState(product?.isBundle ?? false);
  const [bundleItems, setBundleItems] = useState<{ product_id: string; quantity: number }[]>([]);
  const initialVariantRef = useState<{ had: boolean }>({ had: false })[0];
  const [brandId, setBrandId] = useState(product?.brandId ?? brands[0]?.id ?? "");
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? categories[0]?.id ?? "");
  const [status, setStatus] = useState<ProductStatus>(product?.status ?? "active");
  const [price, setPrice] = useState(String(product?.price ?? ""));
  const [compareAtPrice, setCompareAtPrice] = useState(product?.compareAtPrice ? String(product.compareAtPrice) : "");
  const [costPrice, setCostPrice] = useState(String(product?.costPrice ?? "0"));
  const [stock, setStock] = useState(String(product?.stock ?? "0"));
  const [lowStockThreshold, setLowStockThreshold] = useState(String(product?.lowStockThreshold ?? "5"));
  const [imageUrl, setImageUrl] = useState(product?.imageUrl ?? "");
  const [gallery, setGallery] = useState<string[]>(product?.gallery ?? []);
  const [useCases, setUseCases] = useState<UseCase[]>(product?.useCases ?? []);
  const [isFeatured, setIsFeatured] = useState(product?.isFeatured ?? false);
  const [isNew, setIsNew] = useState(product?.isNew ?? false);
  const [warrantyMonths, setWarrantyMonths] = useState(String(product?.warrantyMonths ?? "12"));
  const [sortOrder, setSortOrder] = useState(String(product?.sortOrder ?? "0"));
  const [supplierId, setSupplierId] = useState(product?.supplierId ?? "");
  const [preorderEnabled, setPreorderEnabled] = useState(product?.preorderEnabled ?? false);
  const [preorderEtaDays, setPreorderEtaDays] = useState(String(product?.preorderEtaDays ?? "10"));
  const [preorderDeposit, setPreorderDeposit] = useState(String(product?.preorderDeposit ?? "0"));
  const suppliersQuery = useQuery({ queryKey: ["admin", "suppliers"], queryFn: fetchSuppliers });
  const [specsText, setSpecsText] = useState((product?.specs ?? []).join("\n"));
  const [attrSocket, setAttrSocket] = useState(String(product?.attributes?.socket ?? ""));
  const [attrRamType, setAttrRamType] = useState(String(product?.attributes?.ramType ?? ""));
  const [attrPowerW, setAttrPowerW] = useState(product?.attributes?.powerW ? String(product.attributes.powerW) : "");
  const [attrTdpW, setAttrTdpW] = useState(product?.attributes?.tdpW ? String(product.attributes.tdpW) : "");
  const [attrVramGb, setAttrVramGb] = useState(product?.attributes?.vramGb ? String(product.attributes.vramGb) : "");
  const [attrRamGb, setAttrRamGb] = useState(product?.attributes?.ramCapacityGb ? String(product.attributes.ramCapacityGb) : "");
  const [fcCost, setFcCost] = useState("");
  const [fcCurrency, setFcCurrency] = useState("USD");
  const [fcRate, setFcRate] = useState("");
  const [fcExtra, setFcExtra] = useState("10");
  const [fcMargin, setFcMargin] = useState("20");
  const [shortDescription, setShortDescription] = useState<Localized>(product?.shortDescription ?? { ...EMPTY_LOCALIZED });
  const [description, setDescription] = useState<Localized>(product?.description ?? { ...EMPTY_LOCALIZED });
  const [error, setError] = useState("");

  useEffect(() => {
    if (!product?.id) return;
    let cancelled = false;
    Promise.all([
      listProductVariants(product.id).catch(() => []),
      listPriceTiers(product.id).catch(() => []),
      listBundleItems(product.id).catch(() => []),
    ]).then(([vs, ts, bs]) => {
      if (cancelled) return;
      const mapped: VariantDraftInput[] = vs.map((v) => ({
        id: v.id, label: v.label, options: v.options, sku: v.sku, barcode: v.barcode, gtin: v.gtin,
        price: v.price, compareAtPrice: v.compareAtPrice, costPrice: v.costPrice ?? 0, stock: v.stock,
        imageUrl: v.imageUrl, sortOrder: v.sortOrder, isActive: v.isActive,
      }));
      if (mapped.length) initialVariantRef.had = true;
      setVariants(mapped);
      setTiers(ts);
      setBundleItems(bs);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product?.id]);

  const mutation = useMutation({
    mutationFn: async (input: ProductInput) => {
      const saved = await saveProduct(input, product?.id);
      // Save child configurations atomically per collection (variants -> tiers -> bundle).
      const isMissingRpc = (e: unknown) => /PGRST202|does not exist|schema cache|Could not find the function/i.test(errorMessage(e));
      if (variants.length > 0 || initialVariantRef.had) {
        await saveProductVariants(saved.id, variants);
      }
      if (tiers.length > 0) {
        await savePriceTiers(saved.id, tiers);
      }
      if (isBundle || bundleItems.length > 0) {
        try {
          await saveBundleItems(saved.id, bundleItems, isBundle);
        } catch (e) {
          if (!isMissingRpc(e)) throw e;
        }
      }
      return saved;
    },
    onSuccess: (saved) => onSaved(saved),
    onError: (err) => setError(errorMessage(err)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const numPrice = Number(price);
    const numCompare = compareAtPrice.trim() === "" ? null : Number(compareAtPrice);
    const numCost = Number(costPrice || 0);
    const numStock = Number(stock || 0);
    const numThreshold = Number(lowStockThreshold || 0);
    const numWarranty = Number(warrantyMonths || 0);
    const numSort = Number(sortOrder || 0);
    if (name.trim().length < 2) return setError(t("Product name is required."));
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.trim())) return setError(t("Slug must use lowercase letters, numbers and hyphens."));
    if (!sku.trim()) return setError(t("SKU is required."));
    if (gtin.trim() && !/^([0-9]{8}|[0-9]{12,14})$/.test(gtin.trim())) return setError(t("GTIN must be 8 or 12–14 digits."));
    for (const v of variants) {
      if (!v.label.trim() || !v.sku.trim()) return setError(t("Every variant needs a label and a SKU."));
      if (Number(v.price) < 0 || Number(v.stock) < 0) return setError(t("Variant prices and stock must be non-negative."));
    }
    for (const tr of tiers) {
      if (tr.minQty < 2 || (numPrice > 0 && tr.unitPrice >= numPrice)) return setError(t("Each tier needs min qty >= 2 and a unit price below the base price."));
    }
    if (isBundle && variants.length > 0) return setError(t("A bundle cannot also have variants. Clear one of them first."));
    if (isBundle && bundleItems.length === 0) return setError(t("Add at least one component to this bundle."));
    if (!brandId || !categoryId) return setError(t("Choose a brand and a category."));
    if (!Number.isFinite(numPrice) || numPrice <= 0) return setError(t("Price must be greater than zero."));
    if (product && product.price > 0 && numPrice < product.price * 0.5) {
      if (!window.confirm(t("New price is over 50% below the current price ({current} DA). Save anyway?", { current: product.price }))) return;
    }
    if (numCompare !== null && (!Number.isFinite(numCompare) || numCompare <= numPrice)) {
      return setError(t("Compare-at price must be higher than the selling price."));
    }
    if (!Number.isFinite(numCost) || numCost < 0) return setError(t("Cost price must be zero or more."));
    if (!product && (!Number.isInteger(numStock) || numStock < 0)) return setError(t("Opening stock must be a whole number, zero or more."));
    if (!Number.isInteger(numThreshold) || numThreshold < 0) return setError(t("Low-stock threshold must be zero or more."));
    if (!Number.isInteger(numWarranty) || numWarranty < 0) return setError(t("Warranty must be zero or more months."));
    const specs = specsText.split("\n").map((line) => line.trim()).filter(Boolean);
    const attributes: Record<string, unknown> = { ...(product?.attributes ?? {}) };
    for (const k of ["socket", "ramType", "powerW", "tdpW", "vramGb", "ramCapacityGb"]) delete attributes[k];
    if (attrSocket.trim()) attributes.socket = attrSocket.trim();
    if (attrRamType) attributes.ramType = attrRamType;
    if (Number(attrPowerW) > 0) attributes.powerW = Number(attrPowerW);
    if (Number(attrTdpW) > 0) attributes.tdpW = Number(attrTdpW);
    if (Number(attrVramGb) > 0) attributes.vramGb = Number(attrVramGb);
    if (Number(attrRamGb) > 0) attributes.ramCapacityGb = Number(attrRamGb);
    if (!specs.length) return setError(t("Add at least one specification (one per line)."));
    mutation.mutate({
      sku: sku.trim(),
      gtin: gtin.trim(),
      mpn: mpn.trim(),
      barcode: barcode.trim(),
      conditionGrade,
      slug: slug.trim(),
      name: name.trim(),
      brandId,
      categoryId,
      shortDescription: completeLocalized(shortDescription, specs.slice(0, 3).join(" · ")),
      description: completeLocalized(description, name.trim()),
      specs,
      attributes,
      price: numPrice,
      compareAtPrice: numCompare,
      costPrice: numCost,
      stock: numStock,
      lowStockThreshold: numThreshold,
      imageUrl: imageUrl.trim() || null,
      gallery,
      useCases,
      status,
      isFeatured,
      isNew,
      warrantyMonths: numWarranty,
      sortOrder: numSort,
      supplierId: supplierId || null,
      preorderEnabled,
      preorderEtaDays: Math.max(1, Math.min(180, Number(preorderEtaDays) || 10)),
      preorderDeposit: Math.max(0, Number(preorderDeposit) || 0),
    });
  }

  return (
    <form className="adm-form" onSubmit={submit}>
      <div className="adm-form-row">
        <label>
          {t("Product name *")}<input
            value={name}
            onChange={(e) => {
              const next = e.target.value;
              if (!product && (!slug || slug === slugify(name))) setSlug(slugify(next));
              setName(next);
            }}
            required
            autoFocus
          />
        </label>
        <label>
          {t("SKU *")}<input value={sku} onChange={(e) => setSku(e.target.value.toUpperCase())} required dir="ltr" placeholder="NP-2001" />
        </label>
      </div>
      <div className="adm-form-row">
        <label>
          {t("Slug *")}<div className="adm-input-action">
            <input value={slug} onChange={(e) => setSlug(slugify(e.target.value))} required dir="ltr" />
            <button type="button" className="adm-btn ghost sm" onClick={() => setSlug(slugify(name))}>
              {t("Generate")}</button>
          </div>
        </label>
        <label>
          {t("Status")}<select className="adm-select" value={status} onChange={(e) => setStatus(e.target.value as ProductStatus)}>
            {STATUSES.map((value) => (
              <option key={value} value={value}>
                {value[0].toUpperCase() + value.slice(1)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="adm-form-row">
        <label>
          {t("Brand *")}<select className="adm-select" value={brandId} onChange={(e) => setBrandId(e.target.value)}>
            {brands.map((brand) => (
              <option key={brand.id} value={brand.id}>
                {brand.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Category *")}<select className="adm-select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {localized(category.name, adminLang())}
              </option>
            ))}
          </select>
        </label>
      </div>

                <section className="adm-panel" style={{ padding: 14, marginBottom: 12 }}>
            <b>{t("Pre-order & supplier settings")}</b>
            <div className="adm-form-row three" style={{ marginTop: 8 }}>
              <label>
                {t("Supplier (optional)")}
                <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                  <option value="">{t("Unassigned")}</option>
                  {(suppliersQuery.data ?? []).map((sup) => <option key={sup.id} value={sup.id}>{sup.name}</option>)}
                </select>
              </label>
              <label className="adm-check-label" style={{ alignSelf: "end" }}>
                <input type="checkbox" checked={preorderEnabled} onChange={(e) => setPreorderEnabled(e.target.checked)} /> {t("Allow pre-orders when out of stock")}
              </label>
            </div>
            {preorderEnabled && (
              <div className="adm-form-row" style={{ marginTop: 8 }}>
                <label>{t("Pre-order lead time (days)")}<input type="number" min="1" max="180" value={preorderEtaDays} onChange={(e) => setPreorderEtaDays(e.target.value)} /></label>
                <label>{t("Indicative deposit (DZD)")}<input type="number" min="0" value={preorderDeposit} onChange={(e) => setPreorderDeposit(e.target.value)} /></label>
              </div>
            )}
          </section>

          <details className="adm-panel">
        <summary>{t("Landed cost calculator (USD/EUR → DZD)")}</summary>
        {(() => {
          const landed = (Number(fcCost) || 0) * (Number(fcRate) || 0) * (1 + (Number(fcExtra) || 0) / 100);
          const suggestedPrice = landed > 0 ? Math.ceil(landed / Math.max(0.05, 1 - (Number(fcMargin) || 0) / 100)) : 0;
          const selling = Number(price) || 0;
          return (
            <div className="stack" style={{ marginTop: 10, gap: 8 }}>
              <div className="adm-form-row three">
                <label>{t("Foreign unit cost")}<input type="number" min="0" step="0.01" value={fcCost} onChange={(e) => setFcCost(e.target.value)} placeholder="180" /></label>
                <label>{t("Currency")}<select value={fcCurrency} onChange={(e) => setFcCurrency(e.target.value)}><option value="USD">USD</option><option value="EUR">EUR</option></select></label>
                <label>{t("Exchange rate (DZD per unit)")}<input type="number" min="0" step="0.01" value={fcRate} onChange={(e) => setFcRate(e.target.value)} placeholder="245" /></label>
              </div>
              <div className="adm-form-row">
                <label>{t("Customs + shipping (%)")}<input type="number" min="0" step="0.5" value={fcExtra} onChange={(e) => setFcExtra(e.target.value)} /></label>
                <label>{t("Target margin (%)")}<input type="number" min="1" max="90" step="0.5" value={fcMargin} onChange={(e) => setFcMargin(e.target.value)} /></label>
              </div>
              {landed > 0 && (
                <p className="adm-hint">
                  {t("Landed cost")}: <b>{formatMoney(Math.round(landed), adminLang())}</b> · {t("Suggested price")}: <b>{formatMoney(suggestedPrice, adminLang())}</b> ({fcCurrency})
                </p>
              )}
              {landed > 0 && selling > 0 && selling < landed && (
                <p className="adm-form-error">{t("Warning: current selling price is below landed cost!")}</p>
              )}
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <button type="button" className="adm-btn ghost sm" disabled={landed <= 0} onClick={() => setCostPrice(String(Math.round(landed)))}>{t("Use as cost price")}</button>
                <button type="button" className="adm-btn primary sm" disabled={landed <= 0} onClick={() => { setCostPrice(String(Math.round(landed))); setPrice(String(suggestedPrice)); }}>{t("Apply cost & suggested price")}</button>
              </div>
            </div>
          );
        })()}
      </details>

      <div className="adm-form-row three">
        <label>
          {t("Selling price (DA) *")}<input type="number" min="0" step="1" value={price} onChange={(e) => setPrice(e.target.value)} required />
        </label>
        <label>
          {t("Compare-at price (DA)")}<input type="number" min="0" step="1" value={compareAtPrice} onChange={(e) => setCompareAtPrice(e.target.value)} placeholder={t("Optional")} />
        </label>
        <label>
          {t("Cost price (DA)")}<input type="number" min="0" step="1" value={costPrice} onChange={(e) => setCostPrice(e.target.value)} />
        </label>
      </div>
      <div className="adm-form-row three">
        <label>
          {product ? t("Stock on hand") : t("Opening stock *")}
          {product ? (
            <input value={`${product.stock} units`} disabled />
          ) : (
            <input type="number" min="0" step="1" value={stock} onChange={(e) => setStock(e.target.value)} required />
          )}
        </label>
        <label>
          {t("Low-stock threshold")}<input type="number" min="0" step="1" value={lowStockThreshold} onChange={(e) => setLowStockThreshold(e.target.value)} />
        </label>
        <label>
          {t("Sort order")}<input type="number" step="1" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
        </label>
      </div>
      {product && (
        <p className="adm-hint">{t("Stock is adjusted from the Inventory page so every movement is recorded in the ledger.")}</p>
      )}

      <ImageUpload
        value={imageUrl}
        onChange={setImageUrl}
        folder="products"
        shape="product"
        label={t("Main product photo")}
        hint={t("White or transparent backgrounds are trimmed automatically.")}
      />
      <GalleryUpload value={gallery} onChange={setGallery} folder="products" />

      <LocaleFields
        label={t("Short description")}
        value={shortDescription}
        onChange={setShortDescription}
        hint={t("Shown on cards and search results. Defaults to the first specifications when left empty.")}
      />
      <LocaleFields
        label={t("Full description")}
        value={description}
        onChange={setDescription}
        multiline
        rows={3}
        hint={t("Shown on the product panel.")}
      />

      <div className="adm-attr-block">
        <p className="adm-hint">{t("Structured attributes power the Compare table and PC Builder compatibility checks (leave empty to auto-detect from specs).")}</p>
        <div className="adm-form-row three">
          <label>
            {t("Socket")}<select value={attrSocket} onChange={(e) => setAttrSocket(e.target.value)}>
              <option value="">{t("Auto / none")}</option>
              <option value="AM5">AM5</option>
              <option value="AM4">AM4</option>
              <option value="LGA1700">LGA1700</option>
              <option value="LGA1851">LGA1851</option>
            </select>
          </label>
          <label>
            {t("RAM type")}<select value={attrRamType} onChange={(e) => setAttrRamType(e.target.value)}>
              <option value="">{t("Auto / none")}</option>
              <option value="DDR4">DDR4</option>
              <option value="DDR5">DDR5</option>
            </select>
          </label>
          <label>
            {t("PSU rated watts (W)")}<input type="number" min="0" step="1" value={attrPowerW} onChange={(e) => setAttrPowerW(e.target.value)} placeholder="750" />
          </label>
        </div>
        <div className="adm-form-row three">
          <label>
            {t("Power draw / TDP (W)")}<input type="number" min="0" step="1" value={attrTdpW} onChange={(e) => setAttrTdpW(e.target.value)} placeholder="250" />
          </label>
          <label>
            {t("VRAM (GB)")}<input type="number" min="0" step="1" value={attrVramGb} onChange={(e) => setAttrVramGb(e.target.value)} placeholder="12" />
          </label>
          <label>
            {t("RAM capacity (GB)")}<input type="number" min="0" step="1" value={attrRamGb} onChange={(e) => setAttrRamGb(e.target.value)} placeholder="32" />
          </label>
        </div>
      </div>

      <label>
        {t("Specifications (one per line) *")}<textarea
          rows={5}
          value={specsText}
          onChange={(e) => setSpecsText(e.target.value)}
          dir="ltr"
          placeholder={"Ryzen 7 7800X3D\nRTX 5070 Ti\n32 GB DDR5"}
        />
      </label>

      <div className="adm-form-row three">
        <label>
          {t("Warranty (months)")}<input type="number" min="0" step="1" value={warrantyMonths} onChange={(e) => setWarrantyMonths(e.target.value)} />
        </label>
        <div className="adm-field">
          <span>{t("Use cases")}</span>
          <div className="adm-check-list">
            {USE_CASES.map((useCase) => (
              <label key={useCase.key}>
                <input
                  type="checkbox"
                  checked={useCases.includes(useCase.key)}
                  onChange={() =>
                    setUseCases((prev) => (prev.includes(useCase.key) ? prev.filter((u) => u !== useCase.key) : [...prev, useCase.key]))
                  }
                />
                {t(useCase.label)}
              </label>
            ))}
          </div>
        </div>
        <div className="adm-field">
          <span>{t("Merchandising")}</span>
          <div className="adm-check-list">
            <label>
              <input type="checkbox" checked={isFeatured} onChange={() => setIsFeatured((v) => !v)} /> {t("Featured")}</label>
            <label>
              <input type="checkbox" checked={isNew} onChange={() => setIsNew((v) => !v)} /> {t("New arrival")}</label>
          </div>
        </div>
      </div>

      <div className="adm-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10, marginTop: 8 }}>
        <label className="adm-field">
          <span>{t("GTIN / EAN-13 (Google Shopping)")}</span>
          <input value={gtin} onChange={(e) => setGtin(e.target.value.replace(/[^0-9]/g, "").slice(0, 14))} dir="ltr" placeholder="0123456789012" />
        </label>
        <label className="adm-field">
          <span>{t("Barcode (POS scanning)")}</span>
          <input value={barcode} onChange={(e) => setBarcode(e.target.value.trim().slice(0, 40))} dir="ltr" placeholder="EAN-13 / UPC / internal" />
        </label>
        <label className="adm-field">
          <span>{t("MPN (Manufacturer part no.)")}</span>
          <input value={mpn} onChange={(e) => setMpn(e.target.value.slice(0, 80))} dir="ltr" placeholder="e.g. 90YV0..." />
        </label>
              <label className="adm-field">
          <span>{t("Condition grade")}</span>
          <select value={conditionGrade} onChange={(e) => setConditionGrade(e.target.value as Product["conditionGrade"])}>
            <option value="new">{t("Brand new (sealed)")}</option>
            <option value="open_box">{t("Open box")}</option>
            <option value="refurbished">{t("Refurbished")}</option>
            <option value="used">{t("Used (tested)")}</option>
          </select>
        </label>
      </div>
      {variants.length > 0 && (
        <p className="adm-hint">{t("Stock is computed from active variants (sum = {sum} units). Editing base stock alone is overridden by variants.", { sum: variants.filter((v) => v.isActive).reduce((s, v) => s + (v.stock || 0), 0) })}</p>
      )}
      <ProductPricingAndBundles
        productId={product?.id}
        baseSku={sku}
        basePrice={price}
        variants={variants}
        setVariants={setVariants}
        tiers={tiers}
        setTiers={setTiers}
        isBundle={isBundle}
        setIsBundle={setIsBundle}
        bundleItems={bundleItems}
        setBundleItems={setBundleItems}
        allProducts={allProducts}
      />
      <PrebuiltUpgradesEditor productId={product?.id} allProducts={allProducts} />
      {error && (
        <p className="adm-form-error" role="alert">
          {error}
        </p>
      )}
      <div className="adm-form-actions">
        <button type="button" className="adm-btn ghost" onClick={onCancel} disabled={mutation.isPending}>
          {t("Cancel")}</button>
        <button type="submit" className="adm-btn primary" disabled={mutation.isPending}>
          {mutation.isPending ? t("Saving…") : product ? t("Save changes") : t("Create product")}
        </button>
      </div>
    </form>
  );
}

function CategoryForm({
  category,
  onCancel,
  onSaved,
}: {
  category: Category | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [slug, setSlug] = useState(category?.slug ?? "");
  const [name, setName] = useState<Localized>(category?.name ?? { ...EMPTY_LOCALIZED });
  const [icon, setIcon] = useState(category?.icon ?? "grid");
  const [imageUrl, setImageUrl] = useState(category?.imageUrl ?? "");
  const [isFeatured, setIsFeatured] = useState(category?.isFeatured ?? false);
  const [sortOrder, setSortOrder] = useState(String(category?.sortOrder ?? "0"));
  const [isActive, setIsActive] = useState(category?.isActive ?? true);
  const [error, setError] = useState("");

  const mutation = useMutation({
    mutationFn: (input: CategoryInput) => saveCategory(input, category?.id),
    onSuccess: onSaved,
    onError: (err) => setError(errorMessage(err)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.trim())) return setError(t("Slug must use lowercase letters, numbers and hyphens."));
    if (name.en.trim().length < 2 && name.fr.trim().length < 2) return setError(t("English name is required."));
    mutation.mutate({
      slug: slug.trim(),
      name: completeLocalized(name, slug.trim()),
      icon,
      imageUrl: imageUrl.trim() || null,
      isFeatured,
      sortOrder: Number(sortOrder || 0),
      isActive,
    });
  }

  return (
    <form className="adm-form" onSubmit={submit}>
      <label>
        {t("Slug *")}<div className="adm-input-action">
          <input value={slug} onChange={(e) => setSlug(slugify(e.target.value))} required dir="ltr" />
          <button type="button" className="adm-btn ghost sm" onClick={() => setSlug(slugify(name.en || name.fr))}>
            {t("Generate")}</button>
        </div>
      </label>
      <LocaleFields label={t("Category name")} value={name} onChange={setName} required />
      <div className="adm-form-row">
        <label>
          {t("Icon")}<select className="adm-select" value={icon} onChange={(e) => setIcon(e.target.value)}>
            {CATEGORY_ICON_KEYS.map((key) => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Sort order")}<input type="number" step="1" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
        </label>
      </div>
      <ImageUpload
        value={imageUrl}
        onChange={setImageUrl}
        folder="categories"
        shape="product"
        label={t("Category tile image")}
        hint={t("Used on the homepage category tiles and menu. The icon is shown when empty.")}
      />
      <div className="adm-check-row">
        <label>
          <input type="checkbox" checked={isFeatured} onChange={() => setIsFeatured((v) => !v)} /> {t("Show on homepage tiles")}</label>
        <label>
          <input type="checkbox" checked={isActive} onChange={() => setIsActive((v) => !v)} /> {t("Active")}</label>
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
          {mutation.isPending ? t("Saving…") : category ? t("Save changes") : t("Create category")}
        </button>
      </div>
    </form>
  );
}

function BrandForm({
  brand,
  onCancel,
  onSaved,
}: {
  brand: Brand | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(brand?.name ?? "");
  const [slug, setSlug] = useState(brand?.slug ?? "");
  const [logoUrl, setLogoUrl] = useState(brand?.logoUrl ?? "");
  const [sortOrder, setSortOrder] = useState(String(brand?.sortOrder ?? "0"));
  const [isActive, setIsActive] = useState(brand?.isActive ?? true);
  const [error, setError] = useState("");

  const mutation = useMutation({
    mutationFn: (input: BrandInput) => saveBrand(input, brand?.id),
    onSuccess: onSaved,
    onError: (err) => setError(errorMessage(err)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (name.trim().length < 1) return setError(t("Brand name is required."));
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.trim())) return setError(t("Slug must use lowercase letters, numbers and hyphens."));
    mutation.mutate({
      name: name.trim(),
      slug: slug.trim(),
      logoUrl: logoUrl.trim() || null,
      sortOrder: Number(sortOrder || 0),
      isActive,
    });
  }

  return (
    <form className="adm-form" onSubmit={submit}>
      <label>
        {t("Brand name *")}<input
          value={name}
          onChange={(e) => {
            const next = e.target.value;
            if (!brand && (!slug || slug === slugify(name))) setSlug(slugify(next));
            setName(next);
          }}
          required
          autoFocus
        />
      </label>
      <label>
        {t("Slug *")}<input value={slug} onChange={(e) => setSlug(slugify(e.target.value))} required dir="ltr" />
      </label>
      <ImageUpload value={logoUrl} onChange={setLogoUrl} folder="brands" shape="logo" label={t("Brand logo (optional)")} />
      <label>
        {t("Sort order")}<input type="number" step="1" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
      </label>
      <label className="adm-check-row">
        <input type="checkbox" checked={isActive} onChange={() => setIsActive((v) => !v)} /> {t("Active on storefront")}</label>
      {error && (
        <p className="adm-form-error" role="alert">
          {error}
        </p>
      )}
      <div className="adm-form-actions">
        <button type="button" className="adm-btn ghost" onClick={onCancel} disabled={mutation.isPending}>
          {t("Cancel")}</button>
        <button type="submit" className="adm-btn primary" disabled={mutation.isPending}>
          {mutation.isPending ? t("Saving…") : brand ? t("Save changes") : t("Create brand")}
        </button>
      </div>
    </form>
  );
}
