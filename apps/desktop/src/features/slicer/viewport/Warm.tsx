import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { BoxGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, type Material, type Object3D, type WebGLRenderer } from "three";
import { plateIsWarm } from "../plateWarm";
import { loadRig } from "./PrintingBrix";
import { GHOST_MATERIAL, printedMaterial } from "./printing";
import { warmToolpath } from "./Toolpaths";

/** A graphics card that never answers must not keep the plate away. */
const PATIENCE_MS = 4000;

/** Leaves the checks for development: asking for them makes the window wait for the graphics card. */
export function quietShaders(gl: WebGLRenderer): void {
  gl.debug.checkShaderErrors = import.meta.env.DEV;
}

/**
 * Compiles what the plate shows before it is drawn for the first time. The
 * browser does it aside; drawing first would stop the window until it is done.
 */
export function FirstCompile({ onReady }: { onReady: () => void }) {
  const get = useThree((s) => s.get);
  useEffect(() => {
    let done = false;
    const ready = () => {
      if (done) return;
      done = true;
      onReady();
    };
    const { gl, scene, camera } = get();
    const timer = window.setTimeout(ready, PATIENCE_MS);
    gl.compileAsync(scene, camera).then(ready, ready);
    return () => {
      done = true;
      window.clearTimeout(timer);
    };
  }, [get, onReady]);
  return null;
}

/** One of everything only slicing and the preview draw. */
function props(): { group: Group; materials: Material[] } {
  const box = new BoxGeometry(1, 1, 1);
  const lit = box.clone();
  lit.setAttribute("color", new Float32BufferAttribute(new Float32Array(lit.getAttribute("position").count * 4), 4));
  const tone = new Color("#cccccc");
  const toolpath = warmToolpath();
  const materials: Material[] = [
    printedMaterial(tone),
    new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, side: 2 }),
    new MeshBasicMaterial({ color: "#ffffff", toneMapped: false }),
    new MeshStandardMaterial({ color: tone, emissive: tone, emissiveIntensity: 0.4, roughness: 0.25, metalness: 0.05 }),
    toolpath.material as Material,
  ];
  const group = new Group();
  for (const m of [...materials.slice(0, 4), GHOST_MATERIAL]) group.add(new Mesh(m === materials[1] ? lit : box, m));
  group.add(toolpath);
  return { group, materials };
}

/**
 * Once the plate stands still, gets ready what slicing and the preview need, one
 * thing per frame, so the first slice starts moving at once.
 */
export function WarmUp() {
  const get = useThree((s) => s.get);
  const queue = useRef<Object3D[]>([]);
  useEffect(() => {
    let alive = true;
    const { group, materials } = props();
    const timer = window.setTimeout(async () => {
      const brix = await loadRig().catch(() => null);
      if (!alive) return;
      // Compiled where he is: slicing may have him on the plate already.
      const { gl, scene, camera, invalidate } = get();
      await Promise.all([gl.compileAsync(group, camera, scene), brix && !brix.body.parent ? gl.compileAsync(brix.body, camera, scene) : null]).catch(() => {});
      if (!alive) return;
      queue.current = [...group.children, ...(brix ? [brix.body] : [])];
      invalidate();
    }, 300);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      queue.current = [];
      for (const m of materials) m.dispose();
    };
  }, [get]);
  // The card finishes its part at the first drawing: one pixel is enough, and the frame then covers it.
  useFrame(({ gl, scene, camera, invalidate }) => {
    const next = queue.current.shift();
    if (!next) return;
    const home = next.parent;
    if (next.name !== "brix-body" || !home) {
      scene.add(next);
      gl.setScissorTest(true);
      gl.setScissor(0, 0, 1, 1);
      gl.render(scene, camera);
      gl.setScissorTest(false);
      if (home) home.add(next);
      else scene.remove(next);
    }
    if (queue.current.length > 0) invalidate();
    else plateIsWarm();
  });
  return null;
}
