import { fetchAllRows, requirePublicSupabase, unwrap } from "./supabase";
import { isValidEmail, normalizeAlgerianPhone, stripControl } from "./security";
import {
  mapBrand,
  mapBuyingGuide,
  mapCategory,
  mapCity,
  mapHeroSlide,
  mapLegalPage,
  mapLegalPageLink,
  mapProduct,
  mapReview,
  mapSettings,
  mapWilaya,
} from "./mappers";
import type {
  Brand,
  BuyingGuide,
  Category,
  City,
  HeroSlide,
  Lang,
  LegalPage,
  LegalPageLink,
  PaymentMethod,
  PlaceOrderResult,
  RmaTicket,
  Product,
  PromoValidation,
  Review,
  StoreSettings,
  TrackedOrder,
  Wilaya,
} from "./types";

export interface StorefrontData {
  settings: StoreSettings;
  categories: Category[];
  brands: Brand[];
  products: Product[];
  slides: HeroSlide[];
  wilayas: Wilaya[];
  cities: City[];
  reviews: Review[];
  bestsellerIds: string[];
  legalPages: LegalPageLink[];
  guides: BuyingGuide[];
}

/** Store identity + settings only (used by the sign-in screen and admin shell). */
export async function fetchPublicSettings(): Promise<StoreSettings> {
  const res = await requirePublicSupabase().from("store_settings").select("*").eq("id", 1).limit(1);
  const row = unwrap(res)?.[0];
  if (!row) throw new Error("Store settings are missing. Run the database seed.");
  return mapSettings(row);
}

/**
 * Public column allowlists. Cost prices, low-stock thresholds and moderation
 * metadata are deliberately excluded from the anonymous API surface.
 */
export const PUBLIC_PRODUCT_COLUMNS =
  "id,sku,slug,name,brand_id,category_id,short_description,description,specs,attributes,price,compare_at_price,stock,image_url,gallery,use_cases,status,is_featured,is_new,warranty_months,weight_grams,sort_order,created_at,updated_at,preorder_enabled,preorder_eta_days,preorder_deposit";
export const PUBLIC_REVIEW_COLUMNS =
  "id,product_id,author_name,rating,title,body,status,is_verified,created_at";

export async function fetchStorefrontData(): Promise<StorefrontData> {
  const sb = requirePublicSupabase();
  const [
    settingsRes,
    categoriesRes,
    brandsRes,
    slidesRes,
    wilayasRes,
    reviews,
    cities,
    bestsellerRes,
    legalPagesRes,
    guidesRes,
  ] = await Promise.all([
    sb.from("store_settings").select("*").eq("id", 1).limit(1),
    sb.from("categories").select("*").eq("is_active", true).order("sort_order", { ascending: true }),
    sb.from("brands").select("*").eq("is_active", true).order("sort_order", { ascending: true }),
    sb.from("hero_slides").select("*").eq("is_active", true).order("sort_order", { ascending: true }),
    sb.from("wilayas").select("*").eq("is_active", true).order("sort_order", { ascending: true }),
    fetchAllRows<Record<string, unknown>>("product_reviews", (q) =>
      q
        .select(PUBLIC_REVIEW_COLUMNS)
        .eq("status", "approved")
        .order("created_at", { ascending: false }),
      1000,
      sb,
    ),
    fetchAllRows<Record<string, unknown>>("cities", (q) =>
      q.select("*").order("wilaya_code", { ascending: true }).order("sort_order", { ascending: true }),
      1000,
      sb,
    ),
    sb.rpc("get_bestseller_ids", { p_limit: 12 }),
    sb
      .from("legal_pages")
      .select("slug,title,updated_at")
      .eq("is_active", true)
      .order("sort_order", { ascending: true }),
    sb
      .from("buying_guides")
      .select("*")
      .eq("is_active", true)
      .order("sort_order", { ascending: true }),
  ]);

  const settingsRow = unwrap(settingsRes)?.[0];
  if (!settingsRow) throw new Error("Store settings are missing. Run the database seed.");
  const categories = unwrap(categoriesRes).map(mapCategory);
  const brands = unwrap(brandsRes).map(mapBrand);
  const categoryIds = new Set(categories.map((c) => c.id));
  const brandIds = new Set(brands.map((b) => b.id));

  const products = await fetchAllRows<Record<string, unknown>>("products", (q) =>
    q
      .select(PUBLIC_PRODUCT_COLUMNS)
      .eq("status", "active")
      .order("sort_order", { ascending: true }),
    1000,
    sb,
  ).then((rows) =>
    rows
      .map(mapProduct)
      .filter((p) => categoryIds.has(p.categoryId) && brandIds.has(p.brandId)),
  );
  const productIds = new Set(products.map((p) => p.id));
  const slides = unwrap(slidesRes)
    .map(mapHeroSlide)
    .filter((s) => productIds.has(s.productId));
  const wilayas = unwrap(wilayasRes).map(mapWilaya);

  return {
    settings: mapSettings(settingsRow),
    categories,
    brands,
    products,
    slides,
    wilayas,
    cities: cities.map(mapCity),
    reviews: reviews.map(mapReview),
    bestsellerIds: Array.isArray(bestsellerRes.data) ? (bestsellerRes.data as string[]) : [],
    legalPages: unwrap(legalPagesRes).map(mapLegalPageLink),
    guides: unwrap(guidesRes).map(mapBuyingGuide),
  };
}

