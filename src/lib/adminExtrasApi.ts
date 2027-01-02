import { requireSupabase } from "./supabase";
import type {
  PaymentMethod,
  PrebuiltUpgradeOption,
  ServiceItem,
  StockForecastResult,
  TradeInRequest,
} from "./types";

function unwrap<T>(data: unknown, error: { message: string } | null): T {
  if (error) throw new Error(error.message);
  return data as T;
}

function mapTradeInRow(r: Record<string, unknown>): TradeInRequest {
  return {
    id: String(r.id),
    reference: String(r.reference || ""),
    full_name: String(r.full_name || ""),
    phone: String(r.phone || ""),
    item_type: String(r.item_type || "other"),
    brand_model: String(r.brand_model || ""),
    condition_grade: (r.condition_grade || "used_working") as TradeInRequest["condition_grade"],
    age_text: String(r.age_text || ""),
    defects: String(r.defects || ""),
    images: Array.isArray(r.images) ? (r.images as string[]) : [],
    status: (r.status || "submitted") as TradeInRequest["status"],
    offer_amount: r.offer_amount !== null && r.offer_amount !== undefined ? Number(r.offer_amount) : null,
    offer_promo_code: r.offer_promo_code ? String(r.offer_promo_code) : null,
    customer_note: String(r.customer_note || ""),
    internal_note: String(r.internal_note || ""),
    created_at: String(r.created_at || ""),
    updated_at: String(r.updated_at || ""),
  };
}

/* ---------------- Trade-in requests ---------------- */

export async function fetchTradeIns(status = ""): Promise<TradeInRequest[]> {
  const { data, error } = await requireSupabase().rpc("admin_list_trade_ins", {
    p_status: status,
    p_limit: 200,
  });
  const rows = unwrap<Record<string, unknown>[]>(data, error) || [];
  return rows.map(mapTradeInRow);
}

export async function updateTradeInRequest(input: {
  id: string;
  status?: string | null;
  offerAmount?: number | null;
  customerNote?: string | null;
  internalNote?: string | null;
  issuePromo?: boolean;
}): Promise<TradeInRequest> {
  const { data, error } = await requireSupabase().rpc("admin_update_trade_in", {
    p_id: input.id,
    p_status: input.status ?? null,
    p_offer_amount: input.offerAmount ?? null,
    p_customer_note: input.customerNote ?? null,
    p_internal_note: input.internalNote ?? null,
    p_issue_promo: Boolean(input.issuePromo),
  });
  return mapTradeInRow(unwrap<Record<string, unknown>>(data, error));
}

/* ---------------- Prebuilt upgrade options ---------------- */

export interface PrebuiltUpgradeDraft {
  slotLabel: string;
  label: string;
  componentProductId: string | null;
  priceDelta: number;
  isDefault: boolean;
  isActive: boolean;
  sortOrder: number;
}

function mapUpgradeRow(r: Record<string, unknown>): PrebuiltUpgradeOption {
  return {
    id: String(r.id),
    productId: String(r.product_id),
    slotLabel: String(r.slot_label || ""),
    label: String(r.label || ""),
    componentProductId: r.component_product_id ? String(r.component_product_id) : null,
    priceDelta: Number(r.price_delta) || 0,
    isDefault: Boolean(r.is_default),
    sortOrder: Number(r.sort_order) || 0,
    isActive: r.is_active !== false,
  };
}

export async function listPrebuiltUpgradesAdmin(productId: string): Promise<PrebuiltUpgradeOption[]> {
  const { data, error } = await requireSupabase()
    .from("product_upgrade_options")
    .select("*")
    .eq("product_id", productId)
    .order("sort_order", { ascending: true });
  if (error) return [];
  return ((data || []) as Record<string, unknown>[]).map(mapUpgradeRow);
}

export async function savePrebuiltUpgradesAdmin(
  productId: string,
  options: PrebuiltUpgradeDraft[],
): Promise<PrebuiltUpgradeOption[]> {
  const payload = options.map((o, idx) => ({
    slot_label: o.slotLabel,
    label: o.label,
    component_product_id: o.componentProductId || null,
    price_delta: Math.round(Math.max(0, Number(o.priceDelta) || 0) * 100) / 100,
    is_default: Boolean(o.isDefault),
    sort_order: o.sortOrder ?? idx,
    is_active: o.isActive !== false,
  }));
  const { data, error } = await requireSupabase().rpc("admin_save_prebuilt_upgrades", {
    p_product_id: productId,
    p_options: payload,
  });
  const rows = unwrap<Record<string, unknown>[]>(data, error) || [];
  return rows.map(mapUpgradeRow);
}

/* ---------------- Service catalog ---------------- */

