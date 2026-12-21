import { describe, expect, it } from "vitest";
import { BoxGeometry } from "three";
import { footprint, orientMatrix } from "./geometry";
import { planPerfectPlate, type MeshBuffers } from "./preparePerfect";
import type { PlateObject } from "./state";

function makeBox(wx: number, wy: number, wz: number, offsetZ = wz / 2): MeshBuffers {
  const geo = new BoxGeometry(wx, wy, wz);
  geo.translate(0, 0, offsetZ);
  const posAttr = geo.getAttribute("position");
  const idxAttr = geo.getIndex()!;
  return {
    positions: new Float32Array(posAttr.array),
    indices: new Uint32Array(idxAttr.array),
  };
}

function makeTShape(): MeshBuffers {
  // Narrow base pillar (12x12x20) + wide top flange (50x50x8) -> huge overhang upright, flat upside-down.
  // Strip stem's internal top cap at z=20 so it doesn't act as a hidden downward face when flipped.
  const stem = makeBox(12, 12, 20, 10);
  const top = makeBox(50, 50, 8, 24);
  const stemIndices: number[] = [];
  for (let i = 0; i < stem.indices.length; i += 3) {
    const a = stem.indices[i]!;
    const b = stem.indices[i + 1]!;
    const c = stem.indices[i + 2]!;
    const za = stem.positions[a * 3 + 2]!;
    const zb = stem.positions[b * 3 + 2]!;
    const zc = stem.positions[c * 3 + 2]!;
    if (za > 19.9 && zb > 19.9 && zc > 19.9) continue;
    stemIndices.push(a, b, c);
  }
  const positions = new Float32Array(stem.positions.length + top.positions.length);
  positions.set(stem.positions, 0);
  positions.set(top.positions, stem.positions.length);
  const vertOffset = stem.positions.length / 3;
  const indices = new Uint32Array(stemIndices.length + top.indices.length);
  indices.set(stemIndices, 0);
  for (let i = 0; i < top.indices.length; i++) {
    indices[stemIndices.length + i] = top.indices[i]! + vertOffset;
  }
  return { positions, indices };
}

function boundsOf(positions: Float32Array) {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!;
    const y = positions[i + 1]!;
    const z = positions[i + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ } };
}

function makeObj(
  id: number,
  mesh: MeshBuffers,
  placement: Partial<PlateObject["placement"]> = {},
): PlateObject {
  const p = {
    x: 120,
    y: 120,
    rotation: [0, 0, 0] as [number, number, number],
    scale: 1,
    ...placement,
  };
  const report: PlateObject["report"] = {
    bounds: boundsOf(mesh.positions),
    triangleCount: Math.floor(mesh.indices.length / 3),
    vertexCount: Math.floor(mesh.positions.length / 3),
    surfaceAreaMm2: 1000,
    degenerateTriangles: 0,
    openEdges: 0,
    isWatertight: true,
    isInverted: false,
    volumeMm3: 1000,
    nonManifoldEdges: 0,
  };
  return {
    id,
    name: `part-${id}.stl`,
    source: `/tmp/part-${id}.stl`,
    addedAt: 0,
    report,
    placement: p,
    footprint: footprint(mesh.positions, orientMatrix(report, p)),
    filament: 0,
  };
}