/** Full legal page content for /legal/:slug. */
export async function fetchLegalPage(slug: string): Promise<LegalPage | null> {
  const clean = stripControl(slug, 60).toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(clean)) return null;
  const res = await requirePublicSupabase()
    .from("legal_pages")
    .select("*")
    .eq("slug", clean)
    .eq("is_active", true)
    .limit(1);
  const row = unwrap(res)?.[0];
  return row ? mapLegalPage(row) : null;
}

export async function validatePromotion(
  code: string,
  items: { product_id: string; quantity: number }[],
  pPhone?: string | null,
): Promise<PromoValidation> {
  const sb = requirePublicSupabase();
  const cleanCode = stripControl(code, 24).toUpperCase();
  if (!cleanCode) throw new Error("Enter a promo code.");
  const cleanItems = items.slice(0, 25).map((item) => ({
    product_id: item.product_id,
    quantity: Math.max(1, Math.min(50, Math.floor(Number(item.quantity) || 1))),
  }));
  const { data, error } = await sb.rpc("validate_promotion", { p_code: cleanCode, p_items: cleanItems, ...(pPhone ? { p_phone: pPhone } : {}) });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as Record<string, unknown>;
  return {
    valid: Boolean(r.valid),
    code: r.code as string | undefined,
    name: r.name as string | undefined,
    discount_type: r.discount_type as PromoValidation["discount_type"],
    discount_value: r.discount_value !== undefined ? Number(r.discount_value) : undefined,
    discount_total: r.discount_total !== undefined ? Number(r.discount_total) : undefined,
    message: String(r.message ?? "Promo code could not be applied."),
  };
}

export interface PlaceOrderInput {
  customer: {
    full_name: string;
    phone: string;
    email?: string;
    wilaya_code: string;
    city_id?: number | null;
    address: string;
  };
  delivery: { method: "home" | "relay" | "pickup" };
  items: { product_id: string; quantity: number }[];
  promo_code?: string | null;
  payment_method: PaymentMethod;
  notes?: string;
  /** Client-generated key so retries / double submits return the same order. */
  idempotency_key?: string;
}

export async function placeOrder(payload: PlaceOrderInput): Promise<PlaceOrderResult> {
  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("place_order", { p_payload: payload });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as Record<string, unknown>;
  return {
    orderId: String(r.order_id),
    orderNumber: String(r.order_number),
    customerId: String(r.customer_id),
    subtotal: Number(r.subtotal),
    discountTotal: Number(r.discount_total),
    deliveryFee: Number(r.delivery_fee),
    total: Number(r.total),
    status: r.status as PlaceOrderResult["status"],
    paymentMethod: r.payment_method as PaymentMethod,
    paymentStatus: r.payment_status as PlaceOrderResult["paymentStatus"],
    createdAt: String(r.created_at),
  };
}

