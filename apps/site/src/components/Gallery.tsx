"use client";

import { Heart, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { findSetups, type Setup } from "@/lib/account";
import { number, say } from "@/lib/format";
import type { Lang } from "@/lib/site";

/** The values worth a look, with the words of the app. */
const SHOWN: Record<string, { pt: string; en: string; unit: string }> = {
  layer_height: { pt: "Altura da camada", en: "Layer height", unit: " mm" },
  wall_loops: { pt: "Paredes", en: "Walls", unit: "" },
  sparse_infill_density: { pt: "Miolo", en: "Infill", unit: "%" },
  outer_wall_speed: { pt: "Velocidade da parede de fora", en: "Outer wall speed", unit: " mm/s" },
};

export function Gallery({ lang }: { lang: Lang }) {
  const t = say(lang);
  const [text, setText] = useState("");
  const [sort, setSort] = useState<"top" | "new">("top");
  const [found, setFound] = useState<Setup[] | "offline" | null>(null);
  useEffect(() => {
    let old = false;
    const wait = setTimeout(
      () =>
        void findSetups({ text, sort })
          .then((s) => !old && setFound(s))
          .catch(() => !old && setFound("offline")),
      text ? 300 : 0,
    );
    return () => {
      old = true;
      clearTimeout(wait);
    };
  }, [text, sort]);
  return (
    <div>
      <div className="finder-bar">
        <label className="field">
          <Search aria-hidden="true" />
          <span className="sr">{t("Procurar ajustes", "Search settings")}</span>
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("Nome, pessoa ou filamento", "Name, person or filament")} />
        </label>
        <div className="tabs" role="group" aria-label={t("Ordem", "Order")}>
          {(["top", "new"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={sort === s} onClick={() => setSort(s)}>
              {s === "top" ? t("Mais curtidos", "Most liked") : t("Mais novos", "Newest")}
            </button>
          ))}
        </div>
      </div>
      <div aria-live="polite">
        {found === null && <p>{t("Procurando…", "Searching…")}</p>}
        {found === "offline" && <p className="empty">{t("O servidor da Comunidade não respondeu. Tente de novo daqui a pouco.", "The Community server did not answer. Try again in a while.")}</p>}
        {Array.isArray(found) && found.length === 0 && (
          <p className="empty">
            {text
              ? t("Nenhum ajuste com essas palavras.", "No settings with these words.")
              : t("Ninguém publicou ainda. A Comunidade acabou de abrir, e o primeiro ajuste pode ser o seu: no programa, aba Comunidade, botão de publicar.", "Nobody has published yet. The Community has just opened, and the first settings can be yours: in the app, Community tab, publish button.")}
          </p>
        )}
        {Array.isArray(found) && (
          <ul className="setups">
            {found.map((s) => (
              <li key={s.id} className="card setup">
                <h3>{s.name}</h3>
                <p>{s.printer.replace(/ ([\d.]+) nozzle$/, (_, n: string) => t(`, bico ${n.replace(".", ",")} mm`, `, ${n} mm nozzle`))}{s.material && ` · ${s.material}`}</p>
                {s.description && <p>{s.description}</p>}
                <dl>
                  {Object.entries(SHOWN).map(([key, { pt, en, unit }]) =>
                    s.values[key] === undefined ? null : (
                      <div key={key}>
                        <dt>{t(pt, en)}</dt>
                        <dd>
                          {typeof s.values[key] === "number" ? number(lang, s.values[key], 2).replace(/[.,]?0+$/, "") || "0" : String(s.values[key])}
                          {String(s.values[key]).endsWith("%") ? "" : unit}
                        </dd>
                      </div>
                    ),
                  )}
                </dl>
                <footer>
                  <span>@{s.author}</span>
                  <span style={{ display: "flex", gap: "0.35rem", alignItems: "center" }}>
                    <Heart size={16} aria-hidden="true" /> {s.likes}
                    <span className="sr">{t("curtidas", "likes")}</span>
                  </span>
                </footer>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
