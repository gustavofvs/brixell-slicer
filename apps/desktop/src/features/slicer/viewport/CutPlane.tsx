import { Html, Line } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import { BufferAttribute, BufferGeometry, DoubleSide, LatheGeometry, Plane, Quaternion, Vector2, Vector3, type Group } from "three";
import { MARGIN, connectorReach, cornersOf, grooveOutline, insideOf, type ConnectorLook } from "../cut/plane";
import type { CutTool, Pin } from "../cut/useCut";
import { formatMm, formatNumber } from "@/lib/format";
import { pixelAt, SlideHandle, TurnHandle } from "./handles/Handle";
import { snap } from "./handles/math";
import type { SceneTheme } from "./sceneTheme";

const DEG = Math.PI / 180;
/** Pointer moves under this many pixels are still a click. */
const CLICK = 4;
/** The sheet goes this far past the part, in mm. */
const PAD = 6;

/** What of the part to hide: the half in front of the face while connectors go on it, or the half that gets thrown away. */
export function useSliced(tool: CutTool | null, fromAbove: boolean): Plane | null {
  const show = !tool ? null : tool.placing ? (fromAbove ? "lower" : "upper") : !tool.keep.upper ? "lower" : !tool.keep.lower ? "upper" : null;
  const at = tool?.plane.at.join();
  const turn = tool?.plane.turn.join();
  return useMemo(() => {
    if (!tool || !show) return null;
    const normal = new Vector3(0, 0, show === "upper" ? 1 : -1).applyQuaternion(new Quaternion(...tool.plane.turn));
    return new Plane().setFromNormalAndCoplanarPoint(normal, new Vector3(...tool.plane.at));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show, at, turn]);
}

/** The cut tool on the plate: the plane with its handles, or the open cut face with the connectors on it. */
export function CutPlane({ tool, scene, fromAbove, onSide }: { tool: CutTool; scene: SceneTheme; fromAbove: boolean; onSide: (above: boolean) => void }) {
  const { plane } = tool;
  const frame = useRef<Group>(null);

  // The face is looked at from the side the camera is on.
  const here = useMemo(() => new Vector3(), []);
  useFrame(({ camera }) => {
    if (!frame.current) return;
    const above = frame.current.worldToLocal(here.copy(camera.position)).z >= 0;
    if (above !== fromAbove) onSide(above);
  });

  return (
    <>
      <group ref={frame} position={plane.at} quaternion={plane.turn}>
        <Outline tool={tool} color={tool.misses || !tool.grooveOk ? scene.danger : scene.accent} />
        {tool.placing ? <Face tool={tool} scene={scene} up={fromAbove ? 1 : -1} /> : <Sheet tool={tool} scene={scene} />}
        {!tool.placing && tool.pins.map((k) => <PinMesh key={k.id} pin={k} up={tool.pinsOnUpper ? -1 : 1} color={tool.misfits.has(k.id) ? scene.danger : scene.accent} through />)}
      </group>
      {!tool.placing && <Handles tool={tool} scene={scene} />}
    </>
  );
}

/** The line the plane draws around the part. */
function Outline({ tool: { section }, color }: { tool: CutTool; color: string }) {
  const geometry = useMemo(() => {
    const flat = section.outlines.flatMap(({ lines }) => [lines]);
    const out = new Float32Array((flat.reduce((n, l) => n + l.length, 0) / 2) * 3);
    let i = 0;
    for (const lines of flat)
      for (let k = 0; k < lines.length; k += 2) {
        out[i++] = lines[k]!;
        out[i++] = lines[k + 1]!;
        i++;
      }
    return new BufferGeometry().setAttribute("position", new BufferAttribute(out, 3));
  }, [section]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <lineSegments geometry={geometry} raycast={() => null} renderOrder={4}>
      <lineBasicMaterial color={color} depthTest={false} transparent />
    </lineSegments>
  );
}

