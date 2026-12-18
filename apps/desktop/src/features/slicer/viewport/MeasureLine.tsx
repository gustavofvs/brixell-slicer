import { Html, Line } from "@react-three/drei";
import type { MeasurePoint } from "../measure";
import { distance } from "../measure";
import { formatMm } from "@/lib/format";

/** The measure tool's marks: a dot on each clicked point and a dashed line with the length. */
export function MeasureLine({ points, color }: { points: MeasurePoint[]; color: string }) {
  const [a, b] = points;
  return (
    <group renderOrder={3}>
      {points.map((p, i) => (
        <mesh key={i} position={p} renderOrder={3}>
          <sphereGeometry args={[1.1, 16, 12]} />
          <meshBasicMaterial color={color} depthTest={false} transparent />
        </mesh>
      ))}
      {a && b && (
        <>
          <Line points={[a, b]} color={color} lineWidth={2} dashed dashSize={2} gapSize={1.2} depthTest={false} />
          <Html position={[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]} center zIndexRange={[15, 10]}>
            <span className="glass pointer-events-none rounded-lg px-2 py-0.5 text-xs font-semibold whitespace-nowrap tabular-nums">
              {formatMm(distance(a, b))}
            </span>
          </Html>
        </>
      )}
    </group>
  );
}
