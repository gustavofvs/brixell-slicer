import Link from "next/link";
import all from "@/generated/docs.json";
import { DocsPicker, DocsSearch } from "@/components/DocsSearch";
import { Top } from "@/components/Top";
import { say } from "@/lib/format";
import { ROUTES, SITE_URL, type Lang } from "@/lib/site";

export const docsOf = (lang: Lang) => all[lang];
export const docBy = (lang: Lang, slug: string) => docsOf(lang).find((d) => d.slug === slug);
const groups = (lang: Lang) => [...new Set(docsOf(lang).map((d) => d.group))].map((name) => ({ name, pages: docsOf(lang).filter((d) => d.group === name) }));

export function DocsHome({ lang }: { lang: Lang }) {
  const t = say(lang);
  return (
    <>
      <Top lang={lang} title={t("Aprenda a imprimir", "Learn to print")} greet="reel">
        <p className="lead">{t("Tudo sobre o Brixell, escrito para quem nunca ligou uma impressora 3D.", "Everything about Brixell, written for people who have never turned on a 3D printer.")}</p>
      </Top>
      <div className="wrap body docs-home">
        <DocsSearch lang={lang} />
        <div className="doc-groups" style={{ marginTop: "3.5rem" }}>
          {groups(lang).map((g) => (
            <section key={g.name}>
              <h2>{g.name}</h2>
              <ul>
                {g.pages.map((d) => (
                  <li key={d.slug}>
                    <Link href={`${ROUTES.docs[lang]}/${d.slug}`}>
                      <strong>{d.title}</strong>
                      <span>{d.description}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </>
  );
}

export function DocPage({ lang, slug }: { lang: Lang; slug: string }) {
  const t = say(lang);
  const pages = docsOf(lang);
  const at = pages.findIndex((d) => d.slug === slug);
  const doc = pages[at]!;
  const base = ROUTES.docs[lang];
  const crumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: t("Documentação", "Documentation"), item: `${SITE_URL}${base}` },
      { "@type": "ListItem", position: 2, name: doc.title, item: `${SITE_URL}${base}/${slug}` },
    ],
  };
  return (
    <div className="wrap body docs">
      <nav className="docs-nav" aria-label={t("Documentação", "Documentation")}>
        <DocsSearch lang={lang} />
        {groups(lang).map((g) => (
          <section key={g.name}>
            <h2>{g.name}</h2>
            <ul>
              {g.pages.map((d) => (
                <li key={d.slug}>
                  <Link href={`${base}/${d.slug}`} aria-current={d.slug === slug ? "page" : undefined}>
                    {d.title}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </nav>
      <DocsPicker lang={lang} slug={slug} groups={groups(lang).map((g) => ({ name: g.name, pages: g.pages.map(({ slug, title }) => ({ slug, title })) }))} />
      <article>
        <div className="prose">
          <h1>{doc.title}</h1>
          <p className="lead">{doc.description}</p>
          <div style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: doc.html }} />
        </div>
        <nav className="docs-next" aria-label={t("Páginas vizinhas", "Neighbouring pages")}>
          {pages[at - 1] ? (
            <Link href={`${base}/${pages[at - 1]!.slug}`} rel="prev">
              {t("Antes: ", "Before: ")}
              {pages[at - 1]!.title}
            </Link>
          ) : (
            <span />
          )}
          {pages[at + 1] && (
            <Link href={`${base}/${pages[at + 1]!.slug}`} rel="next">
              {t("Depois: ", "Next: ")}
              {pages[at + 1]!.title}
            </Link>
          )}
        </nav>
      </article>
      {doc.headings.length > 1 && (
        <nav className="docs-toc" aria-label={t("Nesta página", "On this page")}>
          <h2>{t("Nesta página", "On this page")}</h2>
          {doc.headings.map((h) => (
            <a key={h.id} href={`#${h.id}`} data-depth={h.depth}>
              {h.text}
            </a>
          ))}
        </nav>
      )}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(crumbs).replace(/</g, "\\u003c") }} />
    </div>
  );
}
