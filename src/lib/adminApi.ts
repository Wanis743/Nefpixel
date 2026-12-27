import { normalizeLandingConfig, type LandingConfig } from "./landingConfig";
import { fetchAllRows, requireSupabase, unwrap } from "./supabase";
import { safeImageUrl } from "./security";
import {
  mapBrand,
  mapBuyingGuide,
  mapCategory,
  mapCity,
  mapCustomer,
  mapCustomerStats,
  mapHeroSlide,
  mapInteraction,
  mapLegalPage,
  mapMovement,
  mapOrder,
  mapOrderEvent,
  mapOrderItem,
  mapProduct,
  mapProfile,
  mapPromotion,
  mapReview,
  mapSettings,
  mapSubscriber,
  mapWilaya,
} from "./mappers";
import type {
  Brand,
  BuyingGuide,
  Category,
  City,
  Customer,
  CustomerInteraction,
  CustomerStats,
  CustomerStatus,
  DashboardMetrics,
  DiscountType,
  HeroSlide,
  InteractionType,
  InventoryMovement,
  LegalPage,
  Localized,
  MovementReason,
  Order,
  OrderEvent,
  OrderItem,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  Product,
  ProductStatus,
  Profile,
  Promotion,
  PromotionScope,
  PromotionStatus,
  Review,
  ReviewStatus,
  StaffAccount,
  StaffCreateInput,
  StaffRole,
  StaffUpdateInput,
  StoreSettings,
  Subscriber,
  SubscriberStatus,
  UseCase,
  Wilaya,
} from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */

export async function fetchDashboardMetrics(days: number): Promise<DashboardMetrics> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc("get_dashboard_metrics", { p_days: days });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as Record<string, any>;
  return {
    rangeDays: Number(r.range_days),
    from: r.from,
    to: r.to,
    current: {
      revenue: Number(r.current?.revenue ?? 0),
      profit: Number(r.current?.profit ?? 0),
      marginPct: Number(r.current?.margin_pct ?? 0),
      orders: Number(r.current?.orders ?? 0),
      netOrders: Number(r.current?.net_orders ?? 0),
      newCustomers: Number(r.current?.new_customers ?? 0),
    },
    previous: {
      revenue: Number(r.previous?.revenue ?? 0),
      profit: Number(r.previous?.profit ?? 0),
      marginPct: Number(r.previous?.margin_pct ?? 0),
      orders: Number(r.previous?.orders ?? 0),
      netOrders: Number(r.previous?.net_orders ?? 0),
      newCustomers: Number(r.previous?.new_customers ?? 0),
    },
    openOrders: Number(r.open_orders ?? 0),
    pendingOrders: Number(r.pending_orders ?? 0),
    lowStockCount: Number(r.low_stock_count ?? 0),
    activeProducts: Number(r.active_products ?? 0),
    customersTotal: Number(r.customers_total ?? 0),
    unpaidTotal: Number(r.unpaid_total ?? 0),
    avgRating: Number(r.avg_rating ?? 0),
    pendingReviews: Number(r.pending_reviews ?? 0),
    subscribers: Number(r.subscribers ?? 0),
    revenueSeries: (r.revenue_series ?? []).map((x: any) => ({
      date: x.date,
      revenue: Number(x.revenue ?? 0),
      orders: Number(x.orders ?? 0),
    })),
    customerSeries: (r.customer_series ?? []).map((x: any) => ({
      date: x.date,
      customers: Number(x.customers ?? 0),
    })),
    ordersByStatus: r.orders_by_status ?? {},
    topProducts: (r.top_products ?? []).map((x: any) => ({
      product_name: x.product_name,
      product_brand: x.product_brand,
      units: Number(x.units ?? 0),
      revenue: Number(x.revenue ?? 0),
    })),
    topCustomers: (r.top_customers ?? []).map((x: any) => ({
      id: x.id,
      full_name: x.full_name,
      phone: x.phone,
      orders: Number(x.orders ?? 0),
      revenue: Number(x.revenue ?? 0),
    })),
    revenueByWilaya: (r.revenue_by_wilaya ?? []).map((x: any) => ({
      wilaya_name: x.wilaya_name,
      revenue: Number(x.revenue ?? 0),
      orders: Number(x.orders ?? 0),
    })),
    lowStock: (r.low_stock ?? []).map((x: any) => ({
      id: x.id,
      name: x.name,
      sku: x.sku,
      stock: Number(x.stock ?? 0),
      low_stock_threshold: Number(x.low_stock_threshold ?? 0),
    })),
    recentOrders: (r.recent_orders ?? []).map((x: any) => ({
      id: x.id,
      order_number: x.order_number,
      customer_name: x.customer_name,
      total: Number(x.total ?? 0),
      status: x.status,
      payment_status: x.payment_status,
      created_at: x.created_at,
    })),
  };
}

export const fetchAllProducts = (): Promise<Product[]> =>
  fetchAllRows<Record<string, unknown>>("products", (q) =>
    q.select("*").order("sort_order", { ascending: true }),
  ).then((rows) => rows.map(mapProduct));

export interface ReviewProductName {
  id: string;
  name: string;
}

/** Limited label-only lookup for support staff; does not expose product cost or inventory data. */
export async function fetchReviewProductNames(): Promise<ReviewProductName[]> {
  const { data, error } = await requireSupabase().rpc("get_review_product_names");
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Array<{ id: string; name: string }>;
  return rows.map((row) => ({ id: row.id, name: row.name }));
}

export const fetchAllCategories = (): Promise<Category[]> =>
  fetchAllRows<Record<string, unknown>>("categories", (q) =>
    q.select("*").order("sort_order", { ascending: true }),
  ).then((rows) => rows.map(mapCategory));

