import type { ReactNode } from "react";
import type { BrixGesture, BrixMood } from "@app/features/slicer/brixMotion";
import type { Lang } from "@/lib/site";
import { BrixPlace } from "./brix/Traveler";

/** The opening of an inner page. */
export function Top({ lang, title, children, greet = "wave", mood }: { lang: Lang; title: string; children?: ReactNode; greet?: BrixGesture; mood?: BrixMood }) {
  return (
    <header className="ground top">
      <div className="wrap top-in">
        <h1>{title}</h1>
        {children}
        <BrixPlace className="top-brix" greet={greet} mood={mood} label={lang === "pt" ? "Brix, o robô do Brixell" : "Brix, Brixell's robot"} />
      </div>
    </header>
  );
}
