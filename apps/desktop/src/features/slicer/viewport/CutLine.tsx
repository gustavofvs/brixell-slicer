import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useRef } from "react";
import { Vector3 } from "three";
import { planeFromLine, type CutPlane } from "../cut/plane";
import type { PlateObject } from "../state";

/** Lines shorter than this many pixels are clicks. */
const MIN_DRAG = 12;

/** Cut tool: Shift + drag draws a line on the screen, and the plane goes through it, straight away from the eye. */
export function CutLine({ object, onPlane }: { object: PlateObject; onPlane: (plane: CutPlane) => void }) {
  const gl = useThree((s) => s.gl);
  const get = useThree((s) => s.get);
  const latest = useRef({ object, onPlane });
  useLayoutEffect(() => {
    latest.current = { object, onPlane };
  });

  useEffect(() => {
    const canvas = gl.domElement;
    const host = canvas.parentElement;
    if (!host) return;
    const line = document.createElement("div");
    line.className = "pointer-events-none absolute z-10 hidden h-0.5 origin-left rounded-full bg-primary";
    host.appendChild(line);
    let start: { x: number; y: number } | null = null;
    let end = { x: 0, y: 0 };
    const local = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const length = () => (start ? Math.hypot(end.x - start.x, end.y - start.y) : 0);
    const setOrbit = (enabled: boolean) => {
      const controls = get().controls as { enabled: boolean } | null;
      if (controls) controls.enabled = enabled;
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      line.classList.add("hidden");
      if (start) setOrbit(true);
      start = null;
    };
    const move = (e: PointerEvent) => {
      if (!start) return;
      end = local(e);
      line.classList.toggle("hidden", length() < MIN_DRAG);
      Object.assign(line.style, {
        left: `${canvas.offsetLeft + start.x}px`,
        top: `${canvas.offsetTop + start.y - 1}px`,
        width: `${length()}px`,
        transform: `rotate(${Math.atan2(end.y - start.y, end.x - start.x)}rad)`,
      });
    };
    const up = () => {
      const from = start;
      const long = length() >= MIN_DRAG;
      stop();
      if (!from || !long) return;
      const { camera, size } = get();
      const ray = (p: { x: number; y: number }) => new Vector3((p.x / size.width) * 2 - 1, 1 - (p.y / size.height) * 2, 0.5).unproject(camera).sub(camera.position).normalize();
      const { placement: p, footprint: f } = latest.current.object;
      const middle: [number, number, number] = [p.x + (f.minX + f.maxX) / 2, p.y + (f.minY + f.maxY) / 2, f.height / 2];
      const plane = planeFromLine(camera.position, ray(from), ray(end), middle);
      if (plane) latest.current.onPlane(plane);
    };
    // Capture phase, before the camera controls, which would pan on Shift + drag.
    const down = (e: PointerEvent) => {
      if (!e.shiftKey || e.button !== 0) return;
      e.stopImmediatePropagation();
      start = end = local(e);
      setOrbit(false);
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", stop);
    };
    canvas.addEventListener("pointerdown", down, { capture: true });
    return () => {
      stop();
      canvas.removeEventListener("pointerdown", down, { capture: true });
      line.remove();
    };
  }, [gl, get]);

  return null;
}
