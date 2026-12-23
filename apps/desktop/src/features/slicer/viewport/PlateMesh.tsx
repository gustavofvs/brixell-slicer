import { TransformControls } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import { BufferAttribute, BufferGeometry, Color, Euler, Group, Mesh, Plane, Vector3 } from "three";
import { api } from "../api";
import { checkFit, type BedArea, type Placement } from "../geometry";
import type { MeshData } from "../api";
import { DENSE_TRIANGLES, meshCache } from "../meshCache";
import { bigTrianglesNear, centroids, isEmptyPaint, underBrush, type BrushDab, type ObjectPaint } from "../paint";
import type { PlateObject, Tool } from "../state";
import type { SceneTheme } from "./sceneTheme";
import { PaintOverlay } from "./PaintOverlay";
import { meshGeometry } from "./meshGeometry";
import { createBvhRaycast, trianglesWithin } from "./bvh";
import { GHOST_MATERIAL, printedMaterial } from "./printing";

/** Paint tool: brush size in plate mm and where each dab goes. `done` ends the stroke. */
export interface Brush {
  radius: number;
  /** `dab` is where the brush touched, so big faces can be painted in part. */
  onStroke: (id: number, tris: number[], erase: boolean, done: boolean, dab?: BrushDab) => void;
}

interface Props {
  object: PlateObject;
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
  /** Measure tool: a clicked point on the surface, in plate mm. */
  onMeasure?: (point: [number, number, number]) => void;
  /** Right click (press and release without dragging): open the part menu at that screen point. */
  onMenu?: (id: number, x: number, y: number) => void;
  /** What is painted on the part (the stroke in progress while painting). */
  paint?: ObjectPaint;
  slotColors?: string[];
  brush?: Brush | null;
  /** Draw dense parts with their light copy. */
  light?: boolean;
}

const BED_PLANE = new Plane(new Vector3(0, 0, 1), 0);
const DEG = Math.PI / 180;
const DROP_MS = 650;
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

/** Overshoots a little at the end, like a part settling on the plate. */
const easeOutBack = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

