import Link from "next/link";
import { Top } from "@/components/Top";
import { day, say } from "@/lib/format";
import { publishedNotes } from "@/lib/release";
import { REPO, ROUTES, type Lang } from "@/lib/site";

export async function Releases({ lang }: { lang: Lang }) {
  const t = say(lang);
  const notes = await publishedNotes();
  return (
    <>
      <Top lang={lang} title={t("O que mudou", "What changed")} greet="stretch">
        <p className="lead">
          {t("Cada versão do Brixell, da mais nova para a mais antiga. As notas são escritas em inglês, porque o projeto é aberto para gente de todo lugar.", "Every version of Brixell, newest first.")}{" "}
          <Link href={ROUTES.plans[lang]}>{t("O que vem depois", "What comes next")}</Link>
        </p>
      </Top>
      <div className="wrap body stack">
        {notes.map((n, i) => (
          <article key={n.version} className="release" id={`v${n.version}`}>
            <header>
              <h2>{n.version}</h2>
              {i === 0 && <p className="now">{t("Versão atual", "Current version")}</p>}
              {n.date && <p>{day(lang, `${n.date}T12:00:00Z`)}</p>}
              <a href={`${REPO}/releases/tag/v${n.version}`}>{t("Ver no GitHub", "See it on GitHub")}</a>
            </header>
            <div lang="en">
              <div className="prose" dangerouslySetInnerHTML={{ __html: n.summary }} />
              {n.notes && (
                <details open={i === 0}>
                  <summary>{t("Tudo o que mudou nesta versão", "Everything that changed in this version")}</summary>
                  <div className="prose" dangerouslySetInnerHTML={{ __html: n.notes }} />
                </details>
              )}
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
