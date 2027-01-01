import { useEffect, useMemo, useSyncExternalStore } from "react";
import { BufferGeometry, DoubleSide, Matrix4 } from "three";
import type { AssembleTool } from "../assemble/useAssemble";
import type { Mat4 } from "../math3d";
import { meshCache } from "../meshCache";
import { Mark } from "./MeasureMarks";
import { meshGeometry } from "./meshGeometry";

/** A piece where it would go, see-through. */
function Ghost({ id, matrix, color }: { id: number; matrix: Mat4; color: string }) {
  const data = useSyncExternalStore(meshCache.subscribe, () => meshCache.getLight(id));
  const geometry = useMemo(() => (data ? meshGeometry(data) : new BufferGeometry()), [data]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const at = useMemo(() => new Matrix4().fromArray(matrix.elements), [matrix]);
  return (
    <mesh geometry={geometry} matrix={at} matrixAutoUpdate={false} raycast={() => null} renderOrder={3}>
      <meshStandardMaterial color={color} transparent opacity={0.55} depthWrite={false} side={DoubleSide} roughness={0.6} />
    </mesh>
  );
}

/** The assemble tool's marks: the two places picked, what is under the pointer and the piece where it would go. */
export function AssembleMarks({ tool: { one, two, over, ghost, spread }, color }: { tool: AssembleTool; color: string }) {
  // Spread apart, the parts aren't where the marks are.
  if (spread > 0) return null;
  return (
    <>
      {over && <Mark feature={over} color={color} faint />}
      {one && <Mark feature={one.feature} color={color} />}
      {two && <Mark feature={two.feature} color={color} />}
      {ghost.map((g) => (
        <Ghost key={g.id} {...g} color={color} />
      ))}
    </>
  );
}