/** The see-through sheet where the knife goes: flat, or bent into the dovetail. */
function Sheet({ tool, scene }: { tool: CutTool; scene: SceneTheme }) {
  const { section: s, shape, groove, misses, grooveOk } = tool;
  const color = misses || !grooveOk ? scene.danger : scene.accent;
  const [front, back] = useMemo((): [number, number, number][][] => {
    const has = Number.isFinite(s.min[0]);
    const [x0, x1, y0, y1] = has ? [s.min[0] - PAD, s.max[0] + PAD, s.min[1] - PAD, s.max[1] + PAD] : [-20, 20, -20, 20];
    const across = (y: number): [number, number, number][] => {
      const bent = shape === "dovetail" && has ? grooveOutline(groove, s, y) : null;
      if (!bent) return [[x0, y, 0], [x1, y, 0]];
      return bent.map(([x, z], i) => [i === 0 ? Math.min(x0, x) : i === bent.length - 1 ? Math.max(x1, x) : x, y, z]);
    };
    const ends = [across(y0), across(y1)];
    return ends[0]!.length === ends[1]!.length ? ends : [[[x0, y0, 0], [x1, y0, 0]], [[x0, y1, 0], [x1, y1, 0]]];
  }, [s, shape, groove]);
  const geometry = useMemo(() => {
    const pts: number[] = [];
    for (let i = 0; i + 1 < front!.length; i++) for (const p of [front![i]!, front![i + 1]!, back![i + 1]!, front![i]!, back![i + 1]!, back![i]!]) pts.push(...p);
    return new BufferGeometry().setAttribute("position", new BufferAttribute(Float32Array.from(pts), 3));
  }, [front, back]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <>
      <mesh geometry={geometry} renderOrder={2} raycast={() => null}>
        <meshBasicMaterial color={color} transparent opacity={0.2} side={DoubleSide} depthWrite={false} />
      </mesh>
      <Line points={[...front!, ...[...back!].reverse(), front![0]!]} color={color} lineWidth={1.5} raycast={() => null} />
    </>
  );
}

function Letter({ children }: { children: string }) {
  return (
    <Html center zIndexRange={[15, 10]} style={{ pointerEvents: "none" }}>
      <span aria-hidden="true" className="glass flex size-5 items-center justify-center rounded-full text-2xs font-semibold">
        {children}
      </span>
    </Html>
  );
}

const AXES = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)] as const;

/** What the handles hold while one is dragged. */
interface Grab {
  id: string;
  at: Vector3;
  turn: Quaternion;
  /** The middle of the cut, which it turns around. */
  middle: Vector3;
  depth: number;
  length: number;
}

/** An arrow moves the plane and two rings tilt it. A dovetail can also slide and turn on its own face. */
function Handles({ tool, scene }: { tool: CutTool; scene: SceneTheme }) {
  const { plane, section: s, shape, setPlane } = tool;
  const get = useThree((g) => g.get);
  const letters = useRef<(Group | null)[]>([]);
  const [grab, setGrab] = useState<Grab | null>(null);
  const has = Number.isFinite(s.min[0]);
  const now = useMemo(() => {
    const at = new Vector3(...plane.at);
    const turn = new Quaternion(...plane.turn);
    const middle = has ? new Vector3((s.min[0] + s.max[0]) / 2, (s.min[1] + s.max[1]) / 2, 0).applyQuaternion(turn).add(at) : at;
    return { at, turn, middle, depth: -s.min[2], length: s.max[2] - s.min[2] };
  }, [plane, s, has]);
  // A ring keeps its own axis while it turns the other two.
  const turn = grab?.turn ?? now.turn;
  const axes = useMemo(() => AXES.map((a) => a.clone().applyQuaternion(turn)), [turn]);

  const handle = (id: string) => ({
    quiet: grab !== null && grab.id !== id,
    onGrab: () => setGrab({ id, ...now }),
    onDrop: (cancelled: boolean) => {
      if (cancelled && grab) setPlane({ at: grab.at.toArray(), turn: grab.turn.toArray() });
      setGrab(null);
    },
  });

  /** The corner of the sheet nearest to the eye, where the arrow is never inside the part. */
  const corner = (out: Vector3) => {
    if (!has) return out.copy(now.at);
    let best = Infinity;
    const eye = get().camera.position;
    for (const x of [s.min[0] - PAD, s.max[0] + PAD])
      for (const y of [s.min[1] - PAD, s.max[1] + PAD]) {
        const p = new Vector3(x, y, 0).applyQuaternion(now.turn).add(now.at);
        const far = p.distanceTo(eye);
        if (far < best) {
          best = far;
          out.copy(p);
        }
      }
    return out;
  };

  // Each half's letter goes on the end of the arrow that points to it.
  const spot = useMemo(() => new Vector3(), []);
  useFrame(({ camera, size }) => {
    corner(spot);
    const px = pixelAt(camera, size.height, spot);
    letters.current.forEach((g, i) => g?.position.copy(spot).addScaledVector(axes[2]!, (i === 0 ? 1 : -1) * 48 * px));
  });

  const rings = shape === "dovetail" ? [0, 1, 2] : [0, 1];
  const around = has ? Math.hypot(s.max[0] - s.min[0], s.max[1] - s.min[1]) / 2 : 20;
  return (
    <>
      <SlideHandle
        shape="both"
        color={scene.accent}
        rail
        place={(at, dir) => {
          corner(at);
          dir.copy(axes[2]!);
        }}
        onSlide={(mm) => {
          if (!grab) return "";
          const depth = Math.min(grab.length - MARGIN, Math.max(MARGIN, snap(grab.depth + mm, 0.1)));
          setPlane({ at: grab.at.clone().addScaledVector(axes[2]!, depth - grab.depth).toArray(), turn: grab.turn.toArray() });
          return formatMm(depth);
        }}
        {...handle("move")}
      />
      {shape === "dovetail" && (
        <SlideHandle
          shape="both"
          color={scene.axes[0]}
          rail
          facing={axes[2]}
          place={(at, dir) => {
            dir.copy(axes[0]!);
            const near = [s.min[1] - PAD, s.max[1] + PAD].map((y) => new Vector3(0, has ? y : 0, 0).applyQuaternion(now.turn).add(now.at));
            const eye = get().camera.position;
            at.copy(near[0]!.distanceTo(eye) < near[1]!.distanceTo(eye) ? near[0]! : near[1]!);
          }}
          onSlide={(mm) => {
            if (!grab) return "";
            const by = snap(mm, 0.1);
            setPlane({ at: grab.at.clone().addScaledVector(axes[0]!, by).toArray(), turn: grab.turn.toArray() });
            return `${by > 0 ? "+" : ""}${formatMm(by)}`;
          }}
          {...handle("slide")}
        />
      )}
      {rings.map((i) => (
        <TurnHandle
          key={i}
          color={scene.axes[i]!}
          axis={axes[i]!}
          place={(middle, px) => {
            middle.copy(grab?.middle ?? now.middle);
            const { width, height } = get().size;
            // The one around the plane's own Z goes outside the arrows.
            return Math.min(Math.max(around + 14 * px, 64 * px), Math.min(width, height) * 0.33 * px) + (i === 2 ? 30 * px : 0);
          }}
          onTurn={(angle, fine) => {
            const degrees = snap(angle / DEG, fine ? 1 : 5);
            if (grab) {
              const by = new Quaternion().setFromAxisAngle(axes[i]!, degrees * DEG);
              const at = grab.at.clone().sub(grab.middle).applyQuaternion(by).add(grab.middle);
              setPlane({ at: at.toArray(), turn: by.multiply(grab.turn).toArray() });
            }
            return { angle: degrees * DEG, text: `${formatNumber(degrees)}°` };
          }}
          {...handle(`turn${i}`)}
        />
      ))}
      {(["upper", "lower"] as const).map((half, i) => (
        <group
          key={half}
          ref={(g) => {
            letters.current[i] = g;
          }}
        >
          {tool.keep[half] && <Letter>{i === 0 ? "A" : "B"}</Letter>}
        </group>
      ))}
    </>
  );
}

