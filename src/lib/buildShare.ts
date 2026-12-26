const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildLinkForIds(ids: string[], origin?: string): string {
  const base = origin ?? (typeof window !== "undefined" ? window.location.origin : "");
  return `${base}/build?items=${ids.map((id) => encodeURIComponent(id)).join(",")}`;
}

export function cartLinkForItems(items: { id: string; quantity: number }[], origin?: string): string {
  const base = origin ?? (typeof window !== "undefined" ? window.location.origin : "");
  const packed = items
    .filter((i) => UUID_RE.test(i.id) && i.quantity > 0)
    .slice(0, 25)
    .map((i) => `${i.id}.${Math.min(50, Math.floor(i.quantity))}`)
    .join(",");
  return `${base}/build?cart=${packed}`;
}

/** Parses `/build?items=uuid,uuid` or `/build?cart=uuid.qty,uuid.qty` safely. */
export function parseSharedBuild(params: URLSearchParams): {
  mode: "build" | "cart";
  items: { id: string; quantity: number }[];
} {
  const cartParam = params.get("cart");
  if (cartParam) {
    const map = new Map<string, number>();
    for (const token of cartParam.split(",").slice(0, 25)) {
      const [rawId, rawQty] = token.trim().split(".");
      if (!UUID_RE.test(rawId || "")) continue;
      const qty = Number(rawQty);
      if (!Number.isInteger(qty) || qty < 1) continue;
      map.set(rawId, Math.min(50, (map.get(rawId) || 0) + Math.min(qty, 50)));
    }
    return { mode: "cart", items: Array.from(map, ([id, quantity]) => ({ id, quantity })) };
  }

  const itemsParam = params.get("items") || "";
  const map = new Map<string, number>();
  for (const rawId of itemsParam.split(",").slice(0, 25)) {
    const id = rawId.trim();
    if (UUID_RE.test(id)) map.set(id, 1);
  }
  return { mode: "build", items: Array.from(map, ([id, quantity]) => ({ id, quantity })) };
}
