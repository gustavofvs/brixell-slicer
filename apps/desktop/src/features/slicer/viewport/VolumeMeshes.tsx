import { useEffect, useMemo, useSyncExternalStore } from "react";
import { BufferGeometry, DoubleSide, Matrix4, type Plane } from "three";
import { volumeMatrix } from "../geometry";
import { meshCache } from "../meshCache";
import type { ObjectVolume, PlateObject } from "../state";
import { volumeColor } from "../volumes";
import { CutMarks } from "./CutFace";
import { meshGeometry } from "./meshGeometry";

/** The volumes attached to a part, see-through in their kind's color, and extra parts in their filament's, as Orca draws them. The part answers for clicks on them (see partsRaycast). `only` picks one kind. */
export function VolumeMeshes({ object, slotColors, only, sliced }: { object: PlateObject; slotColors: string[]; only?: ObjectVolume["kind"]; sliced?: Plane | null }) {
  return (
    <>
      {(object.volumes ?? []).filter((v) => !only || v.kind === only).map((v) => (
        <VolumeMesh key={v.id} object={object} volume={v} color={volumeColor(object, v, slotColors)} sliced={sliced} />
      ))}
    </>
  );
}

function VolumeMesh({ object, volume, color, sliced }: { object: PlateObject; volume: ObjectVolume; color: string; sliced?: Plane | null }) {
  // The mesh may arrive later (the tab was away) or be only the light version of a dense one.
  const data = useSyncExternalStore(meshCache.subscribe, () => meshCache.getAny(volume.id));
  const geometry = useMemo(() => (data ? meshGeometry(data) : new BufferGeometry()), [data]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const matrix = useMemo(() => new Matrix4().fromArray(volumeMatrix(object, volume).elements), [object, volume]);
  const solid = volume.kind === "part";
  const clip = useMemo(() => (sliced ? [sliced] : null), [sliced]);
  return (
    <>
      <mesh geometry={geometry} matrix={matrix} matrixAutoUpdate={false} raycast={() => null} renderOrder={solid ? 0 : 2}>
        <meshStandardMaterial
          color={color}
          transparent={!solid}
          opacity={solid ? 1 : 0.38}
          depthWrite={solid}
          clippingPlanes={clip}
          side={DoubleSide}
          roughness={0.6}
        />
      </mesh>
      {solid && sliced && (
        <group matrix={matrix} matrixAutoUpdate={false}>
          <CutMarks geometry={geometry} plane={sliced} />
        </group>
      )}
    </>
  );
}
