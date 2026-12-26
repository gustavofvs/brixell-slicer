import { describe, expect, it } from "vitest";
import { Euler, Matrix4, Vector3 } from "three";
import {
  analyzeMeshPrintability,
  arrange,
  arrangeAcrossPlates,
  arrangeSmart,
  bestTurns,
  partsOnPlate,
  bedOf,
  bestBaseNormal,
  checkFit,
  findFreeSpot,
  fitScale,
  footprint,
  layOnFace,
  stretchedNormal,
  orientMatrix,
  packMaxCopies,
  packSpots,
  placementMatrix,
  rotateFootprint90,
  scaleToFit,
  attachTo,
  detachFrom,
  volumeMatrix,
  turnOnPlate,
  plateAngles,
  fromPlateAngles,
  withAttached,
  type Placement,
} from "./geometry";
import type { MeshReport } from "./types";

// 20 × 10 × 4 mm box with one corner at the origin.
const positions = new Float32Array([0, 0, 0, 20, 0, 0, 20, 10, 0, 0, 10, 0, 0, 0, 4, 20, 0, 4, 20, 10, 4, 0, 10, 4]);
const report = {
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 10, z: 4 } },
} as MeshReport;

const place = (p: Partial<Placement> = {}): Placement => ({ x: 100, y: 100, rotation: [0, 0, 0], scale: 1, ...p });

