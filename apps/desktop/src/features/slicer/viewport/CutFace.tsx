import { useEffect, useMemo } from "react";
import { AlwaysStencilFunc, BackSide, Color, DecrementWrapStencilOp, DoubleSide, FrontSide, IncrementWrapStencilOp, MeshBasicMaterial, NotEqualStencilFunc, Quaternion, ReplaceStencilOp, Vector3, type BufferGeometry, type Plane } from "three";

/** After every part (0), before anything see-through. */
const COUNT = 0.1;
const FACE = 0.2;
const NO_RAYCAST = () => null;

/**
 * Marks where the eye looks into the solid that `plane` opened: there it meets
 * one more back of a face than fronts. `CutFace` fills those places in.
 */
export function CutMarks({ geometry, plane, position }: { geometry: BufferGeometry; plane: Plane; position?: [number, number, number] | Vector3 }) {
  const materials = useMemo(
    () =>
      ([[BackSide, IncrementWrapStencilOp], [FrontSide, DecrementWrapStencilOp]] as const).map(([side, op]) => {
        const m = new MeshBasicMaterial({ side, clippingPlanes: [plane], colorWrite: false, depthWrite: false, depthTest: false });
        return Object.assign(m, { stencilWrite: true, stencilFunc: AlwaysStencilFunc, stencilFail: op, stencilZFail: op, stencilZPass: op });
      }),
    [plane],
  );
  useEffect(() => () => materials.forEach((m) => m.dispose()), [materials]);
  return materials.map((m, i) => <mesh key={i} geometry={geometry} material={m} position={position} renderOrder={COUNT} raycast={NO_RAYCAST} />);
}

/** The flat face that closes a part sliced by `plane`, wherever `CutMarks` counted it open. */
export function CutFace({ plane, color, accent }: { plane: Plane; color: string; accent: string }) {
  // A touch of the accent tells it from the outside of the part.
  const mixed = useMemo(() => new Color(color).lerp(new Color(accent), 0.3), [color, accent]);
  const material = useMemo(
    () => Object.assign(new MeshBasicMaterial({ side: DoubleSide, toneMapped: false }), { stencilWrite: true, stencilRef: 0, stencilFunc: NotEqualStencilFunc, stencilFail: ReplaceStencilOp, stencilZFail: ReplaceStencilOp, stencilZPass: ReplaceStencilOp }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => void material.color.copy(mixed), [material, mixed]);
  const at = useMemo(() => plane.coplanarPoint(new Vector3()), [plane]);
  const turn = useMemo(() => new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), plane.normal), [plane]);
  return (
    <mesh position={at} quaternion={turn} material={material} renderOrder={FACE} raycast={NO_RAYCAST} frustumCulled={false}>
      <planeGeometry args={[4000, 4000]} />
    </mesh>
  );
}
