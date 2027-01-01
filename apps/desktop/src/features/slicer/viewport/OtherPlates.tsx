import type { ThreeEvent } from "@react-three/fiber";
import { Fragment, useEffect, useMemo, useState } from "react";
import { CanvasTexture, SRGBColorSpace } from "three";
import { plateTitle } from "../plateNames";
import type { PlateObject } from "../state";
import { Bed } from "./Bed";
import type { BedModel } from "./bedModels";
import { createBvhRaycast } from "./bvh";
import { useDropPlate } from "../dropPlate";
import type { PartDrag } from "./PartDrag";
import { withAttached } from "./partsRaycast";
import { sharedFlatGeometry } from "./PlateMesh";
import { plateOffsets } from "./plateOffsets";
import type { SceneTheme } from "./sceneTheme";
import { VolumeMeshes } from "./VolumeMeshes";

const DEG = Math.PI / 180;

interface Props {
  bed: [number, number];
  maxHeight: number;
  plates: PlateObject[][];
  open: number;
  slotColors: string[];
  plateNames: string[];
  scene: SceneTheme;
  onOpen: (index: number) => void;
  /** Adds an empty plate at the next spot of the grid; null hides the button. */
  onAdd: (() => void) | null;
  addLabel: string;
  bedModel: BedModel | null;
  drag: PartDrag;
  /** Whether the tool in use lets a part be dragged by its body. */
  draggable: boolean;
}

/** The plates that are not open: their sheet and parts, beside the open one. Click one to open it, or drag its parts to another. */
export function OtherPlates({ bed, maxHeight, plates, open, slotColors, plateNames, scene, onOpen, onAdd, addLabel, bedModel, drag, draggable }: Props) {
  // One spot more than there are plates: the last one holds the "new plate" button.
  const offsets = useMemo(() => plateOffsets(plates.length + 1, open, bed), [plates.length, open, bed]);
  const next = offsets[plates.length]!;
  const drop = useDropPlate();
  return (
    <>
      {onAdd && <AddPlate bed={bed} at={next} label={addLabel} color={scene.plate.label} accent={scene.accent} drop={drop === plates.length} onAdd={onAdd} />}
      {plates.map((objects, i) =>
        i === open ? null : (
          <group key={i} position={[offsets[i]![0], offsets[i]![1], 0]}>
            <Bed
              size={bed}
              maxHeight={maxHeight}
              plateName={plateTitle(plateNames, i)}
              plateNumber={i + 1}
              showVolume={false}
              place="closed"
              scene={scene}
              model={bedModel}
            />
            <PickArea bed={bed} color={scene.accent} drop={drop === i} onPick={() => onOpen(i)} />
            {objects.map((o) => (
              <Fragment key={o.id}>
                <StaticPart object={o} color={slotColors[o.filament - 1] ?? "#cccccc"} onPress={(e) => drag.press(o.id, i, e.nativeEvent, e.point, draggable)} />
                <group name={`with-${o.id}`}>
                  <VolumeMeshes object={o} slotColors={slotColors} only="part" />
                </group>
              </Fragment>
            ))}
          </group>
        ),
      )}
    </>
  );
}

/** How far back a closed plate's name can be clicked too. */
const NAME_ROOM = 0.1;

/** A sheet over a closed plate, which it dims: hover lights it, a click opens it, and it takes the color of the app while a part is held over it. */
function PickArea({ bed: [w, d], color, drop, onPick }: { bed: [number, number]; color: string; drop: boolean; onPick: () => void }) {
  const [hover, setHover] = useState(false);
  useEffect(() => () => void (document.body.style.cursor = ""), []);
  return (
    <group
      onPointerOver={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        setHover(true);
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        setHover(false);
        document.body.style.cursor = "";
      }}
      onClick={(e) => {
        e.stopPropagation();
        onPick();
      }}
    >
      <mesh position={[w / 2, d / 2, 0.15]}>
        <planeGeometry args={[w + 6, d + 6]} />
        <meshBasicMaterial color={drop ? color : "#000000"} transparent opacity={drop ? 0.55 : hover ? 0.12 : 0.34} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh position={[w / 2, d * (1 + NAME_ROOM / 2), 0.15]}>
        <planeGeometry args={[w, d * NAME_ROOM]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
    </group>
  );
}

