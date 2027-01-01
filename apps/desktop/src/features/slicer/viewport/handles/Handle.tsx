import { Html, Line } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  Group,
  Matrix4,
  PlaneGeometry,
  Plane,
  Raycaster,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Camera,
  type Intersection,
  type PerspectiveCamera,
  type Ray,
  type ShaderMaterial,
} from "three";
import { alongLine, angleOn, rayToSegment, ringPlane, turnBetween } from "./math";
import { handleMaterial, sweepMaterial } from "./material";
import { LENGTH, ring, shape, type HandleShape } from "./shapes";

/** How near the pointer has to be to take a handle, in pixels. */
const REACH = 15;
const RING_REACH = 9;
/** How much a handle grows under the pointer. */
const GROW = 0.14;

/** Millimetres one screen pixel covers at that point: what keeps the handles the same size from near and far. */
export function pixelAt(camera: Camera, height: number, at: Vector3): number {
  const cam = camera as PerspectiveCamera;
  const depth = -at.clone().applyMatrix4(cam.matrixWorldInverse).z;
  return (2 * Math.tan((cam.fov * Math.PI) / 360) * Math.max(depth, cam.near)) / height;
}

export interface GrabEvents {
  /** Another handle is in use: this one steps out of the way. */
  quiet?: boolean;
  onGrab: () => void;
  /** The handle was let go. `cancelled`: with Escape, so what it did has to be undone. */
  onDrop: (cancelled: boolean) => void;
}

/** Holds the pointer from the press to the release: the camera stays still and Escape gives up. */
function useGrab(events: GrabEvents, onMove: (ray: Ray, pointer: Vector2, fine: boolean) => void) {
  const get = useThree((s) => s.get);
  const [held, setHeld] = useState(false);
  const [hover, setHover] = useState(false);
  const latest = useRef({ events, onMove });
  useEffect(() => {
    latest.current = { events, onMove };
  });
  const release = useRef<((cancelled: boolean) => void) | null>(null);
  // Taken away in the middle of a drag, such as by another tool: nothing was decided.
  useEffect(() => () => release.current?.(true), []);

  const showing = held ? "grabbing" : hover ? "grab" : "";
  useEffect(() => {
    if (!showing) return;
    const { style } = get().gl.domElement;
    style.cursor = showing;
    return () => {
      style.cursor = "";
    };
  }, [showing, get]);

  const grab = (e: ThreeEvent<PointerEvent>) => {
    if (e.nativeEvent.button !== 0 || release.current) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const { gl, camera, controls, invalidate } = get();
    const orbit = controls as { enabled: boolean } | null;
    if (orbit) orbit.enabled = false;
    const caster = new Raycaster();
    const at = new Vector2();
    const id = e.pointerId;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      const box = gl.domElement.getBoundingClientRect();
      at.set(((ev.clientX - box.left) / box.width) * 2 - 1, 1 - ((ev.clientY - box.top) / box.height) * 2);
      caster.setFromCamera(at, camera);
      latest.current.onMove(caster.ray, at, ev.shiftKey);
      invalidate();
    };
    const up = (ev: PointerEvent) => ev.pointerId === id && end(ev.type === "pointercancel");
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      // Only the drag ends, not the tool.
      ev.stopImmediatePropagation();
      end(true);
    };
    const end = (cancelled: boolean) => {
      release.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("keydown", key, true);
      if (orbit) orbit.enabled = true;
      setHeld(false);
      latest.current.events.onDrop(cancelled);
      invalidate();
    };
    release.current = end;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("keydown", key, true);
    setHeld(true);
    events.onGrab();
  };

  return {
    held,
    hover,
    on: {
      onPointerDown: grab,
      onPointerOver: (e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        setHover(true);
      },
      onPointerOut: () => setHover(false),
    },
  };
}

/** The solid paint and the faint one for what is behind something; gone with the handle. */
function useMaterials(color: string, tube = false): ShaderMaterial[] {
  const made = useMemo(() => [handleMaterial(color, { tube }), handleMaterial(color, { tube, behind: true })], [color, tube]);
  useEffect(() => () => made.forEach((m) => m.dispose()), [made]);
  return made;
}

/** Slides between shown, hovered and out of the way. Returns how far along each one is. */
function useLook(held: boolean, hover: boolean, quiet: boolean) {
  const look = useRef({ shown: 0, lit: 0 });
  useFrame(({ invalidate }, delta) => {
    const now = look.current;
    const shown = quiet ? 0 : 1;
    const lit = held || (hover && !quiet) ? 1 : 0;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const k = still ? 1 : 1 - Math.exp(-Math.min(delta, 0.05) * 22);
    now.shown += (shown - now.shown) * k;
    now.lit += (lit - now.lit) * k;
    if (Math.abs(shown - now.shown) + Math.abs(lit - now.lit) > 0.005) invalidate();
    else Object.assign(now, { shown, lit });
  });
  return look;
}

