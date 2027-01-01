import {
  Box3,
  Color,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  ShadowMaterial,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { api, type MeshData } from "../slicer/api";
import { orientMatrix, placementMatrix, volumeMatrix } from "../slicer/geometry";
import { meshCache } from "../slicer/meshCache";
import { isEmptyPaint } from "../slicer/paint";
import { paintGeometry } from "../slicer/painting/overlay";
import type { PlateObject } from "../slicer/state";
import { volumeColor } from "../slicer/volumes";
import { meshGeometry } from "../slicer/viewport/meshGeometry";
import type { Batch } from "./quoteModel";

/** Space between two plates photographed together, mm. */
const PLATE_GAP = 12;

/** A dense part that was never drawn whole has its light copy, which is plenty for a picture. */
async function meshOf(id: number): Promise<MeshData> {
  return meshCache.getAny(id) ?? (await api.mesh(id));
}

const upright = (o: PlateObject): PlateObject => ({ ...o, placement: { ...o.placement, rotation: [0, 0, 0] } });

/** Enough points to find the edges of a piece, however dense its mesh is. */
function outline(scene: Scene): Vector3[] {
  const points: Vector3[] = [];
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const position = (o.geometry as BufferGeometry).getAttribute("position");
    const step = Math.max(1, Math.floor(position.count / 8000));
    for (let i = 0; i < position.count; i += step) points.push(new Vector3().fromBufferAttribute(position, i).applyMatrix4(o.matrixWorld));
  });
  return points;
}

/** Puts the camera along `dir`, as near as it can be with everything in the picture, and in the middle of it. */
function frame(camera: PerspectiveCamera, dir: Vector3, center: Vector3, points: Vector3[]) {
  camera.position.copy(center).add(dir);
  camera.lookAt(center);
  const inverse = camera.quaternion.clone().invert();
  const seen = points.map((p) => p.clone().sub(center).applyQuaternion(inverse));
  const middle = (axis: "x" | "y") => (Math.min(...extremes(seen, axis)) + Math.max(...extremes(seen, axis))) / 2;
  const [x, y] = [middle("x"), middle("y")];
  const tan = Math.tan((camera.fov * Math.PI) / 360);
  const distance = seen.reduce((far, p) => Math.max(far, p.z + Math.abs(p.y - y) / tan, p.z + Math.abs(p.x - x) / (tan * camera.aspect)), 0) * 1.1;
  camera.position.copy(new Vector3(x, y, distance).applyQuaternion(camera.quaternion).add(center));
  return distance;
}

/** The smallest and the largest, without spreading thousands of numbers into a call. */
const extremes = (points: Vector3[], axis: "x" | "y") => points.reduce<[number, number]>(([lo, hi], p) => [Math.min(lo, p[axis]), Math.max(hi, p[axis])], [Infinity, -Infinity]);

/**
 * The pieces as they come out of the printer, on nothing: no plate, no handles. It has a studio of
 * its own, so the picture is the same in the light and the dark theme, and with the plate off screen.
 * `turned` turns what is shown, in eighths of a circle.
 */