export const fetchAllBrands = (): Promise<Brand[]> =>
  fetchAllRows<Record<string, unknown>>("brands", (q) =>
    q.select("*").order("sort_order", { ascending: true }),
  ).then((rows) => rows.map(mapBrand));

export const fetchAllOrders = (): Promise<Order[]> =>
  fetchAllRows<Record<string, unknown>>("orders", (q) =>
    q.select("*").order("created_at", { ascending: false }),
  ).then((rows) => rows.map(mapOrder));

export const fetchAllOrderItems = (): Promise<OrderItem[]> =>
  fetchAllRows<Record<string, unknown>>("order_items", (q) =>
    q.select("*").order("id", { ascending: true }),
  ).then((rows) => rows.map(mapOrderItem));

export async function fetchOrderDetails(orderId: string): Promise<{ items: OrderItem[]; events: OrderEvent[] }> {
  const sb = requireSupabase();
  const [itemsRes, eventsRes] = await Promise.all([
    sb.from("order_items").select("*").eq("order_id", orderId).order("id", { ascending: true }),
    sb.from("order_events").select("*").eq("order_id", orderId).order("created_at", { ascending: true }),
  ]);
  return {
    items: unwrap(itemsRes).map(mapOrderItem),
    events: unwrap(eventsRes).map(mapOrderEvent),
  };
}

export const fetchAllCustomers = (): Promise<Customer[]> =>
  fetchAllRows<Record<string, unknown>>("customers", (q) =>
    q.select("*").order("created_at", { ascending: false }),
  ).then((rows) => rows.map(mapCustomer));

export const fetchCustomerStats = (): Promise<CustomerStats[]> =>
  fetchAllRows<Record<string, unknown>>("customer_stats", (q) => q.select("*")).then((rows) =>
    rows.map(mapCustomerStats),
  );

export async function fetchInteractions(customerId: string): Promise<CustomerInteraction[]> {
  const sb = requireSupabase();
  const res = await sb
    .from("customer_interactions")
    .select("*")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false });
  return unwrap(res).map(mapInteraction);
}

export const fetchAllWilayas = (): Promise<Wilaya[]> =>
  fetchAllRows<Record<string, unknown>>("wilayas", (q) =>
    q.select("*").order("sort_order", { ascending: true }),
  ).then((rows) => rows.map(mapWilaya));

export const fetchAllCities = (): Promise<City[]> =>
  fetchAllRows<Record<string, unknown>>("cities", (q) =>
    q.select("*").order("wilaya_code", { ascending: true }).order("sort_order", { ascending: true }),
  ).then((rows) => rows.map(mapCity));

export const fetchAllPromotions = (): Promise<Promotion[]> =>
  fetchAllRows<Record<string, unknown>>("promotions", (q) =>
    q.select("*").order("created_at", { ascending: false }),
  ).then((rows) => rows.map(mapPromotion));

export const fetchAllReviews = (): Promise<Review[]> =>
  fetchAllRows<Record<string, unknown>>("product_reviews", (q) =>
    q.select("*").order("created_at", { ascending: false }),
  ).then((rows) => rows.map(mapReview));

export const fetchAllSubscribers = (): Promise<Subscriber[]> =>
  fetchAllRows<Record<string, unknown>>("newsletter_subscribers", (q) =>
    q.select("*").order("created_at", { ascending: false }),
  ).then((rows) => rows.map(mapSubscriber));

export const fetchMovements = (): Promise<InventoryMovement[]> =>
  fetchAllRows<Record<string, unknown>>("inventory_movements", (q) =>
    q.select("*").order("created_at", { ascending: false }),
  ).then((rows) => rows.map(mapMovement));

export const fetchAllProfiles = (): Promise<Profile[]> =>
  fetchAllRows<Record<string, unknown>>("profiles", (q) =>
    q.select("*").order("created_at", { ascending: true }),
  ).then((rows) => rows.map(mapProfile));

export const fetchAllHeroSlides = (): Promise<HeroSlide[]> =>
  fetchAllRows<Record<string, unknown>>("hero_slides", (q) =>
    q.select("*").order("sort_order", { ascending: true }),
  ).then((rows) => rows.map(mapHeroSlide));

export async function fetchAdminSettings(): Promise<StoreSettings> {
  const res = await requireSupabase().from("store_settings").select("*").eq("id", 1).limit(1);
  const row = unwrap(res)?.[0];
  if (!row) throw new Error("Store settings not found");
  return mapSettings(row);
}

// ---------------------------------------------------------------------------
// RPC mutations
// ---------------------------------------------------------------------------
export async function updateOrderStatus(
  orderId: string,
  status: OrderStatus,
  note: string,
  customerNote = "",
): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.rpc("admin_update_order_status", {
    p_order_id: orderId,
    p_status: status,
    p_note: note,
    p_customer_note: customerNote,
  });
  if (error) throw new Error(error.message);
}

export async function updateOrderTracking(orderId: string, carrier: string, trackingNumber: string): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.rpc("admin_set_order_tracking", {
    p_order_id: orderId,
    p_carrier: carrier,
    p_tracking_number: trackingNumber,
  });
  if (error) throw new Error(error.message);
}

export async function updatePaymentStatus(orderId: string, status: PaymentStatus): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.rpc("admin_update_payment_status", {
    p_order_id: orderId,
    p_payment_status: status,
  });
  if (error) throw new Error(error.message);
}

export async function adjustStock(
  productId: string,
  delta: number,
  reason: MovementReason,
  note: string,
): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.rpc("admin_adjust_stock", {
    p_product_id: productId,
    p_delta: delta,
    p_reason: reason,
    p_note: note,
  });
  if (error) throw new Error(error.message);
}

