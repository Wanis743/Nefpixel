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
export type PaymentMethod = "cod" | "cib" | "edahabia" | "bank_transfer";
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
  total: number;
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
  total: number;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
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