export function PlateMesh({
  object,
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
  onMeasure,
  onMenu,
  paint,
  slotColors = [],
  brush,
  light = false,
}: Props) {
  const group = useRef<Group>(null);
  const ripple = useRef<Mesh>(null);
  const landed = useRef(false);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const gizmoBusy = useRef(false);
  const rightDown = useRef<{ x: number; y: number } | null>(null);
  const painting = useRef<{ erase: boolean } | null>(null);
  const [hovered, setHovered] = useState(false);
  const [cacheVersion, setCacheVersion] = useState(0);
  const getThree = useThree((s) => s.get);
  const { placement: p, footprint: fp } = object;

  // Re-render when meshCache hydrates or switches between LOD and full mesh.
  useEffect(() => meshCache.subscribe(() => setCacheVersion((v) => v + 1)), []);

  const dense = object.report.triangleCount > DENSE_TRIANGLES;
  const painted = Boolean(paint && !isEmptyPaint(paint));
  // These pick exact triangles or points; the rest is as good with the light copy.
  const exact = tool === "paint" || tool === "measure" || tool === "layFace";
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

  const { min, max } = object.report.bounds;
  const center: [number, number, number] = [-(min.x + max.x) / 2, -(min.y + max.y) / 2, -(min.z + max.z) / 2];
  const problem = checkFit(p, fp, bed, maxHeight);
  const accent = useMemo(() => new Color(scene.accent), [scene.accent]);
  const baseColorHex = problem ? scene.danger : color;
  const base = useMemo(() => new Color(baseColorHex), [baseColorHex]);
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

  const setOrbit = (enabled: boolean) => {
    const controls = getThree().controls as { enabled: boolean } | null;
    if (controls) controls.enabled = enabled;
  };
  const hit = (e: ThreeEvent<PointerEvent>) => e.ray.intersectPlane(BED_PLANE, new Vector3());

  // One dab of the brush: every triangle the sphere around the hit point reaches; big faces it only touches are painted in part.
  const dab = (e: ThreeEvent<PointerEvent>, done: boolean) => {
    const data = meshCache.get(object.id);
    if (!brush || !painting.current || !data) return;
    const local = e.object.worldToLocal(e.point.clone());
    const at: [number, number, number] = [local.x, local.y, local.z];
    const near = trianglesWithin(pickGeometry, centroids(data), at, brush.radius / p.scale);
    const radius = brush.radius / p.scale;
    const tris = [...underBrush(centroids(data), at, radius, e.faceIndex ?? undefined, near), ...bigTrianglesNear(data, at, radius)];
    brush.onStroke(object.id, tris, painting.current.erase, done, { mesh: data, at, radius });
  };
  const endStroke = () => {
    if (!painting.current || !brush) return;
    painting.current = null;
    brush.onStroke(object.id, [], false, true);
    setOrbit(true);
  };
  // Releasing the button off the part still ends the stroke.
  useEffect(() => {
    if (!brush) return;
    window.addEventListener("pointerup", endStroke);
    return () => window.removeEventListener("pointerup", endStroke);
  });

  const commitFromGroup = () => {
    const g = group.current;
    if (!g) return;
    const e = new Euler().setFromQuaternion(g.quaternion, "XYZ");
    const deg = (r: number) => Math.round((r / DEG) * 10) / 10;
    onPlace(object.id, {
      x: Math.round(g.position.x * 100) / 100,
      y: Math.round(g.position.y * 100) / 100,
      rotation: [deg(e.x), deg(e.y), deg(e.z)],
      scale: Math.max(0.01, g.scale.x),
      ...(p.axes ? { axes: p.axes } : {}),
    });
  };

  const width = fp.maxX - fp.minX;
  const depth = fp.maxY - fp.minY;
  const gizmoMode = tool === "move" ? "translate" : tool === "rotate" ? "rotate" : tool === "scale" ? "scale" : null;

  return (
    <>
      <group
        ref={group}
        name={`obj-${object.id}`}
        position={[p.x, p.y, fp.lift]}
        rotation={[p.rotation[0] * DEG, p.rotation[1] * DEG, p.rotation[2] * DEG]}
        scale={p.scale}
      >
        <mesh
          geometry={geometry}
          raycast={bvhRaycast}
          position={center}
          castShadow={!printed}
          onPointerOver={(e) => {
            e.stopPropagation();
            setHovered(true);
          }}
          onPointerOut={() => setHovered(false)}
          onPointerDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.button === 2) {
              // Right button orbits/pans the camera too, so the menu waits for the release.
              rightDown.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
              return;
            }
            if (tool === "measure") {
              onMeasure?.([e.point.x, e.point.y, e.point.z]);
              return;
            }
            if (tool === "paint" && brush) {
              if (!selected) onSelect(object.id, false);
              // Shift or Alt erases what this brush painted, as in Orca.
              painting.current = { erase: e.shiftKey || e.altKey };
              setOrbit(false);
              dab(e, false);
              return;
            }
            const additive = e.shiftKey || e.metaKey || e.ctrlKey;
            onSelect(object.id, additive);
            if (additive) return;
            if (tool === "layFace") {
              if (e.face) onLayFace(object.id, e.face.normal.clone());
              return;
            }
            if (tool !== "move" && tool !== "select") return;
            if (gizmoBusy.current) return;
            const pt = hit(e);
            if (!pt) return;
            drag.current = { dx: pt.x - p.x, dy: pt.y - p.y };
            (e.target as Element).setPointerCapture?.(e.pointerId);
            setOrbit(false);
          }}
          onPointerMove={(e) => {
            if (painting.current) {
              e.stopPropagation();
              dab(e, false);
              return;
            }
            if (!drag.current || gizmoBusy.current) return;
            const pt = hit(e);
            if (!pt || !group.current) return;
            group.current.position.x = pt.x - drag.current.dx;
            group.current.position.y = pt.y - drag.current.dy;
            getThree().invalidate();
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
            if (painting.current) {
              endStroke();
              return;
            }
            if (drag.current && !gizmoBusy.current) commitFromGroup();
            drag.current = null;
            (e.target as Element).releasePointerCapture?.(e.pointerId);
            setOrbit(true);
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
              // Left out of the print: still on the plate, but see-through.
              transparent={object.printable === false}
              opacity={object.printable === false ? 0.35 : 1}
            />
          )}
        </mesh>
        {!printing && paint && !isEmptyPaint(paint) && meshCache.get(object.id) && (
          <group position={center}>
            <PaintOverlay mesh={meshCache.get(object.id)!} paint={paint} slotColors={slotColors} marks={tool === "paint"} />
          </group>
        )}
        {printing && <mesh geometry={geometry} position={center} material={GHOST_MATERIAL} raycast={() => null} />}
      </group>

      {selected && !printing && <CornerBrackets x={p.x} y={p.y} fp={fp} color={scene.foreground} />}

      <mesh ref={ripple} position={[p.x, p.y, 0.06]}>
        <ringGeometry args={[Math.max(width, depth) / 2, Math.max(width, depth) / 2 + 1.5, 64]} />
        <meshBasicMaterial color={accent} transparent opacity={0} depthWrite={false} />
      </mesh>

      {primary && gizmoMode && !printing && (
        <TransformControls
          object={group as React.RefObject<Group>}
          mode={gizmoMode}
          showZ={gizmoMode !== "translate"}
          size={0.8}
          rotationSnap={5 * DEG}
          onMouseDown={() => {
            gizmoBusy.current = true;
          }}
          onMouseUp={() => {
            gizmoBusy.current = false;
            commitFromGroup();
          }}
          onObjectChange={() => {
            const g = group.current;
            if (g && gizmoMode === "scale") {
              // Keep proportions: follow whichever axis the user pulled.
              const s = [g.scale.x, g.scale.y, g.scale.z].reduce((a, b) => (Math.abs(b - p.scale) > Math.abs(a - p.scale) ? b : a));
              g.scale.setScalar(Math.max(0.01, s));
            }
          }}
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
