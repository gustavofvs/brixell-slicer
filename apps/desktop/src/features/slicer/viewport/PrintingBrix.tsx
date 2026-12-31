import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Color, Group, Mesh, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import brixModel from "@/assets/brand/brix.glb?url";
import { BrixMotion } from "../brixMotion";
import { BrixRig } from "../brixRig";
import { BrixStrand } from "../brixStrand";
import { thread } from "./toolpath";

interface Props {
  /** Where the filament lands, in plate mm; null while there is nothing to print. */
  target: RefObject<Vector3 | null>;
  /** Centre and radius of what is being printed. */
  center: [number, number];
  radius: number;
  /** Colour of the filament. */
  color: string;
  /** Seconds since the animation started; a slow frame does not skip any. */
  clock: RefObject<number>;
  still: boolean;
}

/** Model units to mm for each mm to the camera: he looks the same size at any zoom, within reason. */
const SIZE = 0.034;
const SIZES: [number, number] = [8, 28];
/** Seconds to fly in from the corner, and when the strand starts to come out. */
const FLIGHT = 0.6;
const STRAND_FROM = 0.4;
const STRAND_SECONDS = 0.3;
/** Seconds between two looks up from the work. */
const SMILE_EVERY = 4.6;

/** Scratch vectors: there is a single 3D view, so one set is enough. */
const middle = new Vector3();
const home = new Vector3();
const corner = new Vector3();
const tip = new Vector3();
const up = new Vector3();
const right = new Vector3();

/** Where the Brix of the assistant stands, in the view's -1..1 coordinates; the lower left without one. */
function perch(canvas: HTMLElement): { x: number; y: number } {
  const spot = document.querySelector("[data-brix-home]")?.getBoundingClientRect();
  const view = canvas.getBoundingClientRect();
  if (!spot || view.width === 0 || view.height === 0) return { x: -0.92, y: -0.8 };
  const x = ((spot.left + spot.width / 2 - view.left) / view.width) * 2 - 1;
  const y = 1 - ((spot.top + spot.height / 2 - view.top) / view.height) * 2;
  return { x: Math.max(-1.1, Math.min(1.1, x)), y: Math.max(-1.1, Math.min(1.1, y)) };
}

/** One copy of the mascot for the plate, kept between slices. */
let rig: Promise<BrixRig> | null = null;
export function loadRig(): Promise<BrixRig> {
  rig ??= new GLTFLoader().loadAsync(brixModel).then(({ scene }) => new BrixRig(scene));
  return rig;
}

/**
 * Brix leaves his place by the assistant, flies in beside the print and lays it down with a soft
 * strand from the nozzle on his head. The spool on his back feeds it, and now
 * and then he looks up and smiles.
 */
