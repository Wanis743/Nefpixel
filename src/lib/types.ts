import type { LandingConfig } from "./landingConfig";
export type Lang = "fr" | "en" | "ar";
export type Localized = Record<Lang, string>;

export type ProductStatus = "active" | "draft" | "archived";
export type OrderStatus =
  | "pending"
  | "confirmed"
  | "processing"
  | "shipped"
  | "delivered"
  | "cancelled"
  | "returned";
export type PaymentStatus = "unpaid" | "paid" | "refunded";
export type PaymentMethod = "cod" | "cib" | "edahabia" | "bank_transfer" | "credit_conso";
export type CustomerStatus = "lead" | "active" | "vip" | "inactive";
export type DiscountType = "percent" | "fixed";
export type PromotionScope = "all" | "category" | "product";
export type PromotionStatus = "active" | "scheduled" | "expired" | "disabled";
export type ReviewStatus = "pending" | "approved" | "rejected";
export type SubscriberStatus = "subscribed" | "unsubscribed";
export type InteractionType = "note" | "call" | "email" | "whatsapp" | "meeting" | "support";
export type MovementReason =
  | "initial"
  | "restock"
  | "sale"
  | "return"
  | "cancellation"
  | "correction"
  | "damage";
export type StaffRole = "support" | "manager" | "admin" | "owner";
export type UseCase = "gaming" | "creative" | "work";

