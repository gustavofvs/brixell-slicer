import { describe, expect, it } from "vitest";
import { BoxGeometry } from "three";
import { footprint, orientMatrix } from "./geometry";
import { formatPreparePerfectSummary, planPerfectPlate, type MeshBuffers } from "./preparePerfect";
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
    unpairedEdges: 0,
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
    // Overhangs above the part itself need supports standing on it.
    expect(plan.overrides.support_on_build_plate_only).toBe(false);
    // The engine has the last word on what would fall.
    const holds = planPerfectPlate([obj], () => spool, machine, {}, { falls: () => false });
    expect(holds.overrides.enable_support).toBe(false);
    expect(holds.report.supports).toBe("off");
  });

  it("keeps parts with their own heights upright and supports painted by hand on", () => {
    const tee = makeTShape();
    const ranged = { ...makeObj(1, tee), ranges: [{ from: 1, to: 2, settings: {} }] } as unknown as PlateObject;
    const plan = planPerfectPlate([ranged], () => tee, machine, {});
    expect(plan.places[0]!.placement.rotation).toEqual([0, 0, 0]);

    const cube = makeBox(20, 20, 20);
    const painted = { ...makeObj(1, cube), paint: { supportEnforce: [3], supportBlock: [], seam: [] } } as unknown as PlateObject;
    expect(planPerfectPlate([painted], () => cube, machine, {}).overrides.enable_support).toBe(true);
  });

  it("reports overflowCount cleanly when too many parts cannot fit on one bed", () => {
    const medium = makeBox(140, 140, 20);
    const objects = [makeObj(1, medium), makeObj(2, medium), makeObj(3, medium)];
    const plan = planPerfectPlate(objects, () => medium, machine, {});

    expect(plan.report.overflowCount).toBeGreaterThanOrEqual(2);
    expect(plan.places).toHaveLength(3);
  });

  it("reports overhang, adhesion, filament, and time savings when flipping a T-shape", () => {
    const tMesh = makeTShape();
    const obj = makeObj(1, tMesh, { rotation: [0, 0, 0] });
    const plan = planPerfectPlate([obj], () => tMesh, machine, {});

    expect(plan.report.savings.overhangReductionPct).toBeGreaterThan(80);
    expect(plan.report.savings.adhesionGainPct).toBeGreaterThan(100);
    expect(plan.report.savings.filamentSavedGrams).toBeGreaterThan(0);
    expect(plan.report.savings.timeSavedMinutes).toBeGreaterThan(0);
  });

  it("lays a tall secondary-color bar flat on a multicolor plate to minimize ACE swaps", () => {
    const base = makeBox(30, 30, 40);
    const bar = makeBox(12, 12, 50);
    const meshes = new Map<number, MeshBuffers>([
      [1, base],
      [2, bar],
    ]);
    const obj1 = { ...makeObj(1, base, { x: 80, y: 120 }), filament: 1 };
    const obj2 = { ...makeObj(2, bar, { x: 150, y: 120 }), filament: 2 };

    const plan = planPerfectPlate([obj1, obj2], (id) => meshes.get(id), machine, { layer_height: 0.2 }, {
      slotColors: ["#111111", "#ffffff"],
    });

    expect(plan.report.savings.aceSwapsBefore).toBeGreaterThan(plan.report.savings.aceSwapsAfter);
    expect(plan.report.savings.aceSwapsSaved).toBeGreaterThan(50);
    expect(plan.report.savings.filamentSavedGrams).toBeGreaterThan(10);
    expect(plan.report.savings.timeSavedMinutes).toBeGreaterThan(50);
  });

  it("lays a painted vertical plaque flat to slash multicolor ACE toolchanges", () => {
    // 40 mm wide (X) × 4 mm thick (Y) × 50 mm tall (Z).
    // Painted triangles are on the front +Y face (normal ~ (0, 1, 0)).
    const plaque = makeBox(40, 4, 50);
    const colors: [number, number][] = [];
    const triCount = Math.floor(plaque.indices.length / 3);
    for (let t = 0; t < triCount; t++) {
      const i0 = plaque.indices[t * 3]! * 3;
      const i1 = plaque.indices[t * 3 + 1]! * 3;
      const i2 = plaque.indices[t * 3 + 2]! * 3;
      const avgY = (plaque.positions[i0 + 1]! + plaque.positions[i1 + 1]! + plaque.positions[i2 + 1]!) / 3;
      if (avgY > 1.9) colors.push([t, 2]);
    }
    expect(colors.length).toBeGreaterThan(0);

    const obj: PlateObject = {
      ...makeObj(1, plaque, { rotation: [0, 0, 0] }),
      filament: 1,
      paint: {
        supportEnforce: [],
        supportBlock: [],
        seamEnforce: [],
        seamBlock: [],
        colors,
      },
    };

    const plan = planPerfectPlate([obj], () => plaque, machine, { layer_height: 0.2 }, {
      slotColors: ["#111111", "#eeeeee"],
    });

    expect(plan.report.oriented).toBe(1);
    expect(plan.report.savings.aceSwapsBefore).toBeGreaterThan(100);
    expect(plan.report.savings.aceSwapsAfter).toBeLessThan(10);
    expect(plan.report.savings.aceSwapsSaved).toBeGreaterThan(100);
  });

  it("formats preparePerfect summaries clearly with and without savings", () => {
    const withSavings = formatPreparePerfectSummary({
      totalParts: 2,
      repaired: 1,
      oriented: 2,
      scaledToFit: 0,
      overflowCount: 0,
      supports: "off",
      brim: "auto",
      savings: {
        timeSavedMinutes: 42,
        filamentSavedGrams: 12.4,
        overhangReductionPct: 90,
        adhesionGainPct: 250,
        aceSwapsBefore: 120,
        aceSwapsAfter: 20,
        aceSwapsSaved: 100,
      },
    });
    expect(withSavings).toContain("-100 trocas de cor");
    expect(withSavings).toContain("-12,4 g");
    expect(withSavings).toContain("-42 min");
    expect(withSavings).toContain("+250% adesão");

    const plain = formatPreparePerfectSummary({
      totalParts: 1,
      repaired: 0,
      oriented: 0,
      scaledToFit: 0,
      overflowCount: 0,
      supports: "off",
      brim: "auto",
      savings: {
        timeSavedMinutes: 0,
        filamentSavedGrams: 0,
        overhangReductionPct: 0,
        adhesionGainPct: 0,
        aceSwapsBefore: 0,
        aceSwapsAfter: 0,
        aceSwapsSaved: 0,
      },
    });
    expect(plain).toContain("sem suporte");
    expect(plain).not.toContain("trocas de cor");
  });
});