export async function trackOrder(orderNumber: string, phone: string): Promise<TrackedOrder | null> {
  const sb = requirePublicSupabase();
  const cleanNumber = stripControl(orderNumber, 32).toUpperCase();
  const cleanPhone = normalizeAlgerianPhone(phone);
  if (!/^NP-[0-9]{4}-[A-Z0-9]{5,10}$/.test(cleanNumber) || !cleanPhone) return null;
  const { data, error } = await sb.rpc("track_order", {
    p_order_number: cleanNumber,
    p_phone: cleanPhone,
  });
  if (error) throw new Error(error.message);
  if (!data) return null;
  const r = data as Record<string, any>;
  return {
    orderNumber: r.order_number,
    status: r.status,
    paymentStatus: r.payment_status,
    paymentMethod: r.payment_method,
    wilayaName: r.wilaya_name,
    cityName: r.city_name,
    deliveryMethod: r.delivery_method,
    subtotal: Number(r.subtotal),
    discountTotal: Number(r.discount_total),
    deliveryFee: Number(r.delivery_fee),
    total: Number(r.total),
    promoCode: r.promo_code ?? null,
    carrier: String(r.carrier ?? ""),
    trackingNumber: String(r.tracking_number ?? ""),
    createdAt: r.created_at,
    updatedAt: r.updated_at ?? r.created_at,
    shippedAt: r.shipped_at ?? null,
    deliveredAt: r.delivered_at ?? null,
    deliveryDaysMin: Number(r.delivery_days_min ?? 2),
    deliveryDaysMax: Number(r.delivery_days_max ?? 5),
    items: (r.items ?? []).map((i: Record<string, any>) => ({
      id: i.id !== undefined && i.id !== null ? Number(i.id) : undefined,
      productId: i.product_id ? String(i.product_id) : undefined,
      product_name: i.product_name,
      product_brand: i.product_brand,
      image_url: i.image_url ?? null,
      unit_price: Number(i.unit_price),
      quantity: Number(i.quantity),
      line_total: Number(i.line_total),
    })),
    events: (r.events ?? []).map((e: Record<string, any>) => ({
      status: e.status ?? null,
      note: String(e.note ?? ""),
      created_at: e.created_at,
    })),
  };
}

export async function cancelGuestOrder(
  orderNumber: string,
  phone: string,
): Promise<{ ok: boolean; message?: string }> {
  const cleanNumber = stripControl(orderNumber, 32).toUpperCase();
  const cleanPhone = normalizeAlgerianPhone(phone);
  if (!/^NP-[0-9]{4}-[A-Z0-9]{5,10}$/.test(cleanNumber) || !cleanPhone) {
    return { ok: false, message: "Check the order number and phone number." };
  }
  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("cancel_guest_order", {
    p_order_number: cleanNumber,
    p_phone: cleanPhone,
  });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as { ok?: boolean; message?: string };
  return { ok: Boolean(r.ok), message: r.message };
}

export async function requestRestockAlert(
  productId: string,
  phone: string,
): Promise<{ alreadyRegistered: boolean; alreadyInStock: boolean }> {
  const cleanPhone = normalizeAlgerianPhone(phone);
  if (!cleanPhone) throw new Error("Enter a valid Algerian mobile number (0X XX XX XX XX).");
  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("request_restock_alert", {
    p_product_id: productId,
    p_phone: cleanPhone,
  });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as { already_registered?: boolean; already_in_stock?: boolean };
  return {
    alreadyRegistered: Boolean(r.already_registered),
    alreadyInStock: Boolean(r.already_in_stock),
  };
}

export async function subscribeNewsletter(email: string, locale: Lang, source = "footer"): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (!isValidEmail(cleanEmail)) throw new Error("Please enter a valid email address.");
  const cleanSource = ["footer", "checkout", "admin"].includes(source) ? source : "footer";
  const sb = requirePublicSupabase();
  const { error } = await sb.rpc("subscribe_newsletter", {
    p_email: cleanEmail,
    p_locale: locale,
    p_source: cleanSource,
  });
  if (error) throw new Error(error.message);
}

export async function submitReview(input: {
  productId: string;
  authorName: string;
  rating: number;
  title: string;
  body: string;
  orderNumber?: string;
  phone?: string;
}): Promise<{ isVerified: boolean }> {
  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("submit_review", {
    p_product_id: input.productId,
    p_author_name: stripControl(input.authorName, 80),
    p_rating: Math.max(1, Math.min(5, Math.floor(Number(input.rating) || 5))),
    p_title: stripControl(input.title, 120),
    p_body: stripControl(input.body, 1500),
    p_order_number: input.orderNumber ? stripControl(input.orderNumber, 32).toUpperCase() : null,
    p_phone: input.phone ? normalizeAlgerianPhone(input.phone) : null,
  });
  if (error) throw new Error(error.message);
  return { isVerified: Boolean((data as Record<string, unknown>)?.is_verified) };
}

