import { Environment, Lightformer, OrbitControls } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { BufferAttribute, BufferGeometry, Euler, NeutralToneMapping, Vector3 } from "three";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import type { MeshData } from "../../slicer/api";
import { footprint, orientMatrix } from "../../slicer/geometry";
import type { MeshReport } from "../../slicer/types";
import { Bed, releaseBedContext, retainBedContext } from "../../slicer/viewport/Bed";
import type { BedModel } from "../../slicer/viewport/bedModels";
import { readSceneTheme } from "../../slicer/viewport/sceneTheme";

interface Preview3DCanvasProps {
  mesh: MeshData;
  report: MeshReport;
  scale?: number;
  rotationDeg?: [number, number, number];
  bedSize: [number, number];
  maxHeight: number;
  overflows: boolean;
  bedModel?: BedModel | null;
  plateText?: string;
  className?: string;
}

function CameraFramer({ target, camDist }: { target: [number, number, number]; camDist: number }) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  const [tx, ty, tz] = target;

  useEffect(() => {
    camera.position.set(tx + camDist * 0.72, ty - camDist * 0.88, tz + camDist * 0.62);
    camera.up.set(0, 0, 1);
    camera.lookAt(tx, ty, tz);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, tx, ty, tz, camDist, invalidate]);

  useEffect(() => {
    retainBedContext();
    return () => {
      releaseBedContext();
      scene.environment?.dispose();
      gl.renderLists.dispose();
      gl.forceContextLoss();
      gl.dispose();
    };
  }, [gl, scene]);

  return null;
}

function PreviewMesh({
  mesh,
  report,
  scale = 1,
  rotationDeg = [0, 0, 0],
  position,
  color,
}: {
  mesh: MeshData;
  report: MeshReport;
  scale?: number;
  rotationDeg?: [number, number, number];
  position: [number, number, number];
  color: string;
}) {
  const geometry = useMemo(() => {
    const geo = new BufferGeometry();
    geo.setAttribute("position", new BufferAttribute(mesh.positions, 3));
    geo.setIndex(new BufferAttribute(mesh.indices, 1));
    geo.computeBoundingSphere();
    return geo;
  }, [mesh]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  const center = useMemo(() => {
    const { min, max } = report.bounds;
    return new Vector3((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2);
  }, [report.bounds]);

  const rad = Math.PI / 180;
  const euler = useMemo(
    () => new Euler(rotationDeg[0] * rad, rotationDeg[1] * rad, rotationDeg[2] * rad, "XYZ"),
    [rotationDeg, rad],
  );

  return (
    <group position={position} rotation={euler} scale={[scale, scale, scale]}>
      <mesh geometry={geometry} position={[-center.x, -center.y, -center.z]} castShadow receiveShadow>
        <meshStandardMaterial color={color} flatShading roughness={0.55} metalness={0.05} envMapIntensity={0.55} />
      </mesh>
    </group>
  );
}

/** 3D preview rendered on the slicer's own PEI build plate with studio lighting. */
export function Preview3DCanvas({
  mesh,
  report,
  scale = 1,
  rotationDeg = [0, 0, 0],
  bedSize,
  maxHeight,
  overflows,
  bedModel = null,
  plateText = "",
  className,
}: Preview3DCanvasProps) {
  const { resolved } = useTheme();
  const theme = useMemo(() => readSceneTheme(resolved), [resolved]);
  const [w, d] = bedSize;

  const fp = useMemo(() => {
    const placement = { x: w / 2, y: d / 2, rotation: rotationDeg, scale };
    return footprint(mesh.positions, orientMatrix(report, placement));
  }, [mesh.positions, report, w, d, rotationDeg, scale]);

  const maxDim = Math.max(fp.maxX - fp.minX, fp.maxY - fp.minY, fp.height, 40);
  const camDist = Math.min(Math.max(maxDim * 2.25, Math.min(w, d) * 0.72), Math.max(w, d) * 1.55);
  const target: [number, number, number] = [w / 2, d / 2, fp.height * 0.45];

  return (
    <div className={cn("stage relative h-52 w-full overflow-hidden rounded-xl border border-border", className)}>
      <Canvas
        frameloop="demand"
        dpr={[1, 1.5]}
        shadows="soft"
        gl={{ alpha: true, antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: false }}
        camera={{
          position: [target[0] + camDist * 0.72, target[1] - camDist * 0.88, target[2] + camDist * 0.62],
          fov: 38,
          up: [0, 0, 1],
          near: 0.5,
          far: 6000,
        }}
        onCreated={({ gl }) => {
          gl.toneMapping = NeutralToneMapping;
        }}
      >
        <CameraFramer target={target} camDist={camDist} />
        <hemisphereLight args={[theme.hemiSky, theme.hemiGround, 0.9]} />
        <Environment resolution={64} environmentIntensity={0.75}>
          <Lightformer form="rect" intensity={2.4} color="#ffffff" position={[0, 0, 6]} scale={[10, 10, 1]} />
          <Lightformer form="rect" intensity={1.2} color="#ffffff" position={[-6, -3, 2]} rotation-y={Math.PI / 2} scale={[8, 3, 1]} />
          <Lightformer form="rect" intensity={1} color="#ffffff" position={[6, 3, 2]} rotation-y={-Math.PI / 2} scale={[8, 3, 1]} />
          <Lightformer form="ring" intensity={0.8} color="#ffffff" position={[0, -6, 3]} rotation-x={Math.PI / 2} scale={3} />
        </Environment>
        <directionalLight
          position={[w * 0.35, -d * 0.25, 480]}
          intensity={1.75}
          castShadow
          shadow-mapSize={[1024, 1024]}
          shadow-camera-left={-w * 0.65}
          shadow-camera-right={w * 0.65}
          shadow-camera-top={d * 0.65}
          shadow-camera-bottom={-d * 0.65}
          shadow-camera-near={100}
          shadow-camera-far={1200}
          shadow-normalBias={0.6}
          target-position={[w / 2, d / 2, 0]}
        />
        <directionalLight position={[-w, d * 1.4, 240]} intensity={0.48} />
        <Bed size={bedSize} maxHeight={maxHeight} plateName="" plateNumber={0} showVolume={false} model={bedModel} plateText={plateText} scene={theme} />
        <PreviewMesh
          mesh={mesh}
          report={report}
          scale={scale}
          rotationDeg={rotationDeg}
          position={[w / 2, d / 2, fp.lift]}
          color={overflows ? theme.danger : theme.accent}
        />
        <OrbitControls makeDefault enablePan={false} maxPolarAngle={Math.PI * 0.49} target={target} />
      </Canvas>
    </div>
  );
}