export interface Category {
  id: string;
  slug: string;
  name: Localized;
  icon: string;
  imageUrl: string | null;
  isFeatured: boolean;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Brand {
  id: string;
  slug: string;
  name: string;
  logoUrl: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductVariant {
  id: string;
  productId: string;
  label: string;
  options: Record<string, string>;
  sku: string;
  barcode: string;
  gtin: string;
  price: number;
  compareAtPrice: number | null;
  costPrice?: number;
  stock: number;
  imageUrl: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface PriceTier {
  minQty: number;
  unitPrice: number;
}

export interface BundleComponentInfo {
  productId: string;
  quantity: number;
  name?: string;
  sku?: string;
  price?: number;
  stock?: number;
  imageUrl?: string | null;
}

export interface MarketingConfig {
  metaPixelId: string;
  metaCapiEnabled: boolean;
  ga4Id: string;
  googleAdsId: string;
  googleAdsPurchaseLabel: string;
  tiktokPixelId: string;
  snapchatPixelId: string;
}

export interface Product {
  id: string;
  sku: string;
  slug: string;
  name: string;
  brandId: string;
  categoryId: string;
  shortDescription: Localized;
  description: Localized;
  specs: string[];
  attributes: Record<string, unknown>;
  supplierId: string | null;
  preorderEnabled: boolean;
  preorderEtaDays: number;
  preorderDeposit: number;
  gtin: string;
  mpn: string;
  barcode: string;
  isBundle: boolean;
  conditionGrade: ProductConditionGrade;
  prebuiltUpgrades: PrebuiltUpgradeOption[];
  variants: ProductVariant[];
  priceTiers: PriceTier[];
  bundleItems: BundleComponentInfo[];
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
  weightGrams: number | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface Review {
  id: string;
  productId: string;
  authorName: string;
  rating: number;
  title: string;
  body: string;
  images: string[];
  helpfulCount: number;
  featuredInGallery: boolean;
  status: ReviewStatus;
  isVerified: boolean;
  createdAt: string;
  moderatedAt: string | null;
  moderatedBy: string | null;
}

export interface Wilaya {
  code: string;
  nameFr: string;
  nameEn: string;
  nameAr: string;
  homeFee: number;
  relayFee: number | null;
  relayAvailable: boolean;
  deliveryDaysMin: number;
  deliveryDaysMax: number;
  isActive: boolean;
  sortOrder: number;
  updatedAt: string;
}

export interface City {
  id: number;
  wilayaCode: string;
  nameFr: string;
  nameEn: string;
  nameAr: string;
  sortOrder: number;
}

export interface HeroSlide {
  id: string;
  productId: string;
  eyebrow: string;
  theme: "pink" | "violet" | "blue";
  imageUrl: string | null;
  badge: Localized | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StoreSettings {
  id: number;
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
  defaultLang: Lang;
  pendingOrderExpiryHours: number;
  pickupEnabled: boolean;
  pickupInstructions: string;
  taxEnabled: boolean;
  taxRatePercent: number;
  quoteValidityHours: number;
  nisNumber: string;
  landingConfig: LandingConfig;
  financeMarginPercent: number;
  financeInsurancePercent: number;
  timbreEnabled: boolean;
  timbreThreshold: number;
  timbreRatePercent: number;
  timbreFixedAmount: number;
  timbreMaxAmount: number;
  newsletterDoubleOptIn: boolean;
  marketingConfig: MarketingConfig;
  updatedAt: string;
}

export interface LegalPage {
  slug: string;
  title: Localized;
  summary: Localized;
  body: Localized;
  sortOrder: number;
  isActive: boolean;
  updatedAt: string;
}

export interface LegalPageLink {
  slug: string;
  title: Localized;
  updatedAt: string;
}

export interface BuyingGuide {
  id: string;
  slug: string;
  title: Localized;
  body: Localized;
  categoryId: string | null;
  sortOrder: number;
  isActive: boolean;
  updatedAt: string;
}

export interface Promotion {
  id: string;
  code: string;
  name: string;
  description: string;
  discountType: DiscountType;
  discountValue: number;
  minOrderTotal: number;
  maxUses: number | null;
  maxUsesPerCustomer: number | null;
  firstOrderOnly: boolean;
  usedCount: number;
  startsAt: string;
  endsAt: string | null;
  scope: PromotionScope;
  categoryId: string | null;
  productId: string | null;
  status: PromotionStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Customer {
  id: string;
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
  createdAt: string;
  updatedAt: string;
}

export interface CustomerStats {
  customerId: string;
  ordersCount: number;
  totalSpent: number;
  lastOrderAt: string | null;
  firstOrderAt: string | null;
  openOrders: number;
}

export interface CustomerInteraction {
  id: number;
  customerId: string;
  type: InteractionType;
  subject: string;
  body: string;
  createdBy: string | null;
  createdAt: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  wilayaCode: string;
  wilayaName: string;
  cityId: number | null;
  cityName: string;
  address: string;
  deliveryMethod: "home" | "relay" | "pickup";
  deliveryFee: number;
  subtotal: number;
  discountTotal: number;
  timbreAmount: number;
  refundedAmount: number;
  total: number;
  isPos: boolean;
  servicesTotal: number;
  deliveryLandmark: string;
  deliveryTimeSlot: string;
  cashTendered: number | null;
  parcelCount: number;
  isFragile: boolean;
  isReservation: boolean;
  reservationExpiresAt: string | null;
  financeBank: string;
  financeDossierRef: string;
  assemblyPhotos: string[];
  promoCode: string | null;
  promotionId: string | null;
  invoiceNumber: string | null;
  remittanceId: string | null;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  notes: string;
  source: string;
  carrier: string;
  trackingNumber: string;
  shippedAt: string | null;
  deliveredAt: string | null;
  codPriorOrders: number;
  codPriorCancelled: number;
  codRiskLevel: "normal" | "watch" | "high";
  createdAt: string;
  updatedAt: string;
}

export interface CustomerCodStat {
  phone: string;
  ordersCount: number;
  deliveredCount: number;
  cancelledCount: number;
  returnedCount: number;
  resolvedCount: number;
  riskLevel: "normal" | "watch" | "high";
}

export interface RestockNotification {
  id: string;
  productId: string;
  phone: string;
  status: "pending" | "notified" | "cancelled";
  createdAt: string;
  notifiedAt: string | null;
}

export interface AdminAuditEntry {
  id: number;
  actorId: string | null;
  actorLabel: string;
  action: "insert" | "update" | "delete";
  entityTable: string;
  entityId: string;
  summary: string;
  changes: Record<string, { from?: unknown; to?: unknown }>;
  severity: "info" | "warning";
  createdAt: string;
}

export interface OrderItem {
  id: number;
  orderId: string;
  variantId: string | null;
  variantLabel: string;
  selectedUpgrades: { option_id?: string; slot?: string; label?: string; price_delta?: number; component_sku?: string }[];
  restockedQty: number;
  productId: string | null;
  productName: string;
  productSku: string;
  productBrand: string;
  imageUrl: string | null;
  unitPrice: number;
  unitCost: number;
  serials: string[];
  isPreorder: boolean;
  preorderEtaDays: number | null;
  quantity: number;
  lineTotal: number;
  specs: string[];
}

export interface OrderEvent {
  id: number;
  orderId: string;
  status: OrderStatus | null;
  note: string;
  customerNote: string;
  createdBy: string | null;
  createdAt: string;
}

export interface InventoryMovement {
  id: number;
  productId: string;
  delta: number;
  reason: MovementReason;
  note: string;
  orderId: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface Profile {
  id: string;
  email: string;
  fullName: string;
  role: StaffRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StaffAccount extends Profile {
  lastSignInAt: string | null;
  locked: boolean;
}

export interface StaffCreateInput {
  email: string;
  password: string;
  fullName: string;
  role: StaffRole;
}

export interface StaffUpdateInput {
  userId: string;
  fullName?: string;
  role?: StaffRole;
  isActive?: boolean;
  password?: string;
}

export interface Subscriber {
  id: string;
  email: string;
  locale: Lang;
  source: string;
  status: SubscriberStatus;
  confirmed?: boolean;
  createdAt: string;
  unsubscribedAt: string | null;
}

export interface DashboardMetrics {
  rangeDays: number;
  from: string;
  to: string;
  current: { revenue: number; profit: number; marginPct: number; orders: number; netOrders: number; newCustomers: number };
  previous: { revenue: number; profit: number; marginPct: number; orders: number; netOrders: number; newCustomers: number };
  openOrders: number;
  pendingOrders: number;
  lowStockCount: number;
  activeProducts: number;
  customersTotal: number;
  unpaidTotal: number;
  avgRating: number;
  pendingReviews: number;
  subscribers: number;
  revenueSeries: { date: string; revenue: number; orders: number }[];
  customerSeries: { date: string; customers: number }[];
  ordersByStatus: Record<string, number>;
  topProducts: { product_name: string; product_brand: string; units: number; revenue: number }[];
  topCustomers: { id: string; full_name: string; phone: string; orders: number; revenue: number }[];
  revenueByWilaya: { wilaya_name: string; revenue: number; orders: number }[];
  lowStock: { id: string; name: string; sku: string; stock: number; low_stock_threshold: number }[];
  recentOrders: {
    id: string;
    order_number: string;
    customer_name: string;
    total: number;
    status: OrderStatus;
    payment_status: PaymentStatus;
    created_at: string;
  }[];
}

export interface TrackedOrder {
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  wilayaName: string;
  cityName: string;
  deliveryMethod: "home" | "relay" | "pickup";
  subtotal: number;
  discountTotal: number;
  deliveryFee: number;
  timbreAmount?: number;
  refundedAmount?: number;
  total: number;
  promoCode: string | null;
  invoiceNumber?: string;
  carrier: string;
  trackingNumber: string;
  createdAt: string;
  updatedAt: string;
  shippedAt: string | null;
  deliveredAt: string | null;
  deliveryDaysMin: number;
  deliveryDaysMax: number;
  items: {
    id?: number;
    product_id?: string;
    product_name: string;
    product_brand: string;
    variant_label?: string;
    image_url: string | null;
    unit_price: number;
    quantity: number;
    line_total: number;
    is_preorder?: boolean;
    preorder_eta_days?: number | null;
  }[];
  events: { status: OrderStatus | null; note: string; created_at: string }[];
}

export interface PromoValidation {
  valid: boolean;
  code?: string;
  name?: string;
  discount_type?: DiscountType;
  discount_value?: number;
  discount_total?: number;
  message: string;
}

export interface PlaceOrderResult {
  orderId: string;
  orderNumber: string;
  customerId: string;
  subtotal: number;
  discountTotal: number;
  deliveryFee: number;
  timbreAmount?: number;
  servicesTotal?: number;
  total: number;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  capiEventId?: string;
  createdAt: string;
}

export interface RmaTicket {
  reference: string;
  orderItemId: number | null;
  productName: string;
  reason: string;
  status: string;
  customerNote: string;
  createdAt: string;
}

export interface StorefrontCapabilities {
  marketingCookies: boolean;
  photoReviews: boolean;
  timbre: boolean;
  newsletterCampaigns: boolean;
  services?: boolean;
  prebuiltUpgrades?: boolean;
}

export interface SerialUnit {
  id: string;
  product_id: string;
  variant_id: string | null;
  serial_number: string;
  status: "in_stock" | "sold" | "in_rma" | "returned" | "scrapped";
  order_id: string | null;
  order_item_id: number | null;
  order_number: string | null;
  customer_phone: string;
  sold_at: string | null;
  warranty_months: number;
  warranty_expires_at: string | null;
  rma_id: string | null;
  notes: string;
  created_at: string;
  product_name: string;
  sku: string;
  variant_label: string;
}

export interface SerialWarrantyResult {
  found: boolean;
  serial_number: string;
  product_name: string;
  sku: string;
  brand: string;
  order_number: string;
  purchased_at: string;
  warranty_months: number;
  warranty_expires_at: string | null;
  warranty_status: "active" | "expired" | "in_rma" | "none";
  unit_status: string;
  rma: { reference: string; status: string; customer_note: string } | null;
}

export interface PosShiftSummary {
  orders_count: number;
  cash_sales: number;
  card_cib_sales: number;
  edahabia_sales: number;
  transfer_sales: number;
  total_sales: number;
  cash_refunds: number;
  expected_cash: number;
}

export interface PosShiftRow {
  id: string;
  opened_by: string | null;
  opened_at: string;
  opening_float: number;
  status: "open" | "closed";
  closed_by: string | null;
  closed_at: string | null;
  expected_cash: number | null;
  counted_cash: number | null;
  variance: number | null;
  notes: string;
}

export interface PosShiftState {
  open: boolean;
  shift: PosShiftRow | null;
  summary: PosShiftSummary | null;
}

export interface PosScanResult {
  product_id: string;
  variant_id: string | null;
  variant_label: string;
  product_name: string;
  brand_name: string;
  image_url: string | null;
  sku: string;
  price: number;
  stock: number;
  preorder_enabled: boolean;
  exact_code_match: boolean;
}

export interface PurchaseOrderSummary {
  id: string;
  po_number: string;
  supplier_id: string;
  supplier_name: string;
  status: "draft" | "ordered" | "partially_received" | "received" | "cancelled";
  currency: "DZD" | "USD" | "EUR";
  exchange_rate: number;
  shipping_cost: number;
  other_costs: number;
  expected_date: string | null;
  supplier_invoice_ref: string;
  notes: string;
  created_at: string;
  updated_at: string;
  ordered_at: string | null;
  received_at: string | null;
  ordered_units: number;
  received_units: number;
  total_goods: number;
  total_goods_dzd: number;
  match_status: "cancelled" | "missing_invoice" | "matched" | "open";
}

export interface PurchaseOrderItemRow {
  id: number;
  po_id: string;
  product_id: string;
  variant_id: string | null;
  quantity_ordered: number;
  quantity_received: number;
  unit_cost: number;
  received_cost_dzd: number;
  product_name: string;
  product_sku: string;
  variant_label: string;
  current_stock: number;
  current_cost_price: number;
  warranty_months: number;
}

export interface PurchaseOrderDetail {
  po: PurchaseOrderSummary & Record<string, unknown>;
  items: PurchaseOrderItemRow[];
}

export interface CostHistoryRow {
  id: number;
  product_id: string;
  variant_id: string | null;
  old_cost: number;
  new_cost: number;
  currency: string;
  exchange_rate: number;
  source: string;
  reference: string;
  po_id: string | null;
  created_at: string;
  variant_label: string | null;
}

export interface CreditNoteSummary {
  id: string;
  credit_note_number: string;
  order_id: string;
  order_number: string;
  amount_ttc: number;
  tax_base: number;
  tax_amount: number;
  timbre_amount: number;
  reason: string;
  restock: boolean;
  created_at: string;
}

export interface DeliveryAnalytics {
  days: number;
  summary: {
    total_orders: number;
    confirmed_orders: number;
    pending_orders: number;
    shipped_orders: number;
    delivered_orders: number;
    returned_orders: number;
    cancelled_orders: number;
    confirmation_rate_pct: number;
    delivery_success_rate_pct: number;
    return_rate_pct: number;
    avg_delivery_days: number;
    unremitted_cod_total: number;
    unremitted_cod_orders: number;
  };
  by_carrier: {
    carrier: string; orders: number; shipped: number; delivered: number; returned: number; in_transit: number;
    success_rate_pct: number; return_rate_pct: number; avg_delivery_days: number; unremitted_cod: number;
  }[];
  by_wilaya: {
    wilaya_code: string; wilaya_name: string; orders: number; confirmed: number; cancelled: number;
    delivered: number; returned: number; cancel_rate_pct: number; return_rate_pct: number;
  }[];
  risk_breakdown: { level: string; orders: number; confirmed_pct: number; cancelled_pct: number }[];
}

export interface SearchAnalytics {
  total_searches: number;
  zero_result_searches: number;
  top_zero_queries: { query: string; normalized: string; hits: number; last_at: string }[];
  top_queries: { query: string; normalized: string; hits: number; avg_results: number }[];
}

export interface NewsletterCampaign {
  id: string;
  title: string;
  subjects: Record<string, string>;
  bodies: Record<string, string>;
  cta_labels: Record<string, string>;
  cta_url: string;
  segment: { locale?: string; source?: string };
  status: "draft" | "scheduled" | "sending" | "sent" | "cancelled";
  scheduled_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  total_recipients: number;
  sent_count: number;
  failed_count: number;
  mode: string;
  created_at: string;
  updated_at: string;
}

export interface EmailSettings {
  enabled: boolean;
  has_api_key: boolean;
  from_email: string;
  from_name: string;
  reply_to: string;
  site_origin: string;
  mode: "log" | "live";
  double_opt_in: boolean;
}

export interface IntegrationStatus {
  marketing_config: Record<string, unknown>;
  has_capi_token: boolean;
  internal_secret_configured: boolean;
  capi_last_status?: { event: string; success: boolean; detail: string; at: string } | null;
}

export interface ClientErrorLog {
  id: number;
  fingerprint: string;
  message: string;
  stack: string;
  route: string;
  release: string;
  kind: string;
  occurrences: number;
  resolved: boolean;
  first_seen_at: string;
  last_seen_at: string;
}

export interface SystemHealth {
  checked_at: string;
  postgres_version: string;
  products_count: number;
  orders_total: number;
  pending_orders: number;
  active_serials_in_stock: number;
  open_purchase_orders: number;
  unresolved_errors: number;
  last_backup: { created_at: string; status: string; file_name: string; size_bytes: number; tables_count: number; total_rows: number } | null;
  email_mode: "log" | "live";
  capi_enabled: boolean;
  has_capi_token: boolean;
  scheduled_campaigns: number;
  sending_campaigns: number;
  cron_scheduled: boolean;
  schema_features: Record<string, boolean>;
}

export interface PublicQuestionItem {
  id: string;
  product_id?: string;
  product_slug: string;
  product_name: string;
  question: string;
  answer: string;
  status: string;
  answered_at: string | null;
  created_at: string;
}

export type ProductConditionGrade = "new" | "open_box" | "refurbished" | "used";

export interface PrebuiltUpgradeOption {
  id: string;
  productId: string;
  slotLabel: string;
  label: string;
  componentProductId: string | null;
  priceDelta: number;
  isDefault: boolean;
  sortOrder: number;
  isActive: boolean;
  componentSku?: string;
}

export interface ServiceItem {
  code: string;
  name: Localized;
  price: number;
  isActive: boolean;
  sortOrder: number;
}

export type TradeInStatus = "submitted" | "reviewing" | "offered" | "accepted" | "completed" | "rejected";

export interface TradeInRequest {
  id: string;
  reference: string;
  full_name: string;
  phone: string;
  item_type: string;
  brand_model: string;
  condition_grade: "used_working" | "used_cosmetic" | "faulty";
  age_text: string;
  defects: string;
  images: string[];
  status: TradeInStatus;
  offer_amount: number | null;
  offer_promo_code: string | null;
  customer_note: string;
  internal_note: string;
  created_at: string;
  updated_at: string;
}

export interface TradeInLookupResult {
  reference: string;
  item_type: string;
  brand_model: string;
  status: TradeInStatus;
  offer_amount: number | null;
  offer_promo_code: string | null;
  customer_note: string;
  images: string[];
  created_at: string;
  updated_at: string;
}

export interface MyAlertItem {
  kind: "restock" | "price_drop";
  status: string;
  created_at: string;
  product_id: string;
  product_name: string;
  slug: string;
  brand_name: string;
  image_url: string | null;
  price: number;
  compare_at_price: number | null;
  stock: number;
  preorder_enabled: boolean;
  target_price: number | null;
  reference_price: number | null;
  is_ready: boolean;
}

export interface StockForecastItem {
  product_id: string;
  name: string;
  sku: string;
  stock: number;
  low_stock_threshold: number;
  units_sold: number;
  avg_daily: number;
  days_of_stock: number | null;
  stockout_within_horizon: boolean;
  suggested_order_qty: number;
}

export interface StockForecastResult {
  days: number;
  horizon_days: number;
  items: StockForecastItem[];
}