describe("planPerfectPlate", () => {
  const machine = { bedSize: [250, 250] as [number, number], maxHeight: 250 };

  it("orients multiple parts to their best face and packs them side-by-side without overlap", () => {
    const tMesh = makeTShape();
    const boxMesh = makeBox(40, 40, 20);
    const meshes = new Map<number, MeshBuffers>([
      [1, tMesh],
      [2, boxMesh],
    ]);

    const obj1 = makeObj(1, tMesh, { x: 125, y: 125, rotation: [0, 0, 0] });
    const obj2 = makeObj(2, boxMesh, { x: 125, y: 125, rotation: [0, 0, 0] });

    const plan = planPerfectPlate([obj1, obj2], (id) => meshes.get(id), machine, {});
    expect(plan.places).toHaveLength(2);
    expect(plan.report.oriented).toBeGreaterThanOrEqual(1);
    expect(plan.report.overflowCount).toBe(0);

    const [a, b] = plan.places;
    const sepX = Math.max(
      a!.placement.x + a!.footprint.minX - (b!.placement.x + b!.footprint.maxX),
      b!.placement.x + b!.footprint.minX - (a!.placement.x + a!.footprint.maxX),
    );
    const sepY = Math.max(
      a!.placement.y + a!.footprint.minY - (b!.placement.y + b!.footprint.maxY),
      b!.placement.y + b!.footprint.minY - (a!.placement.y + a!.footprint.maxY),
    );
    expect(Math.max(sepX, sepY)).toBeGreaterThan(3);

    // Inverted T-shape sits flat on its wide top face -> zero supports needed.
    expect(plan.overrides.enable_support).toBe(false);
    expect(plan.report.supports).toBe("off");
  });

  it("scales down an oversized part to fit the active printer volume", () => {
    const huge = makeBox(320, 120, 40);
    const obj = makeObj(1, huge);
    const plan = planPerfectPlate([obj], () => huge, machine, {});

    expect(plan.report.scaledToFit).toBe(1);
    expect(plan.places[0]!.placement.scale).toBeLessThan(1);
    expect(plan.report.overflowCount).toBe(0);
    const fp = plan.places[0]!.footprint;
    expect(fp.maxX - fp.minX).toBeLessThanOrEqual(250);
  });

  it("turns off unnecessary supports and keeps auto brim for a stable cube", () => {
    const cube = makeBox(40, 40, 40);
    const obj = makeObj(1, cube);
    const plan = planPerfectPlate([obj], () => cube, machine, { enable_support: true });

    expect(plan.overrides).toEqual({ enable_support: false, brim_type: "auto_brim" });
    expect(plan.report.supports).toBe("off");
    expect(plan.report.brim).toBe("auto");
  });

  it("enables tree supports on a part with unavoidable floating overhangs", () => {
    // Symmetric dumbbell/H-beam: wide plates at both ends separated by a narrow neck
    // always leave overhangs no matter how it is oriented.
    const bottom = makeBox(50, 50, 6, 3);
    const neck = makeBox(12, 12, 30, 21);
    const top = makeBox(50, 50, 6, 39);
    const positions = new Float32Array(bottom.positions.length + neck.positions.length + top.positions.length);
    positions.set(bottom.positions, 0);
    positions.set(neck.positions, bottom.positions.length);
    positions.set(top.positions, bottom.positions.length + neck.positions.length);
    const o1 = bottom.positions.length / 3;
    const o2 = o1 + neck.positions.length / 3;
    const indices = new Uint32Array(bottom.indices.length + neck.indices.length + top.indices.length);
    indices.set(bottom.indices, 0);
    for (let i = 0; i < neck.indices.length; i++) indices[bottom.indices.length + i] = neck.indices[i]! + o1;
    for (let i = 0; i < top.indices.length; i++) {
      indices[bottom.indices.length + neck.indices.length + i] = top.indices[i]! + o2;
    }
    const spool: MeshBuffers = { positions, indices };
    const obj = makeObj(1, spool);

    const plan = planPerfectPlate([obj], () => spool, machine, {});
    expect(plan.report.supports).toBe("tree");
    expect(plan.overrides.enable_support).toBe(true);
    expect(plan.overrides.support_type).toBe("tree(auto)");
    expect(plan.overrides.support_on_build_plate_only).toBe(true);
  });

  it("reports overflowCount cleanly when too many parts cannot fit on one bed", () => {
    const medium = makeBox(140, 140, 20);
    const objects = [makeObj(1, medium), makeObj(2, medium), makeObj(3, medium)];
    const plan = planPerfectPlate(objects, () => medium, machine, {});

    expect(plan.report.overflowCount).toBeGreaterThanOrEqual(2);
    expect(plan.places).toHaveLength(3);
  });
});