/** The profile of a connector above the face, as (radius, height). */
function profileOf(k: ConnectorLook): Vector2[] {
  const r = k.size / 2;
  const d = k.depth;
  if (k.kind === "snap") {
    const out = r * (1 + k.bulge);
    return [new Vector2(r, 0), new Vector2(r, d * 0.5), new Vector2(out, d * 0.72), new Vector2(r * Math.min(1 - k.bulge, 0.92), d), new Vector2(0, d)];
  }
  return [new Vector2(r, 0), new Vector2(k.tapered ? r * 0.7 : r, d), new Vector2(0, d)];
}

function PinMesh({ pin, up, color, through = false, ...on }: { pin: Pin; up: 1 | -1; color: string; through?: boolean } & Partial<Record<"onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel", (e: ThreeEvent<PointerEvent>) => void>>) {
  const { kind, shape, tapered, size, depth, bulge } = pin;
  const geometry = useMemo(
    () => {
      const look = { kind, shape, tapered, size, depth, bulge } as ConnectorLook;
      const g = new LatheGeometry(profileOf(look), cornersOf(look));
      // A lathe stands on Y with its first corner on Z; the slicer's stand on Z with it on X.
      return g.rotateX(Math.PI / 2).rotateZ(Math.PI / 2);
    },
    [kind, shape, tapered, size, depth, bulge],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh position={[pin.x, pin.y, 0]} rotation={[0, 0, pin.angle * DEG]} scale={[1, 1, up]} geometry={geometry} renderOrder={through ? 3 : 1} {...(through ? { raycast: () => null } : on)}>
      <meshStandardMaterial color={color} flatShading side={DoubleSide} roughness={0.55} transparent={through} opacity={through ? 0.55 : 1} depthTest={!through} />
    </mesh>
  );
}

