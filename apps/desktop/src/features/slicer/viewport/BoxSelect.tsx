import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useRef } from "react";
import { Vector3 } from "three";
import type { PlateObject } from "../state";

interface Props {
  objects: PlateObject[];
  onBox: (ids: number[]) => void;
}

/** Drags shorter than this many pixels are clicks, not boxes. */
const MIN_DRAG = 4;

/**
 * Shift + drag draws a selection box over the plate, like Orca and Anycubic
 * Slicer Next. A part joins the selection when its centre falls inside the box.
 * The box is a plain div moved by hand, so dragging re-renders nothing.
 */
export function BoxSelect({ objects, onBox }: Props) {
  const gl = useThree((s) => s.gl);
  const get = useThree((s) => s.get);
  const latest = useRef({ objects, onBox });
  useLayoutEffect(() => {
    latest.current = { objects, onBox };
  });

  useEffect(() => {
    const canvas = gl.domElement;
    const host = canvas.parentElement;
    if (!host) return;
    const box = document.createElement("div");
    box.className = "pointer-events-none absolute z-10 hidden rounded-sm border border-primary bg-primary/10";
    host.appendChild(box);

    let start: { x: number; y: number } | null = null;
    let end = { x: 0, y: 0 };
    const local = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const setOrbit = (enabled: boolean) => {
      const controls = get().controls as { enabled: boolean } | null;
      if (controls) controls.enabled = enabled;
    };
    const draw = () => {
      if (!start) return;
      const dragged = Math.abs(end.x - start.x) >= MIN_DRAG || Math.abs(end.y - start.y) >= MIN_DRAG;
      box.classList.toggle("hidden", !dragged);
      Object.assign(box.style, {
        left: `${canvas.offsetLeft + Math.min(start.x, end.x)}px`,
        top: `${canvas.offsetTop + Math.min(start.y, end.y)}px`,
        width: `${Math.abs(end.x - start.x)}px`,
        height: `${Math.abs(end.y - start.y)}px`,
      });
    };
    const move = (e: PointerEvent) => {
      end = local(e);
      draw();
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      box.classList.add("hidden");
      setOrbit(true);
      const from = start;
      start = null;
      if (!from || (Math.abs(end.x - from.x) < MIN_DRAG && Math.abs(end.y - from.y) < MIN_DRAG)) return;
      const { camera, size } = get();
      const [x0, x1] = [Math.min(from.x, end.x), Math.max(from.x, end.x)];
      const [y0, y1] = [Math.min(from.y, end.y), Math.max(from.y, end.y)];
      const v = new Vector3();
      const ids = latest.current.objects
        .filter(({ placement: p, footprint: f }) => {
          v.set(p.x + (f.minX + f.maxX) / 2, p.y + (f.minY + f.maxY) / 2, f.height / 2).project(camera);
          const sx = ((v.x + 1) / 2) * size.width;
          const sy = ((1 - v.y) / 2) * size.height;
          return v.z < 1 && sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1;
        })
        .map((o) => o.id);
      latest.current.onBox(ids);
    };
    // Capture phase, so this runs before OrbitControls, which would pan on Shift + drag.
    const down = (e: PointerEvent) => {
      if (!e.shiftKey || e.button !== 0) return;
      start = local(e);
      end = start;
      setOrbit(false);
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    };
    canvas.addEventListener("pointerdown", down, { capture: true });
    return () => {
      canvas.removeEventListener("pointerdown", down, { capture: true });
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      box.remove();
    };
  }, [gl, get]);

  return null;
}