describe("placement geometry", () => {
  it("puts a volume at the part's center plus its offset", () => {
    const fp = footprint(positions, orientMatrix(report, place()));
    const m = new Matrix4().fromArray(volumeMatrix({ placement: place(), footprint: fp }, { report, offset: [5, 0, 1], rotation: [0, 0, 0], scale: [0.5, 1, 1] }).elements);
    const center = new Vector3(10, 5, 2).applyMatrix4(m);
    expect([center.x, center.y, center.z]).toEqual([105, 100, 3]);
    const corner = new Vector3(20, 10, 4).applyMatrix4(m);
    expect(corner.x).toBeCloseTo(110);
  });

  it("spins a part that lies on its side without tipping it over", () => {
    const side = footprint(positions, orientMatrix(report, place({ rotation: [90, 0, 0] })));
    const rotation = turnOnPlate([90, 0, 0], 2, 90);
    const spun = footprint(positions, orientMatrix(report, place({ rotation })));
    expect(spun.height).toBeCloseTo(side.height);
    expect(spun.maxX - spun.minX).toBeCloseTo(side.maxY - side.minY);
    expect(turnOnPlate([0, 0, 0], 2, 90)).toEqual([0, 0, 90]);
  });

  it("reads and takes angles that spin a lying part on the plate", () => {
    expect(plateAngles([0, 120, 0])).toEqual([0, 120, 0]);
    const side = footprint(positions, orientMatrix(report, place({ rotation: [90, 0, 0] })));
    const rotation = fromPlateAngles([90, 0, 30]);
    expect(footprint(positions, orientMatrix(report, place({ rotation }))).height).toBeCloseTo(side.height, 2);
    for (const angles of [[90, 0, 30], [10, 20, 30], [0, 120, 30], [-45, 0, 200]] as [number, number, number][]) {
      const back = plateAngles(fromPlateAngles(angles));
      back.forEach((r, i) => expect((((r - angles[i]!) % 360) + 540) % 360 - 180).toBeCloseTo(0, 0));
    }
  });

  it("turns, grows and mirrors a volume with its part", () => {
    const at = (p: Partial<Placement>) => {
      const placement = place(p);
      const fp = footprint(positions, orientMatrix(report, placement));
      const m = new Matrix4().fromArray(volumeMatrix({ placement, footprint: fp }, { report, offset: [5, 0, 1], rotation: [0, 0, 0], scale: [1, 1, 1] }).elements);
      const c = new Vector3(10, 5, 2).applyMatrix4(m);
      return [c.x - 100, c.y - 100, c.z - fp.lift].map((n) => Math.round(n * 1e6) / 1e6 + 0);
    };
    expect(at({ rotation: [0, 0, 90] })).toEqual([0, 5, 1]);
    expect(at({ scale: 2 })).toEqual([10, 0, 2]);
    expect(at({ axes: [-1, 1, 1] })).toEqual([-5, 0, 1]);
  });

  it("attaches straight on the plate to a turned part, and takes it off again", () => {
    const placement = place({ rotation: [30, -50, 70], scale: 2.5 });
    const straight = { offset: [3, 4, 12], rotation: [0, 0, 0], scale: [1, 1, 1] } as const;
    const attached = attachTo(placement, { offset: [3, 4, 12], rotation: [0, 0, 0], scale: [1, 1, 1] });
    expect(attached.scale).toEqual([0.4, 0.4, 0.4]);
    const back = detachFrom(placement, attached);
    for (const k of ["offset", "rotation", "scale"] as const) back[k].forEach((n, i) => expect(n).toBeCloseTo(straight[k][i]!, 2));
  });

  it("counts attached parts in the room taken and in what rests on the bed", () => {
    const whole = withAttached({ positions, indices: new Uint32Array([0, 1, 2]) }, report, [
      { report, mesh: { positions, indices: new Uint32Array([0, 1, 2]) }, offset: [0, 0, 4], rotation: [0, 0, 0], scale: [1, 1, 1] },
    ]);
    expect([...whole.indices]).toEqual([0, 1, 2, 8, 9, 10]);
    const up = footprint(whole.positions, orientMatrix(report, place()));
    expect([up.lift, up.height]).toEqual([2, 8]);
    // Turned over it rests on the attached one.
    expect(footprint(whole.positions, orientMatrix(report, place({ rotation: [180, 0, 0] }))).lift).toBeCloseTo(6);
  });

  it("centers the footprint and rests on the bed", () => {
    const fp = footprint(positions, orientMatrix(report, place()));
    expect(fp.minX).toBeCloseTo(-10);
    expect(fp.maxY).toBeCloseTo(5);
    expect(fp.lift).toBeCloseTo(2);
    expect(fp.height).toBeCloseTo(4);
  });

  it("uses the real vertices after rotation", () => {
    const fp = footprint(positions, orientMatrix(report, place({ rotation: [90, 0, 0] })));
    // Standing up: the 10 mm side is now the height.
    expect(fp.height).toBeCloseTo(10);
    expect(fp.maxY - fp.minY).toBeCloseTo(4);
  });

  it("scales uniformly", () => {
    const fp = footprint(positions, orientMatrix(report, place({ scale: 2 })));
    expect(fp.maxX - fp.minX).toBeCloseTo(40);
  });

  it("scales each axis and mirrors with a negative factor", () => {
    const fp = footprint(positions, orientMatrix(report, place({ axes: [1.5, 1, 2] })));
    expect(fp.maxX - fp.minX).toBeCloseTo(30);
    expect(fp.height).toBeCloseTo(8);
    const mirrored = orientMatrix(report, place({ axes: [-1, 1, 1] }));
    expect(mirrored.determinant()).toBeLessThan(0);
    expect(footprint(positions, mirrored).maxX - footprint(positions, mirrored).minX).toBeCloseTo(20);
  });

  it("builds a matrix that puts the lowest point on z = 0 at the chosen spot", () => {
    const p = place({ x: 50, y: 60 });
    const orient = orientMatrix(report, p);
    const fp = footprint(positions, orient);
    const m = placementMatrix(orient, p, fp).elements;
    // Corner (0, 0, 0) → (50 - 10, 60 - 5, 0)
    expect(m[12]! + 0).toBeCloseTo(40);
    expect(m[13]! + 0).toBeCloseTo(55);
    expect(m[14]! + 0).toBeCloseTo(0);
  });

  it("flags objects off the bed or too tall", () => {
    const fp = footprint(positions, orientMatrix(report, place()));
    expect(checkFit(place(), fp, [260, 260], 260)).toBeNull();
    expect(checkFit(place({ x: 255 }), fp, [260, 260], 260)).toBe("outsideBed");
    expect(checkFit(place(), { ...fp, height: 300 }, [260, 260], 260)).toBe("tooTall");
  });

  it("packs as many copies as fit, in rows", () => {
    const fp = { minX: -10, maxX: 10, minY: -10, maxY: 10, lift: 0, height: 5 };
    // 20 mm squares with 5 mm gaps on a 100 mm bed: 4 per row (0,25,50,75 → ends at 95), 4 rows.
    const spots = packSpots(fp, [], [100, 100]);
    expect(spots).toHaveLength(16);
    expect(spots[0]).toEqual({ x: 10, y: 10 });
    // A part already in the corner takes its place.
    expect(packSpots(fp, [{ minX: 0, maxX: 20, minY: 0, maxY: 20 }], [100, 100])).toHaveLength(15);
    expect(packSpots(fp, [], [100, 100], 5, 3)).toHaveLength(3);
  });

  it("scales a part up to the biggest size the printer takes", () => {
    const fp = { minX: -10, maxX: 10, minY: -5, maxY: 5, lift: 0, height: 20 };
    // Width limits: (260 - 10) / 20 = 12.5; height would allow 13.
    expect(fitScale(place(), fp, [260, 260], 260)).toBeCloseTo(12.5 * 0.999);
    expect(fitScale(place(), { ...fp, height: 40 }, [260, 260], 260)).toBeCloseTo(6.5 * 0.999);
  });

  it("rotates a footprint +90° around Z in O(1) matching full vertex scan", () => {
    const asymmetric = new Float32Array([0, 0, 0, 24, 0, 0, 24, 10, 0, 0, 10, 0, 0, 0, 6, 24, 0, 6, 24, 10, 6, 0, 10, 6]);
    const asymReport = { bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 24, y: 10, z: 6 } } } as MeshReport;
    const fp0 = footprint(asymmetric, orientMatrix(asymReport, place({ rotation: [0, 0, 0] })));
    const fp90Fast = rotateFootprint90(fp0);
    const fp90Exact = footprint(asymmetric, orientMatrix(asymReport, place({ rotation: [0, 0, 90] })));
    expect(fp90Fast.minX).toBeCloseTo(fp90Exact.minX, 3);
    expect(fp90Fast.maxX).toBeCloseTo(fp90Exact.maxX, 3);
    expect(fp90Fast.minY).toBeCloseTo(fp90Exact.minY, 3);
    expect(fp90Fast.maxY).toBeCloseTo(fp90Exact.maxY, 3);
    expect(fp90Fast.lift).toBeCloseTo(fp90Exact.lift, 3);
    expect(fp90Fast.height).toBeCloseTo(fp90Exact.height, 3);
  });

  it("finds a free spot next to existing objects", () => {
    const fp = footprint(positions, orientMatrix(report, place()));
    expect(findFreeSpot(fp, [], [260, 260])).toEqual({ x: 130, y: 130 });
    const spot = findFreeSpot(fp, [{ minX: 120, maxX: 140, minY: 125, maxY: 135 }], [260, 260]);
    const box = { minX: spot.x + fp.minX, maxX: spot.x + fp.maxX, minY: spot.y + fp.minY, maxY: spot.y + fp.maxY };
    const clear = box.maxX <= 115 || box.minX >= 145 || box.maxY <= 120 || box.minY >= 140;
    expect(clear).toBe(true);
  });
});

