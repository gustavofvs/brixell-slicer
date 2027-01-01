import { expect, it } from "vitest";
import { BoxGeometry, Mesh, Raycaster, Vector3 } from "three";
import { meshCache } from "../meshCache";
import type { ObjectVolume, PlateObject } from "../state";
import { withAttached } from "./partsRaycast";

const report = { bounds: { min: { x: -5, y: -5, z: -5 }, max: { x: 5, y: 5, z: 5 } } };
const volume = (id: number, kind: string, x: number) => ({ id, kind, report, offset: [x, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], settings: {} }) as unknown as ObjectVolume;

it("a click on an attached part is a click on the whole, and one on a modifier isn't", () => {
  const box = new BoxGeometry(10, 10, 10);
  const data = { positions: box.getAttribute("position").array as Float32Array, indices: new Uint32Array(box.index!.array) };
  for (const id of [901, 902]) meshCache.set(id, data as never);
  const object = {
    placement: { x: 100, y: 100, rotation: [0, 0, 0], scale: 1 },
    footprint: { lift: 5 },
    volumes: [volume(901, "part", 20), volume(902, "modifier", -20)],
  } as unknown as PlateObject;
  const mesh = new Mesh(box);
  mesh.position.set(100, 100, 5);
  mesh.updateMatrixWorld(true);
  mesh.raycast = withAttached(Mesh.prototype.raycast, object);
  const hits = (x: number) => new Raycaster(new Vector3(x, 101, 80), new Vector3(0, 0, -1)).intersectObject(mesh, false);
  expect(hits(120)).toHaveLength(1);
  expect(hits(120)[0]!.object).toBe(mesh);
  expect(hits(120)[0]!.point.z).toBeCloseTo(10, 4);
  expect(hits(80)).toHaveLength(0);
  expect(hits(100)[0]!.face).toBeTruthy();
});
