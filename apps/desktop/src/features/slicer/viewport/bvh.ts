import { BackSide, BufferGeometry, DoubleSide, FrontSide, Matrix4, Mesh, Ray, Vector3, type Intersection, type Material, type Raycaster } from "three";

const BVH_MIN_TRIANGLES = 4_000;
const LEAF_SIZE = 8;
/** Bigger meshes build their tree in small turns, so opening or painting one never holds the window. */
const BUILD_AT_ONCE = 20_000;
const TURN_MS = 6;

interface MeshBvh {
  /** Flat node AABBs: [minX, minY, minZ, maxX, maxY, maxZ] per node. */
  bounds: Float32Array;
  /** For inner nodes: left child index (right child is left + 1). For leaves: start offset into `triOrder`. */
  leftOrFirst: Int32Array;
  /** For inner nodes: 0. For leaves: triangle count (> 0). */
  triCount: Int32Array;
  /** Reordered triangle indices referencing the geometry's triangles. */
  triOrder: Uint32Array;
  /** Cached positions & indices for fast intersection. */
  positions: ArrayLike<number>;
  indices: ArrayLike<number> | null;
}

const bvhCache = new WeakMap<BufferGeometry, MeshBvh>();

const invMatrix = new Matrix4();
const localRay = new Ray();
const worldPoint = new Vector3();
const localOrigin = new Vector3();
const localDir = new Vector3();
const hitPoint = new Vector3();

/** Builds the tree, stopping now and then so the caller can take a break. */
function* buildBvh(geometry: BufferGeometry): Generator<void, MeshBvh | null> {
  const posAttr = geometry.getAttribute("position");
  if (!posAttr) return null;
  const positions = posAttr.array as ArrayLike<number>;
  const idxAttr = geometry.getIndex();
  const indices = idxAttr ? (idxAttr.array as ArrayLike<number>) : null;
  const triCountTotal = Math.floor((indices ? indices.length : posAttr.count) / 3);
  if (triCountTotal <= BVH_MIN_TRIANGLES) return null;

  const triOrder = new Uint32Array(triCountTotal);
  const centroids = new Float32Array(triCountTotal * 3);
  for (let t = 0; t < triCountTotal; t++) {
    if (t % 50_000 === 49_999) yield;
    triOrder[t] = t;
    const base = t * 3;
    const i0 = (indices ? indices[base]! : base) * 3;
    const i1 = (indices ? indices[base + 1]! : base + 1) * 3;
    const i2 = (indices ? indices[base + 2]! : base + 2) * 3;
    centroids[base] = (positions[i0]! + positions[i1]! + positions[i2]!) * (1 / 3);
    centroids[base + 1] = (positions[i0 + 1]! + positions[i1 + 1]! + positions[i2 + 1]!) * (1 / 3);
    centroids[base + 2] = (positions[i0 + 2]! + positions[i1 + 2]! + positions[i2 + 2]!) * (1 / 3);
  }

  // Upper bound on nodes for a binary tree over leaves of size LEAF_SIZE.
  const maxNodes = Math.max(2, Math.ceil(triCountTotal / LEAF_SIZE) * 4 + 4);
  const bounds = new Float32Array(maxNodes * 6);
  const leftOrFirst = new Int32Array(maxNodes);
  const triCountArr = new Int32Array(maxNodes);
  let nodeCount = 1; // Node 0 is root.

  const updateNodeBounds = (nodeIdx: number, start: number, count: number) => {
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    const end = start + count;
    for (let i = start; i < end; i++) {
      const t = triOrder[i]!;
      const base = t * 3;
      for (let k = 0; k < 3; k++) {
        const vi = (indices ? indices[base + k]! : base + k) * 3;
        const x = positions[vi]!;
        const y = positions[vi + 1]!;
        const z = positions[vi + 2]!;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (z > maxZ) maxZ = z;
      }
    }
    const b6 = nodeIdx * 6;
    bounds[b6] = minX;
    bounds[b6 + 1] = minY;
    bounds[b6 + 2] = minZ;
    bounds[b6 + 3] = maxX;
    bounds[b6 + 4] = maxY;
    bounds[b6 + 5] = maxZ;
  };

  // Iterative build stack (avoids recursion overflow on skewed meshes).
  const stackNode: number[] = [0];
  const stackStart: number[] = [0];
  const stackCount: number[] = [triCountTotal];

  let handled = 0;
  while (stackNode.length > 0) {
    const nodeIdx = stackNode.pop()!;
    const start = stackStart.pop()!;
    const count = stackCount.pop()!;
    handled += count;
    if (handled > 20_000) {
      handled = 0;
      yield;
    }
    updateNodeBounds(nodeIdx, start, count);

    if (count <= LEAF_SIZE || nodeCount + 2 > maxNodes) {
      leftOrFirst[nodeIdx] = start;
      triCountArr[nodeIdx] = count;
      continue;
    }

    const b6 = nodeIdx * 6;
    const extX = bounds[b6 + 3]! - bounds[b6]!;
    const extY = bounds[b6 + 4]! - bounds[b6 + 1]!;
    const extZ = bounds[b6 + 5]! - bounds[b6 + 2]!;
    const axis = extX >= extY && extX >= extZ ? 0 : extY >= extZ ? 1 : 2;
    const splitPos = (bounds[b6 + axis]! + bounds[b6 + 3 + axis]!) * 0.5;

    // Partition in-place around midpoint along longest axis.
    let i = start;
    let j = start + count - 1;
    while (i <= j) {
      const ci = centroids[triOrder[i]! * 3 + axis]!;
      if (ci < splitPos) {
        i++;
      } else {
        const tmp = triOrder[i]!;
        triOrder[i] = triOrder[j]!;
        triOrder[j] = tmp;
        j--;
      }
    }

    let leftCount = i - start;
    if (leftCount === 0 || leftCount === count) {
      // Degenerate centroid clustering: fall back to equal midpoint split.
      leftCount = count >> 1;
    }

    const leftIdx = nodeCount;
    const rightIdx = nodeCount + 1;
    nodeCount += 2;
    leftOrFirst[nodeIdx] = leftIdx;
    triCountArr[nodeIdx] = 0;

    stackNode.push(rightIdx, leftIdx);
    stackStart.push(start + leftCount, start);
    stackCount.push(count - leftCount, leftCount);
  }

  return {
    bounds: bounds.subarray(0, nodeCount * 6),
    leftOrFirst: leftOrFirst.subarray(0, nodeCount),
    triCount: triCountArr.subarray(0, nodeCount),
    triOrder,
    positions,
    indices,
  };
}

