import { useThree } from "@react-three/fiber";
import { useMemo, useRef, useState, type RefObject } from "react";
import { Euler, MathUtils, Quaternion, Vector3, type Camera, type Group } from "three";
import { formatMm, formatNumber } from "@/lib/format";
import { footprint, orientMatrix } from "../../geometry";
import { useKeepRatio } from "../../keepRatio";
import { meshCache } from "../../meshCache";
import type { PlateObject } from "../../state";
import type { SceneTheme } from "../sceneTheme";
import { pixelAt, SlideHandle, TurnHandle } from "./Handle";
import { snap } from "./math";

interface Props {
  object: PlateObject;
  tool: "move" | "rotate" | "scale";
  scene: SceneTheme;
  /** The part on the plate: where it is, its turn and its even size. */
  part: RefObject<Group | null>;
  /** Inside it, the stretch of each of its own axes. */
  stretch: RefObject<Group | null>;
  onGrab: () => void;
  /** Let go: the part stays as the handles left it, or goes back when `cancelled`. */
  onDrop: (cancelled: boolean) => void;
}

const AXES = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)] as const;
const NAMES = ["X", "Y", "Z"] as const;
const UP = AXES[2];
/** Between the part and its handles, in pixels. */
const GAP = 12;
/** The steps of a turn, in degrees; the finer one with Shift. */
const TURN = 5;
const FINE_TURN = 1;
const SMALLEST = 0.01;

const signed = (mm: number) => `${mm > 0 ? "+" : ""}${formatMm(mm)}`;

/**
 * The handles around the selected part: arrows on the plate to move it, rings to turn it, and
 * corners and blocks to resize it. They move the part itself while they are dragged; the project
 * only hears of it when they are let go.
 */
export function PartHandles(props: Props) {
  const [used, setUsed] = useState<string | null>(null);
  const start = useRef({ at: new Vector3(), turn: new Quaternion(), scale: 1, axes: new Vector3(1, 1, 1) });

  /** What every handle needs to know about the others and about the part when it is taken. */
  const handle = (id: string) => ({
    quiet: used !== null && used !== id,
    onGrab: () => {
      const g = props.part.current;
      if (g) start.current = { at: g.position.clone(), turn: g.quaternion.clone(), scale: g.scale.x, axes: props.stretch.current?.scale.clone() ?? new Vector3(1, 1, 1) };
      setUsed(id);
      props.onGrab();
    },
    onDrop: (cancelled: boolean) => {
      setUsed(null);
      props.onDrop(cancelled);
    },
  });
  const shared = { ...props, start, handle };
  if (props.tool === "move") return <Move {...shared} />;
  if (props.tool === "rotate") return <Turn {...shared} />;
  return <Resize {...shared} />;
}

type Shared = Props & {
  start: RefObject<{ at: Vector3; turn: Quaternion; scale: number; axes: Vector3 }>;
  handle: (id: string) => { quiet: boolean; onGrab: () => void; onDrop: (cancelled: boolean) => void };
};

/** Four arrows lying on the plate, one on each side of the part. */
function Move({ object, scene, part, start, handle }: Shared) {
  const get = useThree((s) => s.get);
  const f = object.footprint;
  return ([0, 1] as const).flatMap((axis) =>
    ([1, -1] as const).map((side) => {
      const dir = AXES[axis].clone().multiplyScalar(side);
      return (
        <SlideHandle
          key={`${axis}${side}`}
          shape="arrow"
          color={scene.axes[axis]}
          facing={UP}
          rail
          place={(at, towards) => {
            const g = part.current;
            if (!g) return;
            towards.copy(dir);
            at.set((f.minX + f.maxX) / 2, (f.minY + f.maxY) / 2, 0);
            at.setComponent(axis, side > 0 ? [f.maxX, f.maxY][axis]! : [f.minX, f.minY][axis]!);
            at.x += g.position.x;
            at.y += g.position.y;
            const { camera, size } = get();
            const px = pixelAt(camera, size.height, at);
            at.addScaledVector(dir, GAP * px).setZ(5 * px);
          }}
          onSlide={(mm) => {
            const g = part.current;
            const by = snap(mm, 0.1) * side;
            g?.position.setComponent(axis, start.current.at.getComponent(axis) + by);
            return `${NAMES[axis]} ${signed(by)}`;
          }}
          {...handle(`${axis}${side}`)}
        />
      );
    }),
  );
}

/** Three rings around the part, in the plate's own directions. */
function Turn({ object, scene, part, start, handle }: Shared) {
  const get = useThree((s) => s.get);
  const { min, max } = object.report.bounds;
  const p = object.placement;
  const axes = p.axes ?? [1, 1, 1];
  const around = (Math.hypot((max.x - min.x) * axes[0], (max.y - min.y) * axes[1], (max.z - min.z) * axes[2]) / 2) * p.scale;
  return NAMES.map((name, axis) => (
    <TurnHandle
      key={name}
      color={scene.axes[axis]!}
      axis={AXES[axis]!}
      place={(middle, px) => {
        if (part.current) middle.copy(part.current.position);
        const { width, height } = get().size;
        // Around the whole part, but never too small to take nor larger than the window.
        return Math.min(Math.max(around + GAP * px, 64 * px), Math.min(width, height) * 0.33 * px);
      }}
      onTurn={(angle, fine) => {
        const degrees = snap(MathUtils.radToDeg(angle), fine ? FINE_TURN : TURN);
        const real = MathUtils.degToRad(degrees);
        const g = part.current;
        if (g) {
          g.quaternion.setFromAxisAngle(AXES[axis]!, real).multiply(start.current.turn);
          // It turns where it is and only rises so as not to go into the plate.
          g.position.z = Math.max(start.current.at.z, lowest(object, g));
        }
        return { angle: real, text: `${name} ${formatNumber(degrees)}°` };
      }}
      {...handle(name)}
    />
  ));
}

