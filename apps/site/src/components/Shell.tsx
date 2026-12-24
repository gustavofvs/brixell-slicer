import "@/styles/site.css";
import type { ReactNode } from "react";
import { LOCALE, PRODUCT, REPO, ROUTES, SITE_URL, type Lang } from "@/lib/site";
import { say } from "@/lib/format";
import { latestRelease } from "@/lib/release";
import { Traveler } from "./brix/Traveler";
import { Motion } from "./Motion";
import { Mark } from "./Mark";
import { Nav } from "./Nav";
import { SPOOL_SCRIPT } from "./spool";

/** What is on every page, in one language. */
export async function Shell({ lang, children }: { lang: Lang; children: ReactNode }) {
  const t = say(lang);
  const release = await latestRelease();
  const app = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "@id": `${SITE_URL}/#app`,
    alternateName: "Brixell",
    description: t("Fatiador 3D grátis e de código aberto para impressoras Bambu Lab e Anycubic, com motor próprio.", "Free, open source 3D slicer for Bambu Lab and Anycubic printers, with its own engine."),
    name: PRODUCT.name,
    inLanguage: "pt-BR",
    isAccessibleForFree: true,
    applicationCategory: "DesignApplication",
    operatingSystem: "macOS 11+, Windows 10+, Linux",
    url: `${SITE_URL}${ROUTES.home[lang]}`,
    image: `${SITE_URL}/og.jpg`,
    softwareVersion: release?.version,
    license: "https://www.gnu.org/licenses/agpl-3.0.html",
    offers: { "@type": "Offer", price: 0, priceCurrency: "BRL" },
    author: { "@type": "Person", name: "Gustavo Fernandes", url: "https://github.com/gustavofvs" },
    sameAs: [REPO],
  };
  const columns = [
    {
      title: t("Programa", "The app"),
      links: [
        [t("Baixar", "Download"), ROUTES.download[lang]],
        [t("Vídeos", "Videos"), ROUTES.videos[lang]],
        [t("Impressoras", "Printers"), ROUTES.printers[lang]],
        [t("Novidades", "Releases"), ROUTES.releases[lang]],
        [t("Planos", "Roadmap"), ROUTES.plans[lang]],
        [t("ERP (futuro)", "ERP (future)"), ROUTES.erp[lang]],
      ],
    },
    {
      title: t("Aprender", "Learn"),
      links: [
        [t("Guias de impressão 3D", "3D printing guides"), ROUTES.guides[lang]],
        [t("Qual fatiador usar", "Which slicer to use"), ROUTES.compare[lang]],
        [t("Calculadora de preço", "Price calculator"), ROUTES.calculator[lang]],
        [t("Documentação", "Documentation"), ROUTES.docs[lang]],
        [t("Primeira impressão", "First print"), `${ROUTES.docs[lang]}/${t("primeira-impressao", "first-print")}`],
        [t("Criar um plugin", "Build a plugin"), "/en/docs/build-a-plugin"],
      ],
    },
    {
      title: t("Gente", "People"),
      links: [
        [t("Comunidade", "Community"), ROUTES.community[lang]],
        [t("Minha conta", "My account"), ROUTES.account[lang]],
        [t("Código no GitHub", "Code on GitHub"), REPO],
        [t("Avisar um problema", "Report a problem"), `${REPO}/issues`],
      ],
    },
  ];
  return (
    <html lang={LOCALE[lang]} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: SPOOL_SCRIPT }} />
      </head>
      <body>
        <a className="skip" href="#main">
          {t("Ir para o conteúdo", "Skip to content")}
        </a>
        <Nav lang={lang} />
        <main id="main">{children}</main>
        <footer className="footer">
          <div className="wrap footer-in">
            <div className="footer-brand">
              <Mark />
              <p>{t("Fatiador 3D grátis e de código aberto, feito no Brasil.", "A free, open source 3D slicer made in Brazil.")}</p>
            </div>
            {columns.map((c) => (
              <nav key={c.title} aria-label={c.title}>
                <h2>{c.title}</h2>
                <ul>
                  {c.links.map(([label, href]) => (
                    <li key={label}>
                      <a href={href}>{label}</a>
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
          <p className="wrap legal">
            {t(
              "Brixell Slicer é um projeto independente, sem ligação com Anycubic, Bambu Lab, Apple, Microsoft ou Google. Os nomes e logos são de seus donos. Tux, o pinguim do Linux: Larry Ewing.",
              "Brixell Slicer is an independent project, not affiliated with Anycubic, Bambu Lab, Apple, Microsoft or Google. Names and logos belong to their owners. Tux, the Linux penguin: Larry Ewing.",
            )}{" "}
            <a href={ROUTES.privacy[lang]}>{t("Privacidade", "Privacy")}</a>
          </p>
        </footer>
        <Traveler />
        <Motion />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(app).replace(/</g, "\\u003c") }} />
      </body>
    </html>
  );
}
