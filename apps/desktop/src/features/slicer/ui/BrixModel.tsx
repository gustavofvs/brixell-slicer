import { useEffect, useRef, useState } from "react";
import { BRIX_OVERSCAN, BrixMotion, idleGesture, type BrixGesture, type BrixMood } from "../brixMotion";
import { onBrixSignal } from "../brixSignals";
import type { BrixStage } from "../brixStage";

/** The pointer draws Brix's eye within this many pixels. */
const LOOK_RADIUS = 420;
/** Following the pointer and working do not need more; it leaves the GPU to the plate. */
const FRAME_MS = 1000 / 40;
const SLEEP_AFTER_MS = 120_000;
/** With the pointer still for this long he only blinks, and less often: every gesture redraws the window for seconds. */
const QUIET_AFTER_MS = 12_000;
/** Pixels a press moves before it turns Brix instead of clicking. */
const DRAG_SLOP = 5;

/** Loads the model ahead of time. Three.js comes with it, so only where 3D is next. */
export async function preloadBrix(): Promise<BrixStage | null> {
  const { loadBrixStage } = await import("../brixStage");
  return loadBrixStage();
}

interface BrixModelProps {
  size: number;
  mood?: BrixMood;
  /** Plays once as soon as the model is ready. */
  gesture?: BrixGesture;
  /** Looks at the pointer, waves on hover, hops on click and turns when dragged. */
  interactive?: boolean;
  /** The model is drawn; the picture behind it can go. */
  onReady: () => void;
}

/**
 * Brix in 3D. Draws a frame only while something moves: between two blinks an
 * idle Brix costs nothing. The canvas is larger than its box, so jumps and
 * waves are not cut, and it never takes the pointer from what is around it.
 */
export function BrixModel({ size, mood = "idle", gesture, interactive = false, onReady }: BrixModelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [motion] = useState(() => new BrixMotion());
  const wakeRef = useRef<() => void>(() => {});
  const optionsRef = useRef({ gesture, onReady, mood });

  useEffect(() => {
    optionsRef.current = { gesture, onReady, mood };
    motion.setMood(mood);
    wakeRef.current();
  }, [gesture, onReady, mood, motion]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const box = canvas?.closest<HTMLElement>("[data-brix]");
    if (!canvas || !box) return;
    let stage: BrixStage | null = null;
    let frame = 0;
    let last = 0;
    let blinkTimer = 0;
    let sleepTimer = 0;
    let asleep = false;
    let activeAt = performance.now();
    let pointer: { x: number; y: number } | null = null;
    let drag: { x: number; moved: boolean } | null = null;
    let disposed = false;

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < FRAME_MS - 2) return;
      const seconds = last === 0 ? 1 / 60 : (now - last) / 1000;
      last = now;
      if (pointer) {
        const at = box.getBoundingClientRect();
        const x = (pointer.x - at.left - at.width / 2) / LOOK_RADIUS;
        const y = (at.top + at.height / 2 - pointer.y) / LOOK_RADIUS;
        motion.setLook(Math.hypot(x, y) > 1 ? null : { x: Math.max(-1, Math.min(1, x * 1.8)), y: Math.max(-1, Math.min(1, y * 1.8)) });
        pointer = null;
      }
      const moving = motion.step(seconds);
      stage?.draw(canvas, motion);
      if (!moving) {
        cancelAnimationFrame(frame);
        frame = 0;
        last = 0;
      }
    };
    const wake = () => {
      if (stage && !frame && !document.hidden) frame = requestAnimationFrame(tick);
    };
    wakeRef.current = wake;

    const isQuiet = () => performance.now() - activeAt > QUIET_AFTER_MS;
    const blinkLater = () => {
      blinkTimer = window.setTimeout(() => {
        const mood = optionsRef.current.mood;
        if (asleep) {
          if (Math.random() < 0.2) motion.play("doze");
        } else {
          motion.blink();
          // Now and then he finds something to do, while someone is there to see it.
          if (!isQuiet() && (mood === "idle" || mood === "proud") && Math.random() < 0.55) motion.play(idleGesture(Math.random()));
        }
        wake();
        blinkLater();
      }, (2800 + Math.random() * 4200) * (isQuiet() ? 2.5 : 1));
    };
    const stayAwake = () => {
      activeAt = performance.now();
      window.clearTimeout(sleepTimer);
      if (asleep) {
        asleep = false;
        motion.setMood(optionsRef.current.mood);
      }
      sleepTimer = window.setTimeout(() => {
        if (optionsRef.current.mood !== "idle" && optionsRef.current.mood !== "proud") return stayAwake();
        asleep = true;
        motion.setLook(null);
        motion.setMood("sleep");
        wake();
      }, SLEEP_AFTER_MS);
    };

    const onMove = (e: PointerEvent) => {
      if (drag) {
        const dx = e.clientX - drag.x;
        if (Math.abs(dx) > DRAG_SLOP) drag.moved = true;
        if (drag.moved) motion.hold(dx * 0.022);
        wake();
        return;
      }
      // A pressed button is someone turning the plate or dragging a part.
      if (e.buttons !== 0) return;
      stayAwake();
      pointer = { x: e.clientX, y: e.clientY };
      wake();
    };
    const onDown = (e: PointerEvent) => {
      if (e.button === 0) drag = { x: e.clientX, moved: false };
    };
    const onUp = () => {
      if (!drag) return;
      if (drag.moved) {
        motion.hold(null);
        // The click that follows a turn belongs to the turn.
        const swallow = (e: MouseEvent) => {
          e.stopPropagation();
          e.preventDefault();
        };
        window.addEventListener("click", swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
      } else {
        motion.play("hop");
      }
      drag = null;
      wake();
    };
    const onEnter = () => {
      motion.play("wave");
      wake();
    };
    const onLeaveWindow = () => {
      motion.setLook(null);
      wake();
    };

    let offSignal = () => {};
    void preloadBrix().then((loaded) => {
        if (disposed || !loaded) return;
        stage = loaded;
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = canvas.height = Math.round(size * BRIX_OVERSCAN * ratio);
        stage.draw(canvas, motion);
        optionsRef.current.onReady();
        if (optionsRef.current.gesture) motion.play(optionsRef.current.gesture);
        blinkLater();
        if (interactive) {
          offSignal = onBrixSignal((signal) => {
            stayAwake();
            motion.play(signal);
            wake();
          });
          stayAwake();
          window.addEventListener("pointermove", onMove, { passive: true });
          window.addEventListener("pointerup", onUp);
          window.addEventListener("pointercancel", onUp);
          document.documentElement.addEventListener("pointerleave", onLeaveWindow);
          box.addEventListener("pointerdown", onDown);
          box.addEventListener("pointerenter", onEnter);
        }
        document.addEventListener("visibilitychange", wake);
        wake();
      });

    return () => {
      disposed = true;
      offSignal();
      wakeRef.current = () => {};
      cancelAnimationFrame(frame);
      window.clearTimeout(blinkTimer);
      window.clearTimeout(sleepTimer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.documentElement.removeEventListener("pointerleave", onLeaveWindow);
      box.removeEventListener("pointerdown", onDown);
      box.removeEventListener("pointerenter", onEnter);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [motion, size, interactive]);

  const inset = (-size * (BRIX_OVERSCAN - 1)) / 2;
  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute max-w-none"
      style={{ left: inset, top: inset, width: size * BRIX_OVERSCAN, height: size * BRIX_OVERSCAN }}
    />
  );
}