export async function requestRma(input: {
  orderNumber: string;
  phone: string;
  orderItemId: number;
  reason: string;
}): Promise<{ reference: string }> {
  const cleanNumber = stripControl(input.orderNumber, 32).toUpperCase();
  const cleanPhone = normalizeAlgerianPhone(input.phone);
  if (!/^NP-[0-9]{4}-[A-Z0-9]{5,10}$/.test(cleanNumber) || !cleanPhone) {
    throw new Error("Check the order number and phone number.");
  }
  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("request_rma", {
    p_order_number: cleanNumber,
    p_phone: cleanPhone,
    p_order_item_id: input.orderItemId,
    p_reason: stripControl(input.reason, 1000),
  });
  if (error) throw new Error(error.message);
  return { reference: String((data as Record<string, unknown>)?.reference || "") };
}

export async function trackRma(orderNumber: string, phone: string): Promise<RmaTicket[]> {
  const cleanNumber = stripControl(orderNumber, 32).toUpperCase();
  const cleanPhone = normalizeAlgerianPhone(phone);
  if (!/^NP-[0-9]{4}-[A-Z0-9]{5,10}$/.test(cleanNumber) || !cleanPhone) return [];
  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("track_rma", { p_order_number: cleanNumber, p_phone: cleanPhone });
  if (error) throw new Error(error.message);
  return ((Array.isArray(data) ? data : []) as Record<string, any>[]).map((r) => ({
    reference: String(r.reference || ""),
    orderItemId: r.order_item_id != null ? Number(r.order_item_id) : null,
    productName: String(r.product_name || ""),
    reason: String(r.reason || ""),
    status: String(r.status || "requested"),
    customerNote: String(r.customer_note || ""),
    createdAt: String(r.created_at || ""),
  }));
}

export interface ProductQuestionPublic {
  id: string;
  author_name: string;
  question: string;
  answer: string;
  answered_at: string | null;
  created_at: string;
}

export async function fetchProductQuestions(productId: string): Promise<ProductQuestionPublic[]> {
  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("get_product_questions", { p_product_id: productId, p_limit: 30 });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as ProductQuestionPublic[]) : [];
}

export async function submitProductQuestion(input: { productId: string; authorName: string; question: string; phone?: string }): Promise<void> {
  const sb = requirePublicSupabase();
  const { error } = await sb.rpc("submit_product_question", {
    p_product_id: input.productId,
    p_author_name: input.authorName,
    p_question: input.question,
    p_phone: input.phone || "",
  });
  if (error) throw new Error(error.message);
}

export async function requestPriceAlert(input: { productId: string; phone: string; targetPrice?: number | null }): Promise<void> {
  const sb = requirePublicSupabase();
  const { error } = await sb.rpc("request_price_alert", {
    p_product_id: input.productId,
    p_phone: input.phone,
    p_target_price: input.targetPrice ?? null,
  });
  if (error) throw new Error(error.message);
}

export async function saveCartSnapshot(input: { phone: string; customerName?: string; items: { product_id: string; quantity: number }[] }): Promise<{
  token: string;
  cartPath: string;
  subtotal: number;
  expiresAt: string;
}> {
  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("save_cart_snapshot", {
    p_phone: input.phone,
    p_customer_name: input.customerName || "",
    p_items: input.items,
  });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as Record<string, unknown>;
  return {
    token: String(r.token || ""),
    cartPath: String(r.cart_path || ""),
    subtotal: Number(r.subtotal || 0),
    expiresAt: String(r.expires_at || ""),
  };
}

export async function fetchSavedCartByToken(token: string): Promise<{ found: boolean; items: { id: string; quantity: number }[] }> {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return { found: false, items: [] };
  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("get_saved_cart", { p_token: token });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as Record<string, unknown>;
  if (!r.found) return { found: false, items: [] };
  const items = Array.isArray(r.items) ? (r.items as { id: string; quantity: number }[]) : [];
  return { found: true, items };
}

export async function fetchGuestInvoice(orderNumber: string, phone: string, docType: "auto" | "invoice" | "quote" | "receipt" = "auto") {
  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("get_guest_invoice", {
    p_order_number: orderNumber,
    p_phone: phone,
    p_doc_type: docType,
  });
  if (error) throw new Error(error.message);
  return data as import("./orderDoc").OrderDocument;
}

export async function unsubscribeNewsletter(token: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return false;
  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("unsubscribe_newsletter", { p_token: token });
  if (error) throw new Error(error.message);
  return Boolean((data as Record<string, unknown> | null)?.ok);
}
