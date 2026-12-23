import type { OrderStatus, PaymentStatus } from "../../lib/types";

type Translate = (fr: string, en: string, ar: string) => string;

export function statusLabel(status: OrderStatus, t: Translate): string {
  switch (status) {
    case "pending":
      return t("En attente", "Pending", "قيد الانتظار");
    case "confirmed":
      return t("Confirmée", "Confirmed", "مؤكد");
    case "processing":
      return t("En préparation", "Processing", "قيد التحضير");
    case "shipped":
      return t("Expédiée", "Shipped", "تم الإرسال");
    case "delivered":
      return t("Livrée", "Delivered", "تم التوصيل");
    case "cancelled":
      return t("Annulée", "Cancelled", "ملغى");
    default:
      return t("Retournée", "Returned", "مرتجع");
  }
}

export function paymentLabel(status: PaymentStatus, t: Translate): string {
  if (status === "paid") return t("Payé", "Paid", "مدفوع");
  if (status === "refunded") return t("Remboursé", "Refunded", "مسترجع");
  return t("Non payé", "Unpaid", "غير مدفوع");
}

export const ORDER_STEPS: OrderStatus[] = ["pending", "confirmed", "processing", "shipped", "delivered"];
