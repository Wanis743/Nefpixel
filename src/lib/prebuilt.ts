// Helpers for prebuilt PC upgrade options and their cart-line encoding.

import type { PrebuiltUpgradeOption } from "./types";
export type { PrebuiltUpgradeOption };

/** Groups upgrade options by slotLabel preserving sort_order (radio-style, 1 choice max per slot on UI). */
export function groupUpgradeSlots(options: PrebuiltUpgradeOption[]): { slotLabel: string; options: PrebuiltUpgradeOption[] }[] {
  const map = new Map<string, PrebuiltUpgradeOption[]>();
  for (const o of options.filter((x) => x.isActive !== false)) {
    const arr = map.get(o.slotLabel) || [];
    arr.push(o);
    map.set(o.slotLabel, arr);
  }
  return Array.from(map.entries())
    .map(([slotLabel, opts]) => ({
      slotLabel,
      options: [...opts].sort((a, b) => a.sortOrder - b.sortOrder || a.priceDelta - b.priceDelta),
    }));
}

/** Cart line key for a prebuilt line with upgrade options. Uses `__u_` marker distinct from variant UUID keys. */
export function prebuiltCartKey(productId: string, optionIds: string[]): string {
  const sorted = Array.from(new Set(optionIds.filter(Boolean))).sort();
  return sorted.length ? `${productId}__u_${sorted.join(".")}` : productId;
}

/** Extracts upgrade option UUIDs from a cart key (`null`/`[]` when key is a base or variant line). */
export function upgradeIdsFromCartKey(key: string): string[] {
  const idx = String(key || "").indexOf("__u_");
  if (idx < 0) return [];
  const tail = key.slice(idx + 4);
  return tail.split(".").filter((s) => /^[0-9a-f-]{36}$/i.test(s)).slice(0, 10);
}

/** Encodes upgrade option UUIDs for `place_order` items (`upgrade_option_ids` jsonb array). */
export function upgradeOptionIdsForRpc(optionIds: string[]): string[] {
  return Array.from(new Set(optionIds.filter((x) => /^[0-9a-f-]{36}$/i.test(x)))).slice(0, 10);
}

/** Splits any cart key (plain product, product__variantUuid, or either followed by __u_opt1.opt2). */
export function splitCartLineKey(key: string): { productId: string; variantId: string | null; upgradeIds: string[] } {
  const raw = String(key || '');
  const uIdx = raw.indexOf('__u_');
  const basePart = uIdx >= 0 ? raw.slice(0, uIdx) : raw;
  const upgradeIds = uIdx >= 0
    ? raw.slice(uIdx + 4).split('.').filter((s) => /^[0-9a-f-]{36}$/i.test(s)).slice(0, 10)
    : [];
  const bIdx = basePart.indexOf('__');
  return {
    productId: bIdx < 0 ? basePart : basePart.slice(0, bIdx),
    variantId: bIdx < 0 ? null : (basePart.slice(bIdx + 2) || null),
    upgradeIds,
  };
}

export function joinCartLineKey(productId: string, variantId: string | null, upgradeIds: string[]): string {
  const base = variantId ? productId + '__' + variantId : productId;
  const cleanUpg = Array.from(new Set(upgradeIds)).sort();
  return cleanUpg.length ? base + '__u_' + cleanUpg.join('.') : base;
}