/** A part on a closed plate: same look as on the open one, no handles. A click opens its plate with it selected. */
function StaticPart({ object, color, onPress }: { object: PlateObject; color: string; onPress: (e: ThreeEvent<PointerEvent>) => void }) {
  const geometry = useMemo(() => sharedFlatGeometry(object.id), [object.id]);
  const raycast = useMemo(() => withAttached(createBvhRaycast(geometry), object), [geometry, object]);
  const [hover, setHover] = useState(false);
  const { placement: p, footprint: fp } = object;
  const { min, max } = object.report.bounds;
  const axes = p.axes ?? [1, 1, 1];
  return (
    <group name={`obj-${object.id}`} position={[p.x, p.y, fp.lift]} rotation={[p.rotation[0] * DEG, p.rotation[1] * DEG, p.rotation[2] * DEG]} scale={p.scale}>
      <mesh
        geometry={geometry}
        scale={axes}
        position={[(-axes[0] * (min.x + max.x)) / 2, (-axes[1] * (min.y + max.y)) / 2, (-axes[2] * (min.z + max.z)) / 2]}
        raycast={raycast}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHover(true);
        }}
        onPointerOut={() => setHover(false)}
        onPointerDown={(e) => {
          if (e.nativeEvent.button !== 0) return;
          e.stopPropagation();
          onPress(e);
        }}
        // The release already opened the plate; the sheet under it must not answer as well.
        onClick={(e) => e.stopPropagation()}
      >
        <meshStandardMaterial color={color} roughness={0.72} metalness={0} envMapIntensity={0.45} emissive={color} emissiveIntensity={hover ? 0.12 : 0} />
      </mesh>
    </group>
  );
}

/** "+ New plate": a dashed empty sheet where the next plate will go, as a big button. */
function AddPlate({
  bed: [w, d],
  at,
  label,
  color,
  accent,
  drop,
  onAdd,
}: {
  bed: [number, number];
  at: [number, number];
  label: string;
  color: string;
  accent: string;
  /** A part is held over it. */
  drop: boolean;
  onAdd: () => void;
}) {
  const [hover, setHover] = useState(false);
  const texture = useMemo(() => addTexture(w, d, label), [w, d, label]);
  useEffect(() => () => texture?.dispose(), [texture]);
  useEffect(() => () => void (document.body.style.cursor = ""), []);
  if (!texture) return null;
  return (
    <mesh
      position={[at[0] + w / 2, at[1] + d / 2, 0.1]}
      onPointerOver={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        setHover(true);
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        setHover(false);
        document.body.style.cursor = "";
      }}
      onClick={(e) => {
        e.stopPropagation();
        onAdd();
      }}
    >
      <planeGeometry args={[w, d]} />
      <meshBasicMaterial map={texture} color={hover || drop ? accent : color} transparent opacity={hover || drop ? 1 : 0.55} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

function addTexture(w: number, d: number, label: string): CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const px = 2;
  // Letters and lines grow with the bed, which the camera sees from further back.
  const k = px * Math.max(1, Math.max(w, d) / 250);
  const c = document.createElement("canvas");
  c.width = Math.round(w * px);
  c.height = Math.round(d * px);
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const W = c.width;
  const H = c.height;
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.beginPath();
  ctx.roundRect(6, 6, W - 12, H - 12, 14 * k);
  ctx.fill();
  ctx.setLineDash([10 * k, 7 * k]);
  ctx.lineWidth = 2 * k;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  ctx.setLineDash([]);
  // Plus sign.
  const s = Math.min(W, H) * 0.16;
  ctx.lineWidth = 5 * k;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(W / 2 - s / 2, H / 2 - s * 0.35);
  ctx.lineTo(W / 2 + s / 2, H / 2 - s * 0.35);
  ctx.moveTo(W / 2, H / 2 - s * 0.85);
  ctx.lineTo(W / 2, H / 2 + s * 0.15);
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.font = `600 ${16 * k}px ui-sans-serif, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, W / 2, H / 2 + s * 0.75);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
