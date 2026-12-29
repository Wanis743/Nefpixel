import type { Product } from "./types";

/**
 * Accent/diacritic/case folding for French, English and Arabic product search.
 * Pure JS (NFD + combining mark removal) so it runs identically in browser, Node and tests.
 */
export function foldSearch(value: string): string {
  return String(value || "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[ً-ٰٟ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Curated PC-hardware synonyms & Algerian shorthand expansions. */
const SYNONYM_GROUPS: string[][] = [
  ["cgv", "gpu", "graphique", "graphics", "carte graphique", "cartes graphiques", "geforce", "radeon"],
  ["proc", "cpu", "processeur", "processeurs", "proseseur", "processore", "معالج"],
  ["mobo", "motherboard", "carte mere", "cartes meres", "carte mère", "لوحة ام", "لوحة أم"],
  ["alim", "psu", "power supply", "alimentation", "bloc alimentation"],
  ["memoire", "ram", "barrette ram", "barrettes", "رام"],
  ["ssd", "nvme", "disque ssd", "stockage", "storage"],
  ["boitier", "case", "pc case", "boitier pc"],
  ["ecran", "monitor", "screen", "afficheur", "شاشة"],
  ["clavier", "keyboard", "keyboard gaming"],
  ["souris", "mouse", "gaming mouse"],
  ["casque", "headset", "headphone", "micro casque"],
  ["cooler", "ventirad", "refroidissement", "aio", "watercooling"],
  ["onduleur", "ups", "battery backup"],
  ["laptop", "pc portable", "ordinateur portable", "notebook"],
  ["ssd sata", "ssd sata 2.5", "sata ssd"],
];

function expandedTokens(token: string): string[] {
  const extra: string[] = [];
  for (const group of SYNONYM_GROUPS) {
    if (group.includes(token)) {
      for (const member of group) {
        const f = foldSearch(member);
        if (f && f !== token && !extra.includes(f)) extra.push(f);
      }
    }
  }
  return extra;
}

/** Bounded Damerau-Levenshtein distance (insertions, deletions, substitutions, transpositions). */
export function editDistance(a: string, b: string, maxDist = 2): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const prevPrev: number[] = new Array(b.length + 1).fill(0);
  let prev: number[] = new Array(b.length + 1);
  let curr: number[] = new Array(b.length + 1).fill(0);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, prevPrev[j - 2] + 1);
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    for (let j = 0; j <= b.length; j++) prevPrev[j] = prev[j];
    prev = curr;
    curr = new Array(b.length + 1).fill(0);
  }
  return prev[b.length];
}

interface IndexedProduct {
  product: Product;
  nameFold: string;
  skuFold: string;
  brandFold: string;
  catFold: string;
  specsFold: string;
  vocab: string[];
}

const indexCache = new WeakMap<Product, Map<string, IndexedProduct>>();

function indexFor(
  product: Product,
  brandName: string,
  categoryName: string,
  cacheKey: string,
): IndexedProduct {
  let m = indexCache.get(product);
  if (!m) {
    m = new Map();
    indexCache.set(product, m);
  }
  const hit = m.get(cacheKey);
  if (hit) return hit;
  const nameFold = foldSearch(product.name || "");
  const skuFold = foldSearch(`${product.sku || ""} ${product.gtin || ""} ${product.barcode || ""}`);
  const brandFold = foldSearch(brandName);
  const catFold = foldSearch(categoryName);
  const specsFold = foldSearch((product.specs || []).slice(0, 5).join(" "));
  const vocab = Array.from(
    new Set(
      `${nameFold} ${brandFold} ${catFold}`
        .split(" ")
        .filter((w) => w.length >= 3),
    ),
  );
  const entry: IndexedProduct = { product, nameFold, skuFold, brandFold, catFold, specsFold, vocab };
  if (m.size > 40) m.clear();
  m.set(cacheKey, entry);
  return entry;
}

