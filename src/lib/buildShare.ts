const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildLinkForIds(ids: string[], origin?: string): string {
  const base = origin ?? (typeof window !== "undefined" ? window.location.origin : "");
  return `${base}/build?items=${ids.map((id) => encodeURIComponent(id)).join(",")}`;
}

/**
 * Packs shared carts into ?cart= tokens:
 *   - uuid.qty                for base product lines (backward compatible)
 *   - uuid.variantUuid.qty    when a specific variant is included
 */
export function cartLinkForItems(
  items: { id: string; quantity: number; variantId?: string | null }[],
  origin?: string,
): string {
  const base = origin ?? (typeof window !== "undefined" ? window.location.origin : "");
  const packed = items
    .filter((i) => UUID_RE.test(i.id) && i.quantity > 0 && (!i.variantId || UUID_RE.test(i.variantId)))
    .slice(0, 25)
    .map((i) =>
      i.variantId
        ? `${i.id}.${i.variantId}.${Math.min(50, Math.floor(i.quantity))}`
        : `${i.id}.${Math.min(50, Math.floor(i.quantity))}`,
    )
    .join(",");
  return `${base}/build?cart=${packed}`;
}

/** Parses `/build?items=uuid,uuid` or `/build?cart=uuid.qty,uuid.variantUuid.qty` safely. */
export function parseSharedBuild(params: URLSearchParams): {
  mode: "build" | "cart";
  items: { id: string; quantity: number; variantId?: string | null }[];
} {
  const cartParam = params.get("cart");
  if (cartParam) {
    const map = new Map<string, { id: string; quantity: number; variantId: string | null }>();
    for (const token of cartParam.split(",").slice(0, 40)) {
      const parts = token.trim().split(".");
      let rawId = "";
      let variantId: string | null = null;
      let qtyRaw = "";
      if (parts.length === 2) {
        [rawId, qtyRaw] = parts;
      } else if (parts.length === 3) {
        rawId = parts[0];
        variantId = parts[1];
        qtyRaw = parts[2];
        if (!UUID_RE.test(variantId || "")) continue;
      } else {
        continue;
      }
      if (!UUID_RE.test(rawId || "")) continue;
      const qty = Number(qtyRaw);
      if (!Number.isInteger(qty) || qty < 1) continue;
      const key = variantId ? `${rawId.toLowerCase()}__${variantId.toLowerCase()}` : rawId.toLowerCase();
      const existing = map.get(key);
      const nextQty = Math.min(50, (existing?.quantity || 0) + Math.min(qty, 50));
      map.set(key, { id: rawId.toLowerCase(), quantity: nextQty, variantId: variantId ? variantId.toLowerCase() : null });
    }
    return {
      mode: "cart",
      items: Array.from(map.values()).map((x) => ({ id: x.id, quantity: x.quantity, ...(x.variantId ? { variantId: x.variantId } : {}) })),
    };
  }

  const itemsParam = params.get("items") || "";
  const map = new Map<string, number>();
  for (const rawId of itemsParam.split(",").slice(0, 25)) {
    const id = rawId.trim();
    if (UUID_RE.test(id)) map.set(id, 1);
  }
  return { mode: "build", items: Array.from(map, ([id, quantity]) => ({ id, quantity })) };
}