export async function setStaffRole(profileId: string, role: StaffRole, isActive: boolean): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.rpc("admin_set_staff_role", {
    p_profile_id: profileId,
    p_role: role,
    p_is_active: isActive,
  });
  if (error) throw new Error(error.message);
}

// ---------------------------------------------------------------------------
// Direct table mutations (protected by staff/manager RLS)
// ---------------------------------------------------------------------------
export interface ProductInput {
  sku: string;
  slug: string;
  name: string;
  brandId: string;
  categoryId: string;
  shortDescription: Localized;
  description: Localized;
  specs: string[];
  attributes?: Record<string, unknown>;
  supplierId?: string | null;
  preorderEnabled?: boolean;
  preorderEtaDays?: number;
  preorderDeposit?: number;
  price: number;
  compareAtPrice: number | null;
  costPrice: number;
  stock: number;
  lowStockThreshold: number;
  imageUrl: string | null;
  gallery: string[];
  useCases: UseCase[];
  status: ProductStatus;
  isFeatured: boolean;
  isNew: boolean;
  warrantyMonths: number;
  sortOrder: number;
}

function imageUrlOrNull(value: string | null | undefined, label: string): string | null {
  const raw = (value || "").trim();
  if (!raw) return null;
  const safe = safeImageUrl(raw);
  if (!safe) throw new Error(`Enter a valid image URL for the ${label} (https://… or /asset).`);
  return safe;
}

function productPayload(input: ProductInput) {
  return {
    sku: input.sku.trim(),
    slug: input.slug.trim(),
    name: input.name.trim(),
    brand_id: input.brandId,
    category_id: input.categoryId,
    short_description: input.shortDescription,
    description: input.description,
    specs: input.specs,
    ...(input.attributes ? { attributes: input.attributes } : {}),
    ...(input.supplierId !== undefined ? { supplier_id: input.supplierId } : {}),
    preorder_enabled: Boolean(input.preorderEnabled),
    preorder_eta_days: Math.min(180, Math.max(1, Math.round(Number(input.preorderEtaDays) || 10))),
    preorder_deposit: Math.max(0, Number(input.preorderDeposit) || 0),
    price: input.price,
    compare_at_price: input.compareAtPrice,
    cost_price: input.costPrice,
    low_stock_threshold: input.lowStockThreshold,
    image_url: imageUrlOrNull(input.imageUrl, "product"),
    gallery: input.gallery
      .map((url) => url.trim())
      .filter(Boolean)
      .slice(0, 8)
      .map((url) => imageUrlOrNull(url, "gallery image") as string),
    use_cases: input.useCases,
    status: input.status,
    is_featured: input.isFeatured,
    is_new: input.isNew,
    warranty_months: input.warrantyMonths,
    sort_order: input.sortOrder,
  };
}

export async function saveProduct(input: ProductInput, id?: string): Promise<Product> {
  const sb = requireSupabase();
  const payload = productPayload(input);
  const res = id
    ? await sb.from("products").update(payload).eq("id", id).select("*")
    : await sb.from("products").insert({ ...payload, stock: input.stock }).select("*");
  if (res.error) throw new Error(res.error.message);
  const row = unwrap(res)[0];
  if (!row) throw new Error("Product could not be saved. Check your permissions.");
  return mapProduct(row);
}

export async function fetchCustomerCodStats() {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc("get_customer_cod_stats");
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, any>[]).map((r) => ({
    phone: String(r.phone),
    ordersCount: Number(r.orders_count ?? 0),
    deliveredCount: Number(r.delivered_count ?? 0),
    cancelledCount: Number(r.cancelled_count ?? 0),
    returnedCount: Number(r.returned_count ?? 0),
    resolvedCount: Number(r.resolved_count ?? 0),
    riskLevel: (r.risk_level as "normal" | "watch" | "high") || "normal",
  }));
}

export async function fetchAuditLog(limit = 100) {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from("admin_audit_log")
    .select("id,actor_id,actor_label,action,entity_table,entity_id,summary,changes,severity,created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, any>[]).map((r) => ({
    id: Number(r.id),
    actorId: r.actor_id ?? null,
    actorLabel: String(r.actor_label || ""),
    action: r.action as "insert" | "update" | "delete",
    entityTable: String(r.entity_table),
    entityId: String(r.entity_id),
    summary: String(r.summary || ""),
    changes: (r.changes ?? {}) as Record<string, { from?: unknown; to?: unknown }>,
    severity: (r.severity as "info" | "warning") || "info",
    createdAt: String(r.created_at),
  }));
}

export async function fetchPendingRestockRequests() {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from("restock_notifications")
    .select("id,product_id,phone,status,created_at,notified_at")
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, any>[]).map((r) => ({
    id: String(r.id),
    productId: String(r.product_id),
    phone: String(r.phone),
    status: "pending" as const,
    createdAt: String(r.created_at),
    notifiedAt: r.notified_at ?? null,
  }));
}

export async function markRestockRequestsNotified(ids: string[]): Promise<number> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc("admin_mark_restock_notified", { p_ids: ids });
  if (error) throw new Error(error.message);
  return Number((data as Record<string, any>)?.updated ?? 0);
}

