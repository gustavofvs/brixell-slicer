import { useEffect, useMemo } from "react";
import { Path, Shape, ShapeGeometry } from "three";

/** Between the sheet and the frame, and how wide the frame is, in mm for a 250 mm bed. */
const AWAY = 8;
const THICK = 4;

function outline<T extends Path>(path: T, w: number, d: number, m: number, round: boolean): T {
  if (round) return path.absarc(w / 2, d / 2, w / 2 + m, 0, Math.PI * 2, false) as T;
  const r = m + 4;
  const [x0, y0, x1, y1] = [-m, -m, w + m, d + m];
  path.moveTo(x0 + r, y0);
  path.lineTo(x1 - r, y0);
  path.quadraticCurveTo(x1, y0, x1, y0 + r);
  path.lineTo(x1, y1 - r);
  path.quadraticCurveTo(x1, y1, x1 - r, y1);
  path.lineTo(x0 + r, y1);
  path.quadraticCurveTo(x0, y1, x0, y1 - r);
  path.lineTo(x0, y0 + r);
  path.quadraticCurveTo(x0, y0, x0 + r, y0);
  return path;
}

/** The plate being edited, among several: a flat band of the app's color around it. */
export function PlateFrame({ bed: [w, d], round, color }: { bed: [number, number]; round: boolean; color: string }) {
  const geometry = useMemo(() => {
    const k = Math.max(1, Math.max(w, d) / 250);
    const shape = outline(new Shape(), w, d, (AWAY + THICK) * k, round);
    shape.holes.push(outline(new Path(), w, d, AWAY * k, round));
    return new ShapeGeometry(shape, 24);
  }, [w, d, round]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} position={[0, 0, 0.02]} raycast={() => null}>
      <meshBasicMaterial color={color} toneMapped={false} />
    </mesh>
  );
}