const building = new WeakSet<BufferGeometry>();

/** The tree of a geometry; null while it is being built and for small meshes, which do not need one. */
function readyBvh(geometry: BufferGeometry): MeshBvh | null {
  const existing = bvhCache.get(geometry);
  if (existing) return existing;
  const triangles = (geometry.index?.count ?? geometry.getAttribute("position")?.count ?? 0) / 3;
  if (triangles <= BVH_MIN_TRIANGLES || building.has(geometry)) return null;
  const build = buildBvh(geometry);
  const turn = (until: number): MeshBvh | null => {
    let step = build.next();
    while (!step.done && performance.now() < until) step = build.next();
    if (!step.done) {
      setTimeout(() => turn(performance.now() + TURN_MS), 0);
      return null;
    }
    building.delete(geometry);
    if (step.value) bvhCache.set(geometry, step.value);
    return step.value;
  };
  building.add(geometry);
  if (triangles <= BUILD_AT_ONCE) return turn(Infinity);
  setTimeout(() => turn(performance.now() + TURN_MS), 0);
  return null;
}

/** Triangles whose box is within `radius` of `p`, or null while the tree is not ready: long thin ones count even with their middle far away. */
export function trianglesWithin(geometry: BufferGeometry, p: readonly [number, number, number], radius: number): number[] | null {
  const bvh = readyBvh(geometry);
  if (!bvh) return null;
  const { bounds, leftOrFirst, triCount, triOrder, positions, indices } = bvh;
  const r2 = radius * radius;
  const out: number[] = [];
  const stack = [0];
  while (stack.length > 0) {
    const node = stack.pop()!;
    let away = 0;
    for (let k = 0; k < 3; k++) {
      const gap = Math.max(bounds[node * 6 + k]! - p[k]!, p[k]! - bounds[node * 6 + 3 + k]!, 0);
      away += gap * gap;
    }
    if (away > r2) continue;
    const first = leftOrFirst[node]!;
    const count = triCount[node]!;
    if (count === 0) {
      stack.push(first, first + 1);
      continue;
    }
    for (let i = first; i < first + count; i++) {
      const t = triOrder[i]!;
      const [a, b, c] = [0, 1, 2].map((k) => (indices ? indices[t * 3 + k]! : t * 3 + k) * 3) as [number, number, number];
      let gaps = 0;
      for (let k = 0; k < 3; k++) {
        const [x, y, z] = [positions[a + k]!, positions[b + k]!, positions[c + k]!];
        const gap = Math.max(Math.min(x, y, z) - p[k]!, p[k]! - Math.max(x, y, z), 0);
        gaps += gap * gap;
      }
      if (gaps <= r2) out.push(t);
    }
  }
  return out;
}

