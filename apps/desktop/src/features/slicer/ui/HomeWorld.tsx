import { useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type * as React from "react";
import cloud0Dark from "@/assets/world/cloud0-dark.webp";
import cloud0Light from "@/assets/world/cloud0-light.webp";
import cloud1Dark from "@/assets/world/cloud1-dark.webp";
import cloud1Light from "@/assets/world/cloud1-light.webp";
import farDark from "@/assets/world/far-dark.webp";
import farLight from "@/assets/world/far-light.webp";
import nearDark from "@/assets/world/near-dark.webp";
import nearLight from "@/assets/world/near-light.webp";
import skyDark from "@/assets/world/sky-dark.webp";
import skyLight from "@/assets/world/sky-light.webp";
import stagesDark from "@/assets/world/tower-stages-dark.webp";
import stagesLight from "@/assets/world/tower-stages-light.webp";
import towerDark from "@/assets/world/tower-dark.webp";
import towerLight from "@/assets/world/tower-light.webp";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { useEffects } from "@/lib/effects";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { BrixFace } from "./Brix";
import { STAGES, towerStage } from "./homeWorldStage";

const ART = {
  light: { sky: skyLight, far: farLight, near: nearLight, tower: towerLight, stages: stagesLight, clouds: [cloud0Light, cloud1Light] },
  dark: { sky: skyDark, far: farDark, near: nearDark, tower: towerDark, stages: stagesDark, clouds: [cloud0Dark, cloud1Dark] },
} as const;

/** Left, top, width and height of each picture, in percent of the frame. */
const box = (left: number, top: number, width: number, height: number): React.CSSProperties => ({
  left: `${left}%`,
  top: `${top}%`,
  width: `${width}%`,
  height: `${height}%`,
});
const PLACE = {
  far: box(0, 27.1875, 100, 72.8125),
  near: box(0, 45, 100, 55),
  tower: box(59.0625, 16.5625, 15, 58.125),
  clouds: [box(37.5, 13, 13.1, 9.25), box(77, 10, 18.125, 11.25)],
} as const;
const BRIX = { x: 53, y: 61.2, size: 0.148 };

/** Pixels each layer moves with the pointer: the closer, the more. */
const DEPTH = { clouds: 5, far: 3, near: 9 } as const;

/** The land is printed once per launch; coming back to the start screen shows it at once. */
let printedOnce = false;
/** This computer could not keep up with the movement, so the landscape holds still until the next launch. */
let tooHeavy = false;
/** A frame that takes longer than this is a stutter one sees; so many of them in a row and the movement goes. */
const SLOW_FRAME_MS = 34;
const SLOW_FRAMES = 10;
/** The start of the app itself is not a fair moment to judge. */
const JUDGE_AFTER_MS = 3500;

/**
 * The world of the Brixell site behind the start screen: day in the light theme, night in the
 * dark one. Layered pictures moved by the compositor, and only Brix is real 3D: a live scene
 * is too heavy for the WebKit on a small Mac. Every movement ends, so an idle window costs nothing.
 *
 * `progress` is how much of the running print is done; the lighthouse stands that high.
 */
export function HomeWorld({ progress }: { progress: number | null }) {
  const { resolved } = useTheme();
  const { level } = useEffects();
  const [heavy, setHeavy] = useState(tooHeavy);
  const lively = !useReducedMotion() && level === "full" && !heavy;
  const art = ART[resolved];
  const root = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [opening] = useState(() => lively && !printedOnce);
  const [printing, setPrinting] = useState(opening);
  const [brix, setBrix] = useState(120);
  const stage = progress === null ? STAGES : towerStage(progress);

  useEffect(() => {
    printedOnce = true;
  }, []);

  // Brix is drawn at the size he has on screen, in steps, so dragging the window edge does not redo him every frame.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const fit = () => el.offsetWidth > 0 && setBrix(Math.round((el.offsetWidth * BRIX.size) / 8) * 8);
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const giveUp = useCallback(() => {
    tooHeavy = true;
    setPrinting(false);
    setHeavy(true);
  }, []);
  useParallax(root, lively, giveUp);

  return (
    <div ref={root} className="pointer-events-none absolute inset-0 overflow-hidden [container-type:size]" data-lively={lively || undefined}>
      {/* Covers the section like a photo; the hill with Brix keeps its place when the sides are cut. */}
      <div ref={frame} className="home-frame absolute">
        <img src={art.sky} alt="" draggable={false} className="absolute inset-0 size-full" />
        <div data-depth={DEPTH.clouds} className="absolute inset-0">
          {art.clouds.map((src, i) => (
            <img key={i} src={src} alt="" draggable={false} className={cn("absolute", lively && "home-cloud", resolved === "dark" && "opacity-55")} style={PLACE.clouds[i]} />
          ))}
        </div>
        <div data-depth={DEPTH.far} className={cn("absolute inset-0", opening && "home-rise-far")}>
          <img src={art.far} alt="" draggable={false} className="absolute" style={PLACE.far} />
        </div>
        <div data-depth={DEPTH.near} className={cn("absolute inset-0", opening && "home-rise-near")}>
          {resolved === "dark" && stage === STAGES && !printing && <Beam lively={lively} />}
          <img src={art.near} alt="" draggable={false} className="absolute" style={PLACE.near} />
          {printing ? (
            <span
              className="home-tower-print absolute"
              style={{ ...PLACE.tower, backgroundImage: `url(${art.stages})` }}
              onAnimationEnd={() => setPrinting(false)}
            />
          ) : stage === STAGES ? (
            <img src={art.tower} alt="" draggable={false} className="absolute" style={PLACE.tower} />
          ) : (
            <Hint label={t.home.lighthouse(progress ?? 0)}>
              <span
                data-stage={stage}
                className="home-tower pointer-events-auto absolute"
                style={{ ...PLACE.tower, backgroundImage: `url(${art.stages})`, backgroundPositionX: `${((stage - 1) / (STAGES - 1)) * 100}%` }}
              />
            </Hint>
          )}
          <span className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${BRIX.x}%`, top: `${BRIX.y}%` }}>
            <BrixFace size={brix} live interactive gesture="wave" mood={progress === null ? "idle" : "proud"} />
          </span>
        </div>
      </div>
      {/* Quiet ground for the words on the left. */}
      <div className="absolute inset-y-0 left-0 w-3/5 bg-linear-to-r from-white/60 to-transparent dark:from-[#0c1740]/75" />
    </div>
  );
}

/** The light of the tower: one slow turn when the screen opens, then it rests. */
function Beam({ lively }: { lively: boolean }) {
  return (
    <span className="absolute top-[27.06%] left-[64.37%] block [perspective:1200px]">
      <span className="absolute -top-[14cqw] -left-[14cqw] size-[28cqw] rounded-full bg-[radial-gradient(closest-side,rgb(255_196_110/0.42),transparent)]" />
      <span className={cn("home-beam absolute block", lively && "home-beam-turn")}>
        <span className="home-ray" />
        <span className="home-ray -scale-x-100" />
      </span>
    </span>
  );
}

/**
 * Leans the layers towards the pointer. Writes straight to the elements and stops once they are
 * there. Calls `giveUp` on a computer that cannot draw it smoothly.
 */
function useParallax(root: React.RefObject<HTMLElement | null>, on: boolean, giveUp: () => void) {
  useEffect(() => {
    const section = root.current?.parentElement;
    if (!on || !root.current || !section) return;
    const layers = [...root.current.querySelectorAll<HTMLElement>("[data-depth]")].map((el) => ({ el, depth: Number(el.dataset.depth) }));
    const at = { x: 0, y: 0 };
    const goal = { x: 0, y: 0 };
    let frame = 0;
    let last = 0;
    let slow = 0;
    const from = performance.now() + JUDGE_AFTER_MS;
    const tick = (now: number) => {
      if (last && now > from) slow = now - last > SLOW_FRAME_MS ? slow + 1 : Math.max(0, slow - 1);
      if (slow >= SLOW_FRAMES) return giveUp();
      const step = 1 - Math.exp(-Math.min(0.05, last ? (now - last) / 1000 : 0.016) * 5);
      last = now;
      at.x += (goal.x - at.x) * step;
      at.y += (goal.y - at.y) * step;
      const there = Math.abs(goal.x - at.x) + Math.abs(goal.y - at.y) < 0.004;
      for (const { el, depth } of layers) el.style.translate = `${(-at.x * depth).toFixed(2)}px ${(-at.y * depth * 0.5).toFixed(2)}px`;
      frame = there ? 0 : requestAnimationFrame(tick);
      if (there) last = 0;
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const r = section.getBoundingClientRect();
      goal.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      goal.y = ((e.clientY - r.top) / r.height) * 2 - 1;
      frame ||= requestAnimationFrame(tick);
    };
    section.addEventListener("pointermove", move, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      section.removeEventListener("pointermove", move);
      for (const { el } of layers) el.style.translate = "";
    };
  }, [root, on, giveUp]);
}
