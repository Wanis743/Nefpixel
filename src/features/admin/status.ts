import type {
  CustomerStatus,
  InteractionType,
  MovementReason,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  PromotionStatus,
  ReviewStatus,
  StaffRole,
  SubscriberStatus,
} from "../../lib/types";
import { t } from "./i18n";

// Colour is reserved for meaning: neutral for structure and in-between states,
// brand pink for the single accent, green / amber / red for status only.
export type Tone = "neutral" | "pink" | "green" | "amber" | "red" | "gray";

/**
 * Label maps are declared once at module load. Reading a label through this
 * proxy translates it with the language that is active at access time, so
 * switching language in the workspace updates every badge and filter.
 */
function labelMap<K extends string>(labels: Record<K, string>): Record<K, string> {
  return new Proxy(labels, {
    get(target, key) {
      if (typeof key !== "string") return undefined;
      const value = target[key as K];
      return typeof value === "string" ? t(value) : value;
    },
  });
}

export const ORDER_STATUS_FLOW: Record<OrderStatus, OrderStatus[]> = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["processing", "cancelled"],
  processing: ["shipped", "cancelled"],
  shipped: ["delivered", "returned"],
  delivered: ["returned"],
  cancelled: [],
  returned: [],
};

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = labelMap<OrderStatus>({
  pending: "Pending",
  confirmed: "Confirmed",
  processing: "Processing",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
  returned: "Returned",
});

export const ORDER_STATUS_TONE: Record<OrderStatus, Tone> = {
  pending: "amber",
  confirmed: "neutral",
  processing: "neutral",
  shipped: "pink",
  delivered: "green",
  cancelled: "red",
  returned: "gray",
};

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = labelMap<PaymentStatus>({
  unpaid: "Unpaid",
  paid: "Paid",
  refunded: "Refunded",
});

export const PAYMENT_STATUS_TONE: Record<PaymentStatus, Tone> = {
  unpaid: "amber",
  paid: "green",
  refunded: "gray",
};

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = labelMap<PaymentMethod>({
  cod: "Cash on delivery",
  cib: "CIB",
  edahabia: "Edahabia",
  bank_transfer: "Bank transfer",
  credit_conso: "Bank credit (crédit conso)",
});

export const CUSTOMER_STATUS_LABEL: Record<CustomerStatus, string> = labelMap<CustomerStatus>({
  lead: "Lead",
  active: "Active",
  vip: "VIP",
  inactive: "Inactive",
});

export const CUSTOMER_STATUS_TONE: Record<CustomerStatus, Tone> = {
  lead: "amber",
  active: "green",
  vip: "pink",
  inactive: "gray",
};

export const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = labelMap<ReviewStatus>({
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
});

export const REVIEW_STATUS_TONE: Record<ReviewStatus, Tone> = {
  pending: "amber",
  approved: "green",
  rejected: "gray",
};

export const PROMOTION_STATUS_LABEL: Record<PromotionStatus, string> = labelMap<PromotionStatus>({
  active: "Active",
  scheduled: "Scheduled",
  expired: "Expired",
  disabled: "Disabled",
});

export const ROLE_LABEL: Record<StaffRole, string> = labelMap<StaffRole>({
  support: "Support",
  manager: "Manager",
  admin: "Admin",
  owner: "Owner",
});

export const ROLE_TONE: Record<StaffRole, Tone> = {
  support: "neutral",
  manager: "neutral",
  admin: "neutral",
  owner: "pink",
};

export const INTERACTION_LABEL: Record<InteractionType, string> = labelMap<InteractionType>({
  note: "Note",
  call: "Call",
  email: "Email",
  whatsapp: "WhatsApp",
  meeting: "Meeting",
  support: "Support",
});

export const MOVEMENT_REASON_LABEL: Record<MovementReason, string> = labelMap<MovementReason>({
  initial: "Opening stock",
  restock: "Restock",
  sale: "Sale",
  return: "Return",
  cancellation: "Cancellation",
  correction: "Correction",
  damage: "Damage",
});

export const SUBSCRIBER_STATUS_LABEL: Record<SubscriberStatus, string> = labelMap<SubscriberStatus>({
  subscribed: "Subscribed",
  unsubscribed: "Unsubscribed",
});

export function promoEffectiveStatus(promo: {
  status: PromotionStatus;
  startsAt: string;
  endsAt: string | null;
  maxUses: number | null;
  usedCount: number;
}): { label: string; tone: Tone } {
  if (promo.status === "disabled") return { label: t("Disabled"), tone: "gray" };
  const now = Date.now();
  if (new Date(promo.startsAt).getTime() > now) return { label: t("Scheduled"), tone: "amber" };
  if (promo.endsAt && new Date(promo.endsAt).getTime() <= now) return { label: t("Expired"), tone: "gray" };
  if (promo.maxUses !== null && promo.usedCount >= promo.maxUses) return { label: t("Limit reached"), tone: "amber" };
  return { label: t("Active"), tone: "green" };
}

export function stockTone(stock: number, threshold: number): { label: string; tone: Tone } {
  if (stock <= 0) return { label: t("Out of stock"), tone: "red" };
  if (stock <= threshold) return { label: t("Low stock"), tone: "amber" };
  return { label: t("Healthy"), tone: "green" };
}
