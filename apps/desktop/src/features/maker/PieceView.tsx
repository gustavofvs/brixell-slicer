import { OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef } from "react";
import { Box3, type Group, Matrix4, NeutralToneMapping, Vector3 } from "three";
import { useTheme } from "@/lib/theme";
import type { PiecePreview } from "../slicer/types";
import { meshGeometry } from "../slicer/viewport/meshGeometry";
import { readSceneTheme } from "../slicer/viewport/sceneTheme";
import { Studio } from "../slicer/viewport/Studio";
import type { PieceColors } from "./maker";

/** What lies flat on the plate is shown leaning back, as on a shelf. */
const ON_SHELF = new Matrix4().makeRotationX((68 * Math.PI) / 180);
/** Widest and tallest a piece is drawn, in scene units. */
const ROOM = { wide: 1.7, tall: 1.12 };

/** Gives the graphics memory back as soon as the window closes. */
function Release() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useEffect(
    () => () => {
      scene.environment?.dispose();
      gl.renderLists.dispose();
      gl.forceContextLoss();
      gl.dispose();
    },
    [gl, scene],
  );
  return null;
}

function Piece({ piece, colors }: { piece: PiecePreview; colors: PieceColors }) {
  const group = useRef<Group>(null);
  const invalidate = useThree((s) => s.invalidate);
  const still = useReducedMotion();
  const parts = useMemo(() => {
    const flat = piece.parts.every((p) => !p.foot);
    return piece.parts.map((p) => ({
      letters: p.letters,
      geometry: meshGeometry(p.mesh),
      poses: p.poses.map(([x, y, z]) => {
        const pose = new Matrix4().set(...x, ...y, ...z, 0, 0, 0, 1);
        return flat ? pose.premultiply(ON_SHELF) : pose;
      }),
    }));
  }, [piece]);
  useEffect(() => () => parts.forEach((p) => p.geometry.dispose()), [parts]);

  const { center, size } = useMemo(() => {
    const box = new Box3();
    for (const p of parts) {
      p.geometry.computeBoundingBox();
      for (const pose of p.poses) box.union(p.geometry.boundingBox!.clone().applyMatrix4(pose));
    }
    return { center: box.getCenter(new Vector3()), size: box.getSize(new Vector3()) };
  }, [parts]);
  const scale = Math.min(ROOM.wide / size.x, ROOM.tall / size.z);

  // A longer name makes the piece another size: it settles there instead of jumping.
  const first = useRef(true);
  useEffect(() => {
    if (first.current || still) group.current?.scale.setScalar(scale);
    first.current = false;
    invalidate();
  }, [scale, still, invalidate]);
  useFrame((_, dt) => {
    const g = group.current;
    if (!g || Math.abs(g.scale.x - scale) < scale * 0.002) return;
    g.scale.setScalar(g.scale.x + (scale - g.scale.x) * (1 - Math.exp(-14 * Math.min(dt, 0.05))));
    invalidate();
  });

  return (
    <group ref={group}>
      <group position={[-center.x, -center.y, -center.z]}>
        {parts.map((p, i) =>
          p.poses.map((pose, k) => (
            <mesh key={`${i}:${k}`} geometry={p.geometry} matrix={pose} matrixAutoUpdate={false} castShadow receiveShadow>
              <meshStandardMaterial color={p.letters ? colors.letters : colors.base} roughness={0.52} metalness={0.02} envMapIntensity={0.7} />
            </mesh>
          )),
        )}
        <mesh position={[center.x, center.y, center.z - size.z / 2 - 0.05]} receiveShadow>
          <circleGeometry args={[Math.max(size.x, size.z) * 2.2, 48]} />
          <shadowMaterial opacity={0.28} />
        </mesh>
      </group>
    </group>
  );
}

/** The piece in the chosen colors, turning under the mouse. */
export function PieceView({ piece, colors, label }: { piece: PiecePreview | null; colors: PieceColors; label: string }) {
  const { resolved } = useTheme();
  const theme = useMemo(() => readSceneTheme(resolved), [resolved]);
  return (
    <div role="img" aria-label={label} className="absolute inset-0 cursor-grab active:cursor-grabbing">
      <Canvas
        frameloop="demand"
        dpr={[1, 2]}
        shadows="percentage"
        gl={{ alpha: true, antialias: true, powerPreference: "high-performance" }}
        camera={{ position: [0.62, -3.05, 1.05], fov: 32, up: [0, 0, 1], near: 0.05, far: 40 }}
        onCreated={({ gl }) => {
          gl.toneMapping = NeutralToneMapping;
        }}
      >
        <Release />
        <hemisphereLight args={[theme.hemiSky, theme.hemiGround, 0.8]} />
        <Studio intensity={0.7} />
        <directionalLight
          position={[-1.6, -2.6, 4]}
          intensity={1.9}
          castShadow
          shadow-mapSize={[1024, 1024]}
          shadow-camera-left={-1.6}
          shadow-camera-right={1.6}
          shadow-camera-top={1.6}
          shadow-camera-bottom={-1.6}
          shadow-camera-near={1}
          shadow-camera-far={9}
          shadow-normalBias={0.012}
        />
        {/* From the front, so letters that stand upright stay as light as they are. */}
        <directionalLight position={[0.8, -4, 1.4]} intensity={0.75} />
        {piece && <Piece piece={piece} colors={colors} />}
        <OrbitControls makeDefault enablePan={false} minDistance={1.6} maxDistance={5} minPolarAngle={0.35} maxPolarAngle={Math.PI * 0.52} />
      </Canvas>
    </div>
  );
}