function scoreToken(token: string, idx: IndexedProduct): number {
  if (!token) return 0;
  let best = 0;
  if (idx.nameFold.includes(token)) best = Math.max(best, 14);
  if (idx.skuFold.includes(token)) best = Math.max(best, 10);
  if (idx.brandFold.includes(token)) best = Math.max(best, 10);
  if (idx.catFold.includes(token)) best = Math.max(best, 8);
  if (idx.specsFold.includes(token)) best = Math.max(best, 4);

  const words = idx.nameFold.split(" ");
  if (words.some((w) => w === token)) best = Math.max(best, 22);
  if (words.some((w) => w.startsWith(token))) best = Math.max(best, 18);

  // Synonym expansions (only apply when literal token didn't already strongly match).
  if (best < 14) {
    const syns = expandedTokens(token);
    for (const s of syns) {
      if (s.includes(" ")) {
        if (idx.nameFold.includes(s)) best = Math.max(best, 10);
      } else {
        const sWords = s.split(" ");
        if (words.some((w) => w === s) || sWords.some((sw) => words.includes(sw))) best = Math.max(best, 11);
        else if (idx.nameFold.includes(s) || idx.catFold.includes(s)) best = Math.max(best, 8);
      }
    }
  }

  // Typo tolerance for tokens >= 4 chars against name/brand/category vocabulary.
  if (best === 0 && token.length >= 4) {
    const maxD = token.length >= 7 ? 2 : 1;
    let minD = maxD + 1;
    for (const w of idx.vocab) {
      // Allow prefix typos ("proceseu" vs "processeur") by also comparing against truncated vocab word.
      const targetLen = Math.min(w.length, token.length + maxD);
      const slice = w.slice(0, targetLen);
      const d = editDistance(token, slice, maxD);
      const exactD = w.startsWith(token.slice(0, Math.max(3, token.length - 1))) ? editDistance(token, w, maxD) : d;
      const effective = Math.min(d, exactD);
      if (effective < minD) minD = effective;
      if (minD === 1) break;
    }
    if (minD <= maxD) {
      best = minD === 1 ? 10 : 6;
    }
  }

  // 3-character alphabetic typos (e.g. "mre" for "mere"): only distance-1 matches to non-numeric vocab words.
  if (best === 0 && token.length === 3 && /\p{L}/u.test(token)) {
    for (const w of idx.vocab) {
      if (w.length < 3 || !/\p{L}/u.test(w)) continue;
      if (editDistance(token, w, 1) === 1) {
        best = 7;
        break;
      }
    }
  }
  return best;
}

export interface SearchRankOptions {
  brandName?: (brandId: string) => string;
  categoryName?: (categoryId: string) => string;
}

/**
 * Ranks products by fuzzy multi-token relevance. Every query token (or one of its synonyms / typo
 * forms) must match, so "carte mere" never returns unrelated "carte wifi" noise.
 */
export function rankProductsBySearch(products: Product[], rawQuery: string, opts: SearchRankOptions = {}): Product[] {
  const queryFold = foldSearch(rawQuery);
  if (!queryFold) return products;
  const tokens = queryFold.split(" ").filter(Boolean).slice(0, 8);
  if (!tokens.length) return products;

  const scored: { product: Product; score: number }[] = [];
  for (const product of products) {
    const brand = opts.brandName ? opts.brandName(product.brandId) : "";
    const cat = opts.categoryName ? opts.categoryName(product.categoryId) : "";
    const idx = indexFor(product, brand, cat, `${brand}|${cat}`);
    let total = 0;
    let matchedTokens = 0;
    for (const token of tokens) {
      const s = scoreToken(token, idx);
      if (s <= 0) {
        total = 0;
        break;
      }
      total += s;
      matchedTokens++;
    }
    if (matchedTokens !== tokens.length) continue;
    if (idx.nameFold.includes(queryFold)) total += 40;
    if (idx.nameFold.startsWith(queryFold)) total += 20;
    total += Math.max(0, 24 - idx.nameFold.length * 0.15);
    if (product.stock > 0) total += 3;
    scored.push({ product, score: total });
  }
  scored.sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name));
  return scored.map((s) => s.product);
}