const paint = ([front, behind]: ShaderMaterial[], { shown, lit }: { shown: number; lit: number }) => {
  front!.uniforms.uOpacity!.value = shown;
  behind!.uniforms.uOpacity!.value = shown * 0.38;
  for (const m of [front!, behind!]) m.uniforms.uHover!.value = lit;
};

/** The handle and its faint copy. They are found by the group's own test, not triangle by triangle. */
function Solid({ geometry, materials }: { geometry: BufferGeometry; materials: ShaderMaterial[] }) {
  const [front, behind] = materials;
  return (
    <>
      <mesh geometry={geometry} material={behind} renderOrder={10} raycast={() => null} frustumCulled={false} />
      <mesh geometry={geometry} material={front} renderOrder={11} raycast={() => null} frustumCulled={false} />
    </>
  );
}

/** The number that goes with the drag. */
function Reading({ text }: { text: RefObject<HTMLSpanElement | null> }) {
  return (
    <Html center zIndexRange={[15, 10]} style={{ pointerEvents: "none" }}>
      <span ref={text} className="glass block rounded-lg px-2 py-1 text-xs font-semibold whitespace-nowrap text-foreground tabular-nums select-none empty:hidden" />
    </Html>
  );
}

interface SlideProps extends GrabEvents {
  shape: HandleShape;
  color: string;
  /** Where it is now and which way it points (unit), in plate millimetres. Asked before every drawing. */
  place: (at: Vector3, dir: Vector3) => void;
  /** Direction its flat side prefers to face; it still leans towards the eye. */
  facing?: Vector3;
  /** Draws the line it runs on while it is held. */
  rail?: boolean;
  /** Dragged this far (mm) from where it was taken; the answer is shown beside it. `fine`: Shift is held. */
  onSlide: (mm: number, fine: boolean) => string;
}

/** An arrow (or a block, or a double arrow) that is pulled along its own direction. */
export function SlideHandle({ shape: name, color, place, facing, rail = false, onSlide, ...events }: SlideProps) {
  const group = useRef<Group>(null);
  const tip = useRef<Group>(null);
  const line = useRef<Group>(null);
  const text = useRef<HTMLSpanElement>(null);
  const from = useRef<{ at: Vector3; dir: Vector3; start: number } | null>(null);
  const now = useRef({ at: new Vector3(), dir: new Vector3(1, 0, 0), px: 1 });
  const materials = useMaterials(color);

  const { held, hover, on } = useGrab(events, (ray, _, fine) => {
    const f = from.current;
    const t = f && alongLine(ray, f.at, f.dir);
    if (!f || t === null) return;
    const said = onSlide(t - f.start, fine);
    if (text.current) text.current.textContent = said;
  });
  const look = useLook(held, hover, events.quiet ?? false);
  // The double arrow is held by its middle, the others by their tail.
  const back = name === "both" ? LENGTH.both / 2 : 0;

  useFrame(({ camera, size }) => {
    const g = group.current;
    if (!g) return;
    const n = now.current;
    place(n.at, n.dir);
    n.px = pixelAt(camera, size.height, n.at);
    const face = camera.position.clone().sub(n.at).normalize();
    if (facing) face.addScaledVector(facing, 1.3);
    face.addScaledVector(n.dir, -face.dot(n.dir));
    if (face.lengthSq() < 1e-6) face.set(0, 0, 1).addScaledVector(n.dir, -n.dir.z);
    face.normalize();
    g.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(n.dir, face.clone().cross(n.dir), face));
    g.position.copy(n.at);
    g.scale.setScalar(n.px * (1 + GROW * look.current.lit) * (0.7 + 0.3 * look.current.shown));
    g.visible = look.current.shown > 0.01;
    tip.current?.position.copy(n.at).addScaledVector(n.dir, n.px * (LENGTH[name] - back + 30));
    if (line.current) {
      line.current.position.copy(n.at);
      line.current.quaternion.copy(g.quaternion);
    }
    paint(materials, look.current);
  });

  const raycast = function (this: Group, caster: Raycaster, hits: Intersection[]) {
    if (events.quiet) return;
    const { at, dir, px } = now.current;
    const miss = rayToSegment(caster.ray, at.clone().addScaledVector(dir, -back * px), dir, LENGTH[name] * px) / px;
    // Nearer than any part, so the handle in front of one is what gets taken.
    if (miss < REACH) hits.push({ distance: miss * 1e-4, point: at.clone(), object: this });
  };

  return (
    <>
      <group
        ref={group}
        raycast={raycast}
        {...on}
        onPointerDown={(e) => {
          if (e.nativeEvent.button !== 0) return;
          const { at, dir } = now.current;
          const start = alongLine(e.ray, at, dir);
          if (start === null) return;
          from.current = { at: at.clone(), dir: dir.clone(), start };
          on.onPointerDown(e);
        }}
      >
        <Solid geometry={shape(name)} materials={materials} />
      </group>
      {held && (
        <>
          {rail && (
            <group ref={line}>
              <Line points={RAIL} color={color} lineWidth={2} transparent opacity={0.6} depthTest={false} renderOrder={9} raycast={() => null} />
            </group>
          )}
          <group ref={tip}>
            <Reading text={text} />
          </group>
        </>
      )}
    </>
  );
}

