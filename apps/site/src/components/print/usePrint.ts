"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { BEAD, unpackSmall, type Paths } from "@/lib/engine/paths";
import type { PrintScene } from "./scene";

/** The Brix sliced beforehand, fetched once for the whole page. */
let brix: Promise<Paths> | null = null;
export function brixPaths(): Promise<Paths> {
  brix ??= fetch("/app/brix.print")
    .then((r) => new Response(r.body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer())
    .then((b) => unpackSmall(new Uint8Array(b)));
  return brix;
}

/** Moves printed when the print has reached `layer` (with fractions). */
export function movesAt(paths: Paths, layer: number): number {
  const whole = Math.min(paths.ends.length, Math.max(0, Math.floor(layer)));
  const before = whole ? paths.ends[whole - 1]! : 0;
  const next = paths.ends[whole] ?? before;
  return before + (next - before) * (layer - Math.floor(layer));
}
export const totalMoves = (paths: Paths) => paths.beads.length / BEAD;

/**
 * Prepares a print scene when its canvas comes near the screen, and calls `frame` while it is
 * visible. `frame` says whether anything changed; nothing is drawn otherwise.
 */
export function usePrintScene(
  canvas: RefObject<HTMLCanvasElement | null>,
  frame: (scene: PrintScene, dt: number) => boolean,
  draw: { shift?: () => number; room?: () => number } = {},
): "waiting" | "ready" | "unavailable" {
  const [state, setState] = useState<"waiting" | "ready" | "unavailable">("waiting");
  const live = useRef({ frame, draw });
  useEffect(() => {
    live.current = { frame, draw };
  });
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let scene: PrintScene | null = null;
    let stopped = false;
    let visible = false;
    let raf = 0;
    let last = 0;
    let size = "";
    const tick = (now: number) => {
      if (!visible || stopped || !scene) return;
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const changed = live.current.frame(scene, dt);
      const { clientWidth: w, clientHeight: h } = el;
      const shift = live.current.draw.shift?.() ?? 0;
      const nowSize = `${w}x${h}@${shift}`;
      if (!changed && nowSize === size) return;
      size = nowSize;
      scene.draw(w, h, Math.min(devicePixelRatio, w < 700 ? 1.75 : 2), shift, live.current.draw.room?.() ?? 1);
    };
    const start = () => {
      cancelAnimationFrame(raf);
      last = performance.now();
      raf = requestAnimationFrame(tick);
    };
    const near = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        near.disconnect();
        import("./scene")
          .then(({ PrintScene }) => {
            if (stopped) return;
            scene = new PrintScene(el);
            setState("ready");
            start();
          })
          .catch((error) => {
            console.warn("3D view unavailable", error);
            setState("unavailable");
          });
      },
      { rootMargin: "80%" },
    );
    const seen = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      if (visible) start();
    });
    near.observe(el);
    seen.observe(el);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      near.disconnect();
      seen.disconnect();
      scene?.dispose();
    };
  }, [canvas]);
  return state;
}
