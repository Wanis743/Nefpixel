import type { MarketingConfig } from "./types";

type FbqFn = ((...args: unknown[]) => void) & { loaded?: boolean; version?: string; queue?: unknown[] };

declare global {
  interface Window {
    fbq?: FbqFn;
    _fbq?: unknown;
    ttq?: Record<string, (...args: unknown[]) => void> & ((...args: unknown[]) => void) & { _queue?: unknown[][] };
    gtag?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
    snaptr?: ((...args: unknown[]) => void) & { queue?: unknown[] };
  }
}

const DEFAULT_MARKETING: MarketingConfig = {
  metaPixelId: "",
  metaCapiEnabled: false,
  ga4Id: "",
  googleAdsId: "",
  googleAdsPurchaseLabel: "",
  tiktokPixelId: "",
  snapchatPixelId: "",
};

let marketing: MarketingConfig = { ...DEFAULT_MARKETING };
let metaInitialized = false;
let gaInitialized = false;
let tiktokInitialized = false;
let snapInitialized = false;
let metaPixelIdValue = "";

function analyticsOptedOut(): boolean {
  if (typeof window === "undefined") return true;
  try {
    if (window.localStorage.getItem("np-analytics-optout") === "1") return true;
  } catch {
    /* storage unavailable */
  }
  return window.location.pathname.startsWith("/admin");
}

function envPixelId(): string {
  const raw = String(import.meta.env?.VITE_META_PIXEL_ID || "").trim();
  return /^\d{5,25}$/.test(raw) ? raw : "";
}

function isValidId(kind: keyof MarketingConfig, value: string): boolean {
  switch (kind) {
    case "metaPixelId":
      return /^\d{5,25}$/.test(value);
    case "ga4Id":
      return /^G-[A-Z0-9]{4,20}$/.test(value);
    case "googleAdsId":
      return /^AW-[0-9]{6,20}$/.test(value);
    case "tiktokPixelId":
      return /^[A-Z0-9]{10,30}$/.test(value);
    case "snapchatPixelId":
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
    default:
      return false;
  }
}

function injectScriptOnce(srcContains: string, buildSrc: () => string): void {
  if (typeof document === "undefined") return;
  if (document.querySelector(`script[src*="${srcContains}"]`)) return;
  const s = document.createElement("script");
  s.async = true;
  s.src = buildSrc();
  document.head.appendChild(s);
}

function ensureMetaPixel(): boolean {
  if (analyticsOptedOut()) return false;
  if (metaInitialized) return Boolean(metaPixelIdValue);
  const id = isValidId("metaPixelId", marketing.metaPixelId) ? marketing.metaPixelId : envPixelId();
  if (!id) return false;

  metaInitialized = true;
  metaPixelIdValue = id;
  if (typeof window.fbq !== "function") {
    const queue: unknown[] = [];
    const fn = ((...args: unknown[]) => {
      queue.push(args);
    }) as FbqFn;
    fn.loaded = true;
    fn.version = "2.0";
    fn.queue = queue;
    window.fbq = fn;
    window._fbq = fn;
  }
  injectScriptOnce("connect.facebook.net/en_US/fbevents.js", () => "https://connect.facebook.net/en_US/fbevents.js");
  window.fbq!("init", id);
  return true;
}

function ensureGtag(): void {
  if (analyticsOptedOut()) return;
  if (gaInitialized) return;
  const ga4 = isValidId("ga4Id", marketing.ga4Id) ? marketing.ga4Id : "";
  const ads = isValidId("googleAdsId", marketing.googleAdsId) ? marketing.googleAdsId : "";
  if (!ga4 && !ads) return;
  gaInitialized = true;

  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== "function") {
    window.gtag = function (...args: unknown[]) {
      window.dataLayer!.push(args);
    };
  }
  injectScriptOnce("googletagmanager.com/gtag/js", () =>
    `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga4 || ads)}`,
  );
  window.gtag("js", new Date());
  if (ga4) window.gtag("config", ga4);
  if (ads) window.gtag("config", ads);
}

function ensureTiktok(): boolean {
  if (analyticsOptedOut()) return false;
  const id = isValidId("tiktokPixelId", marketing.tiktokPixelId) ? marketing.tiktokPixelId : "";
  if (!id) return false;
  if (tiktokInitialized) return true;
  tiktokInitialized = true;

  if (typeof window.ttq !== "function") {
    const queue: unknown[][] = [];
    const base = (...args: unknown[]) => {
      queue.push(args);
    };
    const proxy = new Proxy(base, {
      get(target, prop: string) {
        if (prop === "_queue") return queue;
        if (prop in target) return (target as unknown as Record<string, unknown>)[prop];
        return (...args: unknown[]) => {
          queue.push([prop, ...args]);
        };
      },
      apply(target, _thisArg, args) {
        target(...args);
      },
    }) as unknown as Window["ttq"];
    window.ttq = proxy;
  }
  injectScriptOnce("analytics.tiktok.com/i18n/pixel/events.js", () =>
    `https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=${encodeURIComponent(id)}&lib=ttq`,
  );
  try {
    window.ttq?.load?.(id);
  } catch {
    /* official loader also auto-loads via sdkid */
  }
  return true;
}