/** The open cut face: a click puts a connector there, a drag moves one, a right click takes it away. */
function Face({ tool, scene, up }: { tool: CutTool; scene: SceneTheme; up: 1 | -1 }) {
  const getThree = useThree((s) => s.get);
  const down = useRef<{ x: number; y: number; button: number } | null>(null);
  const drag = useRef<{ from: [number, number]; pins: Pin[]; moved: boolean } | null>(null);
  const [hover, setHover] = useState<[number, number] | null>(null);
  const plane = useMemo(
    () => new Plane().setFromNormalAndCoplanarPoint(new Vector3(0, 0, 1).applyQuaternion(new Quaternion(...tool.plane.turn)), new Vector3(...tool.plane.at)),
    [tool.plane],
  );
  const back = useMemo(() => new Quaternion(...tool.plane.turn).invert(), [tool.plane]);
  const onFace = (e: ThreeEvent<PointerEvent>): [number, number] | null => {
    const p = e.ray.intersectPlane(plane, new Vector3());
    if (!p) return null;
    p.sub(new Vector3(...tool.plane.at)).applyQuaternion(back);
    return [p.x, p.y];
  };
  const setOrbit = (enabled: boolean) => {
    const controls = getThree().controls as { enabled: boolean } | null;
    if (controls) controls.enabled = enabled;
  };
  // Leaving the face in the middle of a drag must give the camera back.
  useEffect(
    () => () => {
      const controls = getThree().controls as { enabled: boolean } | null;
      if (controls) controls.enabled = true;
    },
    [getThree],
  );
  const press = (e: ThreeEvent<PointerEvent>) => {
    down.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY, button: e.nativeEvent.button };
  };
  const clicked = (e: ThreeEvent<PointerEvent>) => {
    const d = down.current;
    down.current = null;
    return d !== null && d.button === e.nativeEvent.button && Math.hypot(e.nativeEvent.clientX - d.x, e.nativeEvent.clientY - d.y) < CLICK;
  };
  const release = (e: ThreeEvent<PointerEvent>) => {
    drag.current = null;
    (e.target as Element).releasePointerCapture?.(e.pointerId);
    setOrbit(true);
  };
  const reach = connectorReach(tool.look);

  return (
    <>
      <mesh
        onPointerDown={(e) => {
          e.stopPropagation();
          press(e);
        }}
        onPointerMove={(e) => {
          const at = onFace(e);
          setHover(at && e.nativeEvent.buttons === 0 && insideOf(tool.section, ...at) ? at : null);
        }}
        onPointerOut={() => setHover(null)}
        onPointerUp={(e) => {
          e.stopPropagation();
          if (!clicked(e) || e.nativeEvent.button !== 0) return;
          const at = onFace(e);
          // Beside the part, or with some picked, a click only lets go of them.
          if (tool.picked.length > 0) tool.pick([]);
          else if (at && !e.shiftKey && insideOf(tool.section, ...at)) tool.addPin(...at);
        }}
      >
        <planeGeometry args={[4000, 4000]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} side={DoubleSide} />
      </mesh>
      {hover && tool.picked.length === 0 && (
        <mesh position={[hover[0], hover[1], 0.05 * up]} raycast={() => null} renderOrder={3}>
          <ringGeometry args={[Math.max(0.1, reach - 0.4), reach, 40]} />
          <meshBasicMaterial color={scene.accent} side={DoubleSide} depthTest={false} transparent opacity={0.9} />
        </mesh>
      )}
      {tool.pins.map((k) => (
        <PinMesh
          key={k.id}
          pin={k}
          up={up}
          color={tool.misfits.has(k.id) ? scene.danger : tool.picked.includes(k.id) ? scene.foreground : scene.accent}
          onPointerDown={(e) => {
            e.stopPropagation();
            press(e);
            setHover(null);
            if (e.nativeEvent.button !== 0) return;
            const many = e.shiftKey || e.metaKey || e.ctrlKey;
            const on = tool.picked.includes(k.id);
            const ids = many ? (on ? tool.picked.filter((id) => id !== k.id) : [...tool.picked, k.id]) : on ? tool.picked : [k.id];
            tool.pick(ids);
            const from = onFace(e);
            if (many || !from) return;
            drag.current = { from, pins: tool.pins.filter((p) => ids.includes(p.id)), moved: false };
            (e.target as Element).setPointerCapture?.(e.pointerId);
            setOrbit(false);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            e.stopPropagation();
            const start = down.current;
            if (!d.moved && start && Math.hypot(e.nativeEvent.clientX - start.x, e.nativeEvent.clientY - start.y) < CLICK) return;
            const to = onFace(e);
            if (!to) return;
            d.moved = true;
            tool.movePins(d.pins.map((p) => ({ id: p.id, x: p.x + to[0] - d.from[0], y: p.y + to[1] - d.from[1] })));
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            if (clicked(e) && e.nativeEvent.button === 2) tool.removePins([k.id]);
            release(e);
          }}
          onPointerCancel={release}
        />
      ))}
    </>
  );
}
