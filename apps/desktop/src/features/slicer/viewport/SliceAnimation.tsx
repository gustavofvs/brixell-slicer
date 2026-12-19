import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { Color, Group, Plane, Vector3 } from "three";
import type { PlateObject } from "../state";
import { TRON, TRON_SHEET } from "./tron";

/**
 * The clipping plane shared by every part while slicing. There is a single 3D
 * view, so one plane at module level is enough and keeps React out of the
 * per-frame update.
 */
export const SLICE_CLIP = new Plane(new Vector3(0, 0, -1), 0);

interface Props {
  startedAt: number;
  objects: PlateObject[];
  /** Theme accent: the neon colour. */
  accent: string;
}

/** Seconds for the scan to reach about two thirds of the height. */
const TAU = 3.5;
const NEON = new Color("#3fe6ff");

/**
 * While the slicer runs, a laser sheet rises through the parts and builds them
 * out of neon layer lines. The real slicer gives no progress, so the height
 * eases toward the top and the view moves on when it is done.
 */
export function SliceAnimation({ startedAt, objects, accent }: Props) {
  const rig = useRef<Group>(null);
  const top = Math.max(1, ...objects.map((o) => o.footprint.height));
  const minX = Math.min(...objects.map((o) => o.placement.x + o.footprint.minX)) - 4;
  const maxX = Math.max(...objects.map((o) => o.placement.x + o.footprint.maxX)) + 4;
  const minY = Math.min(...objects.map((o) => o.placement.y + o.footprint.minY)) - 4;
  const maxY = Math.max(...objects.map((o) => o.placement.y + o.footprint.maxY)) + 4;
  const neon = useMemo(() => "#" + new Color(accent).lerp(NEON, 0.55).getHexString(), [accent]);
  const w = maxX - minX;
  const d = maxY - minY;

  useEffect(() => {
    // The theme accent pulled toward cyan: the neon look.
    TRON.uColor.value.set(accent).lerp(NEON, 0.55);
    // About 25 visible layers whatever the size, never closer than 1.6 mm.
    TRON.uSpacing.value = Math.max(1.6, top / 25);
  }, [accent, top]);

  useFrame(({ invalidate }) => {
    const t = (performance.now() - startedAt) / 1000;
    const progress = Math.min(0.97, 1 - Math.exp(-t / TAU));
    const h = progress * top + 0.05;
    SLICE_CLIP.constant = h;
    TRON.uScan.value = h;
    TRON.uTime.value = t;
    if (rig.current) rig.current.position.z = h;
    invalidate();
  });

  return (
    <group ref={rig}>
      {/* The laser sheet: soft light fading out to its edges, no outline. */}
      <mesh position={[(minX + maxX) / 2, (minY + maxY) / 2, 0]} material={TRON_SHEET}>
        <planeGeometry args={[w, d]} />
      </mesh>
      <pointLight position={[(minX + maxX) / 2, (minY + maxY) / 2, 6]} color={neon} intensity={900} distance={Math.max(w, d) * 1.5} decay={2} />
    </group>
  );
}