export async function photographPieces(batch: Batch, slotColors: string[], width: number, height: number, turned = 0): Promise<HTMLCanvasElement> {
  // Equal pieces are one piece many times over: one, large, shows it best.
  const shown = batch.perSet === 1 ? batch.parts.slice(0, 1) : batch.parts;
  const meshes = new Map<number, MeshData>();
  const ids = new Set(shown.flatMap(({ object }) => [object.id, ...(object.volumes ?? []).filter((v) => v.kind === "part").map((v) => v.id)]));
  await Promise.all([...ids].map(async (id) => void meshes.set(id, await meshOf(id))));

  const scene = new Scene();
  const trash: { dispose: () => void }[] = [];
  const keep = <T extends { dispose: () => void }>(thing: T): T => {
    trash.push(thing);
    return thing;
  };
  const plastic = (color: string, clip: Plane[] | null, extra: object = {}) =>
    keep(new MeshStandardMaterial({ color, roughness: 0.6, metalness: 0, envMapIntensity: 0.7, clippingPlanes: clip, side: DoubleSide, ...extra }));
  const geometries = new Map<number, BufferGeometry>();
  const geometryOf = (id: number) => {
    const known = geometries.get(id);
    if (known) return known;
    const made = keep(meshGeometry(meshes.get(id)!));
    geometries.set(id, made);
    return made;
  };

  const plates = new Map<number, Group>();
  const add = (plate: number, geometry: BufferGeometry, matrix: Matrix4, material: Material) => {
    const mesh = new Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(matrix);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    plates.get(plate)!.add(mesh);
  };
  for (const { object, plate } of shown) {
    // One piece alone faces the camera the way it was drawn; on the plate it may lie sideways to save room.
    const [rx, ry] = object.placement.rotation;
    const o = batch.perSet === 1 && rx === 0 && ry === 0 ? upright(object) : object;
    if (!plates.has(plate)) plates.set(plate, new Group());
    const at = new Matrix4().fromArray(placementMatrix(orientMatrix(o.report, o.placement), o.placement, o.footprint).elements);
    const changes = [...(batch.colorChanges[plate] ?? [])].sort((a, b) => a.z - b.z);
    // From each change up, everything is printed in its filament.
    const bands = [{ z: -Infinity, slot: 0 }, ...changes].map((band, i, all) => ({ ...band, top: all[i + 1]?.z ?? Infinity }));
    for (const { z, top, slot } of bands) {
      const planes = [...(Number.isFinite(z) ? [new Plane(new Vector3(0, 0, 1), -z)] : []), ...(Number.isFinite(top) ? [new Plane(new Vector3(0, 0, -1), top)] : [])];
      const clip = planes.length > 0 ? planes : null;
      const over = slot > 0 ? slotColors[slot - 1] : undefined;
      add(plate, geometryOf(o.id), at, plastic(over ?? slotColors[o.filament - 1] ?? "#cccccc", clip));
      const paint = o.paint;
      const mesh = meshes.get(o.id)!;
      if (!over && paint && !isEmptyPaint(paint) && meshCache.get(o.id) === mesh) {
        const painted = paintGeometry(mesh, paint, slotColors, false);
        trash.push({ dispose: painted.retain() });
        add(plate, painted.geometry, at, plastic("#ffffff", clip, { vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      }
      for (const v of o.volumes ?? []) {
        if (v.kind !== "part") continue;
        add(plate, geometryOf(v.id), new Matrix4().fromArray(volumeMatrix(o, v).elements), plastic(over ?? volumeColor(o, v, slotColors), clip));
      }
    }
  }

  // Plates side by side, close together: on the real bed they would be far apart.
  const box = new Box3();
  let x = 0;
  // Three does not notice matrices written by hand, so the group is told to go over its parts.
  const boxOf = (group: Group) => {
    group.updateMatrixWorld(true);
    return new Box3().setFromObject(group);
  };
  for (const group of plates.values()) {
    const own = boxOf(group);
    group.position.set(x - own.min.x, -(own.min.y + own.max.y) / 2, 0);
    x += own.max.x - own.min.x + PLATE_GAP;
    scene.add(group);
    box.union(boxOf(group));
  }
  const center = box.getCenter(new Vector3());
  const size = box.getSize(new Vector3());
  const reach = Math.max(size.x, size.y, size.z);

  const renderer = new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  try {
    renderer.setSize(width, height, false);
    renderer.toneMapping = NeutralToneMapping;
    renderer.localClippingEnabled = true;
    renderer.shadowMap.enabled = true;

    // What is flat shows its face from above; what stands is seen from the front.
    const flat = size.z / Math.max(size.x, size.y);
    const rise = ((flat < 0.2 ? 58 : flat < 0.6 ? 38 : 20) * Math.PI) / 180;
    const turn = (((flat < 0.2 ? -12 : -28) + turned * 45) * Math.PI) / 180;
    const camera = new PerspectiveCamera(24, width / height, 1, 1);
    camera.up.set(0, 0, 1);
    const dir = new Vector3(Math.sin(turn) * Math.cos(rise), -Math.cos(turn) * Math.cos(rise), Math.sin(rise));
    const distance = frame(camera, dir, center, outline(scene));
    camera.near = Math.max(0.5, distance - reach * 2);
    camera.far = distance + reach * 4;
    camera.updateProjectionMatrix();

    const room = new RoomEnvironment();
    const pmrem = keep(new PMREMGenerator(renderer));
    const environment = pmrem.fromScene(room, 0.04);
    room.dispose();
    scene.environment = keep(environment).texture;
    scene.environmentIntensity = 0.55;
    scene.add(new HemisphereLight(new Color("#ffffff"), new Color("#9aa3b5"), 0.6));
    const sun = new DirectionalLight("#ffffff", 1.55);
    // The light goes around with the camera, so every side is lit as well as the first.
    sun.position.copy(center).add(new Vector3(-0.85, -0.45, 1.15).applyAxisAngle(camera.up, turn).multiplyScalar(reach * 2));
    sun.target.position.copy(center);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 6;
    sun.shadow.normalBias = reach / 900;
    const half = reach * 1.1;
    Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: reach * 0.2, far: reach * 6 });
    scene.add(sun, sun.target);
    const floor = new Mesh(keep(new PlaneGeometry(reach * 12, reach * 12)), keep(new ShadowMaterial({ opacity: 0.3 })));
    floor.position.set(center.x, center.y, -reach / 2000);
    floor.receiveShadow = true;
    scene.add(floor);

    renderer.render(scene, camera);
    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    out.getContext("2d")!.drawImage(renderer.domElement, 0, 0);
    return out;
  } finally {
    for (const t of trash) t.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