describe("layOnFace", () => {
  it("lays the slope of a stretched and mirrored part flat", () => {
    // A 45° face once the part is twice as wide and mirrored: two of its edges, as they stand.
    const n = stretchedNormal({ x: 1, y: 0, z: 1 }, [-2, 1, 1]);
    expect(n.x * -2 * 1 + n.z * -1).toBeCloseTo(0, 6);
    expect(n.x).toBeLessThan(0);
    expect(n.z).toBeGreaterThan(0);
  });

  it("turns a side face down", () => {
    // Face pointing +X lies down after -90° (or equivalent) around Y.
    const r = layOnFace([0, 0, 0], new Vector3(1, 0, 0));
    const q = new Matrix4().makeRotationFromEuler(new Euler((r[0] * Math.PI) / 180, (r[1] * Math.PI) / 180, (r[2] * Math.PI) / 180, "XYZ"));
    const down = new Vector3(1, 0, 0).applyMatrix4(q);
    expect(down.z).toBeCloseTo(-1, 5);
  });

  it("keeps a part that already rests on that face", () => {
    expect(layOnFace([0, 0, 0], new Vector3(0, 0, -1))).toEqual([0, 0, 0]);
  });
});

describe("arrange", () => {
  const fp = (s: number) => ({ minX: -s / 2, maxX: s / 2, minY: -s / 2, maxY: s / 2, lift: 0, height: s });
  const obj = (id: number, s: number) => ({ id, placement: { x: 0, y: 0, rotation: [0, 0, 0] as [number, number, number], scale: 1 }, footprint: fp(s) });

  it("puts the biggest part in the center and keeps the rest apart", () => {
    const placed = arrange([obj(1, 10), obj(2, 50), obj(3, 10)], [200, 200]);
    const big = placed.find((p) => p.id === 2)!;
    expect([big.placement.x, big.placement.y]).toEqual([100, 100]);
    const boxes = placed.map((p) => {
      const s = p.id === 2 ? 50 : 10;
      return { minX: p.placement.x - s / 2, maxX: p.placement.x + s / 2, minY: p.placement.y - s / 2, maxY: p.placement.y + s / 2 };
    });
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const overlap = a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
        expect(overlap).toBe(false);
      }
  });
});