function rayAabbDist(
  ox: number,
  oy: number,
  oz: number,
  invDx: number,
  invDy: number,
  invDz: number,
  bounds: Float32Array,
  nodeIdx: number,
  maxT: number,
): number {
  const b6 = nodeIdx * 6;
  const t1 = (bounds[b6]! - ox) * invDx;
  const t2 = (bounds[b6 + 3]! - ox) * invDx;
  const t3 = (bounds[b6 + 1]! - oy) * invDy;
  const t4 = (bounds[b6 + 4]! - oy) * invDy;
  const t5 = (bounds[b6 + 2]! - oz) * invDz;
  const t6 = (bounds[b6 + 5]! - oz) * invDz;

  const tmin = Math.max(Math.min(t1, t2), Math.min(t3, t4), Math.min(t5, t6));
  const tmax = Math.min(Math.max(t1, t2), Math.max(t3, t4), Math.max(t5, t6));

  if (tmax < 0 || tmin > tmax || tmin > maxT) return Infinity;
  return tmin < 0 ? 0 : tmin;
}

const traverseStack = new Int32Array(128);

/**
 * Returns a fast BVH-accelerated `raycast` function for meshes above 4k triangles,
 * matching Three.js intersection fields (`distance`, `point`, `face`, `faceIndex`, `object`).
 * Automatically delegates smaller meshes to `Mesh.prototype.raycast`.
 */
