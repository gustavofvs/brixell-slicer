import { describe, expect, it, vi } from "vitest";
import { BackSide, DoubleSide, FrontSide, Mesh, MeshBasicMaterial, Raycaster, SphereGeometry, Vector3 } from "three";
import { closest, corner } from "../paint";
import { createBvhRaycast, trianglesWithin } from "./bvh";

describe("BVH raycast", () => {
  it("matches Three.js Mesh.prototype.raycast across sides and transforms", () => {
    // 100 x 64 segments = ~12,600 triangles (above BVH threshold).
    const geo = new SphereGeometry(15, 100, 64);
    for (const side of [FrontSide, BackSide, DoubleSide] as const) {
      const mat = new MeshBasicMaterial({ side });
      const refMesh = new Mesh(geo, mat);
      refMesh.position.set(12, -7, 25);
      refMesh.rotation.set(0.35, -0.5, 0.8);
      refMesh.scale.set(1.2, 0.85, 1.4);
      refMesh.updateMatrixWorld(true);

      const bvhMesh = new Mesh(geo, mat);
      bvhMesh.position.copy(refMesh.position);
      bvhMesh.rotation.copy(refMesh.rotation);
      bvhMesh.scale.copy(refMesh.scale);
      bvhMesh.updateMatrixWorld(true);
      bvhMesh.raycast = createBvhRaycast(geo);

      const rays: [Vector3, Vector3][] = [
        [new Vector3(12, -7, 80), new Vector3(0, 0, -1)],
        [new Vector3(12, -7, 25), new Vector3(1, 0.2, 0.3).normalize()],
        [new Vector3(100, 100, 100), new Vector3(0, 0, -1)],
      ];

      for (const [origin, dir] of rays) {
        const rc = new Raycaster(origin, dir, 0.1, 200);
        const refHits = rc.intersectObject(refMesh, false);
        const bvhHits = rc.intersectObject(bvhMesh, false);

        if (refHits.length === 0) {
          expect(bvhHits).toHaveLength(0);
          continue;
        }
        expect(bvhHits.length).toBeGreaterThanOrEqual(1);
        expect(bvhHits[0]!.distance).toBeCloseTo(refHits[0]!.distance, 3);
        expect(bvhHits[0]!.point.distanceTo(refHits[0]!.point)).toBeLessThan(1e-2);
        expect(bvhHits[0]!.faceIndex).toBe(refHits[0]!.faceIndex);
        expect(bvhHits[0]!.face!.normal.distanceTo(refHits[0]!.face!.normal)).toBeLessThan(1e-3);
      }
      mat.dispose();
    }
    geo.dispose();
  });

  it("answers raycasts in under 1 ms on a dense 80k-triangle mesh", async () => {
    // 200 x 200 segments = ~79,600 triangles.
    const geo = new SphereGeometry(20, 200, 200);
    const mat = new MeshBasicMaterial({ side: FrontSide });
    const mesh = new Mesh(geo, mat);
    mesh.position.set(100, 100, 20);
    mesh.updateMatrixWorld(true);
    mesh.raycast = createBvhRaycast(geo);

    const rc = new Raycaster();
    // The tree is built in the background; until then the plain raycast answers.
    rc.set(new Vector3(100, 100, 80), new Vector3(0, 0, -1));
    expect(rc.intersectObject(mesh, false)).toHaveLength(1);
    const positions = geo.getAttribute("position").array as Float32Array;
    const data = { positions, indices: new Uint32Array(geo.index!.array) };
    await vi.waitFor(() => expect(trianglesWithin(geo, [0, 0, 20], 2)).not.toBeNull(), 5000);
    const found = trianglesWithin(geo, [0, 0, 20], 2)!.sort((a, b) => a - b);
    expect(found.length).toBeGreaterThan(10);
    // Every triangle the ball touches is there, also those with their middle outside it.
    const at: [number, number, number] = [0, 0, 20];
    for (let t = 0; t < data.indices.length / 3; t++) {
      const q = closest(at, ...corner(data as never, t));
      if (Math.hypot(q[0], q[1], q[2] - 20) <= 2) expect(found).toContain(t);
    }

    // Warm up JIT.
    rc.set(new Vector3(100, 100, 80), new Vector3(0, 0, -1));
    rc.intersectObject(mesh, false);

    const N = 200;
    const t0 = performance.now();
    let hits = 0;
    for (let i = 0; i < N; i++) {
      const x = 90 + (i % 20);
      const y = 90 + Math.floor(i / 20);
      rc.set(new Vector3(x, y, 80), new Vector3(0, 0, -1));
      if (rc.intersectObject(mesh, false).length > 0) hits++;
    }
    const avgMs = (performance.now() - t0) / N;
    expect(hits).toBe(N);
    expect(avgMs).toBeLessThan(1.0);

    mat.dispose();
    geo.dispose();
  });
});
