import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import { type PerspectiveCamera, Vector3 } from "three";
import { plateOffsets } from "./plateOffsets";

export type ViewKind = "iso" | "top" | "front" | "bottom" | "fit" | "plates";
export interface ViewRequest {
  kind: ViewKind;
  /** Changes on every click, so the same view can be asked twice. */
  n: number;
}

interface Props {
  bed: [number, number];
  request: ViewRequest;
  /** Area to frame with "fit": min and max corners. */
  focus: { min: [number, number, number]; max: [number, number, number] } | null;
  /** How many plates there are and the one that is open, for the view of all of them. */
  plates: number;
  open: number;
  /** The printed part is on screen, with a panel over the right of it. */
  previewing: boolean;
}

/**
 * The 3D view: from the front-left corner, so the origin and its axes are
 * the nearest corner of the plate (as in Anycubic Slicer Next and Orca).
 */
export function isoPosition(w: number, d: number): Vector3 {
  const size = Math.max(w, d);
  return new Vector3(w / 2 - size * 1.2, d / 2 - size * 1.6, size * 1.8);
}

/** Moves the camera to the standard views (3D, top, front, fit). */
export function CameraRig({ bed: [w, d], request, focus, plates, open, previewing }: Props) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as { target: Vector3; update: () => void } | null;
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    if (!controls) return;
    const size = Math.max(w, d);
    let target = new Vector3(w / 2, d / 2, 0);
    let position: Vector3;
    switch (request.kind) {
      case "top":
        position = new Vector3(w / 2, d / 2 - 0.01, size * 1.9);
        break;
      case "front":
        position = new Vector3(w / 2, -size * 1.35, size * 0.25);
        break;
      case "bottom":
        // A little to the front, so it reads as the same plate turned over.
        position = new Vector3(w / 2, d / 2 - size * 0.9, -size * 1.55);
        break;
      case "fit": {
        if (focus) {
          const [x1, y1, z1] = focus.min;
          const [x2, y2, z2] = focus.max;
          target = new Vector3((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2);
          const r = Math.max(30, Math.hypot(x2 - x1, y2 - y1, z2 - z1));
          position = target.clone().add(new Vector3(-0.7, -0.9, 0.85).normalize().multiplyScalar(r * 1.8));
        } else {
          position = isoPosition(w, d);
        }
        break;
      }
      case "plates": {
        // The spot of a new plate is left out: it is the plates there are that are looked for.
        const at = plateOffsets(plates + 1, open, [w, d]).slice(0, plates);
        const xs = at.map(([x]) => x);
        const ys = at.map(([, y]) => y);
        const wide = Math.max(...xs) - Math.min(...xs) + w;
        const deep = Math.max(...ys) - Math.min(...ys) + d;
        target = new Vector3(Math.min(...xs) + wide / 2, Math.min(...ys) + deep / 2, 0);
        // Far enough for the longer way across to fit in the narrower side of the window.
        const { aspect, fov } = camera as PerspectiveCamera;
        const half = Math.tan((fov * Math.PI) / 360);
        const away = Math.max((deep * 0.62) / half, (wide * 0.62) / (half * aspect)) + deep * 0.3;
        position = target.clone().add(new Vector3(-0.12, -0.6, 0.8).normalize().multiplyScalar(away));
        break;
      }
      default:
        position = isoPosition(w, d);
    }
    camera.position.copy(position);
    camera.up.set(0, 0, 1);
    controls.target.copy(target);
    controls.update();
    invalidate();
    // Only a new request moves the camera, not every object change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.n, controls]);

  // Sliced while looking at all the plates, the part can be at the side, under the preview's panel.
  useEffect(() => {
    if (!previewing || !controls || !focus) return;
    camera.updateMatrixWorld();
    const middle = new Vector3(...focus.min).add(new Vector3(...focus.max)).multiplyScalar(0.5).project(camera);
    if (Math.abs(middle.x) < 0.5 && Math.abs(middle.y) < 0.8 && middle.z < 1) return;
    camera.position.copy(isoPosition(w, d));
    camera.up.set(0, 0, 1);
    controls.target.set(w / 2, d / 2, 0);
    controls.update();
    invalidate();
    // Only on the way in: from then on the view is the person's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewing]);

  return null;
}
