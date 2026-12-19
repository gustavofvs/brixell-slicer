import { Line } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { Color, Group, Mesh, Plane, Vector3 } from "three";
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
/** Two light cycles race around the frame, this many laps a second. */
const LAPS = 0.45;
const TRAIL = 32;
const NEON = new Color("#3fe6ff");

/**
 * While the slicer runs, a laser sheet rises through the parts and builds them
 * out of neon layer lines, with two light cycles racing round its frame. The
 * real slicer gives no progress, so the height eases toward the top and the
 * view moves on when it is done.
 */
export function SliceAnimation({ startedAt, objects, accent }: Props) {
  const rig = useRef<Group>(null);
  const cycles = useRef<(Mesh | null)[]>([]);
  const trails = useRef<({ geometry: { setPositions: (p: number[]) => void } } | null)[]>([]);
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

  const frame = useMemo(
    () =>
      [
        [minX, minY, 0],
        [maxX, minY, 0],
        [maxX, maxY, 0],
        [minX, maxY, 0],
        [minX, minY, 0],
      ] as [number, number, number][],
    [minX, maxX, minY, maxY],
  );

  /** A point on the frame, `s` laps from its first corner. */
  const around = (s: number): [number, number] => {
    const perimeter = 2 * (w + d);
    let p = (((s % 1) + 1) % 1) * perimeter;
    if (p < w) return [minX + p, minY];
    p -= w;
    if (p < d) return [maxX, minY + p];
    p -= d;
    if (p < w) return [maxX - p, maxY];
    p -= w;
    return [minX, maxY - p];
  };

  useFrame(({ invalidate }) => {
    const t = (performance.now() - startedAt) / 1000;
    const progress = Math.min(0.97, 1 - Math.exp(-t / TAU));
    const h = progress * top + 0.05;
    SLICE_CLIP.constant = h;
    TRON.uScan.value = h;
    TRON.uTime.value = t;
    if (rig.current) rig.current.position.z = h;
    [1, -1].forEach((dir, i) => {
      const s = dir * t * LAPS + i * 0.5;
      const [x, y] = around(s);
      cycles.current[i]?.position.set(x, y, 0);
      const points: number[] = [];
      for (let k = 0; k < TRAIL; k++) {
        const [px, py] = around(s - dir * k * 0.005);
        points.push(px, py, 0);
      }
      trails.current[i]?.geometry.setPositions(points);
    });
    invalidate();
  });

  return (
    <group ref={rig}>
      {/* Laser sheet and its neon frame. */}
      <mesh position={[(minX + maxX) / 2, (minY + maxY) / 2, 0]} material={TRON_SHEET}>
        <planeGeometry args={[w, d]} />
      </mesh>
      <Line points={frame} color={neon} lineWidth={1.5} transparent opacity={0.55} toneMapped={false} />
      {[0, 1].map((i) => (
        <group key={i}>
          <Line
            ref={(l) => {
              trails.current[i] = l as unknown as (typeof trails.current)[number];
            }}
            points={Array.from({ length: TRAIL }, () => [minX, minY, 0] as [number, number, number])}
            color={neon}
            lineWidth={2.5}
            transparent
            opacity={0.9}
            toneMapped={false}
          />
          <mesh
            ref={(m) => {
              cycles.current[i] = m;
            }}
          >
            <sphereGeometry args={[0.8, 16, 16]} />
            <meshBasicMaterial color="#ffffff" toneMapped={false} />
          </mesh>
        </group>
      ))}
      <pointLight position={[(minX + maxX) / 2, (minY + maxY) / 2, 6]} color={neon} intensity={900} distance={Math.max(w, d) * 1.5} decay={2} />
    </group>
  );
}