describe("auto orient", () => {
  it("picks the side with the most flat area", () => {
    // A thin 20 x 10 x 2 plate standing on its 10 x 2 end: the big 20 x 10 faces face ±X.
    const p = new Float32Array([0, 0, 0, 2, 0, 0, 2, 10, 0, 0, 10, 0, 0, 0, 20, 2, 0, 20, 2, 10, 20, 0, 10, 20]);
    const idx = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
    const n = bestBaseNormal(p, idx)!;
    expect(Math.abs(n.x)).toBeCloseTo(1);
    expect(bestBaseNormal(new Float32Array(), new Uint32Array())).toBeNull();
  });
});

describe("scaleToFit and arrangeAcrossPlates", () => {
  const fp = (w: number, d: number, h: number) => ({ minX: -w / 2, maxX: w / 2, minY: -d / 2, maxY: d / 2, lift: 0, height: h });

  it("computes uniform scale factor when object exceeds bed or maxHeight", () => {
    expect(scaleToFit(fp(50, 50, 50), [250, 250], 250, 2)).toBe(1);
    expect(scaleToFit(fp(500, 100, 50), [254, 254], 250, 2)).toBe(0.5);
    expect(scaleToFit(fp(50, 50, 500), [250, 250], 252, 2)).toBe(0.5);
  });

  it("splits overflowing objects across multiple plates", () => {
    const item = (id: number, size: number) => ({
      id,
      placement: { x: 0, y: 0, rotation: [0, 0, 0] as [number, number, number], scale: 1 },
      footprint: fp(size, size, 10),
    });
    const packed = arrangeAcrossPlates([item(1, 140), item(2, 140), item(3, 140)], [200, 200], 6);
    const platesUsed = new Set(packed.map((p) => p.plate));
    expect(platesUsed.size).toBe(3);
  });
});

