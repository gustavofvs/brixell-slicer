import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardMaterial, Vector3, type Object3D } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import brixModel from "@/assets/brand/brix.glb?url";
import { thread } from "./toolpath";

interface Props {
  /** Where the filament lands, in plate mm; null while there is nothing to print. */
  target: RefObject<Vector3 | null>;
  /** Centre and radius of what is being printed. */
  center: [number, number];
  radius: number;
  /** Colour of the filament. */
  color: string;
  startedAt: number;
  still: boolean;
}

/** Points along the strand and around it. */
const ALONG = 48;
const AROUND = 8;
/** Model units to mm: about 4 cm wide on the plate. */
const SIZE = 14;

function strandGeometry(): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(ALONG * AROUND * 3), 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array(ALONG * AROUND * 3), 3));
  const index: number[] = [];
  for (let i = 0; i < ALONG - 1; i++)
    for (let j = 0; j < AROUND; j++) {
      const a = i * AROUND + j;
      const b = i * AROUND + ((j + 1) % AROUND);
      index.push(a, b, a + AROUND, b, b + AROUND, a + AROUND);
    }
  g.setIndex(index);
  return g;
}

/** Scratch vectors: there is a single 3D view, so one set is enough. */
const home = new Vector3();
const tip = new Vector3();
const up = new Vector3();
const point = new Vector3();
const next = new Vector3();
const tangent = new Vector3();
const side = new Vector3();
const lift = new Vector3();
const right = new Vector3();

/** A copy of the mascot with only its happy face showing. */
function useBrix(color: string) {
  const [model, setModel] = useState<Group | null>(null);
  useEffect(() => {
    let alive = true;
    new GLTFLoader().load(
      brixModel,
      ({ scene }) => {
        scene.traverse((node) => {
          if (/^(Eye|Mouth)/.test(node.name)) node.visible = /^(Eye|Mouth)Happy/.test(node.name);
        });
        if (alive) setModel(scene);
      },
      undefined,
      // Without the mascot the print still shows.
      (error) => console.warn("Brix 3D unavailable", error),
    );
    return () => {
      alive = false;
    };
  }, []);
  // The drop on his nozzle is the filament being used.
  useEffect(() => {
    const drop = model?.getObjectByName("Filament");
    if (!(drop instanceof Mesh)) return;
    const material = new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.35 });
    const before = drop.material as MeshStandardMaterial;
    drop.material = material;
    return () => {
      drop.material = before;
      material.dispose();
    };
  }, [model, color]);
  return model;
}

/**
 * Brix hovers beside the print and lays it down with a soft strand from the
 * nozzle on his head, which sways from side to side on its way to the part.
 */
export function PrintingBrix({ target, center, radius, color, startedAt, still }: Props) {
  const model = useBrix(color);
  const body = useRef<Group>(null);
  const facing = useRef<Group>(null);
  const strand = useMemo(() => strandGeometry(), []);
  const strandMesh = useRef<Mesh>(null);
  useEffect(() => () => strand.dispose(), [strand]);
  const tone = useMemo(() => new Color(color), [color]);
  const parts = useRef<{ drop: Object3D; armL?: Object3D; armR?: Object3D; eyes: Object3D[] } | null>(null);
  useEffect(() => {
    const drop = model?.getObjectByName("Filament");
    if (!model || !drop) return;
    const eyes: Object3D[] = [];
    model.traverse((node) => {
      if (node.name.startsWith("EyeHappy")) eyes.push(node);
    });
    parts.current = { drop, armL: model.getObjectByName("ArmL"), armR: model.getObjectByName("ArmR"), eyes };
  }, [model]);

  useFrame(({ camera }) => {
    const g = body.current;
    const at = target.current;
    const mesh = strandMesh.current;
    if (!g || !mesh) return;
    const brix = parts.current;
    g.visible = mesh.visible = at !== null && brix !== null;
    if (!at || !brix) return;
    const t = still ? 0 : (performance.now() - startedAt) / 1000;
    const enter = still ? 1 : Math.min(1, t / 0.45);
    const pop = 1 + 2.2 * (enter - 1) ** 3 + 1.2 * (enter - 1) ** 2;

    // Beside the print as the camera sees it, so he never hides it; he drifts after the nozzle.
    right.setFromMatrixColumn(camera.matrixWorld, 0).setZ(0).normalize();
    const away = radius + SIZE * 1.9;
    home.set(center[0], center[1], at.z + SIZE * 1.5 + Math.sin(t * 2.1) * 1.6).addScaledVector(right, -away);
    home.x += (at.x - center[0]) * 0.25;
    home.y += (at.y - center[1]) * 0.25;
    g.position.copy(home);
    g.scale.setScalar(SIZE * pop);
    if (facing.current) facing.current.rotation.z = Math.atan2(camera.position.x - g.position.x, g.position.y - camera.position.y);
    brix.armL?.rotation.set(0, 0, -(1.3 + Math.sin(t * 3.2) * 0.35));
    brix.armR?.rotation.set(0, 0, 1.3 + Math.sin(t * 3.2 + 1.4) * 0.35);
    const blink = t % 3.4 > 3.28 ? 0.1 : 1;
    for (const eye of brix.eyes) eye.scale.setY(blink);
    g.updateWorldMatrix(true, true);

    brix.drop.getWorldPosition(tip);
    up.set(0, 1, 0).transformDirection(brix.drop.matrixWorld);
    const position = strand.getAttribute("position") as BufferAttribute;
    const normal = strand.getAttribute("normal") as BufferAttribute;
    const reach = tip.distanceTo(at);
    // The strand draws itself out as he arrives.
    const out = still ? 1 : Math.min(1, Math.max(0, (t - 0.2) / 0.4));
    for (let i = 0; i < ALONG; i++) {
      const s = (i / (ALONG - 1)) * out;
      thread(point, tip, up, at, reach, s, t);
      thread(next, tip, up, at, reach, s + 0.01, t);
      tangent.subVectors(next, point).normalize();
      side.crossVectors(tangent, right).normalize();
      lift.crossVectors(tangent, side);
      // A touch thicker where it leaves the nozzle.
      const thick = 0.75 + 0.45 * Math.max(0, 1 - s * 8);
      for (let j = 0; j < AROUND; j++) {
        const a = (j / AROUND) * Math.PI * 2;
        const x = side.x * Math.cos(a) + lift.x * Math.sin(a);
        const y = side.y * Math.cos(a) + lift.y * Math.sin(a);
        const z = side.z * Math.cos(a) + lift.z * Math.sin(a);
        position.setXYZ(i * AROUND + j, point.x + x * thick, point.y + y * thick, point.z + z * thick);
        normal.setXYZ(i * AROUND + j, x, y, z);
      }
    }
    position.needsUpdate = true;
    normal.needsUpdate = true;
  });

  return (
    <>
      <mesh ref={strandMesh} geometry={strand} frustumCulled={false} visible={false}>
        <meshStandardMaterial color={tone} emissive={tone} emissiveIntensity={0.45} roughness={0.3} metalness={0.05} />
      </mesh>
      <group ref={body} visible={false}>
        <group ref={facing}>
          {/* Face up to the camera and head tipped toward the print, so the nozzle points at it. */}
          <group rotation={[-0.28, 0.5, 0]}>{model && <primitive object={model} rotation-x={Math.PI / 2} />}</group>
        </group>
      </group>
    </>
  );
}