export async function listServiceCatalogAdmin(): Promise<ServiceItem[]> {
  const { data, error } = await requireSupabase()
    .from("service_catalog")
    .select("code,name,price,is_active,sort_order")
    .order("sort_order", { ascending: true });
  if (error) return [];
  return ((data || []) as Record<string, unknown>[]).map((r) => {
    const n = (r.name && typeof r.name === "object" ? r.name : {}) as Record<string, unknown>;
    return {
      code: String(r.code || ""),
      name: { fr: String(n.fr || ""), en: String(n.en || ""), ar: String(n.ar || "") },
      price: Number(r.price) || 0,
      isActive: r.is_active !== false,
      sortOrder: Number(r.sort_order) || 0,
    };
  });
}

export async function saveServiceCatalogAdmin(services: ServiceItem[]): Promise<ServiceItem[]> {
  const payload = services.map((s) => ({
    code: s.code,
    name: s.name,
    price: s.price,
    is_active: s.isActive,
    sort_order: s.sortOrder,
  }));
  const { data, error } = await requireSupabase().rpc("admin_save_service_catalog", {
    p_services: payload,
  });
  const rows = unwrap<Record<string, unknown>[]>(data, error) || [];
  return rows.map((r) => {
    const n = (r.name && typeof r.name === "object" ? r.name : {}) as Record<string, unknown>;
    return {
      code: String(r.code || ""),
      name: { fr: String(n.fr || ""), en: String(n.en || ""), ar: String(n.ar || "") },
      price: Number(r.price) || 0,
      isActive: r.is_active !== false,
      sortOrder: Number(r.sort_order) || 0,
    };
  });
}

/* ---------------- Delivery extras, finance tag, assembly photos ---------------- */

export interface DeliveryExtrasInput {
  landmark?: string;
  time_slot?: string;
  cash_tendered?: number | null;
  parcel_count?: number;
  fragile?: boolean;
}

export async function updateOrderDeliveryExtras(orderId: string, delivery: DeliveryExtrasInput) {
  const { data, error } = await requireSupabase().rpc("admin_update_order_delivery_extras", {
    p_order_id: orderId,
    p_delivery: delivery,
  });
  return unwrap<Record<string, unknown>>(data, error);
}

export async function setOrderFinanceDetails(input: {
  orderId: string;
  paymentMethod?: PaymentMethod | string | null;
  bank?: string | null;
  dossierRef?: string | null;
}) {
  const { data, error } = await requireSupabase().rpc("admin_set_order_finance_details", {
    p_order_id: input.orderId,
    p_payment_method: input.paymentMethod ?? null,
    p_bank: input.bank ?? null,
    p_dossier_ref: input.dossierRef ?? null,
  });
  return unwrap<Record<string, unknown>>(data, error);
}

export async function setOrderAssemblyPhotos(orderId: string, urls: string[]): Promise<string[]> {
  const { data, error } = await requireSupabase().rpc("admin_set_order_assembly_photos", {
    p_order_id: orderId,
    p_urls: urls,
  });
  const r = unwrap<Record<string, unknown>>(data, error);
  return Array.isArray(r.assembly_photos) ? (r.assembly_photos as string[]) : urls;
}

/** Compresses staff photos to WebP <= 2 MB and uploads them into media bucket folder assembly/<orderId>/. */
export async function uploadAssemblyPhotos(files: File[], orderId: string): Promise<string[]> {
  if (!files.length) return [];
  const { fileToWebp } = await import("./image");
  const sb = requireSupabase();
  const urls: string[] = [];
  for (const file of files.slice(0, 6)) {
    let p = await fileToWebp(file, { shape: "wide", maxSize: 1600, quality: 0.82 });
    if (p.blob.size > 2 * 1024 * 1024) p = await fileToWebp(file, { shape: "wide", maxSize: 1200, quality: 0.7 });
    const path = `assembly/${orderId}/${crypto.randomUUID()}.webp`;
    const up = await sb.storage.from("media").upload(path, p.blob, { contentType: "image/webp", upsert: false });
    if (up.error) throw new Error(up.error.message || "Assembly photo upload failed.");
    urls.push(sb.storage.from("media").getPublicUrl(path).data.publicUrl);
  }
  return urls;
}

/* ---------------- Reviews gallery & stock velocity forecast ---------------- */

export async function setReviewGalleryFeatured(reviewId: string, featured: boolean) {
  const { data, error } = await requireSupabase().rpc("admin_set_review_gallery_featured", {
    p_review_id: reviewId,
    p_featured: featured,
  });
  return unwrap<{ featured_in_gallery: boolean }>(data, error);
}

export async function getStockVelocityForecast(days = 30, horizonDays = 14): Promise<StockForecastResult> {
  const { data, error } = await requireSupabase().rpc("get_stock_velocity_forecast", {
    p_days: days,
    p_horizon_days: horizonDays,
  });
  return unwrap<StockForecastResult>(data, error);
}
