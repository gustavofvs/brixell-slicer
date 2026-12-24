"use client";

import { useEffect, useRef } from "react";
import { onThread, threadColor } from "../spool";

const GROW = 4.2;
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/** The strand of filament of the opening. It winds under whichever `[data-brix]` shares its section. */
export function Strand() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const root = canvas.parentElement!;
    const brix = root.querySelector<HTMLElement>("[data-brix]")!;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let coil: import("./coil").Coil | null = null;
    let stopped = false;
    let visible = true;
    let raf = 0;
    let last = 0;
    let time = 0;
    const pointer = { x: 0, y: 0, near: 0 };
    let wanted: { x: number; y: number } | null = null;

    const tick = (now: number) => {
      if (!visible || stopped || !coil) return;
      if (!calm) raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      time += dt;
      const area = root.getBoundingClientRect();
      const b = brix.getBoundingClientRect();
      const k = 1 - Math.exp(-dt * 5);
      if (wanted) {
        pointer.x += (wanted.x - area.left - pointer.x) * k;
        pointer.y += (wanted.y - area.top - pointer.y) * k;
      }
      pointer.near += ((wanted ? 1 : 0) - pointer.near) * k;
      coil.layout(root.clientWidth, root.clientHeight, { x: b.left - area.left + b.width / 2, y: b.top - area.top + b.height / 2, size: Math.min(b.width, b.height) });
      coil.draw(calm ? 1 : ease(Math.min(1, time / GROW)), time, Math.max(0, -area.top / area.height), pointer);
    };
    const start = () => {
      cancelAnimationFrame(raf);
      last = performance.now();
      raf = requestAnimationFrame(tick);
    };
    const seen = new IntersectionObserver(([e]) => {
      visible = Boolean(e?.isIntersecting);
      if (visible) start();
    });
    const resized = new ResizeObserver(start);
    const onPointer = (e: PointerEvent) => {
      wanted = e.pointerType === "mouse" ? { x: e.clientX, y: e.clientY } : null;
    };
    const off = onThread((color) => {
      coil?.setColor(color);
      start();
    });
    void import("./coil")
      .then(({ Coil }) => {
        if (stopped) return;
        coil = new Coil(canvas);
        coil.setColor(threadColor());
        seen.observe(root);
        resized.observe(root);
      })
      .catch((error) => console.warn("3D strand unavailable", error));
    root.addEventListener("pointermove", onPointer, { passive: true });
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      seen.disconnect();
      resized.disconnect();
      off();
      root.removeEventListener("pointermove", onPointer);
      coil?.dispose();
    };
  }, []);
  return <canvas ref={ref} className="strand-canvas" aria-hidden="true" />;
}
