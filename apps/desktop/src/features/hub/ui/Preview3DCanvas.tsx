import { OrbitControls } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { BufferAttribute, BufferGeometry, Euler, Vector3 } from "three";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import type { MeshData } from "../../slicer/api";
import type { MeshReport } from "../../slicer/types";
import { readSceneTheme } from "../../slicer/viewport/sceneTheme";

interface Preview3DCanvasProps {
  mesh: MeshData;
  report: MeshReport;
  scale?: number;
  rotationDeg?: [number, number, number];
  bedSize: [number, number];
  maxHeight: number;
  overflows: boolean;
  className?: string;
}

function CameraFramer({ maxDim }: { maxDim: number }) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const camDist = maxDim * 1.9;

  useEffect(() => {
    camera.position.set(camDist, -camDist * 0.9, camDist * 0.8);
    camera.up.set(0, 0, 1);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, camDist, invalidate]);

  useEffect(() => () => gl.renderLists.dispose(), [gl]);

  return null;
}

function PreviewMesh({
  mesh,
  report,
  scale = 1,
  rotationDeg = [0, 0, 0],
  color,
}: {
  mesh: MeshData;
  report: MeshReport;
  scale?: number;
  rotationDeg?: [number, number, number];
  color: string;
}) {
  const geometry = useMemo(() => {
    const geo = new BufferGeometry();
    geo.setAttribute("position", new BufferAttribute(mesh.positions, 3));
    geo.setIndex(new BufferAttribute(mesh.indices, 1));
    geo.computeVertexNormals();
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
    <group rotation={euler} scale={[scale, scale, scale]}>
      <mesh geometry={geometry} position={[-center.x, -center.y, -center.z]}>
        <meshStandardMaterial color={color} roughness={0.48} metalness={0.08} />
      </mesh>
    </group>
  );
}

export function Preview3DCanvas({
  mesh,
  report,
  scale = 1,
  rotationDeg = [0, 0, 0],
  bedSize,
  maxHeight,
  overflows,
  className,
}: Preview3DCanvasProps) {
  const { resolved } = useTheme();
  const theme = useMemo(() => readSceneTheme(resolved), [resolved]);

  const maxDim = Math.max(
    (report.bounds.max.x - report.bounds.min.x) * scale,
    (report.bounds.max.y - report.bounds.min.y) * scale,
    (report.bounds.max.z - report.bounds.min.z) * scale,
    40,
  );
  const camDist = maxDim * 1.9;

  return (
    <div className={cn("stage relative h-52 w-full overflow-hidden rounded-xl border border-border", className)}>
      <Canvas
        frameloop="demand"
        dpr={[1, 1.5]}
        gl={{ antialias: true, powerPreference: "low-power", preserveDrawingBuffer: false }}
        camera={{ position: [camDist, -camDist * 0.9, camDist * 0.8], fov: 38, up: [0, 0, 1], near: 0.5, far: 10000 }}
      >
        <CameraFramer maxDim={maxDim} />
        <ambientLight intensity={0.7} />
        <hemisphereLight args={[theme.hemiSky, theme.hemiGround, 0.7]} position={[0, 0, 200]} />
        <directionalLight position={[120, -90, 200]} intensity={1.0} />
        <PreviewMesh
          mesh={mesh}
          report={report}
          scale={scale}
          rotationDeg={rotationDeg}
          color={overflows ? theme.danger : theme.accent}
        />
        {overflows && (
          <mesh position={[0, 0, 0]}>
            <boxGeometry args={[bedSize[0], bedSize[1], maxHeight]} />
            <meshBasicMaterial color={theme.danger} wireframe transparent opacity={0.35} />
          </mesh>
        )}
        <gridHelper args={[Math.max(bedSize[0], bedSize[1]), 12, theme.volume, theme.border]} rotation={[Math.PI / 2, 0, 0]} />
        <OrbitControls makeDefault enablePan={false} target={[0, 0, 0]} />
      </Canvas>
    </div>
  );
}
