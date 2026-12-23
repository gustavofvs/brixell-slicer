"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { BRIX_OVERSCAN, BrixMotion, idleGesture, type BrixGesture, type BrixMood } from "@app/features/slicer/brixMotion";
import { threadColor, onThread } from "../spool";

/** Seconds he takes to fly from one place to the next. */
const FLIGHT = 0.95;
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

interface Box {
  x: number;
  y: number;
  size: number;
}

/**
 * The one Brix of the site. Sections leave a place for him with `data-brix`; he stays in the one
 * nearest to the middle of the screen and flies to the next as the page scrolls.
 *
 * `data-mood` is how he behaves there, `data-greet` what he does when he arrives.
 * A `brix` event on the window makes him play a gesture.
 */
export function Traveler() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !document.querySelector("[data-brix]")) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const motion = new BrixMotion();
    let stage: import("./stage").Stage | null = null;
    let stopped = false;
    let frame = 0;
    let last = 0;
    let dirty = true;
    let place: HTMLElement | null = null;
    let from: Box | null = null;
    let flight = 1;
    let shown: Box | null = null;
    let quiet = 0;
    let pointer: { x: number; y: number } | null = null;

    const boxOf = (el: HTMLElement): Box => {
      const r = el.getBoundingClientRect();
      const size = Math.min(r.width, r.height);
      return { x: r.left + scrollX + r.width / 2, y: r.top + scrollY + r.height / 2, size };
    };
    const nearest = (): HTMLElement | null => {
      let best: HTMLElement | null = null;
      let distance = Infinity;
      for (const el of document.querySelectorAll<HTMLElement>("[data-brix]")) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.bottom < -r.height * 0.4 || r.top > innerHeight + r.height * 0.4) continue;
        const d = Math.abs((r.top + r.bottom) / 2 - innerHeight / 2);
        if (d < distance) [best, distance] = [el, d];
      }
      return best;
    };

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
      last = now;
      if (!stage || document.hidden) return;

      const next = nearest();
      if (next !== place) {
        const first = place === null;
        // Off screen he has nowhere to fly from: he is simply there.
        const near = shown && Math.abs(shown.y - scrollY - innerHeight / 2) < innerHeight * 1.3;
        from = next && near && !calm ? shown : null;
        flight = from ? 0 : 1;
        place = next;
        if (place) {
          motion.setMood((place.dataset.mood as BrixMood) ?? "idle");
          if (from && !calm) motion.play("flip");
          else if (place.dataset.greet && !calm) setTimeout(() => !stopped && place && motion.play(place!.dataset.greet as BrixGesture), first ? 350 : 0);
        }
      }
      if (!place) {
        canvas.style.opacity = "0";
        shown = null;
        return;
      }
      motion.setMood((place.dataset.mood as BrixMood) ?? "idle");
      const target = boxOf(place);
      let box = target;
      if (from && flight < 1) {
        flight = Math.min(1, flight + dt / FLIGHT);
        const k = ease(flight);
        const rise = Math.sin(flight * Math.PI) * Math.min(160, innerHeight * 0.18);
        box = { x: from.x + (target.x - from.x) * k, y: from.y + (target.y - from.y) * k - rise, size: from.size + (target.size - from.size) * k };
        if (flight === 1) {
          from = null;
          if (place.dataset.greet) motion.play(place.dataset.greet as BrixGesture);
        }
      }

      if (pointer) {
        const dx = pointer.x - (box.x - scrollX);
        const dy = pointer.y - (box.y - scrollY);
        const reach = Math.max(innerWidth, innerHeight) * 0.6;
        motion.setLook({ x: Math.max(-1, Math.min(1, dx / reach)), y: Math.max(-1, Math.min(1, -dy / reach)) });
      }
      quiet += dt;
      if (quiet > 5 && !calm) {
        quiet = Math.random() * 1.5;
        motion.blink();
        if (place.dataset.mood === undefined) motion.play(idleGesture(Math.random()));
      }

      const moving = calm ? motion.step(0.1) && dirty : motion.step(dt);
      const size = box.size * BRIX_OVERSCAN;
      const same = shown && Math.abs(shown.x - box.x) < 0.1 && Math.abs(shown.y - box.y) < 0.1 && Math.abs(shown.size - box.size) < 0.1;
      if (!same) {
        canvas.style.transform = `translate3d(${box.x - size / 2}px, ${box.y - size / 2}px, 0)`;
        canvas.style.width = canvas.style.height = `${size}px`;
        shown = box;
      }
      canvas.style.opacity = "1";
      if (moving || !same || dirty) {
        const biggest = innerWidth < 700 ? 900 : 1500;
        stage.draw(Math.round(Math.min(biggest, size * Math.min(devicePixelRatio, 2))), motion);
        dirty = false;
      }
    };

    const onPointer = (e: PointerEvent) => {
      pointer = e.pointerType === "mouse" ? { x: e.clientX, y: e.clientY } : null;
      if (!pointer) motion.setLook(null);
    };
    const onLeave = () => {
      pointer = null;
      motion.setLook(null);
    };
    const tricks: BrixGesture[] = ["cheer", "flip", "dance", "wave", "hop"];
    let trick = 0;
    const onClick = (e: MouseEvent) => {
      if (place && e.target instanceof Element && e.target.closest("[data-brix]") === place) motion.play(tricks[trick++ % tricks.length]!);
    };
    const onGesture = (e: Event) => motion.play((e as CustomEvent<BrixGesture>).detail);
    const unthread = onThread((color) => {
      stage?.setThread(color);
      dirty = true;
      if (!calm) motion.play("cheer");
    });

    void import("./stage")
      .then(({ Stage }) => Stage.load(canvas))
      .then((loaded) => {
        if (stopped) return loaded.dispose();
        stage = loaded;
        stage.setThread(threadColor());
        document.documentElement.dataset.brixReady = "";
      })
      // Without WebGL the pictures already in each place stay.
      .catch((error) => console.warn("Brix 3D unavailable, using the picture", error));
    frame = requestAnimationFrame(tick);
    addEventListener("pointermove", onPointer, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    addEventListener("click", onClick);
    addEventListener("brix", onGesture);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", onPointer);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      removeEventListener("click", onClick);
      removeEventListener("brix", onGesture);
      unthread();
      delete document.documentElement.dataset.brixReady;
      stage?.dispose();
    };
  }, [pathname]);

  // A new page gets a new canvas: a disposed WebGL context cannot be used again.
  return <canvas key={pathname} ref={canvasRef} className="traveler" aria-hidden="true" />;
}

/** A place for Brix. Shows his picture until the 3D one is ready. */
export function BrixPlace({ mood, greet, className, label }: { mood?: BrixMood; greet?: BrixGesture; className?: string; label: string }) {
  return (
    <div data-brix data-mood={mood} data-greet={greet} className={`brix-place ${className ?? ""}`} role="img" aria-label={label}>
      <img src="/app/brix.webp" alt="" width={512} height={512} />
    </div>
  );
}
