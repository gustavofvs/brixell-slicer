import { useThree, type ThreeEvent } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import { BufferAttribute, BufferGeometry, Color, Plane, Vector3 } from "three";
import { checkFit, orientMatrix, placementMatrix, type Placement } from "../geometry";
import { meshCache } from "../meshCache";
import type { PlateObject } from "../state";

interface Props {
  object: PlateObject;
  color: string;
  selected: boolean;
  bed: [number, number];
  maxHeight: number;
  onSelect: (id: number) => void;
  onMove: (id: number, placement: Placement) => void;
}

const BED_PLANE = new Plane(new Vector3(0, 0, 1), 0);
const PROBLEM = new Color("#e03131");

export function PlateMesh({ object, color, selected, bed, maxHeight, onSelect, onMove }: Props) {
  const getThree = useThree((s) => s.get);
  // Orbiting is paused while a part is dragged, so the camera stays put.
  const setOrbit = (enabled: boolean) => {
    const controls = getThree().controls as { enabled: boolean } | null;
    if (controls) controls.enabled = enabled;
  };
  const drag = useRef<{ dx: number; dy: number } | null>(null);

  const geometry = useMemo(() => {
    const data = meshCache.get(object.id);
    const g = new BufferGeometry();
    if (!data) return g;
    g.setAttribute("position", new BufferAttribute(data.positions, 3));
    g.setIndex(new BufferAttribute(data.indices, 1));
    g.computeBoundingSphere();
    return g;
  }, [object.id]);

  const matrix = useMemo(
    () => placementMatrix(orientMatrix(object.report, object.placement), object.placement, object.footprint),
    [object.report, object.placement, object.footprint],
  );

  const problem = checkFit(object.placement, object.footprint, bed, maxHeight);
  const base = problem ? PROBLEM : new Color(color);

  const hit = (e: ThreeEvent<PointerEvent>) => e.ray.intersectPlane(BED_PLANE, new Vector3());

  return (
    <mesh
      geometry={geometry}
      matrix={matrix}
      matrixAutoUpdate={false}
      castShadow
      onPointerDown={(e) => {
        e.stopPropagation();
        onSelect(object.id);
        const p = hit(e);
        if (!p) return;
        drag.current = { dx: p.x - object.placement.x, dy: p.y - object.placement.y };
        (e.target as Element).setPointerCapture?.(e.pointerId);
        setOrbit(false);
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const p = hit(e);
        if (!p) return;
        onMove(object.id, { ...object.placement, x: p.x - drag.current.dx, y: p.y - drag.current.dy });
      }}
      onPointerUp={(e) => {
        drag.current = null;
        (e.target as Element).releasePointerCapture?.(e.pointerId);
        setOrbit(true);
      }}
    >
      <meshStandardMaterial
        color={base}
        flatShading
        roughness={0.55}
        metalness={0.05}
        emissive={selected ? new Color("#4dabf7") : new Color("#000000")}
        emissiveIntensity={selected ? 0.35 : 0}
      />
    </mesh>
  );
}
