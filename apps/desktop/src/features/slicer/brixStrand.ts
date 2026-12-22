import { BufferAttribute, BufferGeometry, Vector3 } from "three";

/** Points along the strand and around it. */
const ALONG = 80;
const AROUND = 8;

const point = new Vector3();
const next = new Vector3();
const tangent = new Vector3();
const side = new Vector3();
const lift = new Vector3();
const REFERENCE = new Vector3(0.31, 0.17, 0.93).normalize();

/** A strand of filament: a tube along a curve that changes every frame. */
export class BrixStrand {
  readonly geometry = new BufferGeometry();
  private readonly position = new BufferAttribute(new Float32Array(ALONG * AROUND * 3), 3);
  private readonly normal = new BufferAttribute(new Float32Array(ALONG * AROUND * 3), 3);

  constructor() {
    this.geometry.setAttribute("position", this.position);
    this.geometry.setAttribute("normal", this.normal);
    const index: number[] = [];
    for (let i = 0; i < ALONG - 1; i++)
      for (let j = 0; j < AROUND; j++) {
        const a = i * AROUND + j;
        const b = i * AROUND + ((j + 1) % AROUND);
        index.push(a, b, a + AROUND, b, b + AROUND, a + AROUND);
      }
    this.geometry.setIndex(index);
  }

  /** Shows the stretch of `curve` from `start` to `end` (both 0..1), `thick` wide at each point. */
  update(curve: (out: Vector3, s: number) => void, start: number, end: number, thick: (s: number) => number): void {
    for (let i = 0; i < ALONG; i++) {
      const s = start + (i / (ALONG - 1)) * (end - start);
      curve(point, s);
      curve(next, s + 0.005);
      tangent.subVectors(next, point).normalize();
      // Carries the frame along from point to point, so the tube never twists.
      if (i === 0) side.crossVectors(tangent, REFERENCE);
      else side.addScaledVector(tangent, -side.dot(tangent));
      side.normalize();
      lift.crossVectors(tangent, side);
      const width = thick(s);
      for (let j = 0; j < AROUND; j++) {
        const a = (j / AROUND) * Math.PI * 2;
        const x = side.x * Math.cos(a) + lift.x * Math.sin(a);
        const y = side.y * Math.cos(a) + lift.y * Math.sin(a);
        const z = side.z * Math.cos(a) + lift.z * Math.sin(a);
        this.position.setXYZ(i * AROUND + j, point.x + x * width, point.y + y * width, point.z + z * width);
        this.normal.setXYZ(i * AROUND + j, x, y, z);
      }
    }
    this.position.needsUpdate = true;
    this.normal.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
  }
}