describe("partsOnPlate", () => {
  const fp = { minX: -10, maxX: 10, minY: -10, maxY: 10, lift: 0, height: 20 };
  const at = (x: number, y: number, height = 20) => ({
    placement: { x, y, rotation: [0, 0, 0] as [number, number, number], scale: 1 },
    footprint: { ...fp, height },
  });

  it("slices only the parts that fit inside the plate", () => {
    const inside = at(50, 50);
    const off = at(400, 50);
    const poking = at(5, 50);
    const tall = at(100, 100, 300);
    const r = partsOnPlate([inside, off, poking, tall], [200, 200], 250);
    expect(r.inside).toEqual([inside]);
    expect(r.outside).toEqual([off, poking, tall]);
  });
});

// Helper: builds an outward-facing box mesh (12 triangles) from min/max coordinates.
function makeBoxMesh(minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number, vOffset = 0) {
  const verts = [
    minX, minY, minZ, maxX, minY, minZ, maxX, maxY, minZ, minX, maxY, minZ,
    minX, minY, maxZ, maxX, minY, maxZ, maxX, maxY, maxZ, minX, maxY, maxZ,
  ];
  const tris = [
    // bottom (-Z)
    0, 2, 1, 0, 3, 2,
    // top (+Z)
    4, 5, 6, 4, 6, 7,
    // front (-Y)
    0, 1, 5, 0, 5, 4,
    // right (+X)
    1, 2, 6, 1, 6, 5,
    // back (+Y)
    2, 3, 7, 2, 7, 6,
    // left (-X)
    3, 0, 4, 3, 4, 7,
  ].map((i) => i + vOffset);
  return { verts, tris };
}

