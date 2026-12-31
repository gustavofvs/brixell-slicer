import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { BufferAttribute, BufferGeometry, Color, Group, Vector3, type Mesh, type PointLight } from "three";
import { useHelp } from "@/lib/helpPrefs";
import { meshCache } from "../meshCache";
import type { PlateObject } from "../state";
import { PrintingBrix } from "./PrintingBrix";
import { Climb, openShow } from "../sliceShow";
import { GLOW_LIGHT, PRINT } from "./printing";
import { along, route, sliceLoops, type Loop, type Route } from "./toolpath";

interface Props {
  objects: PlateObject[];
  /** Theme accent: tints the light of the fresh plastic. */
  accent: string;
  dark: boolean;
  /** Filament colours by slot. */
  slotColors: string[];
}

/** How fast the strand goes round the outline, in mm per second: when the slicer takes its time, and at the fastest climb. */
const SPEED = [70, 260] as const;
/** The parts wait for Brix to arrive, in seconds. */
const START = 0.35;
/** Longest step of the clock: after a slow frame the picture goes on from where it was. */
const LONGEST_FRAME = 0.1;
/** Fresh bead left behind the nozzle: points and mm it covers. */
const TRAIL = 48;
const TRAIL_MM = 21;
const BEAD = 0.7;

/** The models' vertices in plate mm, from the light copy so dense parts stay cheap. */
function plateMeshes(objects: PlateObject[], find: (name: string) => unknown) {
  return objects.flatMap((o) => {
    const data = meshCache.getLight(o.id);
    const group = find(`obj-${o.id}`) as Group | undefined;
    const mesh = group?.getObjectByProperty("isMesh", true) as Mesh | undefined;
    if (!data || !mesh) return [];
    mesh.updateWorldMatrix(true, false);
    const positions = new Float32Array(data.positions.length);
    const v = new Vector3();
    for (let i = 0; i < positions.length; i += 3) v.fromArray(data.positions, i).applyMatrix4(mesh.matrixWorld).toArray(positions, i);
    return [{ positions, indices: data.indices }];
  });
}

/**
 * While the slicer runs the parts are printed in front of you: they grow layer
 * by layer in their own colour, Brix lays a strand round the real outline, and
 * what is still missing shows as glass. The height follows the real slicer, and the
 * view moves on when it reaches the top.
 */