export function PrintingBrix({ target, center, radius, color, clock, still }: Props) {
  const [brix, setBrix] = useState<BrixRig | null>(null);
  const [motion] = useState(() => new BrixMotion());
  const place = useRef<Group>(null);
  const facing = useRef<Group>(null);
  const strandMesh = useRef<Mesh>(null);
  const strand = useMemo(() => new BrixStrand(), []);
  const tone = useMemo(() => new Color(color), [color]);
  /** Where he is, without the flight in; null before the first frame. */
  const at = useRef<{ position: Vector3; lean: number; smiles: number } | null>(null);
  const from = useRef({ x: -0.92, y: -0.8 });
  const invalidate = useThree((s) => s.invalidate);
  const canvas = useThree((s) => s.gl.domElement);
  useEffect(() => {
    from.current = perch(canvas);
  }, [canvas]);

  useEffect(() => () => strand.dispose(), [strand]);
  useEffect(() => {
    let alive = true;
    loadRig().then(
      (loaded) => {
        if (!alive) return;
        setBrix(loaded);
        invalidate();
      },
      // Without the mascot the print still shows.
      (error) => {
        rig = null;
        console.warn("Brix 3D unavailable", error);
      },
    );
    return () => {
      alive = false;
    };
  }, [invalidate]);
  useEffect(() => brix?.setFilament(tone), [brix, tone]);
  useEffect(() => motion.setMood("print"), [motion]);

  useFrame(({ camera }, delta) => {
    const g = place.current;
    const lands = target.current;
    const mesh = strandMesh.current;
    if (!g || !mesh || !facing.current) return;
    g.visible = mesh.visible = lands !== null && brix !== null;
    if (!lands || !brix) return;
    const t = still ? FLIGHT * 10 : clock.current;
    const dt = Math.min(delta, 0.1);

    middle.set(center[0], center[1], lands.z);
    const size = Math.max(SIZES[0], Math.min(SIZES[1], camera.position.distanceTo(middle) * SIZE));

    // Beside the print as the camera sees it, so he never hides it; he drifts after the nozzle.
    right.setFromMatrixColumn(camera.matrixWorld, 0).setZ(0).normalize();
    const away = radius + size * 2.1 + (still ? 0 : Math.sin(t * 0.8) * size * 0.25);
    home.set(center[0], center[1], lands.z + size * 1.5 + (still ? 0 : Math.sin(t * 2.1) * 1.8)).addScaledVector(right, -away);
    home.x += (lands.x - center[0]) * 0.3;
    home.y += (lands.y - center[1]) * 0.3;
    at.current ??= { position: home.clone(), lean: 0, smiles: 0 };
    const me = at.current;
    const before = me.position.dot(right);
    me.position.lerp(home, still ? 1 : 1 - Math.exp(-dt * 6));
    // Leans into the way he goes.
    const speed = dt > 0 ? (me.position.dot(right) - before) / dt : 0;
    me.lean += (Math.max(-0.22, Math.min(0.22, speed * 0.01)) - me.lean) * (1 - Math.exp(-dt * 7));

    // From where he lives on the screen, over an arc, turning once.
    const p = Math.min(1, t / FLIGHT);
    const rest = (1 - p) ** 3;
    corner.set(from.current.x, from.current.y, 0.5).unproject(camera).sub(camera.position).setLength(camera.position.distanceTo(me.position) * 0.6).add(camera.position);
    g.position.lerpVectors(me.position, corner, rest);
    g.position.z += Math.sin(p * Math.PI) * size * 0.9;
    // Lands with a small overshoot in size.
    g.scale.setScalar(size * (1 - 0.62 * rest + 0.09 * Math.sin(Math.max(0, p * 2 - 1) * Math.PI)));
    facing.current.rotation.set(0, me.lean, Math.atan2(camera.position.x - g.position.x, g.position.y - camera.position.y) - rest * Math.PI * 2);

    if (!still) {
      const smiles = Math.floor((t - 1.4) / SMILE_EVERY);
      if (smiles > me.smiles) {
        me.smiles = smiles;
        motion.play("smile");
      } else if (Math.random() < dt / 3.5) motion.blink();
      motion.step(dt);
    }
    brix.apply(motion.pose, motion.eyes, motion.reel);
    g.updateWorldMatrix(true, true);

    brix.tip.getWorldPosition(tip);
    up.set(0, 1, 0).transformDirection(brix.tip.matrixWorld);
    const reach = tip.distanceTo(lands);
    // The strand draws itself out as he arrives.
    const out = Math.min(1, Math.max(0, (t - STRAND_FROM) / STRAND_SECONDS));
    mesh.visible = out > 0;
    if (out > 0)
      strand.update(
        (point, s) => thread(point, tip, up, lands, reach, s, still ? 0 : t),
        0,
        out,
        // A touch thicker where it leaves the nozzle, with the plastic pulsing along.
        (s) => (size / 17) * (0.8 + 0.5 * Math.max(0, 1 - s * 8) + (still ? 0 : 0.12 * Math.sin(s * 24 - t * 10))),
      );
  });

  return (
    <>
      <mesh ref={strandMesh} geometry={strand.geometry} frustumCulled={false} visible={false}>
        <meshStandardMaterial color={tone} emissive={tone} emissiveIntensity={0.4} roughness={0.25} metalness={0.05} />
      </mesh>
      <group ref={place} visible={false}>
        <group ref={facing}>
          {/* Face up to the camera and head tipped toward the print, so the nozzle points at it. */}
          <group rotation={[-0.28, 0.5, 0]}>
            <group rotation-x={Math.PI / 2}>{brix && <primitive object={brix.body} />}</group>
          </group>
        </group>
      </group>
    </>
  );
}
