import { OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { useMemo } from "react";
import type { Vector3 } from "three";
import type { Placement } from "../geometry";
import type { PlateObject, Tool } from "../state";
import type { LayerPaths } from "../types";
import { Bed } from "./Bed";
import { CameraRig, type ViewRequest } from "./CameraRig";
import { PlateMesh } from "./PlateMesh";
import { SLICE_CLIP, SliceAnimation } from "./SliceAnimation";
import { Toolpaths } from "./Toolpaths";

interface Props {
  bed: [number, number];
  maxHeight: number;
  printerName: string;
  objects: PlateObject[];
  slotColors: string[];
  selectedId: number | null;
  tool: Tool;
  onSelect: (id: number | null) => void;
  onPlace: (id: number, placement: Placement) => void;
  onLayFace: (id: number, normal: Vector3) => void;
  preview: { layers: LayerPaths[]; upTo: number; colorBy: "feature" | "filament" } | null;
  slicingSince: number | null;
  view: ViewRequest;
}

/**
 * The 3D plate. Z points up, like the printer, so positions here are the same
 * millimetres the slicer receives. Renders only when something changes or
 * moves, so an idle plate costs nothing.
 */
export function Viewport(props: Props) {
  const { bed, maxHeight, printerName, objects, slotColors, selectedId, tool, onSelect, onPlace, onLayFace, preview, slicingSince, view } = props;
  const [w, d] = bed;
  const focus = useMemo(() => {
    const sel = objects.filter((o) => selectedId === null || o.id === selectedId);
    if (sel.length === 0) return null;
    return {
      min: [
        Math.min(...sel.map((o) => o.placement.x + o.footprint.minX)),
        Math.min(...sel.map((o) => o.placement.y + o.footprint.minY)),
        0,
      ] as [number, number, number],
      max: [
        Math.max(...sel.map((o) => o.placement.x + o.footprint.maxX)),
        Math.max(...sel.map((o) => o.placement.y + o.footprint.maxY)),
        Math.max(...sel.map((o) => o.footprint.height)),
      ] as [number, number, number],
    };
  }, [objects, selectedId]);

  return (
    <Canvas
      frameloop="demand"
      dpr={[1, 2]}
      shadows
      gl={{ alpha: true, antialias: true, localClippingEnabled: true }}
      camera={{ up: [0, 0, 1], position: [w / 2, -d * 1.05, Math.max(w, d) * 1.1], fov: 38, near: 1, far: 6000 }}
      onPointerMissed={() => onSelect(null)}
      aria-label="Mesa da impressora em 3D"
      className={tool === "layFace" ? "cursor-crosshair" : undefined}
    >
      <hemisphereLight args={["#f4f1ff", "#1a1830", 1.15]} />
      <directionalLight
        position={[w * 0.9, -d * 0.6, 420]}
        intensity={1.9}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-w}
        shadow-camera-right={w}
        shadow-camera-top={d}
        shadow-camera-bottom={-d}
        shadow-bias={-0.0004}
      />
      <directionalLight position={[-w, d * 1.5, 220]} intensity={0.45} color="#a9c7ff" />
      <Bed size={bed} maxHeight={maxHeight} label={printerName} />
      {preview ? (
        <Toolpaths layers={preview.layers} upTo={preview.upTo} colorBy={preview.colorBy} slotColors={slotColors} />
      ) : (
        <>
          {objects.map((o) => (
            <PlateMesh
              key={o.id}
              object={o}
              color={slotColors[o.filament - 1] ?? "#cccccc"}
              selected={o.id === selectedId}
              tool={slicingSince === null ? tool : "select"}
              bed={bed}
              maxHeight={maxHeight}
              clip={slicingSince === null ? null : SLICE_CLIP}
              onSelect={onSelect}
              onPlace={onPlace}
              onLayFace={onLayFace}
            />
          ))}
          {slicingSince !== null && objects.length > 0 && (
            <SliceAnimation startedAt={slicingSince} objects={objects} />
          )}
        </>
      )}
      <OrbitControls makeDefault target={[w / 2, d / 2, 0]} enableDamping={false} maxPolarAngle={Math.PI * 0.495} />
      <CameraRig bed={bed} request={view} focus={focus} />
    </Canvas>
  );
}
