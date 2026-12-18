import { Line } from "@react-three/drei";
import { DoubleSide } from "three";
import type { PlateObject } from "../state";

/** The cut tool's plane: a see-through sheet across the part at the cut height. */
export function CutPlane({ object, height, color }: { object: PlateObject; height: number; color: string }) {
  const { placement: p, footprint: f } = object;
  const pad = 8;
  const w = f.maxX - f.minX + pad * 2;
  const d = f.maxY - f.minY + pad * 2;
  const x = p.x + (f.minX + f.maxX) / 2;
  const y = p.y + (f.minY + f.maxY) / 2;
  return (
    <group position={[x, y, height]}>
      <mesh renderOrder={2}>
        <planeGeometry args={[w, d]} />
        <meshBasicMaterial color={color} transparent opacity={0.22} side={DoubleSide} depthWrite={false} />
      </mesh>
      <Line
        points={[
          [-w / 2, -d / 2, 0],
          [w / 2, -d / 2, 0],
          [w / 2, d / 2, 0],
          [-w / 2, d / 2, 0],
          [-w / 2, -d / 2, 0],
        ]}
        color={color}
        lineWidth={1.5}
      />
    </group>
  );
}
