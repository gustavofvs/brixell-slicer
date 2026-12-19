import type { ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import { BufferAttribute, BufferGeometry, CanvasTexture, SRGBColorSpace } from "three";
import { meshCache } from "../meshCache";
import type { PlateObject } from "../state";
import { Bed } from "./Bed";
import type { BedModel } from "./bedModels";
import type { SceneTheme } from "./sceneTheme";

const DEG = Math.PI / 180;

/**
 * Where each plate sits, as Orca lays them out: a grid, left to right and
 * then a row further forward, with a gap between sheets. The open plate is
 * kept at the origin (all the editing tools work in its millimetres), so the
 * grid is shifted to put it there.
 */
export function plateOffsets(count: number, open: number, [w, d]: [number, number]): [number, number][] {
  const cols = Math.max(1, Math.ceil(Math.sqrt(count)));
  const gap = Math.max(w, d) * 0.3;
  const at = (i: number): [number, number] => [(i % cols) * (w + gap), -Math.floor(i / cols) * (d + gap)];
  const [ox, oy] = at(open);
  return Array.from({ length: count }, (_, i) => {
    const [x, y] = at(i);
    return [x - ox, y - oy];
  });
}

interface Props {
  bed: [number, number];
  maxHeight: number;
  plates: PlateObject[][];
  open: number;
  slotColors: string[];
  plateText: string;
  plateName: (n: number) => string;
  scene: SceneTheme;
  onOpen: (index: number) => void;
  /** Adds an empty plate at the next spot of the grid; null hides the button. */
  onAdd: (() => void) | null;
  addLabel: string;
  bedModel: BedModel | null;
}

/** The plates that are not open: their sheet and parts, beside the open one. Click one to open it. */
export function OtherPlates({ bed, maxHeight, plates, open, slotColors, plateText, plateName, scene, onOpen, onAdd, addLabel, bedModel }: Props) {
  // One spot more than there are plates: the last one holds the "new plate" button.
  const offsets = useMemo(() => plateOffsets(plates.length + 1, open, bed), [plates.length, open, bed]);
  const next = offsets[plates.length]!;
  return (
    <>
      {onAdd && <AddPlate bed={bed} at={next} label={addLabel} accent={scene.accent} onAdd={onAdd} />}
      {plates.map((objects, i) =>
        i === open ? null : (
          <group key={i} position={[offsets[i]![0], offsets[i]![1], 0]}>
            <Bed
              size={bed}
              maxHeight={maxHeight}
              plateName={plateName(i + 1)}
              plateNumber={i + 1}
              showVolume={false}
              dim
              plateText={plateText}
              scene={scene}
              model={bedModel}
            />
            <PickArea bed={bed} onPick={() => onOpen(i)} />
            {objects.map((o) => (
              <StaticPart key={o.id} object={o} color={slotColors[o.filament - 1] ?? "#cccccc"} />
            ))}
          </group>
        ),
      )}
    </>
  );
}

/** An invisible sheet over a closed plate: hover lights it, a click opens it. */
function PickArea({ bed: [w, d], onPick }: { bed: [number, number]; onPick: () => void }) {
  const [hover, setHover] = useState(false);
  useEffect(() => () => void (document.body.style.cursor = ""), []);
  return (
    <mesh
      position={[w / 2, d / 2, 0.15]}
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
      <planeGeometry args={[w + 6, d + 6]} />
      <meshBasicMaterial color="#ffffff" transparent opacity={hover ? 0.07 : 0} depthWrite={false} />
    </mesh>
  );
}

/** A part on a closed plate: same look as on the open one, no handles. */
function StaticPart({ object, color }: { object: PlateObject; color: string }) {
  const geometry = useMemo(() => {
    const data = meshCache.get(object.id);
    const g = new BufferGeometry();
    if (!data) return g;
    g.setAttribute("position", new BufferAttribute(data.positions, 3));
    g.setIndex(new BufferAttribute(data.indices, 1));
    const flat = g.toNonIndexed();
    g.dispose();
    flat.computeVertexNormals();
    return flat;
  }, [object.id]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const { placement: p, footprint: fp } = object;
  const { min, max } = object.report.bounds;
  return (
    <group position={[p.x, p.y, fp.lift]} rotation={[p.rotation[0] * DEG, p.rotation[1] * DEG, p.rotation[2] * DEG]} scale={p.scale}>
      <mesh geometry={geometry} position={[-(min.x + max.x) / 2, -(min.y + max.y) / 2, -(min.z + max.z) / 2]} raycast={() => null}>
        <meshStandardMaterial color={color} roughness={0.72} metalness={0} envMapIntensity={0.45} />
      </mesh>
    </group>
  );
}

/** "+ New plate": a dashed empty sheet where the next plate will go, as a big button. */
function AddPlate({
  bed: [w, d],
  at,
  label,
  accent,
  onAdd,
}: {
  bed: [number, number];
  at: [number, number];
  label: string;
  accent: string;
  onAdd: () => void;
}) {
  const [hover, setHover] = useState(false);
  const texture = useMemo(() => addTexture(w, d, label, hover ? accent : "rgba(255,255,255,0.55)"), [w, d, label, hover, accent]);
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
      <meshBasicMaterial map={texture} transparent depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

function addTexture(w: number, d: number, label: string, color: string): CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const k = 2;
  const c = document.createElement("canvas");
  c.width = Math.round(w * k);
  c.height = Math.round(d * k);
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const W = c.width;
  const H = c.height;
  ctx.fillStyle = "rgba(255,255,255,0.04)";
  ctx.beginPath();
  ctx.roundRect(6, 6, W - 12, H - 12, 14 * k);
  ctx.fill();
  ctx.setLineDash([10 * k, 7 * k]);
  ctx.lineWidth = 2 * k;
  ctx.strokeStyle = color;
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
  ctx.fillStyle = color;
  ctx.font = `600 ${16 * k}px ui-sans-serif, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, W / 2, H / 2 + s * 0.75);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
