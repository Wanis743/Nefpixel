import type { Lang, Localized } from "./types";

export const LOCALES: Record<Lang, string> = {
  fr: "fr-DZ",
  en: "en-GB",
  ar: "ar-DZ",
};

export const CURRENCY_LABEL: Record<Lang, string> = {
  fr: "DA",
  en: "DA",
  ar: "د.ج",
};

export function formatNumber(value: number, lang: Lang = "en"): string {
  return new Intl.NumberFormat(LOCALES[lang], {
    maximumFractionDigits: 0,
  }).format(Number.isFinite(value) ? value : 0);
}

export function formatMoney(
  value: number,
  lang: Lang = "en",
  currency = "DZD",
): string {
  const n = Number.isFinite(value) ? value : 0;
  if (currency === "DZD") {
    return `${formatNumber(n, lang)} ${CURRENCY_LABEL[lang]}`;
  }
  try {
    return new Intl.NumberFormat(LOCALES[lang], {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(n);
  } catch {
    return `${formatNumber(n, lang)} ${currency}`;
  }
}

/** Compact money for charts and KPI tiles: 1.2M DA, 340k DA. */
export function formatCompactMoney(value: number, lang: Lang = "en", currency = CURRENCY_LABEL[lang]): string {
  const n = Number.isFinite(value) ? value : 0;
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace(/\.00$/, "")}M ${currency}`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k ${currency}`;
  return `${Math.round(n)} ${currency}`;
}

export function formatDate(
  value: string | Date | null | undefined,
  lang: Lang = "en",
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" },
): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(LOCALES[lang], options).format(date);
}

export function formatDateTime(value: string | Date | null | undefined, lang: Lang = "en"): string {
  return formatDate(value, lang, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const AGO_COPY: Record<Lang, { now: string; minutes: (n: number) => string; hours: (n: number) => string; days: (n: number) => string }> = {
  en: { now: "just now", minutes: (n) => `${n}m ago`, hours: (n) => `${n}h ago`, days: (n) => `${n}d ago` },
  fr: { now: "à l’instant", minutes: (n) => `il y a ${n} min`, hours: (n) => `il y a ${n} h`, days: (n) => `il y a ${n} j` },
  ar: { now: "الآن", minutes: (n) => `قبل ${n} د`, hours: (n) => `قبل ${n} س`, days: (n) => `قبل ${n} ي` },
};

export function timeAgo(value: string | Date | null | undefined, lang: Lang = "en"): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  const diff = Date.now() - date.getTime();
  if (!Number.isFinite(diff)) return "—";
  const copy = AGO_COPY[lang] ?? AGO_COPY.en;
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return copy.now;
  if (minutes < 60) return copy.minutes(minutes);
  const hours = Math.round(minutes / 60);
  if (hours < 24) return copy.hours(hours);
  const days = Math.round(hours / 24);
  if (days < 30) return copy.days(days);
  return formatDate(date, lang, { day: "numeric", month: "short" });
}

export function localized(value: Partial<Localized> | null | undefined, lang: Lang): string {
  if (!value) return "";
  return value[lang] || value.en || value.fr || value.ar || "";
}

export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

export function percentChange(current: number, previous: number): number | null {
  if (!previous) return current > 0 ? 100 : null;
  return ((current - previous) / previous) * 100;
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function normalizeSearch(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\d]/gu, "");
}

export function todayInputValue(date = new Date()): string {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 10);
}

export function toDateTimeLocal(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const offset = d.getTimezoneOffset();
  return new Date(d.getTime() - offset * 60000).toISOString().slice(0, 16);
}
