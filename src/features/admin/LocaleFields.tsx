import type { Localized } from "../../lib/types";

export const EMPTY_LOCALIZED: Localized = { en: "", fr: "", ar: "" };

const LANG_LABEL: Record<keyof Localized, string> = {
  en: "English",
  fr: "Français",
  ar: "العربية",
};

/** English-first localized inputs used across catalog and content forms. */
export function LocaleFields({
  label,
  value,
  onChange,
  multiline = false,
  rows = 3,
  required = false,
  hint,
}: {
  label: string;
  value: Localized;
  onChange: (next: Localized) => void;
  multiline?: boolean;
  rows?: number;
  required?: boolean;
  hint?: string;
}) {
  return (
    <div className="adm-field">
      <span>
        {label} {required && "*"}
      </span>
      <div className="adm-locale-grid">
        {(["en", "fr", "ar"] as const).map((lang) => (
          <label key={lang}>
            <small>
              {LANG_LABEL[lang]}
              {lang === "en" && required ? " *" : ""}
            </small>
            {multiline ? (
              <textarea
                rows={rows}
                dir={lang === "ar" ? "rtl" : "ltr"}
                value={value[lang]}
                onChange={(e) => onChange({ ...value, [lang]: e.target.value })}
              />
            ) : (
              <input
                dir={lang === "ar" ? "rtl" : "ltr"}
                value={value[lang]}
                onChange={(e) => onChange({ ...value, [lang]: e.target.value })}
              />
            )}
          </label>
        ))}
      </div>
      {hint && <small className="adm-hint">{hint}</small>}
    </div>
  );
}

/** Fills missing translations from English (or French) so no locale is blank. */
export function completeLocalized(value: Localized, fallback: string): Localized {
  const en = value.en.trim() || value.fr.trim() || fallback;
  return {
    en,
    fr: value.fr.trim() || en,
    ar: value.ar.trim() || en,
  };
}