export async function deleteProduct(id: string): Promise<void> {
  const { error } = await requireSupabase().from("products").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export interface CategoryInput {
  slug: string;
  name: Localized;
  icon: string;
  imageUrl: string | null;
  isFeatured: boolean;
  sortOrder: number;
  isActive: boolean;
}

export async function saveCategory(input: CategoryInput, id?: string): Promise<Category> {
  const sb = requireSupabase();
  const payload = {
    slug: input.slug.trim(),
    name: input.name,
    icon: input.icon,
    image_url: imageUrlOrNull(input.imageUrl, "category"),
    is_featured: input.isFeatured,
    sort_order: input.sortOrder,
    is_active: input.isActive,
  };
  const res = id
    ? await sb.from("categories").update(payload).eq("id", id).select("*")
    : await sb.from("categories").insert(payload).select("*");
  if (res.error) throw new Error(res.error.message);
  const row = unwrap(res)[0];
  if (!row) throw new Error("Category could not be saved.");
  return mapCategory(row);
}

export async function deleteCategory(id: string): Promise<void> {
  const { error } = await requireSupabase().from("categories").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export interface BrandInput {
  name: string;
  slug: string;
  logoUrl: string | null;
  sortOrder: number;
  isActive: boolean;
}

export async function saveBrand(input: BrandInput, id?: string): Promise<Brand> {
  const sb = requireSupabase();
  const payload = {
    name: input.name.trim(),
    slug: input.slug.trim(),
    logo_url: imageUrlOrNull(input.logoUrl, "brand"),
    sort_order: input.sortOrder,
    is_active: input.isActive,
  };
  const res = id
    ? await sb.from("brands").update(payload).eq("id", id).select("*")
    : await sb.from("brands").insert(payload).select("*");
  if (res.error) throw new Error(res.error.message);
  const row = unwrap(res)[0];
  if (!row) throw new Error("Brand could not be saved.");
  return mapBrand(row);
}

export async function deleteBrand(id: string): Promise<void> {
  const { error } = await requireSupabase().from("brands").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export interface CustomerInput {
  fullName: string;
  phone: string;
  email: string | null;
  wilayaCode: string | null;
  cityId: number | null;
  cityName: string | null;
  address: string | null;
  status: CustomerStatus;
  tags: string[];
  notes: string;
}

export async function saveCustomer(input: CustomerInput, id?: string): Promise<Customer> {
  const sb = requireSupabase();
  const payload = {
    full_name: input.fullName.trim(),
    phone: input.phone.trim(),
    email: input.email || null,
    wilaya_code: input.wilayaCode || null,
    city_id: input.cityId,
    city_name: input.cityName || null,
    address: input.address || null,
    status: input.status,
    tags: input.tags,
    notes: input.notes,
  };
  const res = id
    ? await sb.from("customers").update(payload).eq("id", id).select("*")
    : await sb.from("customers").insert(payload).select("*");
  if (res.error) throw new Error(res.error.message);
  const row = unwrap(res)[0];
  if (!row) throw new Error("Customer could not be saved.");
  return mapCustomer(row);
}

export async function addInteraction(input: {
  customerId: string;
  type: InteractionType;
  subject: string;
  body: string;
  createdBy: string | null;
}): Promise<void> {
  const { error } = await requireSupabase().from("customer_interactions").insert({
    customer_id: input.customerId,
    type: input.type,
    subject: input.subject.trim(),
    body: input.body.trim(),
    created_by: input.createdBy,
  });
  if (error) throw new Error(error.message);
}

export interface PromotionInput {
  code: string;
  name: string;
  description: string;
  discountType: DiscountType;
  discountValue: number;
  minOrderTotal: number;
  maxUses: number | null;
  maxUsesPerCustomer?: number | null;
  firstOrderOnly?: boolean;
  startsAt: string;
  endsAt: string | null;
  scope: PromotionScope;
  categoryId: string | null;
  productId: string | null;
  status: PromotionStatus;
}

export async function savePromotion(input: PromotionInput, id?: string): Promise<Promotion> {
  const sb = requireSupabase();
  const payload = {
    code: input.code.trim().toUpperCase(),
    name: input.name.trim(),
    description: input.description.trim(),
    discount_type: input.discountType,
    discount_value: input.discountValue,
    min_order_total: input.minOrderTotal,
    max_uses: input.maxUses,
    max_uses_per_customer: input.maxUsesPerCustomer ?? null,
    first_order_only: Boolean(input.firstOrderOnly),
    starts_at: input.startsAt,
    ends_at: input.endsAt,
    scope: input.scope,
    category_id: input.scope === "category" ? input.categoryId : null,
    product_id: input.scope === "product" ? input.productId : null,
    status: input.status,
  };
  const res = id
    ? await sb.from("promotions").update(payload).eq("id", id).select("*")
    : await sb.from("promotions").insert(payload).select("*");
  if (res.error) throw new Error(res.error.message);
  const row = unwrap(res)[0];
  if (!row) throw new Error("Promotion could not be saved.");
  return mapPromotion(row);
}

export async function deletePromotion(id: string): Promise<void> {
  const { error } = await requireSupabase().from("promotions").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export interface WilayaInput {
  code: string;
  nameFr: string;
  nameEn: string;
  nameAr: string;
  homeFee: number;
  relayAvailable: boolean;
  relayFee: number | null;
  deliveryDaysMin: number;
  deliveryDaysMax: number;
  isActive: boolean;
  sortOrder: number;
}

export async function saveWilaya(input: WilayaInput, isNew = false): Promise<Wilaya> {
  const sb = requireSupabase();
  const payload = {
    code: input.code.trim(),
    name_fr: input.nameFr.trim(),
    name_en: input.nameEn.trim() || input.nameFr.trim(),
    name_ar: input.nameAr.trim() || input.nameFr.trim(),
    home_fee: input.homeFee,
    relay_available: input.relayAvailable,
    relay_fee: input.relayAvailable ? input.relayFee : null,
    delivery_days_min: input.deliveryDaysMin,
    delivery_days_max: input.deliveryDaysMax,
    is_active: input.isActive,
    sort_order: input.sortOrder,
  };
  const res = isNew
    ? await sb.from("wilayas").insert(payload).select("*")
    : await sb.from("wilayas").update(payload).eq("code", payload.code).select("*");
  if (res.error) throw new Error(res.error.message);
  const row = unwrap(res)[0];
  if (!row) throw new Error("Wilaya could not be saved.");
  return mapWilaya(row);
}

export async function saveCity(input: {
  id?: number;
  wilayaCode: string;
  nameFr: string;
  nameEn: string;
  nameAr: string;
  sortOrder: number;
}): Promise<City> {
  const sb = requireSupabase();
  const payload = {
    wilaya_code: input.wilayaCode,
    name_fr: input.nameFr.trim(),
    name_en: input.nameEn.trim() || input.nameFr.trim(),
    name_ar: input.nameAr.trim() || input.nameFr.trim(),
    sort_order: input.sortOrder,
  };
  const res = input.id
    ? await sb.from("cities").update(payload).eq("id", input.id).select("*")
    : await sb.from("cities").insert(payload).select("*");
  if (res.error) throw new Error(res.error.message);
  const row = unwrap(res)[0];
  if (!row) throw new Error("Municipality could not be saved.");
  return mapCity(row);
}

export async function deleteCity(id: number): Promise<void> {
  const { error } = await requireSupabase().from("cities").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export interface HeroSlideInput {
  productId: string;
  eyebrow: string;
  theme: "pink" | "violet" | "blue";
  imageUrl: string | null;
  sortOrder: number;
  isActive: boolean;
}

export async function saveHeroSlide(input: HeroSlideInput, id?: string): Promise<HeroSlide> {
  const sb = requireSupabase();
  const payload = {
    product_id: input.productId,
    eyebrow: input.eyebrow.trim(),
    theme: input.theme,
    image_url: imageUrlOrNull(input.imageUrl, "hero slide"),
    sort_order: input.sortOrder,
    is_active: input.isActive,
  };
  const res = id
    ? await sb.from("hero_slides").update(payload).eq("id", id).select("*")
    : await sb.from("hero_slides").insert(payload).select("*");
  if (res.error) throw new Error(res.error.message);
  const row = unwrap(res)[0];
  if (!row) throw new Error("Hero slide could not be saved.");
  return mapHeroSlide(row);
}

export async function deleteHeroSlide(id: string): Promise<void> {
  const { error } = await requireSupabase().from("hero_slides").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export async function updateReviewStatus(id: string, status: ReviewStatus, userId: string | null): Promise<void> {
  const { error } = await requireSupabase()
    .from("product_reviews")
    .update({ status, moderated_at: new Date().toISOString(), moderated_by: userId })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteReview(id: string): Promise<void> {
  const { error } = await requireSupabase().from("product_reviews").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export async function updateSubscriberStatus(id: string, status: SubscriberStatus): Promise<void> {
  const { error } = await requireSupabase()
    .from("newsletter_subscribers")
    .update({
      status,
      unsubscribed_at: status === "unsubscribed" ? new Date().toISOString() : null,
    })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteSubscriber(id: string): Promise<void> {
  const { error } = await requireSupabase().from("newsletter_subscribers").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export interface SettingsInput {
  storeName: string;
  logoUrl: string | null;
  tagline: Localized;
  contactEmail: string;
  contactPhone: string;
  whatsapp: string;
  instagram: string;
  facebook: string;
  currency: string;
  freeShippingThreshold: number;
  codEnabled: boolean;
  cibEnabled: boolean;
  edahabiaEnabled: boolean;
  bankTransferEnabled: boolean;
  announcement: Localized;
  announcementActive: boolean;
  legalName: string;
  legalEmail: string;
  legalPhone: string;
  address: string;
  rcNumber: string;
  nifNumber: string;
  aiNumber: string;
  supportHours: string;
  defaultLang: "fr" | "en" | "ar";
  pendingOrderExpiryHours: number;
  pickupEnabled: boolean;
  pickupInstructions: string;
  taxEnabled: boolean;
  taxRatePercent: number;
  quoteValidityHours: number;
  nisNumber: string;
}

export async function saveSettings(input: SettingsInput): Promise<StoreSettings> {
  const res = await requireSupabase()
    .from("store_settings")
    .update({
      store_name: input.storeName.trim(),
      logo_url: imageUrlOrNull(input.logoUrl, "store logo") ?? "",
      tagline: input.tagline,
      contact_email: input.contactEmail.trim(),
      contact_phone: input.contactPhone.trim(),
      whatsapp: input.whatsapp.trim(),
      instagram: input.instagram.trim(),
      facebook: input.facebook.trim(),
      currency: input.currency.trim().toUpperCase() || "DZD",
      free_shipping_threshold: input.freeShippingThreshold,
      cod_enabled: input.codEnabled,
      cib_enabled: input.cibEnabled,
      edahabia_enabled: input.edahabiaEnabled,
      bank_transfer_enabled: input.bankTransferEnabled,
      announcement: input.announcement,
      announcement_active: input.announcementActive,
      legal_name: input.legalName.trim(),
      legal_email: input.legalEmail.trim(),
      legal_phone: input.legalPhone.trim(),
      address: input.address.trim(),
      rc_number: input.rcNumber.trim(),
      nif_number: input.nifNumber.trim(),
      ai_number: input.aiNumber.trim(),
      support_hours: input.supportHours.trim(),
      default_lang: input.defaultLang,
      pending_order_expiry_hours: input.pendingOrderExpiryHours,
      pickup_enabled: input.pickupEnabled,
      pickup_instructions: input.pickupInstructions.trim(),
      tax_enabled: input.taxEnabled,
      tax_rate_percent: input.taxRatePercent,
      quote_validity_hours: input.quoteValidityHours,
      nis_number: input.nisNumber.trim(),
    })
    .eq("id", 1)
    .select("*");
  if (res.error) throw new Error(res.error.message);
  const row = unwrap(res)[0];
  if (!row) throw new Error("Settings could not be saved.");
  return mapSettings(row);
}

export async function saveLandingConfig(config: LandingConfig): Promise<LandingConfig> {
  const clean = normalizeLandingConfig(config);
  const res = await requireSupabase()
    .from("store_settings")
    .update({ landing_config: clean })
    .eq("id", 1)
    .select("landing_config");
  if (res.error) throw new Error(res.error.message);
  const row = unwrap(res)[0];
  if (!row) throw new Error("Landing page settings could not be saved.");
  return normalizeLandingConfig(row.landing_config);
}

export async function setCategoryFeatured(id: string, featured: boolean): Promise<void> {
  const res = await requireSupabase()
    .from("categories")
    .update({ is_featured: Boolean(featured) })
    .eq("id", id);
  if (res.error) throw new Error(res.error.message);
}

// ---------------------------------------------------------------------------
// Storefront content: legal pages + buying guides
// ---------------------------------------------------------------------------
export interface LegalPageInput {
  slug: string;
  title: Localized;
  summary: Localized;
  body: Localized;
  sortOrder: number;
  isActive: boolean;
}

export const fetchAllLegalPages = (): Promise<LegalPage[]> =>
  fetchAllRows<Record<string, unknown>>("legal_pages", (q) =>
    q.select("*").order("sort_order", { ascending: true }),
  ).then((rows) => rows.map(mapLegalPage));

export async function saveLegalPage(input: LegalPageInput, isNew = false): Promise<LegalPage> {
  const sb = requireSupabase();
  const payload = {
    slug: input.slug.trim().toLowerCase(),
    title: input.title,
    summary: input.summary,
    body: input.body,
    sort_order: input.sortOrder,
    is_active: input.isActive,
  };
  const res = isNew
    ? await sb.from("legal_pages").insert(payload).select("*")
    : await sb.from("legal_pages").update(payload).eq("slug", payload.slug).select("*");
  if (res.error) throw new Error(res.error.message);
  const row = unwrap(res)[0];
  if (!row) throw new Error("Legal page could not be saved.");
  return mapLegalPage(row);
}

export async function deleteLegalPage(slug: string): Promise<void> {
  const { error } = await requireSupabase().from("legal_pages").delete().eq("slug", slug);
  if (error) throw new Error(error.message);
}

export interface BuyingGuideInput {
  slug?: string;
  title: Localized;
  body: Localized;
  categoryId: string | null;
  sortOrder: number;
  isActive: boolean;
}

export const fetchAllBuyingGuides = (): Promise<BuyingGuide[]> =>
  fetchAllRows<Record<string, unknown>>("buying_guides", (q) =>
    q.select("*").order("sort_order", { ascending: true }),
  ).then((rows) => rows.map(mapBuyingGuide));

export async function saveBuyingGuide(input: BuyingGuideInput, id?: string): Promise<BuyingGuide> {
  const sb = requireSupabase();
  const payload = {
    ...(input.slug ? { slug: input.slug.trim().toLowerCase() } : {}),
    title: input.title,
    body: input.body,
    category_id: input.categoryId,
    sort_order: input.sortOrder,
    is_active: input.isActive,
  };
  const res = id
    ? await sb.from("buying_guides").update(payload).eq("id", id).select("*")
    : await sb.from("buying_guides").insert(payload).select("*");
  if (res.error) throw new Error(res.error.message);
  const row = unwrap(res)[0];
  if (!row) throw new Error("Buying guide could not be saved.");
  return mapBuyingGuide(row);
}

export async function deleteBuyingGuide(id: string): Promise<void> {
  const { error } = await requireSupabase().from("buying_guides").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

// ---------------------------------------------------------------------------
// Staff accounts — created and managed by the owner through the staff-admin
// Edge Function (service role stays server-side; the function re-checks that
// the caller is an active owner before touching auth.users).
// ---------------------------------------------------------------------------
async function invokeStaffAdmin<T>(payload: Record<string, unknown>): Promise<T> {
  const sb = requireSupabase();
  const { data, error } = await sb.functions.invoke("staff-admin", { body: payload });
  if (error) {
    let message = error.message || "Staff request failed.";
    const context = (error as { context?: Response }).context;
    if (context && typeof context.json === "function") {
      try {
        const body = (await context.clone().json()) as { error?: string; message?: string };
        message = body.error || body.message || message;
      } catch {
        /* keep generic message */
      }
    }
    throw new Error(message);
  }
  const result = (data ?? {}) as { error?: string } & T;
  if (result.error) throw new Error(result.error);
  return result;
}

export async function fetchStaffAccounts(): Promise<StaffAccount[]> {
  const result = await invokeStaffAdmin<{ accounts: StaffAccount[] }>({ action: "list" });
  return Array.isArray(result.accounts) ? result.accounts : [];
}

export async function createStaffAccount(input: StaffCreateInput): Promise<StaffAccount> {
  const result = await invokeStaffAdmin<{ account: StaffAccount }>({ action: "create", ...input });
  return result.account;
}

export async function updateStaffAccount(input: StaffUpdateInput): Promise<StaffAccount> {
  const result = await invokeStaffAdmin<{ account: StaffAccount }>({ action: "update", ...input });
  return result.account;
}

export async function deleteStaffAccount(userId: string): Promise<void> {
  await invokeStaffAdmin<{ ok: boolean }>({ action: "delete", userId });
}

export type { PaymentMethod };

export interface ManualOrderPayload {
  customer: {
    full_name: string;
    phone: string;
    email?: string;
    wilaya_code: string;
    city_id?: number;
    address: string;
  };
  delivery: { method: "home" | "relay" | "pickup" };
  items: { product_id: string; quantity: number }[];
  payment_method: string;
  payment_status: string;
  source: "phone" | "walk-in";
  status: "pending" | "confirmed";
  notes: string;
  delivery_fee_override?: number;
}

export interface ManualOrderResult {
  orderId: string;
  orderNumber: string;
  total: number;
  status: string;
  channel: string;
}

export async function createManualOrder(input: ManualOrderPayload): Promise<ManualOrderResult> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc("admin_create_order", { p_order: input });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as Record<string, any>;
  return {
    orderId: String(r.order_id),
    orderNumber: String(r.order_number),
    total: Number(r.total ?? 0),
    status: String(r.status || ""),
    channel: String(r.channel || input.source),
  };
}

export async function setOrderItemSerials(itemId: number, serials: string[]): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.rpc("admin_set_item_serials", { p_order_item_id: itemId, p_serials: serials });
  if (error) throw new Error(error.message);
}

export interface SupplierRow {
  id: string;
  name: string;
  phone: string;
  leadTimeDays: number;
  notes: string;
  isActive: boolean;
}

function mapSupplier(r: Record<string, any>): SupplierRow {
  return {
    id: String(r.id),
    name: String(r.name || ""),
    phone: String(r.phone || ""),
    leadTimeDays: Number(r.lead_time_days ?? 7),
    notes: String(r.notes || ""),
    isActive: Boolean(r.is_active),
  };
}

export async function fetchSuppliers(): Promise<SupplierRow[]> {
  const sb = requireSupabase();
  const { data, error } = await sb.from("suppliers").select("*").order("name", { ascending: true }).limit(500);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, any>[]).map(mapSupplier);
}

export async function createSupplier(input: { name: string; phone: string; leadTimeDays: number }): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.from("suppliers").insert({
    name: input.name.trim().slice(0, 120),
    phone: input.phone.trim().slice(0, 30),
    lead_time_days: Math.max(0, Math.min(180, Math.floor(input.leadTimeDays))),
  });
  if (error) throw new Error(error.message);
}

export async function setSupplierActive(id: string, isActive: boolean): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.from("suppliers").update({ is_active: isActive }).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteSupplier(id: string): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.from("suppliers").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export async function assignProductSupplier(productId: string, supplierId: string | null): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.from("products").update({ supplier_id: supplierId }).eq("id", productId).select("id");
  if (error) throw new Error(error.message);
}

export interface RmaAdminRow {
  id: string;
  reference: string;
  orderId: string;
  reason: string;
  status: string;
  customerNote: string;
  createdAt: string;
}

export async function fetchAdminRmaRequests(): Promise<RmaAdminRow[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from("rma_requests")
    .select("id,reference,order_id,reason,status,customer_note,created_at")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, any>[]).map((r) => ({
    id: String(r.id),
    reference: String(r.reference || ""),
    orderId: String(r.order_id || ""),
    reason: String(r.reason || ""),
    status: String(r.status || "requested"),
    customerNote: String(r.customer_note || ""),
    createdAt: String(r.created_at || ""),
  }));
}

export async function adminUpdateRmaStatus(id: string, status: string, customerNote: string): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.rpc("admin_update_rma_status", {
    p_id: id,
    p_status: status,
    p_customer_note: customerNote,
    p_internal_note: "",
  });
  if (error) throw new Error(error.message);
}

export async function runExpirySweep(): Promise<number> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc("admin_expire_stale_orders");
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

export async function fetchRecentOrderTick(): Promise<{ id: string; orderNumber: string; total: number }[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from("orders")
    .select("id,order_number,total,created_at")
    .order("created_at", { ascending: false })
    .limit(5);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, any>[]).map((r) => ({
    id: String(r.id),
    orderNumber: String(r.order_number || ""),
    total: Number(r.total ?? 0),
  }));
}

// ---------------------------------------------------------------------------
// Batch 4: Q&A moderation, price alerts, saved carts, fiscal docs, finance & COD remittances
// ---------------------------------------------------------------------------
export interface AdminQuestionRow {
  id: string;
  product_id: string;
  product_name: string;
  product_slug: string;
  author_name: string;
  phone: string;
  question: string;
  answer: string;
  status: "pending" | "answered" | "hidden";
  created_at: string;
  answered_at: string | null;
}

export async function fetchAdminQuestions(status = "all"): Promise<AdminQuestionRow[]> {
  const { data, error } = await requireSupabase().rpc("admin_list_questions", { p_status: status, p_limit: 200 });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as AdminQuestionRow[]) : [];
}

export async function answerQuestion(input: { id: string; answer: string; status: "pending" | "answered" | "hidden" }): Promise<void> {
  const { error } = await requireSupabase().rpc("admin_answer_question", {
    p_question_id: input.id,
    p_answer: input.answer,
    p_status: input.status,
  });
  if (error) throw new Error(error.message);
}

export interface PriceAlertRow {
  id: string;
  product_id: string;
  product_name: string;
  product_slug: string;
  phone: string;
  target_price: number | null;
  reference_price: number;
  current_price: number;
  stock: number;
  is_target_reached: boolean;
  status: "active" | "notified" | "cancelled";
  created_at: string;
}

export async function fetchPriceAlerts(status = "active"): Promise<PriceAlertRow[]> {
  const { data, error } = await requireSupabase().rpc("admin_list_price_alerts", { p_status: status, p_limit: 300 });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as PriceAlertRow[]) : [];
}

export async function markPriceAlertsNotified(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const { error } = await requireSupabase().rpc("admin_mark_price_alerts_notified", { p_ids: ids });
  if (error) throw new Error(error.message);
}

export interface SavedCartRow {
  id: string;
  phone: string;
  customer_name: string;
  item_count: number;
  product_names: string[];
  subtotal: number;
  status: "open" | "converted" | "archived";
  created_at: string;
  expires_at: string;
  cart_path: string;
}

export async function fetchSavedCarts(): Promise<SavedCartRow[]> {
  const { data, error } = await requireSupabase().rpc("admin_list_saved_carts", { p_limit: 200 });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as SavedCartRow[]) : [];
}

