import Link from "next/link";
import all from "@/generated/articles.json";
import nav from "@/generated/nav.json";
import { Download } from "lucide-react";
import { Drawing, hasDrawing } from "@/components/Drawing";
import { Top } from "@/components/Top";
import { day, say } from "@/lib/format";
import { pageMeta } from "@/lib/meta";
import { LOCALE, PRODUCT, ROUTES, SITE_URL, type Lang } from "@/lib/site";

export type Kind = keyof typeof all;
export const articlesOf = (kind: Kind, lang: Lang) => all[kind][lang];
/** The hub of the comparisons is an article too, called "index". */
export const slugsOf = (kind: Kind, lang: Lang) => articlesOf(kind, lang).filter((a) => a.slug !== "index").map(({ slug }) => ({ slug }));
const address = (kind: Kind, lang: Lang, slug: string) => (slug === "index" ? ROUTES[kind][lang] : `${ROUTES[kind][lang]}/${slug}`);

export function articleMeta(kind: Kind, lang: Lang, slug: string) {
  const a = articlesOf(kind, lang).find((a) => a.slug === slug);
  const pair = nav[kind].find((n) => n[lang] === slug);
  if (!a || !pair) return {};
  const meta = pageMeta(lang, { pt: address(kind, "pt", pair.pt), en: address(kind, "en", pair.en) }, a.head, a.description);
  return { ...meta, openGraph: { ...meta.openGraph, type: "article" as const, modifiedTime: a.updated } };
}

function List({ kind, lang, except }: { kind: Kind; lang: Lang; except?: string }) {
  const pages = articlesOf(kind, lang).filter((a) => a.slug !== "index" && a.slug !== except);
  return (
    <div className={kind === "guides" ? "drawn" : "doc-groups"}>
      {[...new Set(pages.map((a) => a.group))].map((group) => (
        <section key={group}>
          <h2>{group}</h2>
          <ul>
            {pages
              .filter((a) => a.group === group)
              .map((a) => (
                <li key={a.slug}>
                  <Link href={address(kind, lang, a.slug)}>
                    {kind === "guides" && hasDrawing(a.order) && <Drawing order={a.order} />}
                    <strong>{a.title}</strong>
                    <span>{a.description}</span>
                  </Link>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function GuidesPage({ lang }: { lang: Lang }) {
  const t = say(lang);
  return (
    <>
      <Top lang={lang} title={t("Guias de impressão 3D", "3D printing guides")} greet="look">
        <p className="lead">{t("Respostas para as dúvidas de quem imprime, com números medidos no motor do Brixell. Valem para qualquer fatiador.", "Answers to what people who print ask, with numbers measured in Brixell's engine. They work with any slicer.")}</p>
      </Top>
      <div className="wrap body">
        <List kind="guides" lang={lang} />
        <div className="prose" style={{ marginTop: "2rem" }}>
          <p>
            <Link href={ROUTES.compare[lang]}>{t("Qual fatiador usar", "Which slicer to use")}</Link>
            {" · "}
            <Link href={ROUTES.calculator[lang]}>{t("Calculadora de preço de peça 3D", "3D print price calculator")}</Link>
            {" · "}
            <Link href={ROUTES.docs[lang]}>{t("Documentação do Brixell", "Brixell documentation")}</Link>
          </p>
        </div>
      </div>
    </>
  );
}

export function ArticlePage({ kind, lang, slug }: { kind: Kind; lang: Lang; slug: string }) {
  const t = say(lang);
  const a = articlesOf(kind, lang).find((a) => a.slug === slug)!;
  const url = SITE_URL + address(kind, lang, slug);
  const home = kind === "guides" ? t("Guias", "Guides") : t("Qual fatiador usar", "Which slicer to use");
  const crumbs = [{ name: "Brixell", item: SITE_URL + ROUTES.home[lang] }, ...(slug === "index" ? [] : [{ name: home, item: SITE_URL + ROUTES[kind][lang] }]), { name: a.title, item: url }];
  const data = [
    {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: a.title,
      description: a.description,
      inLanguage: LOCALE[lang],
      dateModified: a.updated,
      datePublished: a.updated,
      image: `${SITE_URL}/og.jpg`,
      mainEntityOfPage: url,
      author: { "@type": "Person", name: "Gustavo Fernandes", url: "https://github.com/gustavofvs" },
      publisher: { "@type": "Organization", name: PRODUCT.name, url: SITE_URL },
    },
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 1, ...c })) },
  ];
  return (
    <>
      <div className="wrap body docs article">
        <article>
          <p className="crumbs">{slug === "index" ? <Link href={ROUTES.guides[lang]}>{t("Guias", "Guides")}</Link> : <Link href={ROUTES[kind][lang]}>{home}</Link>}</p>
          {kind === "guides" && hasDrawing(a.order) && <Drawing order={a.order} className="article-drawing" />}
          <div className="prose">
            <h1>{a.title}</h1>
            <p className="note">
              {t("Por Gustavo Fernandes, que faz o Brixell. Revisado em ", "By Gustavo Fernandes, who makes Brixell. Revised on ")}
              <time dateTime={a.updated}>{day(lang, `${a.updated}T12:00:00Z`)}</time>.
            </p>
            <div style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: a.html }} />
          </div>
          <aside className="article-end">
            <p>{t("O Brixell é um fatiador grátis, de código aberto e em português, para impressoras Bambu Lab e Anycubic.", "Brixell is a free, open source slicer for Bambu Lab and Anycubic printers. The app itself is in Portuguese.")}</p>
            <Link href={ROUTES.download[lang]} className="button">
              <Download aria-hidden="true" />
              {t("Baixar o Brixell", "Download Brixell")}
            </Link>
          </aside>
        </article>
        {a.headings.length > 1 && (
          <nav className="docs-toc" aria-label={t("Nesta página", "On this page")}>
            <h2>{t("Nesta página", "On this page")}</h2>
            {a.headings
              .filter((h) => h.depth === 2)
              .map((h) => (
                <a key={h.id} href={`#${h.id}`}>
                  {h.text}
                </a>
              ))}
          </nav>
        )}
      </div>
      <div className="wrap body" style={{ paddingTop: 0 }}>
        <List kind={kind} lang={lang} except={slug} />
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />
    </>
  );
}