export function SliceAnimation({ objects, accent, dark, slotColors }: Props) {
  const scene = useThree((s) => s.scene);
  const mascot = useHelp("mascot");
  const still = useMemo(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false, []);
  const head = useRef<Group>(null);
  const target = useRef<Vector3 | null>(null);
  const clock = useRef(0);
  const travel = useRef(0);
  const climb = useRef(new Climb());
  const show = useRef<ReturnType<typeof openShow> | null>(null);
  useEffect(() => {
    const opened = openShow();
    show.current = opened;
    clock.current = travel.current = 0;
    climb.current = new Climb();
    return () => {
      opened.close();
      show.current = null;
      const glow = scene.getObjectByName(GLOW_LIGHT) as PointLight | undefined;
      if (glow) glow.intensity = 0;
    };
  }, [scene]);
  const meshes = useRef<ReturnType<typeof plateMeshes> | null>(null);
  const layers = useRef(new Map<number, Route>());
  const top = Math.max(1, ...objects.map((o) => o.footprint.height));
  // About 60 visible layers whatever the size, never thinner than half a millimetre.
  const step = Math.max(0.5, top / 60);

  const minX = Math.min(...objects.map((o) => o.placement.x + o.footprint.minX));
  const maxX = Math.max(...objects.map((o) => o.placement.x + o.footprint.maxX));
  const minY = Math.min(...objects.map((o) => o.placement.y + o.footprint.minY));
  const maxY = Math.max(...objects.map((o) => o.placement.y + o.footprint.maxY));
  const filament = slotColors[(objects[0]?.filament ?? 1) - 1] ?? "#cccccc";

  const trail = useMemo(() => {
    const g = new BufferGeometry();
    const quads = TRAIL - 1;
    g.setAttribute("position", new BufferAttribute(new Float32Array(quads * 6 * 3), 3));
    g.setAttribute("color", new BufferAttribute(new Float32Array(quads * 6 * 4), 4));
    return g;
  }, []);
  useEffect(() => () => trail.dispose(), [trail]);

  useEffect(() => {
    PRINT.uLayer.value = step;
    PRINT.uGlow.value.set(accent).lerp(new Color("#ffffff"), 0.75);
    PRINT.uGhost.value.set(dark ? "#c9d6ee" : "#3f4a5c");
    layers.current.clear();
    meshes.current = null;
  }, [accent, dark, step, objects]);

  useFrame(({ invalidate }, delta) => {
    const dt = Math.min(delta, LONGEST_FRAME);
    clock.current += dt;
    const { state, close } = show.current ?? {};
    if (clock.current > START || still) {
      if (climb.current.step(dt, state?.real ?? 0, state?.done ?? false)) close?.();
    }
    const progress = climb.current.at;
    // Whole layers, like a printer: the height climbs in steps.
    const layer = Math.max(1, Math.ceil((progress * top) / step));
    const h = layer * step;
    PRINT.uScan.value = h;

    let way = layers.current.get(layer);
    if (!way) {
      meshes.current ??= plateMeshes(objects, (name) => scene.getObjectByName(name));
      const loops: Loop[] = meshes.current.flatMap((m) => sliceLoops(m.positions, m.indices, Math.min(h - step / 2, top - 0.05)));
      // A level with no surface to cut keeps the way of the layer below.
      way = loops.length ? route(loops) : (layers.current.get(layer - 1) ?? route([]));
      // Not before the parts are in the scene, or the empty answer would stick.
      if (meshes.current.length) layers.current.set(layer, way);
      else meshes.current = null;
    }

    travel.current += still ? 0 : dt * (SPEED[0] + (SPEED[1] - SPEED[0]) * climb.current.pace);
    const travelled = travel.current;
    const now = along(way, travelled);
    if (head.current) {
      head.current.visible = now !== null;
      if (now) head.current.position.set(now.x, now.y, h);
      target.current = now ? (target.current ?? new Vector3()).set(now.x, now.y, h + 0.3) : null;
    }
    const glow = scene.getObjectByName(GLOW_LIGHT) as PointLight | undefined;
    if (glow) {
      glow.intensity = now?.lays ? 180 : 0;
      glow.color.set(accent);
      if (now) glow.position.set(now.x, now.y, h + 2);
    }

    const position = trail.getAttribute("position") as BufferAttribute;
    const color = trail.getAttribute("color") as BufferAttribute;
    const hot = PRINT.uGlow.value;
    let previous = now;
    for (let i = 1; i < TRAIL; i++) {
      const next = still ? null : along(way, travelled - (i / (TRAIL - 1)) * TRAIL_MM);
      const v = (i - 1) * 6;
      const a = previous;
      const b = next;
      const len = a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
      // Nothing is laid while travelling, nor across the jump back to the start.
      const draw = a?.lays && len > 0 && len < 8;
      const nx = draw ? (-(a.y - b!.y) / len) * BEAD : 0;
      const ny = draw ? ((a.x - b!.x) / len) * BEAD : 0;
      const corners: [number, number, number][] = draw
        ? [
            [a.x + nx, a.y + ny, i - 1],
            [a.x - nx, a.y - ny, i - 1],
            [b!.x + nx, b!.y + ny, i],
            [b!.x + nx, b!.y + ny, i],
            [a.x - nx, a.y - ny, i - 1],
            [b!.x - nx, b!.y - ny, i],
          ]
        : [];
      for (let c = 0; c < 6; c++) {
        const corner = corners[c];
        position.setXYZ(v + c, corner?.[0] ?? 0, corner?.[1] ?? 0, h + 0.08);
        color.setXYZW(v + c, hot.r, hot.g, hot.b, corner ? 1 - corner[2] / (TRAIL - 1) : 0);
      }
      previous = next;
    }
    position.needsUpdate = true;
    color.needsUpdate = true;
    invalidate();
  });

  return (
    <>
      <mesh geometry={trail} frustumCulled={false}>
        <meshBasicMaterial vertexColors transparent depthWrite={false} toneMapped={false} side={2} />
      </mesh>
      {/* Where the strand touches the part: a bead of molten plastic. */}
      <group ref={head} visible={false}>
        <mesh position={[0, 0, 0.3]}>
          <sphereGeometry args={[0.85, 16, 12]} />
          <meshBasicMaterial color="#ffffff" toneMapped={false} />
        </mesh>
      </group>
      {mascot && (
        <PrintingBrix
          target={target}
          center={[(minX + maxX) / 2, (minY + maxY) / 2]}
          radius={Math.max(maxX - minX, maxY - minY) / 2}
          color={filament}
          clock={clock}
          still={still}
        />
      )}
    </>
  );
}
