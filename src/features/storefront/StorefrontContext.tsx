import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { browseToSearchParams, sameFilters, searchParamsToBrowse } from "../../lib/browseUrl";
import { trackMetaEvent } from "../../lib/metaPixel";
import { fetchStorefrontData, validatePromotion, type StorefrontData } from "../../lib/storefrontApi";
import { localized, normalizeSearch } from "../../lib/format";
import { errorMessage } from "../../lib/supabase";
import type { Brand, BuyingGuide, Category, City, HeroSlide, Lang, LegalPageLink, Product, PromoValidation, Review, StoreSettings, Wilaya } from "../../lib/types";
import { useToast } from "../../components/Toast";
import StorefrontSkeleton from "./StorefrontSkeleton";
import { DEFAULT_LANDING_CONFIG } from "../../lib/landingConfig";

export type PanelName =
  | ""
  | "menu"
  | "all"
  | "account"
  | "support"
  | "wish"
  | "compare"
  | "recent"
  | "product"
  | "build"
  | "cart"
  | "checkout"
  | "delivery";

export interface AddressState {
  wilayaCode: string;
  cityId: number | null;
  relay: boolean;
  pickup?: boolean;
}

function cartCap(p: Product): number {
  return p.stock > 0 ? p.stock : p.preorderEnabled ? 50 : 0;
}

export interface BrowseState {
  group: number;
  cats: string[];
  brand: string;
  search: string;
  useCase: number;
  sort: number;
  available: boolean;
  filtersOpen: boolean;
  priceMin: string;
  priceMax: string;
  rating: number;
}

export interface RatingSummary {
  avg: number;
  count: number;
}

export const EMPTY_BROWSE: BrowseState = {
  group: 0,
  cats: [],
  brand: "",
  search: "",
  useCase: -1,
  sort: 0,
  available: false,
  filtersOpen: false,
  priceMin: "",
  priceMax: "",
  rating: 0,
};

const EMPTY_DATA: StorefrontData | null = null;

function useLocalState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage can be unavailable in private mode */
    }
  }, [key, value]);
  return [value, setValue] as const;
}

const USE_CASE_KEYS = ["gaming", "creative", "work"] as const;
const COMPONENT_SLUGS = new Set([
  "cartes-graphiques",
  "processeurs",
  "cartes-meres",
  "memoire-ram",
  "stockage-ssd",
  "alimentations",
  "boitiers",
  "refroidissement",
  "onduleurs",
]);
const PERIPHERAL_SLUGS = new Set(["casques", "claviers", "souris", "ecrans", "reseau", "accessoires"]);

export interface StorefrontContextValue {
  data: StorefrontData;
  settings: StoreSettings;
  categories: Category[];
  brands: Brand[];
  products: Product[];
  slides: HeroSlide[];
  wilayas: Wilaya[];
  cities: City[];
  legalPages: LegalPageLink[];
  guides: BuyingGuide[];
  productById: Map<string, Product>;
  loading: boolean;
  error: string | null;
  refetch: () => void;

  lang: number;
  langKey: Lang;
  ar: boolean;
  locale: string;
  setLang: (lang: number) => void;
  t: (fr: string, en: string, ar: string) => string;
  money: (n: number) => string;
  catName: (category: Category) => string;
  brandName: (brandId: string) => string;
  productReviews: (productId: string) => Review[];
  productRating: (productId: string) => RatingSummary;
  categoryCount: (categoryId: string) => number;
  brandCount: (brandId: string) => number;
  findCategory: (slug: string) => Category | undefined;
  componentCategories: Category[];
  peripheralCategories: Category[];

  panel: PanelName;
  productId: string;
  currentProduct: Product | undefined;
  fromPanel: PanelName;
  openPanel: (panel: PanelName) => void;
  closePanel: () => void;
  backPanel: () => void;
  viewProduct: (id: string) => void;
  markProductViewed: (id: string) => void;
  openTrack: () => void;

  browseState: BrowseState;
  browse: (opts?: { group?: number; cats?: string[]; search?: string; brand?: string }) => void;
  setBrowse: React.Dispatch<React.SetStateAction<BrowseState>>;
  query: string;
  setQuery: (value: string) => void;
  searchResults: Product[];
  catalogItems: Product[];
  catalogRef: React.RefObject<HTMLElement | null>;