interface TurnProps extends GrabEvents {
  color: string;
  /** What it turns around (unit). */
  axis: Vector3;
  /** Writes the middle and returns the radius, in millimetres. `px`: how many one screen pixel covers. */
  place: (middle: Vector3, px: number) => number;
  /** Turned this far (radians, right hand around the axis). Answers how far it really went and what to show. */
  onTurn: (angle: number, fine: boolean) => { angle: number; text: string };
}

/** Longer than any plate (mm), along the handle. */
const RAIL: [number, number, number][] = [
  [-700, 0, 0],
  [700, 0, 0],
];

/** Marks every 15°, longer every 45°, just outside the ring. */
const TICKS = (() => {
  const at: [number, number, number][] = [];
  for (let i = 0; i < 24; i++) {
    const a = (i * Math.PI) / 12;
    const out = i % 3 === 0 ? 1.13 : 1.08;
    at.push([Math.cos(a) * 1.04, Math.sin(a) * 1.04, 0], [Math.cos(a) * out, Math.sin(a) * out, 0]);
  }
  return at;
})();

/** A ring with a curved double arrow on the side that faces the eye. */
export function TurnHandle({ color, axis, place, onTurn, ...events }: TurnProps) {
  const group = useRef<Group>(null);
  const arrow = useRef<Group>(null);
  const tip = useRef<Group>(null);
  const marks = useRef<Group>(null);
  const text = useRef<HTMLSpanElement>(null);
  const get = useThree((s) => s.get);
  const plane = useMemo(() => ringPlane(axis), [axis]);
  const now = useRef({ middle: new Vector3(), radius: 1, px: 1, arrow: 0 });
  const from = useRef<{ middle: Vector3; arrow: number; last: number; turned: number; shown: number; edge: Vector2 | null } | null>(null);
  const tube = useMaterials(color, true);
  const curved = useMaterials(color);
  const pie = useMemo(() => {
    const geometry = new PlaneGeometry(1, 1, 72, 1).translate(0.5, 0.5, 0);
    return { geometry, material: sweepMaterial(color) };
  }, [color]);
  useEffect(() => () => Object.values(pie).forEach((x) => x.dispose()), [pie]);

  /** Around the ring's middle, where the ray crosses its plane. */
  const angleAt = (ray: Ray, middle: Vector3) => {
    const hit = ray.intersectPlane(new Plane().setFromNormalAndCoplanarPoint(axis, middle), new Vector3());
    return hit && angleOn(plane, hit.sub(middle));
  };
  const point = (angle: number, { middle, radius } = now.current) =>
    plane[0].clone().multiplyScalar(Math.cos(angle) * radius).addScaledVector(plane[1], Math.sin(angle) * radius).add(middle);

  const dropped = (cancelled: boolean) => {
    from.current = null;
    events.onDrop(cancelled);
  };
  const { held, hover, on } = useGrab({ ...events, onDrop: dropped }, (ray, pointer, fine) => {
    const f = from.current;
    if (!f) return;
    // Seen from the side a ring is only a line: the way along it counts instead of the angle.
    const at = f.edge ? pointer.dot(f.edge) : angleAt(ray, f.middle);
    if (at === null) return;
    f.turned += f.edge ? at - f.last : turnBetween(f.last, at);
    f.last = at;
    const said = onTurn(f.turned, fine);
    f.shown = said.angle;
    if (text.current) text.current.textContent = said.text;
  });
  const look = useLook(held, hover, events.quiet ?? false);

  useFrame(({ camera, size }) => {
    const g = group.current;
    const n = now.current;
    if (!g) return;
    // The middle is only known after the first call, and hardly moves the size of a pixel.
    n.px = pixelAt(camera, size.height, n.middle);
    n.radius = place(n.middle, n.px);
    n.px = pixelAt(camera, size.height, n.middle);
    const eye = camera.position.clone().sub(n.middle).normalize();
    const [u, v] = [eye.dot(plane[0]), eye.dot(plane[1])];
    const flat = Math.hypot(u, v);
    if (from.current) n.arrow = from.current.arrow + from.current.shown;
    else if (flat > 0.12) n.arrow = Math.atan2(v, u);
    g.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(plane[0], plane[1], axis));
    g.position.copy(n.middle);
    g.scale.setScalar(n.px);
    g.visible = look.current.shown > 0.01;
    const radius = n.radius / n.px;
    const turned = plane[0].clone().multiplyScalar(Math.cos(n.arrow)).addScaledVector(plane[1], Math.sin(n.arrow));
    const tilt = Math.atan2(eye.dot(axis), eye.dot(turned));
    for (const m of [...tube, ...curved]) m.uniforms.uRadius!.value = radius;
    for (const m of curved) m.uniforms.uTilt!.value = tilt;
    if (arrow.current) {
      arrow.current.rotation.z = n.arrow;
      // Grows around its own middle, which sits on the ring.
      const grow = 1 + GROW * look.current.lit;
      for (const m of curved) m.uniforms.uRadius!.value = radius / grow;
      arrow.current.scale.setScalar(grow);
    }
    tip.current?.position.copy(point(n.arrow, { ...n, radius: n.radius + n.px * 34 }));
    if (marks.current) marks.current.scale.setScalar(radius);
    const f = from.current;
    if (f) {
      pie.material.uniforms.uRadius!.value = radius;
      pie.material.uniforms.uFrom!.value = f.arrow;
      pie.material.uniforms.uTurn!.value = f.shown;
    }
    paint(tube, look.current);
    paint(curved, look.current);
  });

  const raycast = function (this: Group, caster: Raycaster, hits: Intersection[]) {
    if (events.quiet) return;
    const n = now.current;
    const eye = get().camera.position.clone().sub(n.middle).normalize();
    const half = ((LENGTH.turn / 2) * n.px) / n.radius;
    let best = Infinity;
    const STEPS = 90;
    for (let i = 0; i < STEPS; i++) {
      const a = (i / STEPS) * Math.PI * 2;
      const at = point(a);
      const out = at.clone().sub(n.middle);
      // The far side is behind the part: it is there to be seen, not taken.
      if (out.dot(eye) < -0.15 * n.radius) continue;
      const next = point(a + (Math.PI * 2) / STEPS).sub(at);
      const length = next.length();
      const miss = rayToSegment(caster.ray, at, next.divideScalar(length), length) / n.px;
      const onArrow = Math.abs(turnBetween(a, n.arrow)) < half;
      if (miss < (onArrow ? REACH : RING_REACH)) best = Math.min(best, onArrow ? miss * 0.4 : miss);
    }
    if (best < Infinity) hits.push({ distance: best * 1e-4, point: n.middle.clone(), object: this });
  };

  return (
    <>
      <group
        ref={group}
        raycast={raycast}
        {...on}
        onPointerDown={(e) => {
          if (e.nativeEvent.button !== 0) return;
          const n = now.current;
          const camera = get().camera;
          const middle = n.middle.clone();
          const seen = Math.abs(camera.position.clone().sub(middle).normalize().dot(axis));
          let edge: Vector2 | null = null;
          if (seen < 0.25) {
            const a = point(n.arrow).project(camera);
            const b = point(n.arrow + 0.01).project(camera);
            const way = new Vector2(b.x - a.x, b.y - a.y);
            // Scaled so that following the arrow on the screen turns it just as far.
            edge = way.divideScalar(Math.max(way.lengthSq(), 1e-12) / 0.01);
          }
          const last = edge ? e.pointer.dot(edge) : angleAt(e.ray, middle);
          if (last === null) return;
          from.current = { middle, arrow: n.arrow, last, turned: 0, shown: 0, edge };
          on.onPointerDown(e);
        }}
      >
        <Solid geometry={ring()} materials={tube} />
        <group ref={arrow}>
          <Solid geometry={shape("turn")} materials={curved} />
        </group>
        {held && (
          <>
            <mesh geometry={pie.geometry} material={pie.material} renderOrder={8} raycast={() => null} frustumCulled={false} />
            <group ref={marks}>
              <Line points={TICKS} segments color={color} lineWidth={2} transparent depthTest={false} renderOrder={9} raycast={() => null} />
            </group>
          </>
        )}
      </group>
      {held && (
        <group ref={tip}>
          <Reading text={text} />
        </group>
      )}
    </>
  );
}