describe("overhang-aware auto orient and max copy packing", () => {
  it("flips an overhanging T-cap flat onto the bed to eliminate supports", () => {
    // Narrow stem at bottom + wide overhang cap at top (huge downward ceiling at z=20).
    // Omit the stem's hidden top cap (shared seam with the wide cap) so it represents a true shell.
    const stem = makeBoxMesh(-5, 5, -5, 5, 0, 20, 0);
    const stemOuterTris = stem.tris.filter((_, idx) => Math.floor(idx / 3) !== 2 && Math.floor(idx / 3) !== 3);
    const cap = makeBoxMesh(-25, 25, -25, 25, 20, 24, 8);
    const positions = new Float32Array([...stem.verts, ...cap.verts]);
    const indices = new Uint32Array([...stemOuterTris, ...cap.tris]);

    const upright = analyzeMeshPrintability(positions, indices, place({ rotation: [0, 0, 0] }));
    expect(upright.needsSupports).toBe(true);
    expect(upright.overhangAreaMm2).toBeGreaterThan(2000);

    const best = bestBaseNormal(positions, indices)!;
    // Best direction is +Z pointing down (flipping upside down so the wide flat cap rests on the bed).
    expect(best.z).toBeGreaterThan(0.95);
    const flipped = analyzeMeshPrintability(positions, indices, place({ rotation: layOnFace([0, 0, 0], best) }));
    expect(flipped.needsSupports).toBe(false);
  });

  it("repacks the original and uses 0°/90° Z-rotation to fit maximum copies", () => {
    // 120×120 part on 250×250 bed: centered single part blocked all copies, repacking fits 4 total!
    const fp120 = { minX: -60, maxX: 60, minY: -60, maxY: 60, lift: 0, height: 10 };
    const packed4 = packMaxCopies(fp120, fp120, [], [250, 250], 4);
    expect(packed4.copies).toHaveLength(3);
    expect(packed4.original).toBeDefined();

    // 115×55 part on 250×180 bed: mixing 0° and 90° Z-rotation fits strictly more copies than fixed 0°.
    const fp0 = { minX: -57.5, maxX: 57.5, minY: -27.5, maxY: 27.5, lift: 0, height: 10 };
    const fp90 = { minX: -27.5, maxX: 27.5, minY: -57.5, maxY: 57.5, lift: 0, height: 10 };
    const mixed = packMaxCopies(fp0, fp90, [], [250, 180], 4);
    expect(1 + mixed.copies.length).toBeGreaterThanOrEqual(6);
  });

  it("packs multiple large parts side-by-side and stages overflow outside the bed without overlap", () => {
    const bed: [number, number] = [260, 260];
    const mk = (id: number, w: number, d: number) => ({
      id,
      placement: { x: 130, y: 130, rotation: [0, 0, 0] as [number, number, number], scale: 1 },
      footprint: { minX: -w / 2, maxX: w / 2, minY: -d / 2, maxY: d / 2, lift: 0, height: 10 },
    });

    type TestFp = { minX: number; maxX: number; minY: number; maxY: number; lift: number; height: number };
    const overlaps = (a: { placement: Placement; footprint: TestFp }, b: { placement: Placement; footprint: TestFp }) => {
      const aMinX = a.placement.x + a.footprint.minX;
      const aMaxX = a.placement.x + a.footprint.maxX;
      const aMinY = a.placement.y + a.footprint.minY;
      const aMaxY = a.placement.y + a.footprint.maxY;
      const bMinX = b.placement.x + b.footprint.minX;
      const bMaxX = b.placement.x + b.footprint.maxX;
      const bMinY = b.placement.y + b.footprint.minY;
      const bMaxY = b.placement.y + b.footprint.maxY;
      return aMinX < bMaxX - 1e-4 && aMaxX > bMinX + 1e-4 && aMinY < bMaxY - 1e-4 && aMaxY > bMinY + 1e-4;
    };

    // 1) Two large parts (150x150 + 100x100) fit cleanly side-by-side inside a 260x260 bed.
    const two = arrangeSmart([mk(1, 150, 150), mk(2, 100, 100)], bed, 5);
    expect(two).toHaveLength(2);
    expect(overlaps(two[0]!, two[1]!)).toBe(false);
    for (const p of two) {
      expect(checkFit(p.placement, p.footprint, bed, 260)).toBeNull();
    }

    // 2) Five 140x140 parts: 1 fits inside the bed, 4 stage neatly outside the right edge with zero overlap.
    const five = arrangeSmart([mk(1, 140, 140), mk(2, 140, 140), mk(3, 140, 140), mk(4, 140, 140), mk(5, 140, 140)], bed, 5);
    expect(five).toHaveLength(5);
    for (let i = 0; i < five.length; i++) {
      for (let j = i + 1; j < five.length; j++) {
        expect(overlaps(five[i]!, five[j]!)).toBe(false);
      }
    }
    const inside = five.filter((p) => checkFit(p.placement, p.footprint, bed, 260) === null);
    const outside = five.filter((p) => checkFit(p.placement, p.footprint, bed, 260) !== null);
    expect(inside).toHaveLength(1);
    expect(outside).toHaveLength(4);
    for (const p of outside) {
      expect(p.placement.x + p.footprint.minX).toBeGreaterThanOrEqual(bed[0]);
    }
  });
});

