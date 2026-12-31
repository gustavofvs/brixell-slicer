import { Environment, Lightformer } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { memo, useEffect, useLayoutEffect, useRef } from "react";
import type { Mesh, Scene } from "three";

/**
 * The light panels of the studio. One constant: drei photographs them again, and works out every
 * reflection anew, each time it is given new children, which took longer than drawing the plate.
 */
const PANELS = (
  <>
    <Lightformer form="rect" intensity={2.4} color="#ffffff" position={[0, 0, 6]} scale={[10, 10, 1]} />
    <Lightformer form="rect" intensity={1.2} color="#ffffff" position={[-6, -3, 2]} rotation-y={Math.PI / 2} scale={[8, 3, 1]} />
    <Lightformer form="rect" intensity={1} color="#ffffff" position={[6, 3, 2]} rotation-y={-Math.PI / 2} scale={[8, 3, 1]} />
    <Lightformer form="ring" intensity={0.8} color="#ffffff" position={[0, -6, 3]} rotation-x={Math.PI / 2} scale={3} />
  </>
);

/** A soft studio made of light panels (no image to download): gives the parts plastic highlights. */
export const Studio = memo(function Studio({ intensity }: { intensity: number }) {
  const get = useThree((s) => s.get);
  // drei sets the strength only when it photographs the panels, so it is set here.
  useLayoutEffect(() => {
    const { scene, invalidate } = get();
    scene.environmentIntensity = intensity;
    invalidate();
  }, [get, intensity]);
  return <Environment resolution={64}>{PANELS}</Environment>;
});

/**
 * Draws the shadows again only when what casts them changes. Turning the camera does not move
 * them, and drawing them takes every triangle on the plate a second time.
 */
export function StillShadows() {
  const get = useThree((s) => s.get);
  const last = useRef<number[]>([]);
  useEffect(() => {
    const { shadowMap } = get().gl;
    shadowMap.autoUpdate = false;
    shadowMap.needsUpdate = true;
    return () => {
      shadowMap.autoUpdate = true;
    };
  }, [get]);
  useFrame(({ gl, scene }) => {
    const now = casters(scene);
    const before = last.current;
    if (now.length === before.length && now.every((n, i) => n === before[i])) return;
    last.current = now;
    gl.shadowMap.needsUpdate = true;
  });
  return null;
}

/** Which parts and lights cast shadows, with which shape, and where they are. */
function casters(scene: Scene): number[] {
  // What moved since the last frame is still only in the local matrices.
  scene.updateMatrixWorld();
  const all: number[] = [];
  scene.traverseVisible((o) => {
    if (o.castShadow) all.push(o.id, (o as Partial<Mesh>).geometry?.id ?? 0, ...o.matrixWorld.elements);
  });
  return all;
}
