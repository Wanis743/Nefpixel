import { ADMIN_LANG_OPTIONS, useAdminI18n, type AdminLang } from "./i18n";
import { t } from "./i18n";

/** Compact language select for the workspace top bar. */
export function AdminLanguageSelect() {
  const { lang, setLang } = useAdminI18n();
  return (
    <select
      className="adm-lang-select"
      value={lang}
      aria-label={t("Language")}
      title={t("Language")}
      onChange={(event) => setLang(event.target.value as AdminLang)}
    >
      {ADMIN_LANG_OPTIONS.map((option) => (
        <option key={option.value} value={option.value} lang={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/** Three-button language switch for the sign-in card. */
export function AdminLanguageSwitch() {
  const { lang, setLang } = useAdminI18n();
  return (
    <div className="adm-lang-switch" role="group" aria-label={t("Language")}>
      {ADMIN_LANG_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          lang={option.value}
          title={option.label}
          aria-pressed={lang === option.value}
          className={lang === option.value ? "active" : ""}
          onClick={() => setLang(option.value)}
        >
          {option.value.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
