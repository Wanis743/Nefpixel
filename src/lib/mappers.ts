import { normalizeLandingConfig } from "./landingConfig";
import type {
  Brand,
  BuyingGuide,
  Category,
  City,
  Customer,
  CustomerInteraction,
  CustomerStats,
  HeroSlide,
  InventoryMovement,
  LegalPage,
  LegalPageLink,
  Localized,
  Order,
  OrderEvent,
  OrderItem,
  Product,
  Profile,
  Promotion,
  Review,
  StoreSettings,
  Subscriber,
  Wilaya,
} from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

const num = (value: unknown, fallback = 0): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};
const numOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const iso = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString();
  return value ? String(value) : "";
};
const isoOrNull = (value: unknown): string | null => (value ? iso(value) : null);
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((v) => String(v)) : [];
const loc = (value: unknown): Localized => {
  const v = (value && typeof value === "object" ? value : {}) as Partial<Localized>;
  const en = v.en ?? v.fr ?? "";
  return { fr: v.fr ?? en, en, ar: v.ar ?? en };
};

export const mapCategory = (r: Row): Category => ({
  id: r.id,
  slug: r.slug,
  name: loc(r.name),
  icon: r.icon ?? "grid",
  imageUrl: r.image_url ?? null,
  isFeatured: Boolean(r.is_featured),
  sortOrder: num(r.sort_order),
  isActive: Boolean(r.is_active),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export const mapBrand = (r: Row): Brand => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  logoUrl: r.logo_url ?? null,
  sortOrder: num(r.sort_order),
  isActive: Boolean(r.is_active),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export const mapProduct = (r: Row): Product => ({
  id: r.id,
  sku: r.sku,
  slug: r.slug,
  name: r.name,
  brandId: r.brand_id,
  categoryId: r.category_id,
  shortDescription: loc(r.short_description),
  description: loc(r.description),
  specs: strings(r.specs),
  attributes: r.attributes && typeof r.attributes === "object" ? (r.attributes as Record<string, unknown>) : {},
  gtin: r.gtin ?? "",
  mpn: r.mpn ?? "",
  barcode: r.barcode ?? "",
  isBundle: Boolean(r.is_bundle),
  conditionGrade: (r.condition_grade as Product["conditionGrade"]) || "new",
  prebuiltUpgrades: [],
  variants: [],
  priceTiers: [],
  bundleItems: [],
  supplierId: r.supplier_id ?? null,
  preorderEnabled: Boolean(r.preorder_enabled),
  preorderEtaDays: num(r.preorder_eta_days, 10),
  preorderDeposit: num(r.preorder_deposit),
  price: num(r.price),
  compareAtPrice: numOrNull(r.compare_at_price),
  costPrice: num(r.cost_price),
  stock: num(r.stock),
  lowStockThreshold: num(r.low_stock_threshold, 5),
  imageUrl: r.image_url ?? null,
  gallery: strings(r.gallery),
  useCases: strings(r.use_cases) as Product["useCases"],
  status: r.status,
  isFeatured: Boolean(r.is_featured),
  isNew: Boolean(r.is_new),
  warrantyMonths: num(r.warranty_months, 12),
  weightGrams: numOrNull(r.weight_grams),
  sortOrder: num(r.sort_order),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export const mapReview = (r: Row): Review => ({
  id: r.id,
  productId: r.product_id,
  authorName: r.author_name,
  rating: num(r.rating, 5),
  title: r.title ?? "",
  body: r.body,
  images: strings(r.images),
  helpfulCount: num(r.helpful_count, 0),
  featuredInGallery: Boolean(r.featured_in_gallery),
  status: r.status,
  isVerified: Boolean(r.is_verified),
  createdAt: iso(r.created_at),
  moderatedAt: isoOrNull(r.moderated_at),
  moderatedBy: r.moderated_by ?? null,
});

export const mapWilaya = (r: Row): Wilaya => ({
  code: r.code,
  nameFr: r.name_fr,
  nameEn: r.name_en ?? r.name_fr,
  nameAr: r.name_ar,
  homeFee: num(r.home_fee),
  relayFee: numOrNull(r.relay_fee),
  relayAvailable: Boolean(r.relay_available),
  deliveryDaysMin: num(r.delivery_days_min),
  deliveryDaysMax: num(r.delivery_days_max),
  isActive: Boolean(r.is_active),
  sortOrder: num(r.sort_order),
  updatedAt: iso(r.updated_at),
});

export const mapCity = (r: Row): City => ({
  id: num(r.id),
  wilayaCode: r.wilaya_code,
  nameFr: r.name_fr,
  nameEn: r.name_en ?? r.name_fr,
  nameAr: r.name_ar,
  sortOrder: num(r.sort_order),
});

export const mapHeroSlide = (r: Row): HeroSlide => ({
  id: r.id,
  productId: r.product_id,
  eyebrow: r.eyebrow ?? "",
  theme: r.theme ?? "pink",
  imageUrl: r.image_url ?? null,
  badge: r.badge ? loc(r.badge) : null,
  sortOrder: num(r.sort_order),
  isActive: Boolean(r.is_active),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export const mapSettings = (r: Row): StoreSettings => ({
  id: num(r.id, 1),
  storeName: r.store_name || "NEFPIXEL",
  logoUrl: r.logo_url || null,
  tagline: loc(r.tagline),
  contactEmail: r.contact_email ?? "",
  contactPhone: r.contact_phone ?? "",
  whatsapp: r.whatsapp ?? "",
  instagram: r.instagram ?? "",
  facebook: r.facebook ?? "",
  currency: r.currency ?? "DZD",
  freeShippingThreshold: num(r.free_shipping_threshold),
  codEnabled: Boolean(r.cod_enabled),
  cibEnabled: Boolean(r.cib_enabled),
  edahabiaEnabled: Boolean(r.edahabia_enabled),
  bankTransferEnabled: Boolean(r.bank_transfer_enabled),
  announcement: loc(r.announcement),
  announcementActive: Boolean(r.announcement_active),
  legalName: r.legal_name ?? "",
  legalEmail: r.legal_email ?? "",
  legalPhone: r.legal_phone ?? "",
  address: r.address ?? "",
  rcNumber: r.rc_number ?? "",
  nifNumber: r.nif_number ?? "",
  aiNumber: r.ai_number ?? "",
  supportHours: r.support_hours ?? "",
  defaultLang: ["fr", "en", "ar"].includes(r.default_lang) ? r.default_lang : "en",
  pendingOrderExpiryHours: num(r.pending_order_expiry_hours, 48),
  pickupEnabled: r.pickup_enabled !== undefined ? Boolean(r.pickup_enabled) : true,
  pickupInstructions: r.pickup_instructions ?? "",
  taxEnabled: Boolean(r.tax_enabled),
  taxRatePercent: num(r.tax_rate_percent, 19),
  quoteValidityHours: num(r.quote_validity_hours, 48),
  nisNumber: r.nis_number ?? "",
  landingConfig: normalizeLandingConfig(r.landing_config),
  financeMarginPercent: num(r.finance_margin_percent, 8.5),
  financeInsurancePercent: num(r.finance_insurance_percent, 0.5),
  timbreEnabled: Boolean(r.timbre_enabled),
  timbreThreshold: num(r.timbre_threshold),
  timbreRatePercent: num(r.timbre_rate_percent),
  timbreFixedAmount: num(r.timbre_fixed_amount),
  timbreMaxAmount: num(r.timbre_max_amount),
  newsletterDoubleOptIn: Boolean(r.newsletter_double_opt_in),
  marketingConfig: {
    metaPixelId: r.marketing_config?.meta_pixel_id || "",
    metaCapiEnabled: Boolean(r.marketing_config?.meta_capi_enabled),
    ga4Id: r.marketing_config?.ga4_id || "",
    googleAdsId: r.marketing_config?.google_ads_id || "",
    googleAdsPurchaseLabel: r.marketing_config?.google_ads_purchase_label || "",
    tiktokPixelId: r.marketing_config?.tiktok_pixel_id || "",
    snapchatPixelId: r.marketing_config?.snapchat_pixel_id || "",
  },
  updatedAt: iso(r.updated_at),
});

export const mapLegalPage = (r: Row): LegalPage => ({
  slug: r.slug,
  title: loc(r.title),
  summary: loc(r.summary),
  body: loc(r.body),
  sortOrder: num(r.sort_order),
  isActive: Boolean(r.is_active),
  updatedAt: iso(r.updated_at),
});

export const mapLegalPageLink = (r: Row): LegalPageLink => ({
  slug: r.slug,
  title: loc(r.title),
  updatedAt: iso(r.updated_at),
});

export const mapBuyingGuide = (r: Row): BuyingGuide => ({
  id: r.id,
  slug: r.slug ?? r.id,
  title: loc(r.title),
  body: loc(r.body),
  categoryId: r.category_id ?? null,
  sortOrder: num(r.sort_order),
  isActive: Boolean(r.is_active),
  updatedAt: iso(r.updated_at),
});

export const mapPromotion = (r: Row): Promotion => ({
  id: r.id,
  code: r.code,
  name: r.name,
  description: r.description ?? "",
  discountType: r.discount_type,
  discountValue: num(r.discount_value),
  minOrderTotal: num(r.min_order_total),
  maxUses: numOrNull(r.max_uses),
  maxUsesPerCustomer: numOrNull(r.max_uses_per_customer),
  firstOrderOnly: Boolean(r.first_order_only),
  usedCount: num(r.used_count),
  startsAt: iso(r.starts_at),
  endsAt: isoOrNull(r.ends_at),
  scope: r.scope,
  categoryId: r.category_id ?? null,
  productId: r.product_id ?? null,
  status: r.status,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export const mapCustomer = (r: Row): Customer => ({
  id: r.id,
  fullName: r.full_name,
  phone: r.phone,
  email: r.email ?? null,
  wilayaCode: r.wilaya_code ?? null,
  cityId: numOrNull(r.city_id),
  cityName: r.city_name ?? null,
  address: r.address ?? null,
  status: r.status,
  tags: strings(r.tags),
  notes: r.notes ?? "",
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export const mapCustomerStats = (r: Row): CustomerStats => ({
  customerId: r.customer_id,
  ordersCount: num(r.orders_count),
  totalSpent: num(r.total_spent),
  lastOrderAt: isoOrNull(r.last_order_at),
  firstOrderAt: isoOrNull(r.first_order_at),
  openOrders: num(r.open_orders),
});

export const mapInteraction = (r: Row): CustomerInteraction => ({
  id: num(r.id),
  customerId: r.customer_id,
  type: r.type,
  subject: r.subject ?? "",
  body: r.body,
  createdBy: r.created_by ?? null,
  createdAt: iso(r.created_at),
});

export const mapOrder = (r: Row): Order => ({
  id: r.id,
  orderNumber: r.order_number,
  customerId: r.customer_id ?? null,
  customerName: r.customer_name,
  customerPhone: r.customer_phone,
  customerEmail: r.customer_email ?? null,
  wilayaCode: r.wilaya_code,
  wilayaName: r.wilaya_name,
  cityId: numOrNull(r.city_id),
  cityName: r.city_name,
  address: r.address ?? "",
  deliveryMethod: r.delivery_method,
  deliveryFee: num(r.delivery_fee),
  subtotal: num(r.subtotal),
  discountTotal: num(r.discount_total),
  timbreAmount: num(r.timbre_amount),
  refundedAmount: num(r.refunded_amount),
  isPos: Boolean(r.is_pos),
  servicesTotal: num(r.services_total, 0),
  deliveryLandmark: r.delivery_landmark ?? "",
  deliveryTimeSlot: r.delivery_time_slot ?? "",
  cashTendered: numOrNull(r.cash_tendered),
  parcelCount: num(r.parcel_count, 1),
  isFragile: Boolean(r.is_fragile),
  isReservation: Boolean(r.is_reservation),
  reservationExpiresAt: isoOrNull(r.reservation_expires_at),
  financeBank: r.finance_bank ?? "",
  financeDossierRef: r.finance_dossier_ref ?? "",
  assemblyPhotos: strings(r.assembly_photos),
  total: num(r.total),
  promoCode: r.promo_code ?? null,
  promotionId: r.promotion_id ?? null,
  invoiceNumber: r.invoice_number ?? null,
  remittanceId: r.remittance_id ?? null,
  status: r.status,
  paymentMethod: r.payment_method,
  paymentStatus: r.payment_status,
  notes: r.notes ?? "",
  source: r.source ?? "storefront",
  carrier: r.carrier ?? "",
  trackingNumber: r.tracking_number ?? "",
  shippedAt: isoOrNull(r.shipped_at),
  deliveredAt: isoOrNull(r.delivered_at),
  codPriorOrders: num(r.cod_prior_orders),
  codPriorCancelled: num(r.cod_prior_cancelled),
  codRiskLevel: (r.cod_risk_level as Order["codRiskLevel"]) || "normal",
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export const mapOrderItem = (r: Row): OrderItem => ({
  id: num(r.id),
  orderId: r.order_id,
  variantId: r.variant_id ?? null,
  variantLabel: r.variant_label ?? "",
  selectedUpgrades: Array.isArray(r.selected_upgrades) ? (r.selected_upgrades as OrderItem["selectedUpgrades"]) : [],
  restockedQty: num(r.restocked_qty),
  productId: r.product_id ?? null,
  productName: r.product_name,
  productSku: r.product_sku ?? "",
  productBrand: r.product_brand ?? "",
  imageUrl: r.image_url ?? null,
  unitPrice: num(r.unit_price),
  unitCost: num(r.unit_cost),
  serials: strings(r.serials),
  isPreorder: Boolean(r.is_preorder),
  preorderEtaDays: numOrNull(r.preorder_eta_days),
  quantity: num(r.quantity),
  lineTotal: num(r.line_total),
  specs: strings(r.specs),
});

export const mapOrderEvent = (r: Row): OrderEvent => ({
  id: num(r.id),
  orderId: r.order_id,
  status: r.status ?? null,
  note: r.note ?? "",
  customerNote: r.customer_note ?? "",
  createdBy: r.created_by ?? null,
  createdAt: iso(r.created_at),
});

export const mapMovement = (r: Row): InventoryMovement => ({
  id: num(r.id),
  productId: r.product_id,
  delta: num(r.delta),
  reason: r.reason,
  note: r.note ?? "",
  orderId: r.order_id ?? null,
  createdBy: r.created_by ?? null,
  createdAt: iso(r.created_at),
});

export const mapProfile = (r: Row): Profile => ({
  id: r.id,
  email: r.email ?? "",
  fullName: r.full_name ?? "",
  role: r.role,
  isActive: Boolean(r.is_active),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export const mapSubscriber = (r: Row): Subscriber => ({
  id: r.id,
  confirmed: r.confirmed !== undefined ? Boolean(r.confirmed) : undefined,
  email: r.email,
  locale: r.locale,
  source: r.source,
  status: r.status,
  createdAt: iso(r.created_at),
  unsubscribedAt: isoOrNull(r.unsubscribed_at),
});
