import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Lang } from "../../lib/types";
import { FR } from "./locale/fr";
import { AR } from "./locale/ar";

/**
 * Language of the operations workspace. The storefront keeps its own
 * language choice (np-lang); staff pick theirs independently here.
 */
export type AdminLang = Lang; // "fr" | "en" | "ar"

export const ADMIN_LANG_STORAGE_KEY = "np-admin-lang";

export const ADMIN_LANG_OPTIONS: { value: AdminLang; label: string }[] = [
  { value: "en", label: "English" },
  { value: "fr", label: "Français" },
  { value: "ar", label: "العربية" },
];

const HTML_LANG: Record<AdminLang, string> = { en: "en", fr: "fr", ar: "ar" };
const LOCALES: Record<AdminLang, string> = { en: "en-GB", fr: "fr-DZ", ar: "ar-DZ" };
const TABLES: Record<"fr" | "ar", Record<string, string>> = { fr: FR, ar: AR };

let activeLang: AdminLang = "en";

export function isAdminLang(value: unknown): value is AdminLang {
  return value === "en" || value === "fr" || value === "ar";
}

/** Current admin language for code that runs outside React (formatters, helpers). */
export function adminLang(): AdminLang {
  return activeLang;
}

export function adminLocale(lang: AdminLang = activeLang): string {
  return LOCALES[lang];
}

export function adminDir(lang: AdminLang = activeLang): "ltr" | "rtl" {
  return lang === "ar" ? "rtl" : "ltr";
}

/**
 * Translate a user-facing string. The English source string is the key, so a
 * missing translation falls back to readable English instead of a raw key.
 * Placeholders use {name} and are filled from `vars`.
 */
export function t(en: string, vars?: Record<string, string | number>): string {
  const table = activeLang === "en" ? null : TABLES[activeLang];
  let out = (table && table[en]) || en;
  if (vars) {
    for (const key of Object.keys(vars)) {
      out = out.split(`{${key}}`).join(String(vars[key]));
    }
  }
  return out;
}

/** Pick the singular or plural source string, then translate it. */
export function tPlural(count: number, one: string, other: string, vars?: Record<string, string | number>): string {
  return t(count === 1 ? one : other, { n: count, ...vars });
}

function readStoredLang(): AdminLang {
  try {
    const raw = localStorage.getItem(ADMIN_LANG_STORAGE_KEY);
    return isAdminLang(raw) ? raw : "en";
  } catch {
    return "en";
  }
}

interface AdminI18nValue {
  lang: AdminLang;
  dir: "ltr" | "rtl";
  setLang: (lang: AdminLang) => void;
}

const AdminI18nContext = createContext<AdminI18nValue | null>(null);

export function AdminI18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AdminLang>(() => readStoredLang());

  // Set synchronously so children render with the matching dictionary.
  activeLang = lang;

  const setLang = useCallback((next: AdminLang) => {
    const value = isAdminLang(next) ? next : "en";
    setLangState(value);
    try {
      localStorage.setItem(ADMIN_LANG_STORAGE_KEY, value);
    } catch {
      /* storage can be blocked in private mode */
    }
  }, []);

  // The workspace, its drawers (portalled to <body>) and toasts inherit the
  // document language and direction while admin screens are mounted.
  useEffect(() => {
    const root = document.documentElement;
    root.lang = HTML_LANG[lang];
    root.dir = adminDir(lang);
    return () => {
      root.lang = "en";
      root.dir = "ltr";
    };
  }, [lang]);

  const value = useMemo<AdminI18nValue>(
    () => ({ lang, dir: adminDir(lang), setLang }),
    [lang, setLang],
  );

  return (
    <AdminI18nContext.Provider value={value}>
      {/* Remount on language change so every t() call re-evaluates. */}
      <div className="adm-i18n-root" key={lang} lang={HTML_LANG[lang]} dir={value.dir}>
        {children}
      </div>
    </AdminI18nContext.Provider>
  );
}

export function useAdminI18n(): AdminI18nValue {
  const context = useContext(AdminI18nContext);
  if (!context) throw new Error("useAdminI18n must be used inside AdminI18nProvider");
  return context;
}
