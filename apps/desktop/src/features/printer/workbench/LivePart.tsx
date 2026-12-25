import { OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { NeutralToneMapping, Vector3 } from "three";
import type { PreviewPaths } from "@/features/slicer/types";
import { Toolpaths } from "@/features/slicer/viewport/Toolpaths";
import { useEffects } from "@/lib/effects";

const NO_HIDDEN: ReadonlySet<string> = new Set();

interface LivePartProps {
  paths: PreviewPaths;
  /** Highest layer already printed, from 0. */
  upTo: number;
  /** Colors of the filaments of the file, by its tool number. */
  slotColors: string[];
  nozzleColor: string;
}

/** Box of the print: the packed coordinates run from `origin` over the whole 16-bit range. */
function bounds(paths: PreviewPaths) {
  const [ox, oy, oz] = paths.origin;
  const [sx, sy] = paths.step;
  const top = paths.layers[paths.layers.length - 1]?.z ?? oz + 10;
  const min = new Vector3(ox, oy, 0);
  const max = new Vector3(ox + sx * 65535, oy + sy * 65535, Math.max(top, 1));
  return { center: min.clone().add(max).multiplyScalar(0.5), size: Math.max(max.x - min.x, max.y - min.y, max.z) };
}

/** The camera comes around the part once when it appears, then waits for the person. */
function Intro({ center, distance, swing }: { center: Vector3; distance: number; swing: boolean }) {
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  const started = useRef<number | null>(null);
  const done = useRef(!swing);
  const place = (turn: number) => {
    const angle = -Math.PI * 0.62 + turn;
    camera.position.set(center.x + Math.cos(angle) * distance, center.y + Math.sin(angle) * distance, center.z + distance * 0.62);
    camera.lookAt(center);
  };
  useEffect(() => {
    place(0);
    invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [center, distance]);
  useFrame((state) => {
    if (done.current) return;
    started.current ??= state.clock.elapsedTime;
    const t = Math.min(1, (state.clock.elapsedTime - started.current) / 1.8);
    const eased = 1 - Math.pow(1 - t, 3);
    place((1 - eased) * -0.9);
    if (t >= 1) done.current = true;
    else invalidate();
  });
  return null;
}

/**
 * The part on the printer, drawn from the very lines of its G-code like the slicer's
 * preview, up to the layer the printer is on. It only redraws when a layer is added or
 * the person turns it, so it costs nothing while the print just runs.
 */
export default function LivePart({ paths, upTo, slotColors, nozzleColor }: LivePartProps) {
  const { level } = useEffects();
  const dark = typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  const { center, size } = useMemo(() => bounds(paths), [paths]);
  const distance = size * 2.1 + 20;
  const target = useMemo(() => center.clone().setZ(center.z * 0.8), [center]);

  return (
    <Canvas
      frameloop="demand"
      dpr={[1, 1.5]}
      gl={{ alpha: true, antialias: true }}
      camera={{ up: [0, 0, 1], fov: 30, near: 0.5, far: 5000 }}
      onCreated={({ gl }) => {
        gl.toneMapping = NeutralToneMapping;
      }}
    >
      <hemisphereLight args={["#ffffff", "#3a3a40", 1]} />
      <directionalLight position={[center.x + size, center.y - size, size * 3]} intensity={1.8} />
      <directionalLight position={[center.x - size, center.y + size * 1.5, size]} intensity={0.5} />
      {/* The plate under the part */}
      <mesh rotation-x={Math.PI / 2} position={[center.x, center.y, -0.6]}>
        <cylinderGeometry args={[size * 0.62, size * 0.62, 1.2, 64]} />
        <meshStandardMaterial color={dark ? "#2c2c30" : "#d4d4d8"} roughness={0.85} />
      </mesh>
      <Toolpaths paths={paths} upTo={upTo} moves={null} colorBy="filament" hidden={NO_HIDDEN} slotColors={slotColors} nozzleColor={nozzleColor} />
      <Intro center={target} distance={distance} swing={level === "full"} />
      <OrbitControls makeDefault target={target} enablePan={false} minDistance={size * 0.6} maxDistance={distance * 2.5} />
    </Canvas>
  );
}
