"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useEffect, useState } from "react";
import { say } from "@/lib/format";
import { findDocs, type Entry } from "@/lib/find";
import { ROUTES, type Lang } from "@/lib/site";

/** Finds pages by any word in them. The text is fetched when the field is first used. */
export function DocsSearch({ lang }: { lang: Lang }) {
  const t = say(lang);
  const [text, setText] = useState("");
  const [wanted, setWanted] = useState(false);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  useEffect(() => {
    if (!wanted || entries) return;
    void fetch(`/app/search-${lang}.json`)
      .then((r) => r.json())
      .then(setEntries);
  }, [wanted, entries, lang]);
  const query = useDeferredValue(text);
  const found = entries && query.trim().length > 1 ? findDocs(entries, query) : null;
  return (
    <div className="search" onKeyDown={(e) => e.key === "Escape" && setText("")}>
      <label className="field">
        <Search aria-hidden="true" />
        <span className="sr">{t("Procurar na documentação", "Search the documentation")}</span>
        <input type="search" value={text} placeholder={t("O que você quer fazer?", "What do you want to do?")} onFocus={() => setWanted(true)} onChange={(e) => setText(e.target.value)} />
      </label>
      {found && (
        <ul>
          {found.map((d) => (
            <li key={d.slug}>
              <Link href={`${ROUTES.docs[lang]}/${d.slug}`} onClick={() => setText("")}>
                <strong>{d.title}</strong>
                <span>{d.around}</span>
              </Link>
            </li>
          ))}
          {found.length === 0 && <li style={{ padding: "0.7rem" }}>{t("Nada com essas palavras. Tente uma só.", "Nothing with these words. Try a single one.")}</li>}
        </ul>
      )}
    </div>
  );
}

/** The list of pages on a phone. */
export function DocsPicker({ lang, slug, groups }: { lang: Lang; slug: string; groups: { name: string; pages: { slug: string; title: string }[] }[] }) {
  const router = useRouter();
  return (
    <label className="field docs-pick">
      <span className="sr">{lang === "pt" ? "Ir para a página" : "Go to page"}</span>
      <select value={slug} onChange={(e) => router.push(`${ROUTES.docs[lang]}/${e.target.value}`)}>
        {groups.map((g) => (
          <optgroup key={g.name} label={g.name}>
            {g.pages.map((d) => (
              <option key={d.slug} value={d.slug}>
                {d.title}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
