import { useQuery } from "@tanstack/react-query";
import { requireSupabase } from "../../../lib/supabase";
import { openPrintHtml } from "../../../lib/printHtml";
import type { ShippingOrderInfo, ShippingStoreInfo } from "../../../lib/shippingLabels";
import type { Order } from "../../../lib/types";
import { useToast } from "../../../components/Toast";
import { t } from "../i18n";

export function openAdminPrint(html: string, features?: string): boolean {
  const ok = openPrintHtml(html, features || "width=980,height=920");
  return ok;
}

export function useLabelStoreInfo(): ShippingStoreInfo {
  const q = useQuery({
    queryKey: ["admin", "label-store-identity"],
    queryFn: async () => {
      const { data } = await requireSupabase()
        .from("store_settings")
        .select("store_name,contact_phone,address")
        .eq("id", 1)
        .limit(1);
      return (data && data[0]) || {};
    },
    staleTime: 5 * 60 * 1000,
  });
  const r = (q.data || {}) as Record<string, unknown>;
  return {
    storeName: String(r.store_name || "NEFPIXEL"),
    contactPhone: String(r.contact_phone || ""),
    address: String(r.address || ""),
  };
}

export function usePrintBlockedToast(): (opened: boolean) => void {
  const toast = useToast();
  return (opened: boolean) => {
    if (!opened) toast.push(t("Allow pop-ups to print."), "error");
  };
}

export function orderToShippingInfo(order: Order): ShippingOrderInfo {
  return {
    orderNumber: order.orderNumber,
    trackingNumber: order.trackingNumber || null,
    customerName: order.customerName,
    phone: order.customerPhone,
    wilayaCode: order.wilayaCode,
    wilayaName: order.wilayaName,
    cityName: order.cityName || null,
    address: order.address,
    deliveryMethod: order.deliveryMethod,
    landmark: order.deliveryLandmark || null,
    timeSlot: order.deliveryTimeSlot || null,
    total: Number(order.total || 0),
    parcelCount: Number(order.parcelCount || 1),
    isFragile: Boolean(order.isFragile),
  };
}
