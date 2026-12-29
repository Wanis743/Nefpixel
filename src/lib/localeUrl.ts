import type { Lang } from "./types";

export type UrlLang = "en" | "fr" | "ar";

export const URL_LANGUAGES: UrlLang[] = ["en", "fr", "ar"];

/** Strips a leading /fr, /ar or /en prefix from a pathname. Returns the detected language (null for root). */
export function stripLangPrefix(pathname: string): { lang: Lang | null; basePath: string } {
  const path = pathname || "/";
  const match = path.match(/^\/(fr|ar|en)(?=\/|$)/);
  if (!match) return { lang: null, basePath: path || "/" };
  const rest = path.slice(match[0].length) || "/";
  const lang: Lang = match[1] === "fr" ? "fr" : match[1] === "ar" ? "ar" : "en";
  return { lang, basePath: rest.startsWith("/") ? rest : `/${rest}` };
}

/** Builds a localized URL path: English is canonical unprefixed; French uses /fr, Arabic /ar. */
export function localizePath(path: string, lang: Lang | UrlLang | number): string {
  const cleanInput = (typeof path === "string" && path.trim() ? path : "/").trim();
  const hashIdx = cleanInput.indexOf("#");
  const hash = hashIdx >= 0 ? cleanInput.slice(hashIdx) : "";
  const withoutHash = hashIdx >= 0 ? cleanInput.slice(0, hashIdx) : cleanInput;
  const qIdx = withoutHash.indexOf("?");
  const search = qIdx >= 0 ? withoutHash.slice(qIdx) : "";
  const rawPath = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;

  // Never localize admin routes or static assets / files with extensions like .xml.
  if (rawPath.startsWith("/admin") || /^\/[^/]+\.[a-z0-9]{2,5}$/i.test(rawPath)) {
    return `${rawPath || "/"}${search}${hash}`;
  }

  const { basePath } = stripLangPrefix(rawPath);
  const langKey: Lang =
    typeof lang === "number" ? (lang === 0 ? "fr" : lang === 2 ? "ar" : "en") : lang === "fr" ? "fr" : lang === "ar" ? "ar" : "en";
  const prefix = langKey === "fr" ? "/fr" : langKey === "ar" ? "/ar" : "";
  const normalized = basePath === "/" ? "" : basePath.startsWith("/") ? basePath : `/${basePath}`;
  const result = `${prefix}${normalized}` || "/";
  return `${result}${search}${hash}`;
}

export function langCodeForKey(lang: Lang): string {
  return lang;
}

export function dirForLang(lang: Lang): "rtl" | "ltr" {
  return lang === "ar" ? "rtl" : "ltr";
}
