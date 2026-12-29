import { useEffect, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, FileText, Mail, MapPin, Phone, ShieldCheck } from "lucide-react";
import { useStorefront } from "./StorefrontContext";
import { fetchLegalPage } from "../../lib/storefrontApi";
import { errorMessage } from "../../lib/supabase";
import { formatDate, localized } from "../../lib/format";
import { safeMailto, safeTelHref } from "../../lib/security";
import type { StoreSettings } from "../../lib/types";

/** Minimal safe markdown renderer: ## headings, - bullet lists, **bold**, paragraphs. */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={`${keyPrefix}-b-${index}`}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}

function RichText({ text }: { text: string }) {
  const blocks = text
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
  return (
    <div className="legal-body">
      {blocks.map((block, blockIndex) => {
        const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
        if (lines[0]?.startsWith("## ")) {
          const heading = lines[0].slice(3);
          const rest = lines.slice(1);
          return (
            <section key={blockIndex}>
              <h2>{heading}</h2>
              {rest.length > 0 && renderLines(rest, blockIndex)}
            </section>
          );
        }
        return <div key={blockIndex}>{renderLines(lines, blockIndex)}</div>;
      })}
    </div>
  );
}

function renderLines(lines: string[], blockIndex: number): ReactNode {
  const nodes: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = (index: number) => {
    if (!bullets.length) return;
    nodes.push(
      <ul key={`ul-${blockIndex}-${index}`}>
        {bullets.map((item, i) => (
          <li key={i}>{renderInline(item, `${blockIndex}-${index}-${i}`)}</li>
        ))}
      </ul>,
    );
    bullets = [];
  };
  lines.forEach((line, index) => {
    if (line.startsWith("- ")) {
      bullets.push(line.slice(2));
      return;
    }
    flush(index);
    nodes.push(<p key={`p-${blockIndex}-${index}`}>{renderInline(line, `${blockIndex}-${index}`)}</p>);
  });
  flush(lines.length);
  return nodes;
}

function CompanyBlock({ settings, t }: { settings: StoreSettings; t: (fr: string, en: string, ar: string) => string }) {
  const rows = [
    { label: t("Raison sociale", "Legal name", "الاسم القانوني"), value: settings.legalName || settings.storeName },
    settings.address && { label: t("Adresse", "Address", "العنوان"), value: settings.address, icon: MapPin },
    (settings.legalEmail || settings.contactEmail) && {
      label: t("E-mail", "Email", "البريد الإلكتروني"),
      value: settings.legalEmail || settings.contactEmail,
      href: safeMailto(settings.legalEmail || settings.contactEmail) ?? undefined,
      icon: Mail,
    },
    (settings.legalPhone || settings.contactPhone) && {
      label: t("Téléphone", "Phone", "الهاتف"),
      value: settings.legalPhone || settings.contactPhone,
      href: safeTelHref(settings.legalPhone || settings.contactPhone) ?? undefined,
      icon: Phone,
    },
    settings.rcNumber && { label: "RC", value: settings.rcNumber },
    settings.nifNumber && { label: "NIF", value: settings.nifNumber },
    settings.aiNumber && { label: t("Article d’imposition", "Tax article (AI)", "المادة الضريبية"), value: settings.aiNumber },
    settings.supportHours && { label: t("Horaires du support", "Support hours", "ساعات الدعم"), value: settings.supportHours },
  ].filter(Boolean) as { label: string; value: string; href?: string; icon?: typeof Mail }[];

  return (
    <aside className="legal-company soft">
      <h3>{t("Informations légales", "Legal information", "معلومات قانونية")}</h3>
      <dl>
        {rows.map((row) => (
          <div key={row.label}>
            <dt>{row.label}</dt>
            <dd>
              {row.href ? (
                <a href={row.href} dir="ltr">
                  {row.value}
                </a>
              ) : (
                <span dir="auto">{row.value}</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}

import { applySeoHead } from "../../lib/seoHead";
export default function LegalPage() {
  const { slug = "" } = useParams();
  const { t, langKey, settings, legalPages } = useStorefront();
  const query = useQuery({
    queryKey: ["legal-page", slug],
    queryFn: () => fetchLegalPage(slug),
    enabled: Boolean(slug),
    retry: 1,
  });
  const page = query.data ?? null;

  useEffect(() => {
    const title = page ? localized(page.title, langKey) : t("Informations légales", "Legal information", "معلومات قانونية");
    applySeoHead({ title: `${title} · ${settings.storeName}`, canonicalPath: `/legal/${encodeURIComponent(slug)}`, lang: langKey, noindex: !page && !query.isLoading });
  }, [page, langKey, settings.storeName, t, slug, query.isLoading]);

  if (query.isLoading) {
    return (
      <main className="shell legal-page">
        <div className="legal-layout">
          <div className="legal-nav soft legal-sk-nav" aria-hidden="true">
            <span className="sk-line w60" />
            <span className="sk-line w85" />
            <span className="sk-line w70" />
            <span className="sk-line w80" />
          </div>
          <article className="legal-article legal-sk-article" aria-hidden="true">
            <span className="sk-line w35" />
            <span className="sk-line w70 xl" />
            <span className="sk-line w85" />
            <span className="sk-line w85" />
            <span className="sk-line w60" />
            <span className="sk-line w70" />
            <span className="sk-line w80" />
          </article>
        </div>
      </main>
    );
  }

  if (query.isError || !page) {
    return (
      <main className="shell legal-page">
        <div className="legal-missing">
          <FileText />
          <h1>{t("Page introuvable", "Page not found", "الصفحة غير موجودة")}</h1>
          <p>
            {query.isError
              ? errorMessage(query.error)
              : t(
                  "Cette page légale n’existe pas ou n’est plus publiée.",
                  "This legal page does not exist or is no longer published.",
                  "هذه الصفحة القانونية غير موجودة أو لم تعد منشورة.",
                )}
          </p>
          <Link to="/" className="cta">
            {t("Retour à la boutique", "Back to the store", "العودة إلى المتجر")}
            <ArrowRight className="dir" />
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="shell legal-page">
      <div className="legal-layout">
        <nav className="legal-nav soft" aria-label={t("Pages légales", "Legal pages", "الصفحات القانونية")}>
          <span className="legal-nav-title">
            <ShieldCheck /> {t("Informations légales", "Legal", "قانوني")}
          </span>
          {legalPages.map((item) => (
            <Link key={item.slug} to={`/legal/${item.slug}`} className={item.slug === slug ? "active" : ""}>
              {localized(item.title, langKey)}
            </Link>
          ))}
        </nav>

        <article className="legal-article">
          <span className="eyebrow-text">{t("Informations légales", "Legal information", "معلومات قانونية")}</span>
          <h1>{localized(page.title, langKey)}</h1>
          {localized(page.summary, langKey) && <p className="legal-summary">{localized(page.summary, langKey)}</p>}
          <p className="legal-updated">
            {t("Dernière mise à jour", "Last updated", "آخر تحديث")} · {formatDate(page.updatedAt, langKey)}
          </p>
          <RichText text={localized(page.body, langKey)} />
        </article>

        <CompanyBlock settings={settings} t={t} />
      </div>
    </main>
  );
}
