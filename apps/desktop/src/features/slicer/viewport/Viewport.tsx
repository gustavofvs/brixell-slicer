import { OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import type { Placement } from "../geometry";
import type { PlateObject } from "../state";
import type { LayerPaths } from "../types";
import { Bed } from "./Bed";
import { PlateMesh } from "./PlateMesh";
import { Toolpaths } from "./Toolpaths";

interface Props {
  bed: [number, number];
  maxHeight: number;
  objects: PlateObject[];
  slotColors: string[];
  selectedId: number | null;
  onSelect: (id: number | null) => void;
  onMove: (id: number, placement: Placement) => void;
  preview: { layers: LayerPaths[]; upTo: number; colorBy: "feature" | "filament" } | null;
}

/**
 * The 3D bed. Z points up, like the printer, so positions here are the same
 * millimetres the slicer receives. Renders only when something changes.
 */
export function Viewport({ bed, maxHeight, objects, slotColors, selectedId, onSelect, onMove, preview }: Props) {
  const [w, d] = bed;
  return (
    <Canvas
      frameloop="demand"
      dpr={[1, 2]}
      camera={{ up: [0, 0, 1], position: [w / 2, -d * 0.9, Math.max(w, d) * 0.95], fov: 40, near: 1, far: 5000 }}
      onPointerMissed={() => onSelect(null)}
      aria-label="Mesa da impressora em 3D"
    >
      <color attach="background" args={["#1b1e23"]} />
      <hemisphereLight args={["#ffffff", "#30343b", 1.1]} />
      <directionalLight position={[w, -d, 400]} intensity={1.4} />
      <directionalLight position={[-w, d, 200]} intensity={0.4} />
      <Bed size={bed} maxHeight={maxHeight} />
      {preview ? (
        <Toolpaths layers={preview.layers} upTo={preview.upTo} colorBy={preview.colorBy} slotColors={slotColors} />
      ) : (
        objects.map((o) => (
          <PlateMesh
            key={o.id}
            object={o}
            color={slotColors[o.filament - 1] ?? "#cccccc"}
            selected={o.id === selectedId}
            bed={bed}
            maxHeight={maxHeight}
            onSelect={onSelect}
            onMove={onMove}
          />
        ))
      )}
      <OrbitControls makeDefault target={[w / 2, d / 2, 0]} enableDamping={false} maxPolarAngle={Math.PI * 0.49} />
    </Canvas>
  );
}
