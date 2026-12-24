"use client";

import { useEffect, useRef, useState } from "react";
import print from "@/content/brix.print.json";
import { duration, number, say } from "@/lib/format";
import type { Lang } from "@/lib/site";
import type { Paths } from "@/lib/engine/paths";
import { onThread, threadColor } from "../spool";
import { BrixPlace } from "../brix/Traveler";
import { brixPaths, movesAt, usePrintScene } from "./usePrint";

/** The scroll prints a real Brix, line by line, while three short texts say what a slicer does. */
export function Story({ lang }: { lang: Lang }) {
  const t = say(lang);
  const root = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const paths = useRef<Paths | null>(null);
  const layerText = useRef<HTMLSpanElement>(null);
  const timeText = useRef<HTMLSpanElement>(null);
  const gramsText = useRef<HTMLSpanElement>(null);
  const shown = useRef({ progress: -1, color: "" });
  const [step, setStep] = useState(0);

  const steps = [
    {
      title: t("Um fatiador corta a peça em camadas.", "A slicer cuts your part into layers."),
      text: t("O modelo 3D é só um desenho. A impressora precisa saber onde pôr cada linha de plástico, uma camada por cima da outra.", "A 3D model is only a drawing. The printer needs to know where each line of plastic goes, one layer on top of the other."),
    },
    {
      title: t("Decide o que vai dentro.", "It decides what goes inside."),
      text: t("Laranja é a parede que você vê. Amarelo é a parede que segura. Vinho é a grade leve do miolo, que economiza plástico.", "Orange is the wall you see. Yellow is the wall that holds it. Dark red is the light grid inside, which saves plastic."),
    },
    {
      title: t("E escreve o caminho todo.", "And it writes the whole path."),
      text: t(`Este Brix são ${number(lang, print.lines)} linhas de instruções. A impressora segue uma por uma.`, `This Brix is ${number(lang, print.lines)} lines of instructions, and the printer follows them one by one.`),
    },
    {
      title: t(`${duration(print.seconds)} depois, um Brix.`, `${duration(print.seconds)} later, a Brix.`),
      text: t(`Foi o tempo que o Brixell calculou, e foi o tempo que levou na nossa Kobra 4, já com a mesa quente.`, `That is what Brixell estimated, and that is how long it took on our Kobra 4 once the plate was hot.`),
    },
  ];

  useEffect(() => {
    void brixPaths().then((p) => (paths.current = p));
    return onThread(() => (shown.current.color = ""));
  }, []);

  usePrintScene(
    canvas,
    (scene, dt) => {
      const p = paths.current;
      const el = root.current;
      if (!p || !el) return false;
      const box = el.getBoundingClientRect();
      const wanted = Math.min(1, Math.max(0, -box.top / (box.height - innerHeight)));
      const s = shown.current;
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const first = s.progress === -1;
      // Follows the page a little behind it, so nothing here starts or stops at once.
      const progress = first || calm ? wanted : s.progress + (wanted - s.progress) * (1 - Math.exp(-dt * 4.5));
      let changed = !calm && progress < 0.86;
      const wantedStep = progress < 0.27 ? 0 : progress < 0.52 ? 1 : progress < 0.86 ? 2 : 3;
      if (wantedStep !== step) setStep(wantedStep);
      const color = `${threadColor()}${wantedStep === 1 || wantedStep === 2 ? "t" : ""}`;
      if (first) scene.setPaths(p);
      if (color !== s.color) {
        s.color = color;
        scene.setPaint(color.endsWith("t") ? "type" : "filament", threadColor());
        changed = true;
      }
      // Starts with a few layers down, ends whole a little before the section does.
      const done = Math.min(1, 0.02 + (progress / 0.86) * 0.98);
      const layer = done * print.layers;
      if (calm) scene.setProgress(movesAt(p, layer));
      else scene.follow(layer, dt);
      if (Math.abs(progress - s.progress) > 1e-5) {
        s.progress = progress;
        if (layerText.current) layerText.current.textContent = `${Math.round(layer)} / ${print.layers}`;
        if (timeText.current) timeText.current.textContent = duration(print.seconds * done);
        if (gramsText.current) gramsText.current.textContent = `${number(lang, print.grams * done, 1)} g`;
        // Starts beside the nozzle, draws back around the part and stops in front of its face.
        const turn = Math.min(1, progress / 0.9);
        scene.yaw = -2.3 + (turn * turn * (3 - 2 * turn)) * 1.82;
        scene.lift = 0.42 - progress * 0.12;
        scene.close = Math.max(0, 1 - progress / 0.5);
        changed = true;
      }
      return changed;
    },
    { shift: () => (innerWidth > 900 ? 0.2 : 0), room: () => (innerWidth > 900 ? 1.12 : 1.5) },
  );

  return (
    <section ref={root} className="story dark" id="como-funciona" aria-label={t("O que um fatiador faz", "What a slicer does")}>
      <div className="story-pin">
        <canvas ref={canvas} className="story-canvas" aria-hidden="true" />
        <div className="wrap story-words">
          {steps.map((s, i) => (
            <div key={s.title} className="story-step" data-on={i === step || undefined} aria-hidden={i !== step}>
              <h2>{s.title}</h2>
              <p>{s.text}</p>
            </div>
          ))}
        </div>
        <dl className="story-read">
          <div>
            <dt>{t("Camada", "Layer")}</dt>
            <dd>
              <span ref={layerText}>0 / {print.layers}</span>
            </dd>
          </div>
          <div>
            <dt>{t("Tempo", "Time")}</dt>
            <dd>
              <span ref={timeText}>1 min</span>
            </dd>
          </div>
          <div>
            <dt>{t("Plástico", "Plastic")}</dt>
            <dd>
              <span ref={gramsText}>0 g</span>
            </dd>
          </div>
        </dl>
        <BrixPlace className="story-brix" mood={step === 3 ? "proud" : "print"} label={t("Brix acompanha a impressão", "Brix watches the print")} />
      </div>
    </section>
  );
}
