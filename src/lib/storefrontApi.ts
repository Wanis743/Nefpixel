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
  BundleComponentInfo,
  PriceTier,
  ProductVariant,
  ServiceItem,
  PrebuiltUpgradeOption,
  PublicQuestionItem,
  SerialWarrantyResult,
  StorefrontCapabilities,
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
  serviceCatalog: ServiceItem[];
  capabilities: StorefrontCapabilities;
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

const PUBLIC_VARIANT_COLUMNS =
  "id,product_id,label,options,sku,barcode,gtin,price,compare_at_price,stock,image_url,sort_order,is_active";

async function optionalRows<T>(fn: () => Promise<T[]>): Promise<T[] | null> {
  try {
    return await fn();
  } catch {
    // Table or column not deployed yet on this environment: feature stays disabled gracefully.
    return null;
  }
}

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
    variantRowsOpt,
    tierRowsOpt,
    bundleRowsOpt,
    productIdentifiersOpt,
    reviewImagesOpt,
    serviceCatalogOpt,
    upgradeRowsOpt,
    reviewFlagsOpt,
    productCondOpt,
  ] = await Promise.all([
    sb.from("store_settings").select("*").eq("id", 1).limit(1),
    sb.from("categories").select("*").eq("is_active", true).order("sort_order", { ascending: true }),
    sb.from("brands").select("*").eq("is_active", true).order("sort_order", { ascending: true }),
    sb.from("hero_slides").select("*").eq("is_active", true).order("sort_order", { ascending: true }),
    sb.from("wilayas").select("*").eq("is_active", true).order("sort_order", { ascending: true }),
    fetchAllRows<Record<string, unknown>>("product_reviews", (q) =>
      q.select(PUBLIC_REVIEW_COLUMNS).eq("status", "approved").order("created_at", { ascending: false }),
      1000,
      sb,
    ),
    fetchAllRows<Record<string, unknown>>("cities", (q) =>
      q.select("*").order("wilaya_code", { ascending: true }).order("sort_order", { ascending: true }),
      1000,
      sb,
    ),
    sb.rpc("get_bestseller_ids", { p_limit: 12 }),
    sb.from("legal_pages").select("slug,title,updated_at").eq("is_active", true).order("sort_order", { ascending: true }),
    sb.from("buying_guides").select("*").eq("is_active", true).order("sort_order", { ascending: true }),
    optionalRows(() =>
      fetchAllRows<Record<string, unknown>>(
        "product_variants",
        (q) => q.select(PUBLIC_VARIANT_COLUMNS).eq("is_active", true).order("sort_order", { ascending: true }),
        1000,
        sb,
      ),
    ),
    optionalRows(() =>
      fetchAllRows<Record<string, unknown>>("product_price_tiers", (q) =>
        q.select("product_id,min_qty,unit_price").order("min_qty", { ascending: true }),
        1000,
        sb,
      ),
    ),
    optionalRows(() =>
      fetchAllRows<Record<string, unknown>>("product_bundle_items", (q) =>
        q.select("bundle_product_id,component_product_id,quantity"),
        1000,
        sb,
      ),
    ),
    optionalRows(() =>
      fetchAllRows<Record<string, unknown>>("products", (q) =>
        q.select("id,gtin,mpn,barcode,is_bundle").eq("status", "active"),
        1000,
        sb,
      ),
    ),
    optionalRows(() =>
      fetchAllRows<Record<string, unknown>>("product_reviews", (q) =>
        q.select("id,images").eq("status", "approved"),
        1000,
        sb,
      ),
    ),
    optionalRows(() =>
      fetchAllRows<Record<string, unknown>>("service_catalog", (q) =>
        q.select("code,name,price,is_active,sort_order").eq("is_active", true).order("sort_order", { ascending: true }),
        100,
        sb,
      ),
    ),
    optionalRows(() =>
      fetchAllRows<Record<string, unknown>>("product_upgrade_options", (q) =>
        q.select("id,product_id,slot_label,label,component_product_id,price_delta,is_default,sort_order,is_active").eq("is_active", true).order("sort_order", { ascending: true }),
        1000,
        sb,
      ),
    ),
    optionalRows(() =>
      fetchAllRows<Record<string, unknown>>("product_reviews", (q) =>
        q.select("id,helpful_count,featured_in_gallery").eq("status", "approved"),
        1000,
        sb,
      ),
    ),
    optionalRows(() =>
      fetchAllRows<Record<string, unknown>>("products", (q) =>
        q.select("id,condition_grade").eq("status", "active"),
        1000,
        sb,
      ),
    ),
  ]);

  const settingsRow = unwrap(settingsRes)?.[0];
  if (!settingsRow) throw new Error("Store settings are missing. Run the database seed.");
  const categories = unwrap(categoriesRes).map(mapCategory);
  const brands = unwrap(brandsRes).map(mapBrand);
  const categoryIds = new Set(categories.map((c) => c.id));
  const brandIds = new Set(brands.map((b) => b.id));

  const products = await fetchAllRows<Record<string, unknown>>("products", (q) =>
    q.select(PUBLIC_PRODUCT_COLUMNS).eq("status", "active").order("sort_order", { ascending: true }),
    1000,
    sb,
  ).then((rows) => rows.map(mapProduct).filter((p) => categoryIds.has(p.categoryId) && brandIds.has(p.brandId)));

  // Merge optional product identifier columns when present in the schema.
  const identifierById = new Map<string, Record<string, unknown>>();
  for (const r of productIdentifiersOpt || []) identifierById.set(String(r.id), r);
  for (const p of products) {
    const ex = identifierById.get(p.id);
    if (ex) {
      p.gtin = String(ex.gtin || "");
      p.mpn = String(ex.mpn || "");
      p.barcode = String(ex.barcode || "");
      p.isBundle = Boolean(ex.is_bundle);
    }
  }

  const variantsByProduct = new Map<string, ProductVariant[]>();
  for (const r of variantRowsOpt || []) {
    const pid = String(r.product_id);
    const v: ProductVariant = {
      id: String(r.id),
      productId: pid,
      label: String(r.label || ""),
      options: r.options && typeof r.options === "object" ? (r.options as Record<string, string>) : {},
      sku: String(r.sku || ""),
      barcode: String(r.barcode || ""),
      gtin: String(r.gtin || ""),
      price: Number(r.price) || 0,
      compareAtPrice: r.compare_at_price !== null && r.compare_at_price !== undefined ? Number(r.compare_at_price) : null,
      stock: Number(r.stock) || 0,
      imageUrl: r.image_url ? String(r.image_url) : null,
      sortOrder: Number(r.sort_order) || 0,
      isActive: Boolean(r.is_active),
    };
    const arr = variantsByProduct.get(pid) || [];
    arr.push(v);
    variantsByProduct.set(pid, arr);
  }

  const tiersByProduct = new Map<string, PriceTier[]>();
  for (const r of tierRowsOpt || []) {
    const pid = String(r.product_id);
    const arr = tiersByProduct.get(pid) || [];
    arr.push({ minQty: Number(r.min_qty) || 0, unitPrice: Number(r.unit_price) || 0 });
    tiersByProduct.set(pid, arr);
  }

  const productById = new Map(products.map((p) => [p.id, p]));
  const bundlesByProduct = new Map<string, BundleComponentInfo[]>();
  for (const r of bundleRowsOpt || []) {
    const bid = String(r.bundle_product_id);
    const cid = String(r.component_product_id);
    const comp = productById.get(cid);
    const arr = bundlesByProduct.get(bid) || [];
    arr.push({
      productId: cid,
      quantity: Number(r.quantity) || 1,
      name: comp?.name,
      sku: comp?.sku,
      price: comp?.price,
      stock: comp?.stock,
      imageUrl: comp?.imageUrl ?? null,
    });
    bundlesByProduct.set(bid, arr);
  }

  for (const p of products) {
    p.variants = (variantsByProduct.get(p.id) || []).sort((a, b) => a.sortOrder - b.sortOrder);
    p.priceTiers = (tiersByProduct.get(p.id) || []).sort((a, b) => a.minQty - b.minQty);
    const bItems = bundlesByProduct.get(p.id) || [];
    if (bItems.length) p.isBundle = true;
    p.bundleItems = bItems;
  }

  const condById = new Map<string, string>();
  for (const r of productCondOpt || []) condById.set(String(r.id), String(r.condition_grade || 'new'));
  const upgradeRowsByProduct = new Map<string, PrebuiltUpgradeOption[]>();
  for (const r of upgradeRowsOpt || []) {
    const pid = String(r.product_id);
    const item: PrebuiltUpgradeOption = {
      id: String(r.id), productId: pid, slotLabel: String(r.slot_label || ''), label: String(r.label || ''),
      componentProductId: r.component_product_id ? String(r.component_product_id) : null,
      priceDelta: Number(r.price_delta) || 0, isDefault: Boolean(r.is_default), sortOrder: Number(r.sort_order) || 0,
      isActive: r.is_active !== false,
      componentSku: r.component_product_id ? productById.get(String(r.component_product_id))?.sku : undefined,
    };
    const arr = upgradeRowsByProduct.get(pid) || [];
    arr.push(item);
    upgradeRowsByProduct.set(pid, arr);
  }
  for (const p of products) {
    p.conditionGrade = (condById.get(p.id) as Product['conditionGrade']) || p.conditionGrade || 'new';
    p.prebuiltUpgrades = (upgradeRowsByProduct.get(p.id) || []).sort((a, b) => a.sortOrder - b.sortOrder);
  }


  const reviewImageMap = new Map<string, string[]>();
  for (const r of reviewImagesOpt || []) {
    if (Array.isArray(r.images)) reviewImageMap.set(String(r.id), r.images.map(String).filter(Boolean).slice(0, 4));
  }

  const productIds = new Set(products.map((p) => p.id));
  const slides = unwrap(slidesRes).map(mapHeroSlide).filter((s) => productIds.has(s.productId));
  const wilayas = unwrap(wilayasRes).map(mapWilaya);
  const reviewFlagMap = new Map<string, { helpfulCount: number; featuredInGallery: boolean }>();
  for (const r of reviewFlagsOpt || []) {
    reviewFlagMap.set(String(r.id), { helpfulCount: Number(r.helpful_count) || 0, featuredInGallery: Boolean(r.featured_in_gallery) });
  }
  const mappedReviews = reviews
    .map(mapReview)
    .map((r) => ({ ...r, images: reviewImageMap.get(r.id) || [], helpfulCount: reviewFlagMap.get(r.id)?.helpfulCount ?? r.helpfulCount ?? 0, featuredInGallery: reviewFlagMap.get(r.id)?.featuredInGallery ?? false }));

  const capabilities: StorefrontCapabilities = {
    marketingCookies: Boolean(variantRowsOpt && productIdentifiersOpt),
    photoReviews: Boolean(reviewImagesOpt),
    timbre: settingsRow.timbre_enabled !== undefined,
    newsletterCampaigns: Boolean(variantRowsOpt),
    services: Boolean(serviceCatalogOpt && serviceCatalogOpt.length > 0),
    prebuiltUpgrades: Boolean(upgradeRowsOpt),
  };
  const serviceCatalog: ServiceItem[] = (serviceCatalogOpt || []).map((r) => {
    const nm = (r.name && typeof r.name === 'object' ? r.name : {}) as Record<string, unknown>;
    return {
      code: String(r.code || ''),
      name: { fr: String(nm.fr || ''), en: String(nm.en || ''), ar: String(nm.ar || '') },
      price: Number(r.price) || 0, isActive: r.is_active !== false, sortOrder: Number(r.sort_order) || 0,
    };
  });

  return {
    settings: mapSettings(settingsRow),
    categories,
    brands,
    products,
    slides,
    wilayas,
    cities: cities.map(mapCity),
    reviews: mappedReviews,
    bestsellerIds: Array.isArray(bestsellerRes.data) ? (bestsellerRes.data as string[]) : [],
    legalPages: unwrap(legalPagesRes).map(mapLegalPageLink),
    guides: unwrap(guidesRes).map(mapBuyingGuide),
    serviceCatalog,
    capabilities,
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
  items: { product_id: string; quantity: number; variant_id?: string | null }[],
  pPhone?: string | null,
): Promise<PromoValidation> {
  const sb = requirePublicSupabase();
  const cleanCode = stripControl(code, 24).toUpperCase();
  if (!cleanCode) throw new Error("Enter a promo code.");
  const cleanItems = items.slice(0, 25).map((item) => ({
    product_id: item.product_id,
    quantity: Math.max(1, Math.min(50, Math.floor(Number(item.quantity) || 1))),
    ...(item.variant_id ? { variant_id: item.variant_id } : {}),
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
  delivery: {
    method: 'home' | 'relay' | 'pickup';
    landmark?: string; time_slot?: string; cash_tendered?: number | null; parcel_count?: number; fragile?: boolean;
  };
  items: { product_id: string; quantity: number; variant_id?: string | null; upgrade_option_ids?: string[] }[];
  services?: string[];
  promo_code?: string | null;
  payment_method: PaymentMethod;
  notes?: string;
  /** Client-generated key so retries / double submits return the same order. */
  idempotency_key?: string;
  fbp?: string;
  fbc?: string;
}

export async function placeOrder(
  payload: PlaceOrderInput,
  opts?: { allowMarketingCookies?: boolean },
): Promise<PlaceOrderResult> {
  const sb = requirePublicSupabase();
  const cleanItems = payload.items.map((i) => ({
    product_id: i.product_id,
    quantity: i.quantity,
    ...(i.variant_id ? { variant_id: i.variant_id } : {}),
    ...(i.upgrade_option_ids && i.upgrade_option_ids.length ? { upgrade_option_ids: i.upgrade_option_ids.slice(0, 10) } : {}),
  }));
  const d = payload.delivery;
  const cleanDelivery: Record<string, unknown> = { method: d.method };
  if (d.landmark && d.landmark.trim()) cleanDelivery.landmark = d.landmark.trim().slice(0, 160);
  if (d.time_slot) cleanDelivery.time_slot = d.time_slot;
  if (typeof d.cash_tendered === 'number' && d.cash_tendered > 0) cleanDelivery.cash_tendered = d.cash_tendered;
  if (d.parcel_count && d.parcel_count > 1) cleanDelivery.parcel_count = d.parcel_count;
  if (d.fragile) cleanDelivery.fragile = true;
  const cleanPayload: Record<string, unknown> = { ...payload, delivery: cleanDelivery, items: cleanItems };
  if (payload.services && payload.services.length) cleanPayload.services = payload.services.slice(0, 10);
  else delete cleanPayload.services;
  if (!opts?.allowMarketingCookies) {
    delete cleanPayload.fbp;
    delete cleanPayload.fbc;
  }
  const { data, error } = await sb.rpc("place_order", { p_payload: cleanPayload });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as Record<string, unknown>;
  return {
    orderId: String(r.order_id),
    orderNumber: String(r.order_number),
    customerId: String(r.customer_id),
    subtotal: Number(r.subtotal),
    discountTotal: Number(r.discount_total),
    deliveryFee: Number(r.delivery_fee),
    timbreAmount: Number(r.timbre_amount ?? 0),
    servicesTotal: Number(r.services_total ?? 0),
    total: Number(r.total),
    status: r.status as PlaceOrderResult["status"],
    paymentMethod: r.payment_method as PaymentMethod,
    paymentStatus: r.payment_status as PlaceOrderResult["paymentStatus"],
    capiEventId: r.capi_event_id ? String(r.capi_event_id) : undefined,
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
    timbreAmount: r.timbre_amount !== undefined ? Number(r.timbre_amount) : undefined,
    refundedAmount: r.refunded_amount !== undefined ? Number(r.refunded_amount) : undefined,
    total: Number(r.total),
    promoCode: r.promo_code ?? null,
    invoiceNumber: r.invoice_number ? String(r.invoice_number) : undefined,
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
      product_id: i.product_id ? String(i.product_id) : undefined,
      product_name: i.product_name,
      product_brand: i.product_brand,
      variant_label: i.variant_label ? String(i.variant_label) : "",
      is_preorder: Boolean(i.is_preorder),
      preorder_eta_days: i.preorder_eta_days ?? null,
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

export async function subscribeNewsletter(
  email: string,
  locale: Lang,
  source = "footer",
): Promise<{ subscribed: boolean; requiresConfirmation: boolean; confirmPath?: string }> {
  const cleanEmail = email.trim().toLowerCase();
  if (!isValidEmail(cleanEmail)) throw new Error("Please enter a valid email address.");
  const cleanSource = ["footer", "checkout", "admin"].includes(source) ? source : "footer";
  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("subscribe_newsletter", {
    p_email: cleanEmail,
    p_locale: locale,
    p_source: cleanSource,
  });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as Record<string, unknown>;
  return {
    subscribed: r.subscribed !== undefined ? Boolean(r.subscribed) : true,
    requiresConfirmation: Boolean(r.requires_confirmation),
    ...(r.confirm_path ? { confirmPath: String(r.confirm_path) } : {}),
  };
}

export async function confirmNewsletter(token: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return false;
  const { data, error } = await requirePublicSupabase().rpc("confirm_newsletter", { p_token: token });
  if (error) throw new Error(error.message);
  return Boolean((data as Record<string, unknown> | null)?.ok);
}

export async function submitReview(input: {
  productId: string;
  authorName: string;
  rating: number;
  title: string;
  body: string;
  orderNumber?: string;
  phone?: string;
  images?: string[];
}): Promise<{ isVerified: boolean }> {
  const sb = requirePublicSupabase();
  const cleanImages = (input.images || []).filter(Boolean).slice(0, 4);
  const { data, error } = await sb.rpc("submit_review", {
    p_product_id: input.productId,
    p_author_name: stripControl(input.authorName, 80),
    p_rating: Math.max(1, Math.min(5, Math.floor(Number(input.rating) || 5))),
    p_title: stripControl(input.title, 120),
    p_body: stripControl(input.body, 1500),
    p_order_number: input.orderNumber ? stripControl(input.orderNumber, 32).toUpperCase() : null,
    p_phone: input.phone ? normalizeAlgerianPhone(input.phone) : null,
    ...(cleanImages.length ? { p_images: cleanImages } : {}),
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

export async function submitProductQuestion(input: { productId: string; authorName: string; question: string; phone?: string }): Promise<{ id: string }> {
  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("submit_product_question", {
    p_product_id: input.productId,
    p_author_name: input.authorName,
    p_question: input.question,
    p_phone: input.phone || "",
  });
  if (error) throw new Error(error.message);
  const id = (data as Record<string, unknown> | null)?.id;
  return { id: id ? String(id) : "" };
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

export async function saveCartSnapshot(input: { phone: string; customerName?: string; items: { product_id: string; variant_id?: string | null; quantity: number }[] }): Promise<{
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

export async function fetchSavedCartByToken(token: string): Promise<{ found: boolean; items: { id: string; quantity: number; variantId?: string | null; variantLabel?: string; unitPrice?: number }[] }> {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return { found: false, items: [] };
  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("get_saved_cart", { p_token: token });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as Record<string, unknown>;
  if (!r.found) return { found: false, items: [] };
  const items = (Array.isArray(r.items) ? r.items : []).map((x: Record<string, unknown>) => ({
    id: String(x.id || ""),
    quantity: Number(x.quantity || 1),
    ...(x.variant_id ? { variantId: String(x.variant_id) } : {}),
    ...(x.variant_label ? { variantLabel: String(x.variant_label) } : {}),
    ...(x.unit_price !== undefined ? { unitPrice: Number(x.unit_price) } : {}),
  }));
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

/** Compresses and uploads shopper review photos using one-time upload tickets (anon role). */
export async function uploadReviewPhotos(files: File[]): Promise<string[]> {
  if (!files.length) return [];
  if (files.length > 4) throw new Error("You can attach up to 4 photos.");
  const { fileToWebp } = await import("./image");
  const processed: { blob: Blob; size: number; type: string }[] = [];
  for (const file of files) {
    let out = await fileToWebp(file, { shape: "wide", maxSize: 1200, quality: 0.85 });
    if (out.blob.size > 2 * 1024 * 1024) {
      out = await fileToWebp(file, { shape: "wide", maxSize: 960, quality: 0.7 });
    }
    if (out.blob.size > 2 * 1024 * 1024) {
      throw new Error(`Photo ${file.name} is still larger than 2 MB after compression.`);
    }
    processed.push({ blob: out.blob, size: out.blob.size, type: "image/webp" });
  }

  const sb = requirePublicSupabase();
  const { data, error } = await sb.rpc("request_review_upload_tickets", {
    p_files: processed.map((p) => ({ name: "photo.webp", type: p.type, size: p.size })),
  });
  if (error) throw new Error(error.message);
  const paths = ((data as Record<string, unknown>)?.paths as string[] | undefined) || [];
  if (paths.length !== processed.length) throw new Error("Could not reserve upload slots for photos.");

  const urls: string[] = [];
  for (let i = 0; i < paths.length; i++) {
    const path = paths[i];
    const up = await sb.storage.from("media").upload(path, processed[i].blob, {
      contentType: processed[i].type,
      upsert: false,
    });
    if (up.error) throw new Error(up.error.message || "Photo upload failed. Please try again.");
    const { data: pub } = sb.storage.from("media").getPublicUrl(path);
    urls.push(pub.publicUrl);
  }
  return urls;
}

export async function lookupSerialWarranty(serial: string, phone: string): Promise<SerialWarrantyResult> {
  const cleanSerial = stripControl(serial, 80).trim();
  const cleanPhone = normalizeAlgerianPhone(phone);
  if (!cleanSerial || !cleanPhone) throw new Error("Enter the serial number and the phone number used for the order.");
  const { data, error } = await requirePublicSupabase().rpc("lookup_serial_warranty", {
    p_serial: cleanSerial,
    p_phone: cleanPhone,
  });
  if (error) throw new Error(error.message);
  return data as SerialWarrantyResult;
}

export async function fetchGuestCreditNotes(orderNumber: string, phone: string) {
  const { data, error } = await requirePublicSupabase().rpc("get_guest_credit_notes", {
    p_order_number: stripControl(orderNumber, 32).toUpperCase(),
    p_phone: normalizeAlgerianPhone(phone) || phone,
  });
  if (error) throw new Error(error.message);
  return (Array.isArray(data) ? data : []) as import("./orderDoc").OrderDocument[];
}

export async function fetchQuestionsByIds(ids: string[]): Promise<PublicQuestionItem[]> {
  const clean = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 30);
  if (!clean.length) return [];
  const { data, error } = await requirePublicSupabase().rpc("get_questions_by_ids", { p_ids: clean });
  if (error) return [];
  return Array.isArray(data) ? (data as PublicQuestionItem[]) : [];
}

export async function fetchMyQuestionsByPhone(phone: string): Promise<PublicQuestionItem[]> {
  const cleanPhone = normalizeAlgerianPhone(phone);
  if (!cleanPhone) throw new Error("Please enter a valid Algerian mobile number.");
  const { data, error } = await requirePublicSupabase().rpc("get_my_questions_by_phone", { p_phone: cleanPhone });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as PublicQuestionItem[]) : [];
}

export function logSearchQuery(query: string, resultsCount: number, lang: string): void {
  const clean = stripControl(query, 80).trim();
  if (clean.length < 2) return;
  const sb = requirePublicSupabase();
  void sb
    .rpc("log_search_query", {
      p_query: clean,
      p_results_count: Math.max(0, Math.min(100000, Math.floor(resultsCount || 0))),
      p_lang: ["fr", "en", "ar"].includes(lang) ? lang : "en",
    })
    .then(() => undefined, () => undefined);
}