function ensureSnap(): boolean {
  if (analyticsOptedOut()) return false;
  const id = isValidId("snapchatPixelId", marketing.snapchatPixelId) ? marketing.snapchatPixelId : "";
  if (!id) return false;
  if (snapInitialized) return true;
  snapInitialized = true;

  if (typeof window.snaptr !== "function") {
    const queue: unknown[] = [];
    const fn = ((...args: unknown[]) => {
      queue.push(args);
    }) as NonNullable<Window["snaptr"]>;
    fn.queue = queue;
    window.snaptr = fn;
  }
  injectScriptOnce("sc-static.net/scevent.min.js", () => "https://sc-static.net/scevent.min.js");
  try {
    window.snaptr?.("init", id, { user_email: "", client_dedup_id: "" });
  } catch {
    /* stub queues until script loads */
  }
  return true;
}

export function configureMarketing(config: Partial<MarketingConfig> | null | undefined): void {
  marketing = {
    ...DEFAULT_MARKETING,
    ...marketing,
    ...(config || {}),
  };
  if (analyticsOptedOut()) return;
  ensureMetaPixel();
  ensureGtag();
  ensureTiktok();
  ensureSnap();
}

export function initMetaPixel(): boolean {
  return ensureMetaPixel();
}

function newEventId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  }
}

function readCookie(name: string): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : "";
}

function sendServerCapi(
  event: string,
  params: Record<string, unknown> | undefined,
  eventId: string,
  user?: { email?: string; phone?: string },
): void {
  if (!marketing.metaCapiEnabled) return;
  const base = String(import.meta.env?.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  const anonKey = String(import.meta.env?.VITE_SUPABASE_ANON_KEY || "");
  if (!base || !anonKey) return;

  const path = typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/";
  fetch(`${base}/functions/v1/capi-events`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
    },
    body: JSON.stringify({
      event_name: event,
      event_id: eventId,
      event_time: Math.floor(Date.now() / 1000),
      event_source_url: path,
      custom_data: params || {},
      user: {
        email: user?.email || "",
        phone: user?.phone || "",
        fbp: readCookie("_fbp"),
        fbc: readCookie("_fbc"),
      },
    }),
    keepalive: true,
  }).catch(() => {
    /* analytics must never break checkout or storefront */
  });
}

/**
 * Fires configured pixels (Meta, TikTok, GA4, Google Ads, Snapchat) and server-side Meta CAPI
 * with a shared event_id so Pixel + Conversions API deduplicate into one conversion.
 * Never tracks back-office pages.
 */
export function trackMetaEvent(
  event: "PageView" | "ViewContent" | "AddToCart" | "Purchase" | "Search" | "AddToWishlist" | "InitiateCheckout" | "Lead" | string,
  params?: Record<string, unknown>,
  eventId?: string,
  opts?: { user?: { email?: string; phone?: string } },
): void {
  if (analyticsOptedOut()) return;
  const p = params && Object.keys(params).length ? params : undefined;
  const eid = eventId && /^[A-Za-z0-9_-]{8,64}$/.test(eventId) ? eventId : newEventId();

  const fbq = ensureMetaPixel() ? window.fbq : undefined;
  if (fbq) {
    if (p) fbq("track", event, p, { eventID: eid });
    else fbq("track", event, {}, { eventID: eid });
  }

  // Meta CAPI mirrors supported standard events only (PageView, ViewContent, AddToCart, Purchase, etc. all whitelisted in SQL).
  sendServerCapi(event, p, eid, opts?.user);

  const ttq = window.ttq;
  if (ensureTiktok() && ttq) {
    try {
      if (event === "PageView") ttq.page?.();
      else if (event === "Purchase") ttq.track?.("CompletePayment", p || {});
      else if (event === "Lead") ttq.track?.("SubmitForm", p || {});
      else ttq.track?.(event, p || {});
    } catch {
      /* ignore */
    }
  }

  ensureGtag();
  if (window.gtag) {
    try {
      const gaMap: Record<string, string> = {
        PageView: "page_view",
        ViewContent: "view_item",
        AddToCart: "add_to_cart",
        Purchase: "purchase",
        Search: "search",
        AddToWishlist: "add_to_wishlist",
        InitiateCheckout: "begin_checkout",
        Lead: "generate_lead",
      };
      const gaName = gaMap[event];
      if (gaName) window.gtag("event", gaName, { ...(p || {}), event_id: eid });
      if (event === "Purchase" && marketing.googleAdsId && marketing.googleAdsPurchaseLabel) {
        window.gtag("event", "conversion", {
          send_to: `${marketing.googleAdsId}/${marketing.googleAdsPurchaseLabel}`,
          value: Number(p?.value || 0),
          currency: String(p?.currency || "DZD"),
          transaction_id: eid,
        });
      }
    } catch {
      /* ignore */
    }
  }

  const snap = window.snaptr;
  if (ensureSnap() && snap) {
    try {
      const snapMap: Record<string, string> = {
        PageView: "PAGE_VIEW",
        ViewContent: "VIEW_CONTENT",
        AddToCart: "ADD_CART",
        Purchase: "PURCHASE",
        Search: "SEARCH",
        InitiateCheckout: "START_CHECKOUT",
        Lead: "SIGN_UP",
      };
      const snapEv = snapMap[event];
      if (snapEv) snap("track", snapEv, p || {});
    } catch {
      /* ignore */
    }
  }
}
