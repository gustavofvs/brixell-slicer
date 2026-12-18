import { TransformControls } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import { BufferAttribute, BufferGeometry, Color, Euler, Group, Mesh, Plane, Vector3 } from "three";
import { checkFit, type Placement } from "../geometry";
import { meshCache } from "../meshCache";
import type { PlateObject, Tool } from "../state";

interface Props {
  object: PlateObject;
  color: string;
  selected: boolean;
  tool: Tool;
  bed: [number, number];
  maxHeight: number;
  clip: Plane | null;
  onSelect: (id: number) => void;
  onPlace: (id: number, placement: Placement) => void;
  onLayFace: (id: number, normal: Vector3) => void;
}

const BED_PLANE = new Plane(new Vector3(0, 0, 1), 0);
const PROBLEM = new Color("#ff5d5d");
const ACCENT = new Color("#9b7bff");
const DEG = Math.PI / 180;
const DROP_MS = 650;

/** Overshoots a little at the end, like a part settling on the plate. */
const easeOutBack = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

export function PlateMesh({ object, color, selected, tool, bed, maxHeight, clip, onSelect, onPlace, onLayFace }: Props) {
  const group = useRef<Group>(null);
  const ripple = useRef<Mesh>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const gizmoBusy = useRef(false);
  const getThree = useThree((s) => s.get);
  const { placement: p, footprint: fp } = object;

  const geometry = useMemo(() => {
    const data = meshCache.get(object.id);
    const g = new BufferGeometry();
    if (!data) return g;
    g.setAttribute("position", new BufferAttribute(data.positions, 3));
    g.setIndex(new BufferAttribute(data.indices, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }, [object.id]);

  const { min, max } = object.report.bounds;
  const center: [number, number, number] = [-(min.x + max.x) / 2, -(min.y + max.y) / 2, -(min.z + max.z) / 2];
  const problem = checkFit(p, fp, bed, maxHeight);
  const base = problem ? PROBLEM : new Color(color);

  // Drop-in when the part arrives: falls from above, squashes and settles.
  useFrame(({ invalidate }) => {
    const age = performance.now() - object.addedAt;
    const g = group.current;
    if (!g || age > DROP_MS + 400) return;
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
          position={center}
          castShadow
          receiveShadow
          onPointerDown={(e) => {
            e.stopPropagation();
            onSelect(object.id);
            if (tool === "layFace") {
              if (e.face) onLayFace(object.id, e.face.normal.clone());
              return;
            }
            if (tool !== "move" && tool !== "select") return;
            const pt = hit(e);
            if (!pt) return;
            drag.current = { dx: pt.x - p.x, dy: pt.y - p.y };
            (e.target as Element).setPointerCapture?.(e.pointerId);
            setOrbit(false);
          }}
          onPointerMove={(e) => {
            if (!drag.current || gizmoBusy.current) return;
            const pt = hit(e);
            if (!pt || !group.current) return;
            group.current.position.x = pt.x - drag.current.dx;
            group.current.position.y = pt.y - drag.current.dy;
            getThree().invalidate();
          }}
          onPointerUp={(e) => {
            if (drag.current && !gizmoBusy.current) commitFromGroup();
            drag.current = null;
            (e.target as Element).releasePointerCapture?.(e.pointerId);
            setOrbit(true);
          }}
        >
          <meshStandardMaterial
            color={base}
            roughness={0.5}
            metalness={0.05}
            emissive={selected ? ACCENT : base}
            emissiveIntensity={selected ? 0.28 : 0.04}
            clippingPlanes={clip ? [clip] : []}
            clipShadows
          />
        </mesh>
        {clip && (
          // Ghost of what is still to be printed.
          <mesh geometry={geometry} position={center}>
            <meshBasicMaterial color={base} transparent opacity={0.1} depthWrite={false} wireframe />
          </mesh>
        )}
      </group>

      {selected && (
        <mesh position={[p.x + (fp.minX + fp.maxX) / 2, p.y + (fp.minY + fp.maxY) / 2, 0.08]}>
          <ringGeometry args={[Math.hypot(width, depth) / 2 + 2, Math.hypot(width, depth) / 2 + 3.2, 64]} />
          <meshBasicMaterial color={ACCENT} transparent opacity={0.65} depthWrite={false} />
        </mesh>
      )}

      <mesh ref={ripple} position={[p.x, p.y, 0.06]}>
        <ringGeometry args={[Math.max(width, depth) / 2, Math.max(width, depth) / 2 + 1.5, 64]} />
        <meshBasicMaterial color={ACCENT} transparent opacity={0} depthWrite={false} />
      </mesh>

      {selected && gizmoMode && (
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
