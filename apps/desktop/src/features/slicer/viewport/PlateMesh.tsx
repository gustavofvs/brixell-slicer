import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import { BufferAttribute, BufferGeometry, Color, Euler, Group, Mesh, Plane, type PerspectiveCamera, Raycaster, Vector2, Vector3 } from "three";
import { api } from "../api";
import { checkFit, type BedArea, type Placement } from "../geometry";
import type { Look } from "../measure/useLook";
import type { EarsTool } from "../ears/useEars";
import type { MeshData } from "../api";
import { DENSE_TRIANGLES, meshCache } from "../meshCache";
import { isEmptyPaint, trianglesNear, type V3 } from "../paint";
import type { Painter, PaintHit } from "../painting/Painter";
import { facing } from "../painting/topology";
import type { PlateObject, Tool } from "../state";
import type { SceneTheme } from "./sceneTheme";
import { LivePaintOverlay, PaintOverlay } from "./PaintOverlay";
import { CutMarks } from "./CutFace";
import { meshGeometry } from "./meshGeometry";
import { createBvhRaycast, trianglesWithin } from "./bvh";
import { withAttached, type AttachedHit } from "./partsRaycast";
import { PartHandles } from "./handles/PartHandles";
import type { PartDrag } from "./PartDrag";
import { GHOST_MATERIAL, printedMaterial } from "./printing";

/** A tool that picks faces, edges and corners. */
export interface Looker {
  hover: (look: Look | null) => void;
  click: (look: Look) => void;
}

interface Props {
  object: PlateObject;
  /** The open plate, and what moves parts on it and to the others. */
  plate: number;
  drag: PartDrag;
  color: string;
  selected: boolean;
  /** Only the part the transform panel shows gets the move/rotate/scale handles. */
  primary: boolean;
  tool: Tool;
  bed: BedArea;
  maxHeight: number;
  /** Set while slicing: the part is shown being printed. */
  printing: boolean;
  scene: SceneTheme;
  onSelect: (id: number, additive: boolean) => void;
  onPlace: (id: number, placement: Placement) => void;
  onLayFace: (id: number, normal: Vector3) => void;
  /** Measure and assemble tools: what the pointer is on, and a click to pick it. */
  looker?: Looker | null;
  /** Right click (press and release without dragging): open the part menu at that screen point. */
  onMenu?: (id: number, x: number, y: number) => void;
  slotColors?: string[];
  /** Paint tool: turns the pointer over the part into paint. */
  painter?: Painter | null;
  /** Brim ears tool, on this part. */
  ears?: EarsTool | null;
  /** Draw dense parts with their light copy. */
  light?: boolean;
  /** Cut tool: only what is in front of this plane shows, closed with a flat face, and the pointer goes through to that face. */
  sliced?: Plane | null;
}

const NO_RAYCAST = () => null;

const DEG = Math.PI / 180;
const DROP_MS = 650;
const SETTLE_MS = 220;
const EMPTY_GEOMETRY = new BufferGeometry();
const flatGeometryCache = new Map<Float32Array, BufferGeometry>();

// Dispose GPU geometry buffers immediately when the refcounted meshCache releases their source positions.
meshCache.onEvict((positions) => {
  const geo = flatGeometryCache.get(positions);
  if (geo) {
    geo.dispose();
    flatGeometryCache.delete(positions);
  }
});

/** Disposes every cached plate BufferGeometry (used during full WebGL context teardown). */
export function disposeAllPlateGeometries(): void {
  for (const geo of flatGeometryCache.values()) geo.dispose();
  flatGeometryCache.clear();
}

function geometryFromMeshData(data: MeshData): BufferGeometry {
  const cached = flatGeometryCache.get(data.positions);
  if (cached) return cached;
  const g = meshGeometry(data);
  g.computeBoundingSphere();
  flatGeometryCache.set(data.positions, g);
  return g;
}

/**
 * Shared indexed geometry cached by the mesh's positions array.
 * Never dispose the returned geometry on unmount.
 */
export function sharedFlatGeometry(id: number): BufferGeometry {
  const data = meshCache.getLight(id);
  return data ? geometryFromMeshData(data) : EMPTY_GEOMETRY;
}

/** No axis stretched or mirrored. */
const EVEN: [number, number, number] = [1, 1, 1];

/** Overshoots a little at the end, like a part settling on the plate. */
const easeOutBack = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

