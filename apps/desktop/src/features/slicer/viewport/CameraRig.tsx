import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import { Vector3 } from "three";

export type ViewKind = "iso" | "top" | "front" | "fit";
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
}

/** Moves the camera to the standard views (3D, top, front, fit). */
export function CameraRig({ bed: [w, d], request, focus }: Props) {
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
      case "fit": {
        if (focus) {
          const [x1, y1, z1] = focus.min;
          const [x2, y2, z2] = focus.max;
          target = new Vector3((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2);
          const r = Math.max(30, Math.hypot(x2 - x1, y2 - y1, z2 - z1));
          position = target.clone().add(new Vector3(0.45, -1, 0.75).normalize().multiplyScalar(r * 1.8));
        } else {
          position = new Vector3(w / 2, -d * 1.05, size * 1.1);
        }
        break;
      }
      default:
        position = new Vector3(w / 2, -d * 1.05, size * 1.1);
    }
    camera.position.copy(position);
    camera.up.set(0, 0, 1);
    controls.target.copy(target);
    controls.update();
    invalidate();
    // Only a new request moves the camera, not every object change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.n, controls]);

  return null;
}
