"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { say } from "@/lib/format";
import type { Lang } from "@/lib/site";

const COUNT = 252;
/** The same number for the same setting and goal, so server and browser draw alike. */
const noise = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** A drawing of the settings of a print, each one a slider that Brix moves when the goal changes. */
export function Knobs({ lang }: { lang: Lang }) {
  const t = say(lang);
  const [goal, setGoal] = useState(0);
  // The reasons are the app's own (guide.pt-BR.ts, version 0.5).
  const goals = [
    {
      name: t("Enfeite bonito", "A pretty ornament"),
      why: [
        [t("Miolo", "Infill"), t("Só cresce debaixo do topo, onde faz falta. Enfeite não precisa de mais.", "It grows only under the top, where it is needed. An ornament needs no more.")],
        [t("Parede de fora", "Outer wall"), t("Devagar, a parede de fora vibra menos e fica mais lisa.", "Taken slowly, the outer wall shakes less and comes out smoother.")],
        [t("Topo", "Top"), t("O bico passa de novo por cima e apaga os riscos.", "The nozzle goes over it again and wipes out the lines.")],
      ],
    },
    {
      name: t("Peça que faz força", "A part that takes load"),
      why: [
        [t("Miolo", "Infill"), t("Apoia para todos os lados.", "It braces in every direction.")],
        [t("Vãos", "Gaps"), t("Preenche também os vãos entre as paredes, para a peça ficar mais firme.", "The gaps between the walls are filled too, so the part is firmer.")],
        [t("União", "Bond"), t("O miolo entra mais na parede, para uma não soltar da outra.", "The infill reaches further into the wall, so they do not come apart.")],
      ],
    },
    {
      name: t("Pronto logo", "Done soon"),
      why: [
        [t("Miolo", "Infill"), t("Sai em linhas mais altas, uma a cada poucas camadas. Ninguém vê, e a impressão acaba antes.", "It is laid in taller lines, once every few layers. Nobody sees it, and the print ends sooner.")],
        [t("Deslocamento", "Travel"), t("Sem imprimir, o bico pode correr.", "When it is not printing, the nozzle can run.")],
        [t("Vãos no ar", "Bridges"), t("Até 10 mm a impressora atravessa sozinha, sem suporte.", "Up to 10 mm the printer crosses on its own, with no supports.")],
      ],
    },
  ] as const;
  const bars = useMemo(
    () =>
      Array.from({ length: COUNT }, (_, i) => {
        // About one in four stays where the printer's profile has it; the others follow the goal.
        if (noise(i) < 0.26) return 0.12 + 0.76 * noise(i * 7);
        const x = (i % 63) / 62;
        const row = Math.floor(i / 63);
        const wave = Math.sin(x * (3.2 + goal * 2.6) + row * (1.1 + goal * 0.8) + goal * 2.1);
        return Math.min(0.95, Math.max(0.05, 0.5 + 0.34 * wave + 0.16 * (noise(i * 3 + goal) - 0.5)));
      }),
    [goal],
  );
  return (
    <div className="knobs">
      <div className="knobs-goals" role="group" aria-label={t("O que você quer", "What you want")}>
        {goals.map((g, i) => (
          <button key={g.name} type="button" className="chip" aria-pressed={i === goal} onClick={() => setGoal(i)}>
            {g.name}
          </button>
        ))}
      </div>
      <div className="knobs-field" aria-hidden="true">
        {bars.map((v, i) => (
          <i key={i} style={{ "--v": v.toFixed(3), "--d": `${(i % 63) * 7}ms` } as CSSProperties} />
        ))}
      </div>
      <dl key={goal} className="knobs-why" aria-live="polite">
        {goals[goal]!.why.map(([name, text]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
