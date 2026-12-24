import type { ReactNode } from "react";
import type { BrixGesture, BrixMood } from "@app/features/slicer/brixMotion";
import type { Lang } from "@/lib/site";
import { Strand } from "./brix/Strand";
import { BrixPlace } from "./brix/Traveler";

/** The opening of an inner page. */
export function Top({ lang, title, children, greet = "wave", mood }: { lang: Lang; title: string; children?: ReactNode; greet?: BrixGesture; mood?: BrixMood }) {
  return (
    <header className="ground top">
      <Strand />
      <div className="wrap top-in">
        <h1>
          <span>
            <b>{title}</b>
          </span>
        </h1>
        {children}
        <BrixPlace className="top-brix" greet={greet} mood={mood} label={lang === "pt" ? "Brix, o robô do Brixell" : "Brix, Brixell's robot"} />
      </div>
    </header>
  );
}