export async function archiveSavedCart(id: string): Promise<void> {
  const { error } = await requireSupabase().rpc("admin_archive_saved_cart", { p_id: id });
  if (error) throw new Error(error.message);
}

export async function fetchAdminOrderDocument(orderId: string, docType: "auto" | "invoice" | "quote" | "receipt" = "auto"): Promise<import("./orderDoc").OrderDocument> {
  const { data, error } = await requireSupabase().rpc("admin_get_order_document", { p_order_id: orderId, p_doc_type: docType });
  if (error) throw new Error(error.message);
  return data as import("./orderDoc").OrderDocument;
}

export interface FinanceMonthRow {
  month: string;
  revenue: number;
  orders: number;
  gross_profit: number;
  expenses: number;
  net_profit: number;
  by_category: Record<string, number>;
}

export interface FinanceReport {
  months: number;
  rows: FinanceMonthRow[];
  totals: { revenue: number; gross_profit: number; expenses: number; net_profit: number };
}

export async function fetchFinanceReport(months = 6): Promise<FinanceReport> {
  const { data, error } = await requireSupabase().rpc("get_finance_report", { p_months: months });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as Record<string, any>;
  return {
    months: Number(r.months ?? months),
    rows: Array.isArray(r.rows) ? r.rows.map((x: any) => ({
      month: String(x.month),
      revenue: Number(x.revenue || 0),
      orders: Number(x.orders || 0),
      gross_profit: Number(x.gross_profit || 0),
      expenses: Number(x.expenses || 0),
      net_profit: Number(x.net_profit || 0),
      by_category: (x.by_category && typeof x.by_category === "object") ? x.by_category : {},
    })) : [],
    totals: {
      revenue: Number(r.totals?.revenue ?? 0),
      gross_profit: Number(r.totals?.gross_profit ?? 0),
      expenses: Number(r.totals?.expenses ?? 0),
      net_profit: Number(r.totals?.net_profit ?? 0),
    },
  };
}