export function PlateMesh({
  object,
  plate,
  drag,
  color,
  selected,
  primary,
  tool,
  bed,
  maxHeight,
  printing,
  scene,
  onSelect,
  onPlace,
  onLayFace,
  looker = null,
  onMenu,
  slotColors = [],
  painter,
  ears = null,
  light = false,
  sliced = null,
}: Props) {
  const group = useRef<Group>(null);
  const ripple = useRef<Mesh>(null);
  const landed = useRef(false);
  const stretch = useRef<Group>(null);
  const brackets = useRef<Group>(null);
  /** From where a part that was let go comes down to the plate, and since when. */
  const settle = useRef<{ from: number; at: number } | null>(null);
  const [handled, setHandled] = useState(false);
  /** An arrow has the part: read by every frame, so it ends the moment it is let go. */
  const carried = useRef(false);
  const rightDown = useRef<{ x: number; y: number } | null>(null);
  /** The stroke in progress: where the pointer was, on the screen and on the part. */
  const painting = useRef<{ pointer: Vector2; at: V3 } | null>(null);
  const [hovered, setHovered] = useState(false);
  const [cacheVersion, setCacheVersion] = useState(0);
  const getThree = useThree((s) => s.get);
  const { placement: p, footprint: fp, paint } = object;

  // Re-render when meshCache hydrates or switches between LOD and full mesh.
  useEffect(() => meshCache.subscribe(() => setCacheVersion((v) => v + 1)), []);

  const dense = object.report.triangleCount > DENSE_TRIANGLES;
  const painted = Boolean(paint && !isEmptyPaint(paint));
  // These pick exact triangles or points; the rest is as good with the light copy.
  const exact = tool === "paint" || tool === "measure" || tool === "assemble" || tool === "layFace";
  const looks = tool === "measure" || tool === "assemble";
  // While slicing a part is drawn twice (printed and ghost), so the light copy does for both.
  const drawLight = dense && (light || printing) && tool !== "paint" && !painted;
  const wantFull = !drawLight || exact;

  // Dense parts arrive as a light copy; the whole mesh follows when it is the one to draw.
  useEffect(() => {
    if (!wantFull || meshCache.hasFull(object.id)) return;
    let alive = true;
    Promise.resolve(api.mesh(object.id))
      .then((mesh) => {
        if (!alive || !mesh) return;
        meshCache.set(object.id, mesh);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [object.id, wantFull]);

  // Painted parts can get here without their light copy.
  useEffect(() => {
    if (!dense || meshCache.getLod(object.id)) return;
    let alive = true;
    Promise.resolve(api.meshLod?.(object.id))
      .then((lod) => {
        if (!alive || !lod) return;
        meshCache.setLod(object.id, lod);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [object.id, dense]);

  const [geometry, pickGeometry] = useMemo(() => {
    const full = meshCache.getAny(object.id);
    const small = meshCache.getLight(object.id);
    if (!full || !small) return [EMPTY_GEOMETRY, EMPTY_GEOMETRY];
    return [geometryFromMeshData(drawLight ? small : full), geometryFromMeshData(exact ? full : small)];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [object.id, drawLight, exact, cacheVersion]);

  const bvhRaycast = useMemo(() => createBvhRaycast(pickGeometry), [pickGeometry]);
  // Painting and laying on a face are about the part's own surface.
  const raycast = useMemo(() => (tool === "paint" || tool === "layFace" ? bvhRaycast : withAttached(bvhRaycast, object)), [bvhRaycast, object, tool]);

  const { min, max } = object.report.bounds;
  const center: [number, number, number] = [-(min.x + max.x) / 2, -(min.y + max.y) / 2, -(min.z + max.z) / 2];
  const problem = checkFit(p, fp, bed, maxHeight);
  const accent = useMemo(() => new Color(scene.accent), [scene.accent]);
  const baseColorHex = problem ? scene.danger : color;
  const base = useMemo(() => new Color(baseColorHex), [baseColorHex]);
  const clip = useMemo(() => (sliced ? [sliced] : null), [sliced]);
  const printed = useMemo(() => (printing ? printedMaterial(base) : null), [printing, base]);
  useEffect(() => () => printed?.dispose(), [printed]);

  // Drop-in when the part arrives: falls from above, squashes and settles. The end is
  // always drawn: a slow frame could skip it and leave the part sunk in the plate.
  useFrame(({ invalidate }) => {
    const age = performance.now() - object.addedAt;
    const g = group.current;
    if (!g || landed.current) return;
    landed.current = age > DROP_MS + 400;
    const t = Math.min(1, age / DROP_MS);
    g.position.z = fp.lift + (1 - easeOutBack(t)) * 45;
    g.scale.setScalar(p.scale * (0.82 + 0.18 * Math.min(1, t * 1.4)));
    const r = ripple.current;
    if (r) {
      const rt = Math.min(1, Math.max(0, (age - DROP_MS * 0.6) / 500));
      r.scale.setScalar(0.6 + rt * 0.9);
      (r.material as { opacity: number }).opacity = rt > 0 && rt < 1 ? (1 - rt) * 0.8 : 0;
    }
    invalidate();
  });

  /** The arrows move this part; what goes with it, and the plate it is over, follow. */
  const follow = () => {
    const g = group.current;
    if (g) drag.follow(object.id, { x: g.position.x - p.x, y: g.position.y - p.y });
  };

  useFrame(({ invalidate }) => {
    const g = group.current;
    if (!g) return;
    // The corners go along while the part is dragged.
    brackets.current?.position.set(g.position.x - p.x, g.position.y - p.y, 0);
    if (carried.current) follow();
    const s = settle.current;
    if (!s) return;
    const t = Math.min(1, (performance.now() - s.at) / SETTLE_MS);
    g.position.z = fp.lift + (s.from - fp.lift) * (1 - t) ** 3;
    if (t === 1) settle.current = null;
    invalidate();
  });

  const setOrbit = (enabled: boolean) => {
    const controls = getThree().controls as { enabled: boolean } | null;
    if (controls) controls.enabled = enabled;
  };

  /** What the ruler needs to know about a point of the part. */
  const lookAt = (e: ThreeEvent<PointerEvent | MouseEvent>): Look => {
    const { camera, size } = getThree();
    const mm = (2 * e.distance * Math.tan(((camera as PerspectiveCamera).fov * DEG) / 2)) / size.height;
    return { object, part: (e as AttachedHit).part ?? null, tri: e.faceIndex ?? null, at: [e.point.x, e.point.y, e.point.z], reach: 9 * mm };
  };
  /** Where the pointer touches the part, for the paint tool. */
  const paintHit = (on: { point: Vector3; object: { worldToLocal: (v: Vector3) => Vector3 }; faceIndex?: number | null; face?: { normal: Vector3 } | null }): PaintHit | null => {
    const mesh = meshCache.get(object.id);
    if (!mesh || on.faceIndex === undefined || on.faceIndex === null) return null;
    const tri = on.faceIndex;
    const local = on.object.worldToLocal(on.point.clone());
    const at: V3 = [local.x, local.y, local.z];
    const n = on.face?.normal;
    return {
      id: object.id,
      mesh,
      tri,
      at,
      under: (radius) => {
        const tris = trianglesWithin(pickGeometry, at, radius) ?? trianglesNear(mesh, at, radius);
        return n ? facing(mesh, tris, [n.x, n.y, n.z]) : tris;
      },
    };
  };
  /** The mouse jumps when it moves fast: the way between two points is painted too, where it runs over the part. */
  const paintTo = (e: ThreeEvent<PointerEvent>) => {
    const last = painting.current;
    const hit = paintHit(e);
    if (!painter || !last || !hit) return;
    const { tool, radius } = painter.options;
    if (tool === "brush" || tool === "area") {
      const way = Math.hypot(hit.at[0] - last.at[0], hit.at[1] - last.at[1], hit.at[2] - last.at[2]);
      const steps = Math.min(40, tool === "brush" ? Math.ceil(way / ((radius / p.scale) * 0.5)) : Math.ceil(last.pointer.distanceTo(e.pointer) / 0.01));
      const ray = new Raycaster();
      for (let i = 1; i < steps; i++) {
        ray.setFromCamera(last.pointer.clone().lerp(e.pointer, i / steps), getThree().camera);
        const on = ray.intersectObject(e.object, false)[0];
        const between = on && paintHit(on);
        if (between) painter.move(between);
      }
    }
    painter.move(hit);
    painting.current = { pointer: e.pointer.clone(), at: hit.at };
  };
  // Releasing the button off the part still ends the stroke.
  useEffect(() => {
    if (!painter) return;
    const end = () => {
      if (!painting.current) return;
      painting.current = null;
      painter.up();
      const controls = getThree().controls as { enabled: boolean } | null;
      if (controls) controls.enabled = true;
    };
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [painter, getThree]);

  const commitFromGroup = () => {
    const g = group.current;
    if (!g) return;
    const e = new Euler().setFromQuaternion(g.quaternion, "XYZ");
    const deg = (r: number) => Math.round((r / DEG) * 10) / 10;
    const axes = stretch.current?.scale.toArray() ?? p.axes;
    onPlace(object.id, {
      x: Math.round(g.position.x * 100) / 100,
      y: Math.round(g.position.y * 100) / 100,
      rotation: [deg(e.x), deg(e.y), deg(e.z)],
      scale: Math.max(0.01, g.scale.x),
      ...(axes && (p.axes || axes.some((a) => a !== 1)) ? { axes } : {}),
    });
  };

  const width = fp.maxX - fp.minX;
  const depth = fp.maxY - fp.minY;

  const dropHandle = (cancelled: boolean) => {
    const g = group.current;
    setHandled(false);
    carried.current = false;
    if (!g) return;
    settle.current = { from: g.position.z, at: performance.now() };
    if (tool === "move") {
      if (!cancelled) follow();
      return drag.drop(cancelled);
    }
    if (!cancelled) return commitFromGroup();
    g.position.set(p.x, p.y, g.position.z);
    g.rotation.set(p.rotation[0] * DEG, p.rotation[1] * DEG, p.rotation[2] * DEG);
    g.scale.setScalar(p.scale);
    stretch.current?.scale.set(...(p.axes ?? EVEN));
  };

  return (
    <>
      <group
        ref={group}
        name={`obj-${object.id}`}
        position={[p.x, p.y, fp.lift]}
        rotation={[p.rotation[0] * DEG, p.rotation[1] * DEG, p.rotation[2] * DEG]}
        scale={p.scale}
      >
        {/* Mirroring and stretching one axis, kept apart so the handles only see the even scale. */}
        <group ref={stretch} scale={p.axes ?? EVEN}>
          <mesh
            geometry={geometry}
            raycast={sliced ? NO_RAYCAST : raycast}
            position={center}
            castShadow={!printed}
            onPointerOver={(e) => {
              e.stopPropagation();
              setHovered(true);
            }}
            onPointerOut={() => {
              setHovered(false);
              if (tool === "paint" && !painting.current) painter?.hover(null);
              ears?.hover(null, true);
              looker?.hover(null);
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (e.nativeEvent.button === 2) {
                // Right button orbits/pans the camera too, so the menu waits for the release.
                rightDown.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
                return;
              }
              // A drag turns the camera; what a click does is in onClick.
              if (tool === "brimEars" || looks) return;
              if (tool === "paint" && painter) {
                const at = paintHit(e);
                if (!at || e.nativeEvent.button !== 0) return;
                // The stamp paints a part as the selected one, so that one stays selected.
                if (!selected && painter.options.tool !== "stamp") onSelect(object.id, false);
                painting.current = { pointer: e.pointer.clone(), at: at.at };
                setOrbit(false);
                // Shift or Alt erases what this brush painted, as in Orca.
                painter.down(at, e.shiftKey || e.altKey);
                return;
              }
              const additive = e.shiftKey || e.metaKey || e.ctrlKey;
              if (additive) return onSelect(object.id, true);
              // One of several selected: they move together, and a click leaves only this one selected.
              if (tool === "move" || tool === "select") {
                if (!selected) onSelect(object.id, false);
                if (e.nativeEvent.button === 0) drag.press(object.id, plate, e.nativeEvent, e.point);
                return;
              }
              onSelect(object.id, false);
              if (tool === "layFace") {
                if (e.face) onLayFace(object.id, e.face.normal.clone());
                return;
              }
            }}
            onClick={(e) => {
              if ((tool !== "brimEars" && !looks) || e.delta > 4) return;
              e.stopPropagation();
              if (looks) {
                looker?.click(lookAt(e));
                return;
              }
              if (ears) ears.click([e.point.x, e.point.y], true);
              else onSelect(object.id, false);
            }}
            onPointerMove={(e) => {
              if (looker && e.nativeEvent.buttons === 0) {
                e.stopPropagation();
                looker.hover(lookAt(e));
                return;
              }
              if (ears && e.nativeEvent.buttons === 0) {
                e.stopPropagation();
                ears.hover([e.point.x, e.point.y], true);
                return;
              }
              if (painting.current) {
                e.stopPropagation();
                paintTo(e);
                return;
              }
              if (tool === "paint" && painter && e.nativeEvent.buttons === 0) {
                e.stopPropagation();
                painter.hover(paintHit(e), e.shiftKey || e.altKey);
                return;
              }
            }}
            onPointerUp={(e) => {
              if (e.nativeEvent.button === 2) {
                const down = rightDown.current;
                rightDown.current = null;
                const { clientX: x, clientY: y } = e.nativeEvent;
                if (down && Math.hypot(x - down.x, y - down.y) < 5) {
                  e.stopPropagation();
                  if (!selected) onSelect(object.id, false);
                  onMenu?.(object.id, x, y);
                }
                return;
              }
            }}
          >
            {printed ? (
              // Slicing: the part is printed again, layer by layer (see SliceAnimation).
              <primitive object={printed} attach="material" />
            ) : (
              <meshStandardMaterial
                color={base}
                // Matte plastic: no glossy highlights jumping from facet to facet.
                roughness={0.72}
                metalness={0}
                envMapIntensity={0.45}
                // Selection and hover brighten the part in its own color, as Orca does: the
                // slot color never changes hue (a blue glow turned orange into pink).
                // An outline shell (drei Outlines) poked through thin walls, so none.
                emissive={base}
                emissiveIntensity={selected ? 0.22 : hovered ? 0.12 : 0}
                clippingPlanes={clip}
                // Left out of the print: still on the plate, but see-through.
                transparent={object.printable === false}
                opacity={object.printable === false ? 0.35 : 1}
              />
            )}
          </mesh>
          {sliced && <CutMarks geometry={geometry} plane={sliced} position={center} />}
          {!printing && !clip && paint && !isEmptyPaint(paint) && meshCache.get(object.id) && (
            <group position={center}>
              <PaintOverlay mesh={meshCache.get(object.id)!} paint={paint} slotColors={slotColors} marks={tool === "paint"} />
            </group>
          )}
          {!printing && tool === "paint" && (
            <group position={center}>
              <LivePaintOverlay id={object.id} />
            </group>
          )}
          {printing && <mesh geometry={geometry} position={center} material={GHOST_MATERIAL} raycast={() => null} />}
        </group>
      </group>

      {selected && !printing && (
        // Turned or resized, the part has other corners: they come back when it is let go.
        <group ref={brackets} visible={!handled || tool === "move"}>
          <CornerBrackets x={p.x} y={p.y} fp={fp} color={scene.foreground} />
        </group>
      )}

      <mesh ref={ripple} position={[p.x, p.y, 0.06]}>
        <ringGeometry args={[Math.max(width, depth) / 2, Math.max(width, depth) / 2 + 1.5, 64]} />
        <meshBasicMaterial color={accent} transparent opacity={0} depthWrite={false} />
      </mesh>

      {primary && !printing && (tool === "move" || tool === "rotate" || tool === "scale") && (
        <PartHandles
          key={tool}
          object={object}
          tool={tool}
          scene={scene}
          part={group}
          stretch={stretch}
          onGrab={() => {
            settle.current = null;
            setHandled(true);
            carried.current = tool === "move";
          }}
          onDrop={dropHandle}
        />
      )}
    </>
  );
}

/**
 * White corner marks around the selected part's bounding box, as Anycubic
 * Slicer Next and Orca draw them: shows the real size without hiding the part.
 */
function CornerBrackets({ x, y, fp, color }: { x: number; y: number; fp: PlateObject["footprint"]; color: string }) {
  const geometry = useMemo(() => {
    const pad = 1.5;
    const x0 = x + fp.minX - pad;
    const x1 = x + fp.maxX + pad;
    const y0 = y + fp.minY - pad;
    const y1 = y + fp.maxY + pad;
    const z0 = 0.05;
    const z1 = fp.height + pad;
    const lx = Math.min(8, (x1 - x0) * 0.2);
    const ly = Math.min(8, (y1 - y0) * 0.2);
    const lz = Math.min(8, (z1 - z0) * 0.2);
    const pts: number[] = [];
    for (const cx of [x0, x1])
      for (const cy of [y0, y1])
        for (const cz of [z0, z1]) {
          const sx = cx === x0 ? 1 : -1;
          const sy = cy === y0 ? 1 : -1;
          const sz = cz === z0 ? 1 : -1;
          pts.push(cx, cy, cz, cx + sx * lx, cy, cz, cx, cy, cz, cx, cy + sy * ly, cz, cx, cy, cz, cx, cy, cz + sz * lz);
        }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(pts), 3));
    return g;
  }, [x, y, fp]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <lineSegments geometry={geometry}>
      <lineBasicMaterial color={color} transparent opacity={0.9} depthTest={false} />
    </lineSegments>
  );
}