  cart: Record<string, number>;
  bag: { product: Product; quantity: number }[];
  cartCount: number;
  cartSubtotal: number;
  addToCart: (ids: string[], openCart?: boolean) => void;
  loadCartItems: (items: { id: string; quantity: number }[], openCart?: boolean) => void;
  updateQuantity: (id: string, qty: number) => void;
  clearCart: () => void;

  wish: string[];
  toggleWish: (id: string) => void;
  compare: string[];
  toggleCompare: (id: string) => void;
  recent: string[];

  address: AddressState;
  updateAddress: (patch: Partial<AddressState>) => void;
  currentWilaya: Wilaya | undefined;
  currentCityName: string | null;
  deliveryFee: number;
  freeShippingRemaining: number;

  promo: PromoValidation | null;
  promoCode: string;
  promoLoading: boolean;
  applyPromo: (code: string) => Promise<boolean>;
  clearPromo: () => void;
  discountTotal: number;
  orderTotal: number;

  match: (product: Product, term: string) => boolean;
  errorText: (error: unknown) => string;
}

const StorefrontContext = createContext<StorefrontContextValue | null>(null);

export function StorefrontProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const { pathname } = location;
  const [, setSearchParams] = useSearchParams();
  const query = useQuery({
    queryKey: ["storefront"],
    queryFn: fetchStorefrontData,
    staleTime: 20_000,
    retry: 1,
  });
  const data = query.data ?? EMPTY_DATA;
  const loading = query.isLoading;
  const error = query.error ? errorMessage(query.error) : null;
  const refetch = useCallback(() => {
    void query.refetch();
  }, [query]);

  // Language: an explicit choice on this device wins; otherwise the store
  // default from Settings (English unless the owner changes it).
  const [langRaw, setLangRaw] = useLocalState<number | null>("np-lang", null);
  const defaultLang = data?.settings.defaultLang;
  const fallbackLang = defaultLang === "fr" ? 0 : defaultLang === "ar" ? 2 : 1;
  const storedLang = langRaw === 0 || langRaw === 1 || langRaw === 2 ? langRaw : null;
  const lang = storedLang ?? fallbackLang;
  const langKey: Lang = lang === 2 ? "ar" : lang === 1 ? "en" : "fr";
  const ar = lang === 2;
  const locale = langKey === "ar" ? "ar-DZ" : langKey === "en" ? "en-GB" : "fr-DZ";
  const setLang = useCallback((next: number) => setLangRaw([0, 1, 2].includes(next) ? next : 1), [setLangRaw]);
  const t = useCallback(
    (fr: string, en: string, arText: string) => (langKey === "ar" ? arText : langKey === "en" ? en : fr),
    [langKey],
  );
  const settings = data?.settings;
  const landingConfig = settings?.landingConfig ?? DEFAULT_LANDING_CONFIG;
  const defaultGroup = landingConfig.tabs[String(landingConfig.defaultTab)]?.show !== false ? landingConfig.defaultTab : 4;
  const money = useCallback(
    (n: number) => {
      const value = Number.isFinite(n) ? n : 0;
      const currency = settings?.currency || "DZD";
      const suffix = langKey === "ar" ? "د.ج" : langKey === "en" ? "DZD" : "DA";
      if (currency === "DZD") {
        return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value).replace(/\u202f/g, "\u00a0")} ${suffix}`;
      }
      try {
        return new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
      } catch {
        return `${value} ${currency}`;
      }
    },
    [langKey, locale, settings?.currency],
  );

  const categories = useMemo(() => data?.categories ?? [], [data]);
  const brands = useMemo(() => data?.brands ?? [], [data]);
  const products = useMemo(() => data?.products ?? [], [data]);
  const wilayas = useMemo(() => data?.wilayas ?? [], [data]);
  const cities = useMemo(() => data?.cities ?? [], [data]);
  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const brandById = useMemo(() => new Map(brands.map((b) => [b.id, b])), [brands]);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const reviewsByProduct = useMemo(() => {
    const map = new Map<string, Review[]>();
    for (const review of data?.reviews ?? []) {
      const list = map.get(review.productId) ?? [];
      list.push(review);
      map.set(review.productId, list);
    }
    return map;
  }, [data?.reviews]);

  const productRating = useCallback(
    (productId: string): RatingSummary => {
      const list = reviewsByProduct.get(productId) ?? [];
      if (!list.length) return { avg: 0, count: 0 };
      return { avg: list.reduce((sum, r) => sum + r.rating, 0) / list.length, count: list.length };
    },
    [reviewsByProduct],
  );
  const categoryCount = useCallback(
    (categoryId: string) => products.filter((p) => p.categoryId === categoryId).length,
    [products],
  );
  const brandCount = useCallback((brandId: string) => products.filter((p) => p.brandId === brandId).length, [products]);

  const catName = useCallback((category: Category) => localized(category.name, langKey), [langKey]);
  const brandName = useCallback((brandId: string) => brandById.get(brandId)?.name ?? "", [brandById]);
  const productReviews = useCallback((productId: string) => reviewsByProduct.get(productId) ?? [], [reviewsByProduct]);
  const findCategory = useCallback((slug: string) => categories.find((c) => c.slug === slug), [categories]);
  const componentCategories = useMemo(() => categories.filter((c) => COMPONENT_SLUGS.has(c.slug)), [categories]);
  const peripheralCategories = useMemo(() => categories.filter((c) => PERIPHERAL_SLUGS.has(c.slug)), [categories]);

  // Document language + direction.
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = ar ? "rtl" : "ltr";
  }, [locale, ar]);

  // Store identity drives the homepage title and favicon (inner pages set their own descriptive titles).
  useEffect(() => {
    if (!data) return;
    if (pathname === "/") {
      const tagline = localized(data.settings.tagline, langKey);
      document.title = tagline ? `${data.settings.storeName} — ${tagline}` : data.settings.storeName;
    }
    if (data.settings.logoUrl) {
      const icon = document.querySelector<HTMLLinkElement>("link[rel~='icon']");
      if (icon) icon.href = data.settings.logoUrl;
    }
  }, [data, langKey, pathname]);

  // Panel + drawer state.
  const [panel, setPanel] = useState<PanelName>("");
  const [fromPanel] = useState<PanelName>("");
  const [productId, setProductId] = useState("");
  const [recentRaw, setRecentRaw] = useLocalState<string[]>("np-recent", []);

  const openPanel = useCallback((next: PanelName) => setPanel(next), []);
  const closePanel = useCallback(() => setPanel(""), []);
  const backPanel = useCallback(() => setPanel(fromPanel || ""), [fromPanel]);

  const [cartRaw, setCartRaw] = useLocalState<Record<string, number>>("np-cart", {});
  const [wishRaw, setWishRaw] = useLocalState<string[]>("np-wishlist", []);
  const [compareRaw, setCompareRaw] = useLocalState<string[]>("np-compare", []);
  const [addressRaw, setAddressRaw] = useLocalState<AddressState>("np-address", {
    wilayaCode: "16",
    cityId: null,
    relay: false,
    pickup: false,
  });

  const productIdsKey = useMemo(() => products.map((p) => p.id).sort().join(","), [products]);

  // Remove stale localStorage ids and clamp quantities once catalog data arrives.
  useEffect(() => {
    if (!data) return;
    const ids = new Set(products.map((p) => p.id));
    setCartRaw((prev) => {
      const next: Record<string, number> = {};
      let changed = false;
      for (const [id, qty] of Object.entries(prev || {})) {
        const product = productById.get(id);
        const cap = product ? cartCap(product) : 0;
        if (!product || cap <= 0) {
          changed = true;
          continue;
        }
        const clamped = Math.max(1, Math.min(Number(qty) || 1, cap));
        if (clamped !== qty) changed = true;
        next[id] = clamped;
      }
      return changed || Object.keys(next).length !== Object.keys(prev || {}).length ? next : prev;
    });
    setWishRaw((prev) => {
      const next = (Array.isArray(prev) ? prev : []).filter((id) => ids.has(id));
      return next.length === (prev?.length ?? 0) ? prev : next;
    });
    setCompareRaw((prev) => {
      const next = (Array.isArray(prev) ? prev : []).filter((id) => ids.has(id)).slice(0, 4);
      return next.length === (prev?.length ?? 0) ? prev : next;
    });
    setRecentRaw((prev) => {
      const next = (Array.isArray(prev) ? prev : []).filter((id) => ids.has(id)).slice(0, 10);
      return next.length === (prev?.length ?? 0) ? prev : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, productIdsKey]);

  const cart = useMemo(() => {
    const clean: Record<string, number> = {};
    for (const [id, qty] of Object.entries(cartRaw || {})) {
      if (productById.has(id) && Number(qty) > 0) clean[id] = Number(qty);
    }
    return clean;
  }, [cartRaw, productById]);
  const wish = useMemo(() => (Array.isArray(wishRaw) ? wishRaw.filter((id) => productById.has(id)) : []), [wishRaw, productById]);
  const compare = useMemo(
    () => (Array.isArray(compareRaw) ? compareRaw.filter((id) => productById.has(id)).slice(0, 4) : []),
    [compareRaw, productById],
  );
  const recent = useMemo(
    () => (Array.isArray(recentRaw) ? recentRaw.filter((id) => productById.has(id)) : []),
    [recentRaw, productById],
  );

  const bag = useMemo(
    () =>
      Object.entries(cart)
        .map(([id, quantity]) => ({ product: productById.get(id)!, quantity }))
        .filter((entry) => Boolean(entry.product)),
    [cart, productById],
  );
  const cartCount = useMemo(() => bag.reduce((sum, entry) => sum + entry.quantity, 0), [bag]);
  const cartSubtotal = useMemo(() => bag.reduce((sum, entry) => sum + entry.product.price * entry.quantity, 0), [bag]);

  // Address sanitisation.
  const address = useMemo<AddressState>(() => {
    const fallbackCode = wilayas[0]?.code ?? "";
    const code = wilayas.some((w) => w.code === addressRaw?.wilayaCode) ? addressRaw.wilayaCode : fallbackCode;
    const wilaya = wilayas.find((w) => w.code === code);
    const cityValid = addressRaw?.cityId != null && cities.some((c) => c.id === addressRaw.cityId && c.wilayaCode === code);
    return {
      wilayaCode: code,
      cityId: cityValid ? addressRaw.cityId : null,
      relay: Boolean(addressRaw?.relay) && !Boolean(addressRaw?.pickup) && Boolean(wilaya?.relayAvailable),
      pickup: Boolean(addressRaw?.pickup),
    };
  }, [addressRaw, wilayas, cities]);

  const updateAddress = useCallback(
    (patch: Partial<AddressState>) => {
      setAddressRaw((prev) => {
        const base: AddressState = {
          wilayaCode: prev?.wilayaCode || wilayas[0]?.code || "",
          cityId: typeof prev?.cityId === "number" ? prev.cityId : null,
          relay: Boolean(prev?.relay),
          pickup: Boolean(prev?.pickup),
        };
        return { ...base, ...patch };
      });
    },
    [setAddressRaw, wilayas],
  );

  const currentWilaya = useMemo(() => wilayas.find((w) => w.code === address.wilayaCode), [wilayas, address.wilayaCode]);
  const currentCityName = useMemo(() => {
    const city = cities.find((c) => c.id === address.cityId && c.wilayaCode === address.wilayaCode);
    if (!city) return null;
    return langKey === "ar" ? city.nameAr : langKey === "en" ? city.nameEn : city.nameFr;
  }, [cities, address.cityId, address.wilayaCode, langKey]);

  const freeShippingRemaining = useMemo(() => {
    const threshold = settings?.freeShippingThreshold ?? 0;
    return threshold > 0 ? Math.max(0, threshold - cartSubtotal) : 0;
  }, [settings?.freeShippingThreshold, cartSubtotal]);

  const deliveryFee = useMemo(() => {
    if (address.pickup) return 0;
    if (!currentWilaya) return 0;
    if (settings && settings.freeShippingThreshold > 0 && cartSubtotal >= settings.freeShippingThreshold) return 0;
    if (address.relay && currentWilaya.relayAvailable && currentWilaya.relayFee !== null) return currentWilaya.relayFee;
    return currentWilaya.homeFee;
  }, [currentWilaya, address.relay, address.pickup, settings, cartSubtotal]);

  // Promo state.
  const [promoCode, setPromoCode] = useState("");
  const [promo, setPromo] = useState<PromoValidation | null>(null);
  const [promoLoading, setPromoLoading] = useState(false);
  const bagKey = useMemo(() => bag.map((b) => `${b.product.id}:${b.quantity}`).join("|"), [bag]);

  useEffect(() => {
    if (!promoCode) {
      setPromo(null);
      return;
    }
    if (!bag.length) {
      setPromo({ valid: false, message: "Your bag is empty." });
      return;
    }
    let cancelled = false;
    setPromoLoading(true);
    validatePromotion(promoCode, bag.map((b) => ({ product_id: b.product.id, quantity: b.quantity })))
      .then((result) => {
        if (!cancelled) setPromo(result);
      })
      .catch((err) => {
        if (!cancelled) setPromo({ valid: false, message: errorMessage(err) });
      })
      .finally(() => {
        if (!cancelled) setPromoLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promoCode, bagKey]);

  const applyPromo = useCallback(
    async (rawCode: string) => {
      const code = rawCode.trim().toUpperCase();
      if (!code) return false;
      if (!bag.length) {
        setPromo({ valid: false, message: "Your bag is empty." });
        return false;
      }
      setPromoLoading(true);
      try {
        const result = await validatePromotion(code, bag.map((b) => ({ product_id: b.product.id, quantity: b.quantity })));
        setPromoCode(code);
        setPromo(result);
        return result.valid;
      } catch (err) {
        setPromoCode(code);
        setPromo({ valid: false, message: errorMessage(err) });
        return false;
      } finally {
        setPromoLoading(false);
      }
    },
    [bag],
  );
  const clearPromo = useCallback(() => {
    setPromoCode("");
    setPromo(null);
  }, []);
  const discountTotal = promo?.valid ? Number(promo.discount_total ?? 0) : 0;
  const orderTotal = Math.max(0, cartSubtotal - discountTotal) + deliveryFee;

  // Cart operations.
  const addToCart = useCallback(
    (ids: string[], openCart = true) => {
      if (!ids.length) return;
      const next: Record<string, number> = { ...cart };
      let added = 0;
      let skipped = 0;
      for (const id of ids) {
        const product = productById.get(id);
        const cap = product ? cartCap(product) : 0;
        if (!product || cap <= 0) {
          skipped++;
          continue;
        }
        const current = Number(next[id]) || 0;
        if (current >= cap) {
          skipped++;
          continue;
        }
        next[id] = Math.min(cap, current + 1);
        added++;
      }
      if (added > 0) {
        setCartRaw(next);
        const addedValue = ids.reduce((sum, id) => sum + (productById.get(id)?.price ?? 0), 0);
        trackMetaEvent("AddToCart", { content_ids: ids, content_type: "product", value: addedValue, currency: "DZD" });
        toast.push(t("Ajouté au panier.", "Added to your bag.", "تمت الإضافة إلى السلة."));
        if (openCart) setPanel("cart");
      }
      if (skipped > 0 && added === 0) {
        toast.push(
          t("Stock maximum atteint pour cet article.", "Stock limit reached for this item.", "تم بلوغ الحد الأقصى للمخزون."),
          "error",
        );
      }
    },
    [cart, productById, setCartRaw, t, toast],
  );

  const loadCartItems = useCallback(
    (items: { id: string; quantity: number }[], openCart = true) => {
      const next: Record<string, number> = { ...cart };
      let added = 0;
      let skipped = 0;
      for (const entry of items) {
        const product = productById.get(entry.id);
        const cap = product ? cartCap(product) : 0;
        if (!product || cap <= 0) {
          skipped++;
          continue;
        }
        const current = Number(next[entry.id]) || 0;
        const target = Math.min(cap, current + Math.max(1, Math.floor(entry.quantity || 1)));
        if (target > current) {
          added++;
          next[entry.id] = target;
        } else {
          skipped++;
        }
      }
      if (added > 0) {
        setCartRaw(next);
        toast.push(t("Articles ajoutés au panier.", "Items loaded into your bag.", "تمت إضافة القطع إلى السلة."));
        if (openCart) setPanel("cart");
      } else {
        toast.push(t("Aucun article disponible à ajouter.", "No available items could be added.", "لا توجد منتجات متوفرة للإضافة."), "error");
      }
      if (skipped > 0 && added > 0) {
        toast.push(t(`${skipped} article(s) en rupture ignoré(s).`, `${skipped} out-of-stock item(s) skipped.`, `تم تجاهل ${skipped} منتج غير متوفر.`), "info");
      }
    },
    [cart, productById, setCartRaw, t, toast],
  );

  const updateQuantity = useCallback(
    (id: string, qty: number) => {
      const product = productById.get(id);
      setCartRaw((prev) => {
        const next = { ...(prev || {}) };
        const cap = product ? cartCap(product) : 0;
        const value = Math.max(0, Math.min(cap, Math.floor(qty)));
        if (value <= 0) delete next[id];
        else next[id] = value;
        return next;
      });
    },
    [productById, setCartRaw],
  );

  const clearCart = useCallback(() => {
    setCartRaw({});
    setPromoCode("");
    setPromo(null);
  }, [setCartRaw]);

  const toggleWish = useCallback(
    (id: string) => {
      const has = wish.includes(id);
      setWishRaw(has ? wish.filter((x) => x !== id) : [...wish, id]);
      toast.push(
        has
          ? t("Retiré des favoris.", "Removed from wishlist.", "تمت الإزالة من المفضلة.")
          : t("Ajouté aux favoris.", "Saved to wishlist.", "تمت الإضافة إلى المفضلة."),
        "info",
      );
    },
    [setWishRaw, t, toast, wish],
  );

  const toggleCompare = useCallback(
    (id: string) => {
      if (compare.includes(id)) {
        setCompareRaw(compare.filter((x) => x !== id));
        return;
      }
      if (compare.length >= 4) {
        toast.push(t("Comparez jusqu’à 4 produits.", "Compare up to 4 products at once.", "قارن حتى 4 منتجات."), "error");
        return;
      }
      setCompareRaw([...compare, id]);
    },
    [compare, setCompareRaw, t, toast],
  );

  // Browse + search.
  const catalogRef = useRef<HTMLElement | null>(null);
  const [browseState, setBrowseState] = useState<BrowseState>(EMPTY_BROWSE);
  const [queryText, setQueryText] = useState("");

  const scrollToCatalog = useCallback(() => {
    window.requestAnimationFrame(() => {
      catalogRef.current?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "start",
      });
    });
  }, []);

  const browse = useCallback(
    (opts: { group?: number; cats?: string[]; search?: string; brand?: string } = {}) => {
      const nextSearch = opts.search ?? "";
      let nextGroup = opts.group ?? 4;
      if (opts.group !== undefined && nextGroup !== 4 && landingConfig.tabs[String(nextGroup)]?.show === false) {
        nextGroup = landingConfig.defaultTab;
      }
      const nextBrowse: BrowseState = {
        ...EMPTY_BROWSE,
        group: nextGroup,
        cats: opts.cats ?? [],
        brand: opts.brand ?? "",
        search: nextSearch,
      };
      setBrowseState(nextBrowse);
      setQueryText(nextSearch);
      setPanel("");
      if (pathname !== "/") {
        const sp = browseToSearchParams(nextBrowse, categories, defaultGroup);
        navigate({ pathname: "/", search: sp.toString() ? `?${sp.toString()}` : "" });
      } else {
        scrollToCatalog();
      }
    },
    [scrollToCatalog, pathname, navigate, categories, landingConfig, defaultGroup],
  );

  const browseRef = useRef(browseState);
  browseRef.current = browseState;
  const skipNextUrlWriteRef = useRef(false);

  // URL -> filters (on initial load from shared link, and on browser Back/Forward).
  useEffect(() => {
    if (pathname !== "/" || !data) return;
    const params = new URLSearchParams(location.search);
    const next = searchParamsToBrowse(params, categories, brands, browseRef.current, defaultGroup);
    if (next.group !== 4 && landingConfig.tabs[String(next.group)]?.show === false) {
      next.group = defaultGroup;
    }
    if (!sameFilters(next, browseRef.current)) {
      skipNextUrlWriteRef.current = true;
      setBrowseState((prev) => ({ ...prev, ...next }));
      setQueryText((prev) => (prev !== next.search ? next.search : prev));
    }
  }, [location.search, pathname, categories, brands, data, landingConfig, defaultGroup]);

  // Filters -> URL (replace so slider/typing never floods browser history).
  useEffect(() => {
    if (pathname !== "/" || !data) return;
    if (skipNextUrlWriteRef.current) {
      skipNextUrlWriteRef.current = false;
      return;
    }
    const params = browseToSearchParams(browseState, categories, defaultGroup);
    const nextStr = params.toString();
    const curStr = new URLSearchParams(location.search).toString();
    if (nextStr !== curStr) {
      setSearchParams(params, { replace: true, preventScrollReset: true });
    }
  }, [browseState, categories, pathname, location.search, data, setSearchParams, defaultGroup]);

  const match = useCallback(
    (product: Product, term: string) => {
      const clean = term.trim();
      if (!clean) return true;
      const category = categoryById.get(product.categoryId);
      const brand = brandById.get(product.brandId);
      const haystack = normalizeSearch(
        [
          product.name,
          product.sku,
          brand?.name ?? "",
          ...product.specs,
          ...(category ? Object.values(category.name) : []),
          ...product.useCases,
          ...product.useCases.map((u) => USE_CASE_KEYS.find((k) => k === u) ?? ""),
          "gaming creative work",
        ].join(" "),
      );
      return clean
        .split(/\s+/)
        .every((word) => haystack.includes(normalizeSearch(word)));
    },
    [brandById, categoryById],
  );

  const searchResults = useMemo(() => products.filter((p) => match(p, queryText)), [products, match, queryText]);

  const catalogItems = useMemo(() => {
    const rank = new Map(data?.bestsellerIds.map((id, index) => [id, index]) ?? []);
    const ratingOf = (p: Product) => {
      const list = reviewsByProduct.get(p.id) ?? [];
      return list.length ? list.reduce((sum, r) => sum + r.rating, 0) / list.length : 0;
    };
    const byBest = (a: Product, b: Product) => {
      const ra = rank.get(a.id) ?? 999;
      const rb = rank.get(b.id) ?? 999;
      return ra - rb || a.sortOrder - b.sortOrder;
    };
    let list: Product[];
    const tabCfg = landingConfig.tabs[String(browseState.group)];
    if (browseState.group < 4 && tabCfg?.mode === "manual" && tabCfg.manualIds.length > 0) {
      const byId = new Map(products.map((p) => [p.id, p]));
      list = tabCfg.manualIds.map((id) => byId.get(id)).filter((p): p is Product => Boolean(p));
    } else {
      switch (browseState.group) {
        case 0:
          list = products.filter((p) => p.isFeatured).sort(byBest);
          break;
        case 1:
          list = [...products].sort(byBest);
          break;
        case 2:
          list = products.filter((p) => p.isNew).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.sortOrder - b.sortOrder);
          break;
        case 3:
          list = products
            .filter((p) => p.compareAtPrice !== null && p.compareAtPrice > p.price)
            .sort((a, b) => (b.compareAtPrice! - b.price) / b.compareAtPrice! - (a.compareAtPrice! - a.price) / a.compareAtPrice!);
          break;
        default:
          list = [...products].sort((a, b) => a.sortOrder - b.sortOrder);
      }
    }
    const min = Number(browseState.priceMin);
    const max = Number(browseState.priceMax);
    const hasMin = browseState.priceMin.trim() !== "" && Number.isFinite(min);
    const hasMax = browseState.priceMax.trim() !== "" && Number.isFinite(max);
    list = list.filter(
      (p) =>
        (!browseState.cats.length || browseState.cats.includes(p.categoryId)) &&
        (!browseState.brand || brandById.get(p.brandId)?.name === browseState.brand) &&
        (browseState.useCase < 0 || p.useCases.includes(USE_CASE_KEYS[browseState.useCase])) &&
        (!browseState.available || p.stock > 0) &&
        (!hasMin || p.price >= min) &&
        (!hasMax || p.price <= max) &&
        (!browseState.rating || ratingOf(p) >= browseState.rating) &&
        match(p, browseState.search),
    );
    switch (browseState.sort) {
      case 1:
        list = [...list].sort((a, b) => a.price - b.price);
        break;
      case 2:
        list = [...list].sort((a, b) => b.price - a.price);
        break;
      case 3:
        list = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
        break;
      case 4:
        list = [...list].sort((a, b) => {
          const da = a.compareAtPrice && a.compareAtPrice > a.price ? 1 - a.price / a.compareAtPrice : 0;
          const db = b.compareAtPrice && b.compareAtPrice > b.price ? 1 - b.price / b.compareAtPrice : 0;
          return db - da;
        });
        break;
      case 5:
        list = [...list].sort((a, b) => ratingOf(b) - ratingOf(a) || a.sortOrder - b.sortOrder);
        break;
      case 6:
        list = [...list].sort((a, b) => a.name.localeCompare(b.name));
        break;
      default:
        break;
    }
    return list;
  }, [products, data?.bestsellerIds, browseState, brandById, match, reviewsByProduct, landingConfig]);

  const openTrack = useCallback(() => {
    setPanel("");
    navigate("/track");
  }, [navigate]);

  const markProductViewed = useCallback(
    (id: string) => {
      setProductId(id);
      setRecentRaw((prev) => {
        const list = Array.isArray(prev) ? prev : [];
        return [id, ...list.filter((x) => x !== id)].slice(0, 10);
      });
    },
    [setRecentRaw],
  );

  const viewProduct = useCallback(
    (id: string) => {
      const product = productById.get(id);
      if (!product) return;
      markProductViewed(id);
      setPanel("");
      navigate(`/product/${encodeURIComponent(product.slug)}`);
    },
    [productById, markProductViewed, navigate],
  );

  const errorText = useCallback((err: unknown) => errorMessage(err), []);

  const value = useMemo<StorefrontContextValue | null>(() => {
    if (!data) return null;
    return {
      data,
      settings: data.settings,
      categories,
      brands,
      products,
      slides: data.slides,
      wilayas,
      cities,
      legalPages: data.legalPages,
      guides: data.guides,
      productById,
      loading,
      error,
      refetch,
      lang,
      langKey,
      ar,
      locale,
      setLang,
      t,
      money,
      catName,
      brandName,
      productReviews,
      productRating,
      categoryCount,
      brandCount,
      findCategory,
      componentCategories,
      peripheralCategories,
      panel,
      productId,
      currentProduct: productById.get(productId),
      fromPanel,
      openPanel,
      closePanel,
      backPanel,
      viewProduct,
      markProductViewed,
      openTrack,
      browseState,
      browse,
      setBrowse: setBrowseState,
      query: queryText,
      setQuery: setQueryText,
      searchResults,
      catalogItems,
      catalogRef,
      cart,
      bag,
      cartCount,
      cartSubtotal,
      addToCart,
      loadCartItems,
      updateQuantity,
      clearCart,
      wish,
      toggleWish,
      compare,
      toggleCompare,
      recent,
      address,
      updateAddress,
      currentWilaya,
      currentCityName,
      deliveryFee,
      freeShippingRemaining,
      promo,
      promoCode,
      promoLoading,
      applyPromo,
      clearPromo,
      discountTotal,
      orderTotal,
      match,
      errorText,
    };
  }, [
    data,
    categories,
    brands,
    products,
    wilayas,
    cities,
    productById,
    loading,
    error,
    refetch,
    lang,
    langKey,
    ar,
    locale,
    setLang,
    t,
    money,
    catName,
    brandName,
    productReviews,
    productRating,
    categoryCount,
    brandCount,
    findCategory,
    componentCategories,
    peripheralCategories,
    panel,
    productId,
    productById,
    fromPanel,
    openPanel,
    closePanel,
    backPanel,
    viewProduct,
    markProductViewed,
    openTrack,
    browseState,
    browse,
    queryText,
    searchResults,
    catalogItems,
    cart,
    bag,
    cartCount,
    cartSubtotal,
    addToCart,
    loadCartItems,
    updateQuantity,
    clearCart,
    wish,
    toggleWish,
    compare,
    toggleCompare,
    recent,
    address,
    updateAddress,
    currentWilaya,
    currentCityName,
    deliveryFee,
    freeShippingRemaining,
    promo,
    promoCode,
    promoLoading,
    applyPromo,
    clearPromo,
    discountTotal,
    orderTotal,
    match,
    errorText,
  ]);

  if (!value) {
    return <StorefrontShell loading={loading} error={error} refetch={refetch} />;
  }
  return <StorefrontContext.Provider value={value}>{children}</StorefrontContext.Provider>;
}

function StorefrontShell({ loading, error, refetch }: { loading: boolean; error: string | null; refetch: () => void }) {
  if (loading) return <StorefrontSkeleton />;
  return (
    <div className="sf-state-page">
      <div className="sf-state-card">
        <div className="logo" dir="ltr" aria-label="NEFPIXEL">
          <svg viewBox="0 0 46 36" aria-hidden="true">
            <path d="M0 34 10 2h9l10 16L34 2h11L35 34h-9L16 18l-5 16Z" />
            <path fill="white" d="M12 0h3l19 36h-3z" />
          </svg>
          NEFPIXEL
        </div>
        <h1>Store unavailable</h1>
        <p>{error || "The store could not be loaded."}</p>
        <button className="cta" type="button" onClick={refetch}>
          Try again
        </button>
      </div>
    </div>
  );
}

export function useStorefront(): StorefrontContextValue {
  const context = useContext(StorefrontContext);
  if (!context) throw new Error("useStorefront must be used inside StorefrontProvider");
  return context;
}