export function createBvhRaycast(geometry: BufferGeometry): Mesh["raycast"] {
  readyBvh(geometry);

  return function bvhRaycast(this: Mesh, raycaster: Raycaster, intersects: Intersection[]) {
    const bvh = readyBvh(geometry);
    if (!bvh) {
      Mesh.prototype.raycast.call(this, raycaster, intersects);
      return;
    }
    const material = (Array.isArray(this.material) ? this.material[0] : this.material) as Material | undefined;
    if (!material) return;
    const side = material.side ?? FrontSide;

    // Transform ray into mesh local space.
    invMatrix.copy(this.matrixWorld).invert();
    localRay.copy(raycaster.ray).applyMatrix4(invMatrix);

    const ox = localRay.origin.x;
    const oy = localRay.origin.y;
    const oz = localRay.origin.z;
    const dx = localRay.direction.x;
    const dy = localRay.direction.y;
    const dz = localRay.direction.z;
    const invDx = dx === 0 ? (ox >= 0 ? -Infinity : Infinity) : 1 / dx;
    const invDy = dy === 0 ? (oy >= 0 ? -Infinity : Infinity) : 1 / dy;
    const invDz = dz === 0 ? (oz >= 0 ? -Infinity : Infinity) : 1 / dz;

    const { bounds, leftOrFirst, triCount, triOrder, positions, indices } = bvh;

    // Precompute world-ray scale factor along local direction for exact near/far clipping.
    localOrigin.copy(localRay.origin);
    localDir.copy(localRay.direction);
    const scaleFactor = worldPoint.copy(localOrigin).add(localDir).applyMatrix4(this.matrixWorld).distanceTo(raycaster.ray.origin);
    if (!(scaleFactor > 0)) return;

    const worldNear = raycaster.near;
    const worldFar = raycaster.far;
    let bestWorldT = worldFar;
    let bestLocalT = Infinity;
    let bestFaceIdx = -1;
    let bestNx = 0;
    let bestNy = 0;
    let bestNz = 0;

    // Check root node first.
    if (rayAabbDist(ox, oy, oz, invDx, invDy, invDz, bounds, 0, Infinity) === Infinity) return;

    let sp = 0;
    traverseStack[sp++] = 0;

    while (sp > 0) {
      const nodeIdx = traverseStack[--sp]!;
      const count = triCount[nodeIdx]!;

      if (count > 0) {
        const first = leftOrFirst[nodeIdx]!;
        const end = first + count;
        for (let i = first; i < end; i++) {
          const triIdx = triOrder[i]!;
          const base = triIdx * 3;
          const i0 = (indices ? indices[base]! : base) * 3;
          const i1 = (indices ? indices[base + 1]! : base + 1) * 3;
          const i2 = (indices ? indices[base + 2]! : base + 2) * 3;

          const ax = positions[i0]!;
          const ay = positions[i0 + 1]!;
          const az = positions[i0 + 2]!;
          const e1x = positions[i1]! - ax;
          const e1y = positions[i1 + 1]! - ay;
          const e1z = positions[i1 + 2]! - az;
          const e2x = positions[i2]! - ax;
          const e2y = positions[i2 + 1]! - ay;
          const e2z = positions[i2 + 2]! - az;

          const px = dy * e2z - dz * e2y;
          const py = dz * e2x - dx * e2z;
          const pz = dx * e2y - dy * e2x;
          const det = e1x * px + e1y * py + e1z * pz;

          if (side === FrontSide && det < 1e-12) continue;
          if (side === BackSide && det > -1e-12) continue;
          if (side === DoubleSide && Math.abs(det) < 1e-12) continue;

          const invDet = 1 / det;
          const tx = ox - ax;
          const ty = oy - ay;
          const tz = oz - az;
          const u = (tx * px + ty * py + tz * pz) * invDet;
          if (u < 0 || u > 1) continue;

          const qx = ty * e1z - tz * e1y;
          const qy = tz * e1x - tx * e1z;
          const qz = tx * e1y - ty * e1x;
          const v = (dx * qx + dy * qy + dz * qz) * invDet;
          if (v < 0 || u + v > 1) continue;

          const localT = (e2x * qx + e2y * qy + e2z * qz) * invDet;
          if (localT < 0) continue;

          hitPoint.set(ox + dx * localT, oy + dy * localT, oz + dz * localT).applyMatrix4(this.matrixWorld);
          const worldT = hitPoint.distanceTo(raycaster.ray.origin);
          if (worldT < worldNear || worldT >= bestWorldT) continue;

          bestWorldT = worldT;
          bestLocalT = localT;
          bestFaceIdx = triIdx;
          bestNx = e1y * e2z - e1z * e2y;
          bestNy = e1z * e2x - e1x * e2z;
          bestNz = e1x * e2y - e1y * e2x;
        }
      } else {
        const left = leftOrFirst[nodeIdx]!;
        const right = left + 1;
        const maxLocalT = bestLocalT < Infinity ? bestLocalT : Infinity;
        const dl = rayAabbDist(ox, oy, oz, invDx, invDy, invDz, bounds, left, maxLocalT);
        const dr = rayAabbDist(ox, oy, oz, invDx, invDy, invDz, bounds, right, maxLocalT);
        if (dl < dr) {
          if (dr < Infinity && sp < traverseStack.length) traverseStack[sp++] = right;
          if (dl < Infinity && sp < traverseStack.length) traverseStack[sp++] = left;
        } else {
          if (dl < Infinity && sp < traverseStack.length) traverseStack[sp++] = left;
          if (dr < Infinity && sp < traverseStack.length) traverseStack[sp++] = right;
        }
      }
    }

    if (bestFaceIdx < 0) return;

    const nLen = Math.hypot(bestNx, bestNy, bestNz) || 1;
    const base = bestFaceIdx * 3;
    const a = indices ? indices[base]! : base;
    const b = indices ? indices[base + 1]! : base + 1;
    const c = indices ? indices[base + 2]! : base + 2;

    const point = new Vector3(ox + dx * bestLocalT, oy + dy * bestLocalT, oz + dz * bestLocalT).applyMatrix4(this.matrixWorld);
    intersects.push({
      distance: bestWorldT,
      point,
      object: this,
      faceIndex: bestFaceIdx,
      face: {
        a,
        b,
        c,
        normal: new Vector3(bestNx / nLen, bestNy / nLen, bestNz / nLen),
        materialIndex: 0,
      },
    });
  };
}
