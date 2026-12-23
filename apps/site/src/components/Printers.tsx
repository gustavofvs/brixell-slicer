"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useDeferredValue, useState } from "react";
import printers from "@/generated/printers.json";
import { say } from "@/lib/format";
import { photo, ROUTES, type Lang } from "@/lib/site";

/** Every printer by its photo, with a search. */
export function PrinterList({ lang }: { lang: Lang }) {
  const t = say(lang);
  const [text, setText] = useState("");
  const [vendor, setVendor] = useState<string | null>(null);
  const words = useDeferredValue(text).toLowerCase().split(/\s+/).filter(Boolean);
  const found = printers.filter((p) => (!vendor || p.vendor === vendor) && words.every((w) => `${p.vendor} ${p.model}`.toLowerCase().includes(w)));
  return (
    <div className="finder">
      <div className="finder-bar">
        <label className="field">
          <Search aria-hidden="true" />
          <span className="sr">{t("Procurar impressora", "Search printers")}</span>
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("Qual é a sua? Ex.: A1 mini", "Which one is yours? E.g. A1 mini")} />
        </label>
        <div className="tabs" role="group" aria-label={t("Marca", "Maker")}>
          {[null, "Bambu Lab", "Anycubic"].map((v) => (
            <button key={v ?? "all"} type="button" aria-pressed={vendor === v} onClick={() => setVendor(v)}>
              {v ?? t("Todas", "All")}
            </button>
          ))}
        </div>
      </div>
      <p className="sr" role="status">
        {found.length} {t("impressoras", "printers")}
      </p>
      {found.length ? (
        <ul className="printers">
          {found.map((p) => (
            <li key={p.slug}>
              <Link href={`${ROUTES.printers[lang]}/${p.slug}`}>
                <img src={photo(p.slug)} alt="" width={240} height={240} loading="lazy" />
                <strong>{p.model}</strong>
                <span>{p.vendor}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">
          {t("Ainda não temos essa. Por enquanto o Brixell cobre Bambu Lab e Anycubic de filamento, e um plugin pode ensinar outras.", "Not this one yet. For now Brixell covers Bambu Lab and Anycubic filament printers, and a plugin can teach it others.")}
        </p>
      )}
    </div>
  );
}