/** How high the part's middle has to be for it to rest on the plate as it is turned now. */
function lowest(object: PlateObject, g: Group): number {
  const mesh = meshCache.getLight(object.id);
  if (!mesh) return 0;
  const e = new Euler().setFromQuaternion(g.quaternion, "XYZ");
  const rotation: [number, number, number] = [MathUtils.radToDeg(e.x), MathUtils.radToDeg(e.y), MathUtils.radToDeg(e.z)];
  return footprint(mesh.positions, orientMatrix(object.report, { ...object.placement, rotation })).lift;
}

const CORNERS = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;

/** Double arrows on the corners change the whole size; a block on each axis changes that side, or everything while the sizes are kept together. */
function Resize({ object, scene, part, stretch, start, handle }: Shared) {
  const get = useThree((s) => s.get);
  const together = useKeepRatio();
  const f = object.footprint;
  const p = object.placement;
  const { min, max } = object.report.bounds;
  const half = useMemo(() => [(max.x - min.x) / 2, (max.y - min.y) / 2, (max.z - min.z) / 2] as const, [max, min]);

  const resize = (by: number) => {
    const g = part.current;
    const s = start.current;
    if (!g) return 1;
    const scale = Math.max(SMALLEST, s.scale * by);
    g.scale.setScalar(scale);
    // Its bottom stays on the plate.
    g.position.setZ(s.at.z * (scale / s.scale));
    return scale;
  };

  return (
    <>
      {CORNERS.map(([sx, sy]) => {
        const reach = new Vector3((sx * (f.maxX - f.minX)) / 2, (sy * (f.maxY - f.minY)) / 2, 0);
        // Long parts would have their arrows almost along a side: these always point out of the corner.
        const dir = new Vector3(sx, sy, 0).normalize();
        return (
          <SlideHandle
            key={`${sx}${sy}`}
            shape="both"
            color={scene.handle}
            facing={UP}
            place={(at, towards) => {
              const g = part.current;
              if (!g) return;
              const grown = g.scale.x / p.scale;
              towards.copy(dir);
              at.set((f.minX + f.maxX) / 2, (f.minY + f.maxY) / 2, 0).add(reach).multiplyScalar(grown);
              at.x += g.position.x;
              at.y += g.position.y;
              const { camera, size } = get();
              const px = pixelAt(camera, size.height, at);
              // A small part keeps them far enough to leave room for the blocks between them.
              const out = Math.max(26, 88 - (reach.dot(dir) * grown) / px);
              at.addScaledVector(dir, out * px).setZ(5 * px);
            }}
            onSlide={(mm) => {
              const from = reach.dot(dir);
              return `${formatNumber(resize(Math.max(0, 1 + mm / from)) * 100, 1)}%`;
            }}
            {...handle(`${sx}${sy}`)}
          />
        );
      })}
      {NAMES.map((name, i) => (
        <SlideHandle
          key={name}
          shape="stretch"
          color={scene.axes[i]!}
          place={(at, towards) => {
            const g = part.current;
            if (!g) return;
            const { camera, size } = get();
            side(towards, i, g, camera);
            at.copy(g.position).addScaledVector(towards, half[i]! * g.scale.x * Math.abs(stretch.current?.scale.getComponent(i) ?? 1));
            at.addScaledVector(towards, GAP * pixelAt(camera, size.height, at));
          }}
          onSlide={(mm) => {
            const s = start.current;
            const g = part.current;
            const inner = stretch.current;
            if (!g || !inner) return "";
            const from = half[i]! * s.scale * Math.abs(s.axes.getComponent(i));
            // A part that stands on the plate grows only upwards, so its top goes twice as far.
            const standing = Math.abs(AXES[i]!.clone().applyQuaternion(s.turn).z) > 0.9 ? 2 : 1;
            const by = Math.max(SMALLEST, 1 + mm / (from * standing));
            if (together) {
              resize(by);
            } else {
              inner.scale.setComponent(i, s.axes.getComponent(i) * by);
              g.position.z = s.at.z * (tall(half, s.turn, inner.scale) / tall(half, s.turn, s.axes));
            }
            return `${name} ${formatMm(2 * half[i]! * g.scale.x * Math.abs(inner.scale.getComponent(i)))}`;
          }}
          {...handle(name)}
        />
      ))}
    </>
  );
}

/** Where one of the part's own axes points, on the side that is up or faces the eye. */
function side(out: Vector3, axis: number, g: Group, camera: Camera) {
  out.copy(AXES[axis]!).applyQuaternion(g.quaternion);
  const up = Math.abs(out.z) > 0.5;
  const towards = up ? out.z : out.dot(camera.position.clone().sub(g.position));
  if (towards < 0) out.negate();
}

/** Half the height of the part's box as it is turned. */
function tall(half: readonly number[], turn: Quaternion, axes: Vector3): number {
  return AXES.reduce((sum, axis, i) => sum + Math.abs(axis.clone().applyQuaternion(turn).z) * half[i]! * Math.abs(axes.getComponent(i)), 0);
}
