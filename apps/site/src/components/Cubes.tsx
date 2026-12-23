"use client";

import { useState } from "react";
import { say } from "@/lib/format";
import type { Lang } from "@/lib/site";

/** Two cubes of two colours: layer by layer, or in turns of up to 3 mm (docs/releases/v0.3.0.md). */
export function Cubes({ lang }: { lang: Lang }) {
  const t = say(lang);
  const [less, setLess] = useState(true);
  const facts = less ? ["7", "9 g", "39 min"] : ["100", "35 g", "2 h 35 min"];
  return (
    <div className="cubes" data-less={less || undefined}>
      <div className="cubes-art" aria-hidden="true">
        <i />
        <i />
        <b style={{ "--n": less ? 8 : 40 } as React.CSSProperties} />
      </div>
      <div>
        <h3>{t("Troque menos de cor", "Change colors less")}</h3>
        <p>{t("Cada troca joga plástico fora. O Brixell pode subir uma peça de cada vez, em turnos de até 3 mm, em vez de trocar a cada camada.", "Every change throws plastic away. Brixell can grow one part at a time, in turns of up to 3 mm, instead of changing on every layer.")}</p>
        <label className="switch">
          <input type="checkbox" checked={less} onChange={(e) => setLess(e.target.checked)} />
          <i aria-hidden="true" />
          {t("Trocar menos de cor", "Change colors less")}
        </label>
      </div>
      <dl aria-live="polite">
        {[t("trocas", "changes"), t("de plástico", "of plastic"), t("de impressão", "to print")].map((label, i) => (
          <div key={label}>
            <dd>{facts[i]}</dd>
            <dt>{label}</dt>
          </div>
        ))}
      </dl>
      <p className="note">{t("Dois cubos de 20 mm numa Kobra 4, pelo cálculo do Brixell. Ainda falta confirmar com uma impressão real.", "Two 20 mm cubes on a Kobra 4, by Brixell's own estimate. Not confirmed with a real print yet.")}</p>
    </div>
  );
}
