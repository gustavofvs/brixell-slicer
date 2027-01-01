import { Html, Line } from "@react-three/drei";
import { useEffect, useMemo } from "react";
import { BufferAttribute, BufferGeometry, DoubleSide } from "three";
import { formatNumber } from "@/lib/format";
import { add, cross, unit, type Feature } from "../measure/features";
import { measure } from "../measure/measure";
import type { MeasureTool } from "../measure/useMeasure";
import type { V3 } from "../paint";

const NO_RAYCAST = () => null;

function Dot({ at, color, opacity }: { at: V3; color: string; opacity: number }) {
  return (
    <mesh position={at} renderOrder={5} raycast={NO_RAYCAST}>
      <sphereGeometry args={[0.9, 16, 12]} />
      <meshBasicMaterial color={color} depthTest={false} transparent opacity={opacity} />
    </mesh>
  );
}

function Skin({ points, color, opacity }: { points: Float32Array; color: string; opacity: number }) {
  const geometry = useMemo(() => new BufferGeometry().setAttribute("position", new BufferAttribute(points, 3)), [points]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} renderOrder={4} raycast={NO_RAYCAST}>
      <meshBasicMaterial color={color} transparent opacity={opacity} side={DoubleSide} depthWrite={false} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
    </mesh>
  );
}

/** A feature drawn over the part: a dot, a thick line, a ring or the face tinted. */
export function Mark({ feature: f, color, faint = false }: { feature: Feature; color: string; faint?: boolean }) {
  const opacity = faint ? 0.55 : 1;
  const ring = useMemo((): V3[] | null => {
    if (f.kind !== "circle") return null;
    const u = unit(cross(f.normal, Math.abs(f.normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
    const v = cross(f.normal, u);
    return Array.from({ length: 97 }, (_, i) => add(add(f.center, u, f.radius * Math.cos((i * Math.PI) / 48)), v, f.radius * Math.sin((i * Math.PI) / 48)));
  }, [f]);
  if (f.kind === "point") return <Dot at={f.at} color={color} opacity={opacity} />;
  if (f.kind === "plane") return <Skin points={f.skin} color={color} opacity={faint ? 0.28 : 0.5} />;
  return (
    <>
      <Line points={ring ?? (f.kind === "edge" ? [f.a, f.b] : [])} color={color} lineWidth={4} depthTest={false} transparent opacity={opacity} raycast={NO_RAYCAST} renderOrder={5} />
      {f.kind === "circle" && <Dot at={f.center} color={color} opacity={opacity} />}
    </>
  );
}

/** The measure tool's marks: what is picked, what is under the pointer, and the distance between the two. */
export function MeasureMarks({ tool: { picked, over }, color }: { tool: MeasureTool; color: string }) {
  const [one, two] = picked;
  const found = useMemo(() => (one && two ? measure(one, two) : null), [one, two]);
  const way = found?.distance;
  return (
    <>
      {over && <Mark feature={over} color={color} faint />}
      {picked.map((f, i) => (
        <Mark key={i} feature={f} color={color} />
      ))}
      {way && way.mm > 1e-3 && (
        <>
          <Line points={[way.from, way.to]} color={color} lineWidth={2} dashed dashSize={2} gapSize={1.2} depthTest={false} raycast={NO_RAYCAST} />
          <Html position={[(way.from[0] + way.to[0]) / 2, (way.from[1] + way.to[1]) / 2, (way.from[2] + way.to[2]) / 2]} center zIndexRange={[15, 10]} style={{ pointerEvents: "none" }}>
            <span className="glass pointer-events-none rounded-lg px-2 py-0.5 text-xs font-semibold whitespace-nowrap tabular-nums">{formatNumber(way.mm, 2)} mm</span>
          </Html>
        </>
      )}
    </>
  );
}
