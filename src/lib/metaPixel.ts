type FbqFn = ((...args: unknown[]) => void) & { loaded?: boolean; version?: string; queue?: unknown[] };

declare global {
  interface Window {
    fbq?: FbqFn;
    _fbq?: unknown;
  }
}

let initialized = false;
let pixelIdValue = "";

function getConfiguredPixelId(): string {
  const raw = String(import.meta.env.VITE_META_PIXEL_ID || "").trim();
  return /^\d{5,25}$/.test(raw) ? raw : "";
}

/**
 * Initializes Meta Pixel ONLY when VITE_META_PIXEL_ID is configured.
 * Without that env var it is a complete no-op (no scripts loaded, no tracking).
 */
export function initMetaPixel(): boolean {
  if (initialized) return Boolean(pixelIdValue);
  if (typeof window === "undefined") return false;

  const id = getConfiguredPixelId();
  if (!id) {
    initialized = true;
    pixelIdValue = "";
    return false;
  }

  initialized = true;
  pixelIdValue = id;

  if (typeof window.fbq !== "function") {
    const queue: unknown[] = [];
    const fn: FbqFn = (...args: unknown[]) => {
      queue.push(args);
    };
    fn.loaded = true;
    fn.version = "2.0";
    fn.queue = queue;
    window.fbq = fn;
    window._fbq = fn;
  }

  if (!document.querySelector('script[src*="connect.facebook.net/en_US/fbevents.js"]')) {
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://connect.facebook.net/en_US/fbevents.js";
    document.head.appendChild(script);
  }

  window.fbq!("init", pixelIdValue);
  return true;
}

export function trackMetaEvent(
  event: "PageView" | "ViewContent" | "AddToCart" | "Purchase",
  params?: Record<string, unknown>,
): void {
  if (!initMetaPixel() || !window.fbq) return;
  if (params && Object.keys(params).length) window.fbq("track", event, params);
  else window.fbq("track", event);
}
