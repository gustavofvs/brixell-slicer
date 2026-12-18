import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import { Group, Plane, Vector3 } from "three";
import type { PlateObject } from "../state";

/**
 * The clipping plane shared by every part while slicing. There is a single 3D
 * view, so one plane at module level is enough and keeps React out of the
 * per-frame update.
 */
export const SLICE_CLIP = new Plane(new Vector3(0, 0, -1), 0);

interface Props {
  startedAt: number;
  objects: PlateObject[];
  /** Theme accent: the glowing layer and the nozzle light. */
  accent: string;
}

/** Seconds for the "print" to reach about two thirds of the height. */
const TAU = 3.5;

/**
 * While the slicer runs, the parts grow from the plate up to the top, with a
 * glowing layer line and a little nozzle tracing it. The real slicer gives no
 * progress, so the height eases toward the top and finishes when it is done.
 */
export function SliceAnimation({ startedAt, objects, accent }: Props) {
  const layer = useRef<Group>(null);
  const nozzle = useRef<Group>(null);
  const top = Math.max(1, ...objects.map((o) => o.footprint.height));
  const minX = Math.min(...objects.map((o) => o.placement.x + o.footprint.minX));
  const maxX = Math.max(...objects.map((o) => o.placement.x + o.footprint.maxX));
  const minY = Math.min(...objects.map((o) => o.placement.y + o.footprint.minY));
  const maxY = Math.max(...objects.map((o) => o.placement.y + o.footprint.maxY));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  useFrame(({ invalidate }) => {
    const t = (performance.now() - startedAt) / 1000;
    const progress = Math.min(0.97, 1 - Math.exp(-t / TAU));
    const h = progress * top + 0.2;
    SLICE_CLIP.constant = h;
    if (layer.current) layer.current.position.z = h;
    if (nozzle.current) {
      nozzle.current.position.set(cx + Math.cos(t * 5) * (maxX - minX) * 0.4, cy + Math.sin(t * 7) * (maxY - minY) * 0.4, h + 0.5);
    }
    invalidate();
  });

  return (
    <>
      <group ref={layer}>
        <mesh position={[cx, cy, 0]}>
          <planeGeometry args={[maxX - minX + 12, maxY - minY + 12]} />
          <meshBasicMaterial color={accent} transparent opacity={0.18} depthWrite={false} />
        </mesh>
      </group>
      <group ref={nozzle}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 4]}>
          <coneGeometry args={[2.4, 8, 24]} />
          <meshStandardMaterial color="#e5e7eb" metalness={0.7} roughness={0.25} emissive={accent} emissiveIntensity={0.25} />
        </mesh>
        <pointLight color={accent} intensity={600} distance={60} decay={2} />
      </group>
    </>
  );
}