export interface ExpenseRow {
  id: string;
  expense_date: string;
  category: string;
  label: string;
  amount: number;
  notes: string;
}

export async function fetchExpenses(limit = 150): Promise<ExpenseRow[]> {
  const { data, error } = await requireSupabase()
    .from("expenses")
    .select("id,expense_date,category,label,amount,notes")
    .order("expense_date", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, any>[]).map((r) => ({
    id: String(r.id), expense_date: String(r.expense_date), category: String(r.category),
    label: String(r.label), amount: Number(r.amount), notes: String(r.notes || ""),
  }));
}

export async function createExpense(input: { expenseDate: string; category: string; label: string; amount: number; notes?: string }): Promise<void> {
  const { error } = await requireSupabase().from("expenses").insert({
    expense_date: input.expenseDate,
    category: input.category,
    label: input.label.trim(),
    amount: input.amount,
    notes: (input.notes || "").trim(),
  });
  if (error) throw new Error(error.message);
}

export async function deleteExpense(id: string): Promise<void> {
  const { error } = await requireSupabase().from("expenses").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export interface CodSummary {
  by_carrier: { carrier: string; unremitted_orders: number; unremitted_total: number }[];
  batches: {
    id: string; carrier: string; reference: string; expected_total: number; received_amount: number | null;
    fees_deducted: number; status: "pending" | "reconciled" | "discrepancy" | "cancelled";
    notes: string; received_at: string | null; created_at: string; orders_count: number; order_numbers: string[];
  }[];
}

export async function fetchCodSummary(): Promise<CodSummary> {
  const { data, error } = await requireSupabase().rpc("admin_cod_summary");
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as any;
  return { by_carrier: Array.isArray(r.by_carrier) ? r.by_carrier : [], batches: Array.isArray(r.batches) ? r.batches : [] };
}

export interface UnremittedOrder {
  id: string; order_number: string; total: number; carrier: string; delivered_at: string | null; customer_phone: string;
}

export async function fetchUnremittedCodOrders(carrier?: string): Promise<UnremittedOrder[]> {
  const { data, error } = await requireSupabase().rpc("admin_unremitted_cod_orders", { p_carrier: carrier || null });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as UnremittedOrder[]) : [];
}

export async function createRemittanceBatch(input: { carrier: string; orderIds: string[]; reference?: string; fees?: number; notes?: string }): Promise<void> {
  const { error } = await requireSupabase().rpc("admin_create_remittance", {
    p_carrier: input.carrier,
    p_order_ids: input.orderIds,
    p_reference: input.reference || "",
    p_fees: input.fees || 0,
    p_notes: input.notes || "",
  });
  if (error) throw new Error(error.message);
}

export async function recordRemittanceReceipt(input: { id: string; receivedAmount: number; fees: number; notes?: string }): Promise<void> {
  const { error } = await requireSupabase().rpc("admin_record_remittance_receipt", {
    p_remittance_id: input.id,
    p_received_amount: input.receivedAmount,
    p_fees: input.fees,
    p_notes: input.notes || "",
  });
  if (error) throw new Error(error.message);
}

export async function cancelRemittanceBatch(id: string): Promise<void> {
  const { error } = await requireSupabase().rpc("admin_cancel_remittance", { p_remittance_id: id });
  if (error) throw new Error(error.message);
}
