import { useReducedMotion } from "motion/react";
import { useState } from "react";
import type * as React from "react";
import { useEffects } from "@/lib/effects";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { BrixFace } from "../slicer/ui/Brix";
import { ART, PLACE } from "../slicer/ui/homeWorldArt";
import { STAGES, towerStage } from "../slicer/ui/homeWorldStage";

/**
 * The top of the update window: the world of the start screen, with the words over its sky.
 * The lighthouse is printed when the window opens, and again, as high as the download is,
 * while the update installs (`progress`, 0 to 100; null when nothing is installing).
 */
export function UpdateBanner({ progress, children }: { progress: number | null; children: React.ReactNode }) {
  const { resolved } = useTheme();
  const { level } = useEffects();
  const lively = !useReducedMotion() && level === "full";
  const [printing, setPrinting] = useState(lively);
  const art = ART[resolved];
  const installing = progress !== null;
  const stage = installing ? (progress >= 100 ? STAGES : towerStage(progress)) : STAGES;

  return (
    <div className="relative h-60 shrink-0 overflow-hidden [container-type:size]">
      <div aria-hidden="true" className="absolute top-[-17%] left-[-7%] aspect-2/1 w-[132%]">
        <img src={art.sky} alt="" draggable={false} className="absolute inset-0 size-full" />
        {art.clouds.map((src, i) => (
          <img key={i} src={src} alt="" draggable={false} className={cn("absolute", lively && "home-cloud", resolved === "dark" && "opacity-55")} style={PLACE.clouds[i]} />
        ))}
        <img src={art.far} alt="" draggable={false} className="absolute" style={PLACE.far} />
        <img src={art.near} alt="" draggable={false} className="absolute" style={PLACE.near} />
        {printing && !installing ? (
          <span
            className="home-tower-print absolute"
            style={{ ...PLACE.tower, backgroundImage: `url(${art.stages})`, animationDelay: "0.35s" }}
            onAnimationEnd={() => setPrinting(false)}
          />
        ) : stage === STAGES ? (
          <img src={art.tower} alt="" draggable={false} className="absolute" style={PLACE.tower} />
        ) : (
          <span
            data-stage={stage}
            className="home-tower absolute"
            style={{ ...PLACE.tower, backgroundImage: `url(${art.stages})`, backgroundPositionX: `${((stage - 1) / (STAGES - 1)) * 100}%` }}
          />
        )}
        <span className="absolute top-[60%] left-[53%] -translate-x-1/2 -translate-y-1/2">
          <BrixFace size={104} live gesture={installing ? undefined : "wave"} mood={installing ? "busy" : "proud"} />
        </span>
      </div>
      {/* Quiet ground for the words. */}
      <div aria-hidden="true" className="absolute inset-y-0 left-0 w-3/4 bg-linear-to-r from-white/85 via-white/70 to-transparent dark:from-[#0c1740]/90 dark:via-[#0c1740]/60" />
      <div className="relative flex h-full w-[56%] flex-col items-start justify-center gap-3 pl-7">{children}</div>
    </div>
  );
}