describe("places the printer cannot reach", () => {
  // The X1 Carbon's cutter corner, and the strip the main nozzle of an H2D does not reach.
  const cutter = bedOf({ bedSize: [256, 256], blocked: [[0, 0, 18, 28]] });
  const strip = bedOf({ bedSize: [350, 320], blocked: [[0, 0, 25, 320]] });
  const box = (w: number, d: number) => ({ minX: -w / 2, maxX: w / 2, minY: -d / 2, maxY: d / 2, lift: 0, height: 10 });
  const clear = (x: number, y: number, fp: ReturnType<typeof box>, bed: typeof cutter) => checkFit(place({ x, y }), fp, bed, 250) === null;

  it("counts a part over them as off the plate", () => {
    expect(checkFit(place({ x: 15, y: 15 }), box(20, 20), cutter, 250)).toBe("outsideBed");
    expect(checkFit(place({ x: 30, y: 15 }), box(20, 20), cutter, 250)).toBeNull();
  });

  it("packs copies around them", () => {
    for (const bed of [cutter, strip]) {
      const fp = box(40, 30);
      const { original, copies } = packMaxCopies(fp, rotateFootprint90(fp), [], bed, 4);
      const all = [original!, ...copies];
      expect(all.length).toBeGreaterThan(25);
      for (const s of all) expect(clear(s.x, s.y, s.deltaRz === 90 ? (rotateFootprint90(fp) as typeof fp) : fp, bed)).toBe(true);
    }
  });

  it("arranges and fills without touching them", () => {
    const fp = box(60, 60);
    const parts = Array.from({ length: 12 }, (_, id) => ({ id, placement: place(), footprint: fp }));
    for (const p of arrangeSmart(parts, strip)) expect(clear(p.placement.x, p.placement.y, fp, strip)).toBe(true);
    for (const s of packSpots(box(30, 30), [], cutter)) expect(clear(s.x, s.y, box(30, 30), cutter)).toBe(true);
  });

  it("scales a part to what is left of the bed", () => {
    const k = scaleToFit(box(400, 400), strip, 325);
    expect(clear(175, 160, box(400 * k, 400 * k), strip)).toBe(true);
    expect(k).toBeGreaterThan(0.7);
  });
});

describe("turning parts to pack tighter", () => {
  // A 60 × 6 × 3 mm stick lying 30° across the bed.
  const a = (30 * Math.PI) / 180;
  const stick = new Float32Array(
    [0, 0, 0, 60, 0, 0, 60, 6, 0, 0, 6, 0, 0, 0, 3, 60, 0, 3, 60, 6, 3, 0, 6, 3].flatMap((v, i, all) => {
      if (i % 3 === 2) return [v];
      if (i % 3 === 1) return [];
      const y = all[i + 1]!;
      return [v * Math.cos(a) - y * Math.sin(a), v * Math.sin(a) + y * Math.cos(a)];
    }),
  );
  const xs = [...stick].filter((_, i) => i % 3 === 0);
  const ys = [...stick].filter((_, i) => i % 3 === 1);
  const stickReport = {
    bounds: { min: { x: Math.min(...xs), y: Math.min(...ys), z: 0 }, max: { x: Math.max(...xs), y: Math.max(...ys), z: 3 } },
  } as MeshReport;
  const area = (f: { minX: number; maxX: number; minY: number; maxY: number }) => (f.maxX - f.minX) * (f.maxY - f.minY);

  it("finds the turn that lays the stick along an axis", () => {
    const turns = bestTurns(stick, stickReport, place());
    expect(turns).toHaveLength(2);
    expect(Math.abs(turns[0]!.deltaRz)).toBeCloseTo(30, 0);
    expect(area(turns[0]!.fp)).toBeCloseTo(360, 0);
    expect(area(footprint(stick, orientMatrix(stickReport, place())))).toBeGreaterThan(1000);
  });

  it("leaves a square part alone and a tilted one too", () => {
    expect(bestTurns(positions, report, place())).toEqual([]);
    expect(bestTurns(stick, stickReport, place({ rotation: [90, 0, 0] }))).toEqual([]);
  });

  it("packs sticks that only fit turned", () => {
    const fp = footprint(stick, orientMatrix(stickReport, place()));
    const sticks = [1, 2, 3, 4, 5, 6].map((id) => ({ id, placement: place(), footprint: fp, turns: bestTurns(stick, stickReport, place()) }));
    const placed = arrangeSmart(sticks, [70, 70], 2);
    // Turned along an edge, six 60 × 6 sticks fit a 70 mm bed; lying across, they could not.
    expect(placed.every((p) => p.placement.x + p.footprint.maxX <= 70.001 && p.placement.x + p.footprint.minX >= -0.001)).toBe(true);
    expect(placed.every((p) => p.placement.y + p.footprint.maxY <= 70.001 && p.placement.y + p.footprint.minY >= -0.001)).toBe(true);
    expect(placed.filter((p) => p.placement.rotation[2] !== 0).length).toBeGreaterThanOrEqual(4);
  });
});
