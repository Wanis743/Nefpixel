import type { Lang } from "./types";
import { dirForLang, localizePath } from "./localeUrl";

export interface SeoHeadInput {
  title: string;
  description?: string;
  canonicalPath: string;
  lang: Lang;
  image?: string | null;
  type?: "website" | "product" | "article";
  noindex?: boolean;
}

const SITE_ORIGIN_DEFAULT = "https://nefpixel.vercel.app";

function siteOrigin(): string {
  const envOrigin = String(import.meta.env?.VITE_PUBLIC_SITE_URL || "").trim();
  if (envOrigin && /^https?:\/\//.test(envOrigin)) return envOrigin.replace(/\/+$/, "");
  if (typeof window !== "undefined" && window.location?.origin && !/^(http:\/\/(127\.0\.0\.1|localhost))/.test(window.location.origin)) {
    return window.location.origin.replace(/\/+$/, "");
  }
  return SITE_ORIGIN_DEFAULT;
}

function upsertMeta(attr: "name" | "property", key: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function upsertLink(rel: string, href: string, extra?: Record<string, string>, marker?: string): HTMLLinkElement {
  const selector = marker
    ? `link[data-np="${marker}"]`
    : `link[rel="${rel}"]`;
  let el = document.head.querySelector<HTMLLinkElement>(selector);
  if (!el) {
    el = document.createElement("link");
    el.rel = rel;
    el.setAttribute("data-np-mark", "1");
    if (marker) el.setAttribute("data-np", marker);
    document.head.appendChild(el);
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) el.setAttribute(k, v);
  }
  el.href = href;
  return el;
}

/** Applies localized title, meta description, canonical and hreflang alternate links. */
export function applySeoHead(input: SeoHeadInput): void {
  if (typeof document === "undefined") return;
  const origin = siteOrigin();
  const { title, description, canonicalPath, lang } = input;

  document.title = title;
  document.documentElement.lang = lang;
  document.documentElement.dir = dirForLang(lang);

  if (description) upsertMeta("name", "description", description.slice(0, 320));

  // Canonical always points to the language-specific clean URL (without tracking query params).
  const baseCanonical = canonicalPath.split("?")[0].split("#")[0] || "/";
  const canonicalUrl = `${origin}${localizePath(baseCanonical, lang)}`;
  upsertLink("canonical", canonicalUrl);

  // hreflang alternates for EN (unprefixed), FR (/fr) and AR (/ar) + x-default.
  const langs: Lang[] = ["en", "fr", "ar"];
  for (const alt of langs) {
    upsertLink("alternate", `${origin}${localizePath(baseCanonical, alt)}`, undefined, `hreflang-${alt}`).setAttribute(
      "hreflang",
      alt,
    );
  }
  upsertLink("alternate", `${origin}${localizePath(baseCanonical, "en")}`, undefined, "hreflang-x-default").setAttribute(
    "hreflang",
    "x-default",
  );

  upsertMeta("property", "og:title", title);
  if (description) upsertMeta("property", "og:description", description.slice(0, 320));
  upsertMeta("property", "og:url", canonicalUrl);
  upsertMeta("property", "og:type", input.type || "website");
  upsertMeta("property", "og:locale", lang === "ar" ? "ar_DZ" : lang === "fr" ? "fr_DZ" : "en_US");
  if (input.image) upsertMeta("property", "og:image", input.image.startsWith("http") ? input.image : `${origin}${input.image}`);

  upsertMeta("name", "robots", input.noindex ? "noindex, follow" : "index, follow");
}

/** Safely serializes JSON for an inline application/ld+json script block. */
export function jsonForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Injects or replaces client-side JSON-LD graph scripts keyed by element id. */
export function setJsonLdBlock(id: string, data: unknown | null): void {
  if (typeof document === "undefined") return;
  const existing = document.getElementById(id);
  if (!data) {
    existing?.remove();
    return;
  }
  const script = (existing as HTMLScriptElement | null) || document.createElement("script");
  script.id = id;
  script.type = "application/ld+json";
  script.textContent = jsonForInlineScript(data);
  if (!existing) document.head.appendChild(script);
}
