/** Lightweight 3D math primitives (column-major 4×4 matrices) so logic modules avoid pulling Three.js into the startup bundle. */

export interface Vec3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export type Mat4Tuple = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
];

export class Vec3 implements Vec3Like {
  constructor(
    public x = 0,
    public y = 0,
    public z = 0,
  ) {}

  clone(): Vec3 {
    return new Vec3(this.x, this.y, this.z);
  }

  normalize(): this {
    const len = Math.hypot(this.x, this.y, this.z);
    if (len > 0) {
      this.x /= len;
      this.y /= len;
      this.z /= len;
    }
    return this;
  }

  dot(other: Vec3Like): number {
    return this.x * other.x + this.y * other.y + this.z * other.z;
  }

  applyQuat(q: Quat): this {
    // v' = v + 2 * (q.xyz × (q.xyz × v + w * v))
    const tx = 2 * (q.y * this.z - q.z * this.y);
    const ty = 2 * (q.z * this.x - q.x * this.z);
    const tz = 2 * (q.x * this.y - q.y * this.x);
    this.x += q.w * tx + (q.y * tz - q.z * ty);
    this.y += q.w * ty + (q.z * tx - q.x * tz);
    this.z += q.w * tz + (q.x * ty - q.y * tx);
    return this;
  }
}

export class Quat {
  constructor(
    public x = 0,
    public y = 0,
    public z = 0,
    public w = 1,
  ) {}

  static fromEulerXYZ(rx: number, ry: number, rz: number): Quat {
    const cx = Math.cos(rx * 0.5);
    const sx = Math.sin(rx * 0.5);
    const cy = Math.cos(ry * 0.5);
    const sy = Math.sin(ry * 0.5);
    const cz = Math.cos(rz * 0.5);
    const sz = Math.sin(rz * 0.5);
    return new Quat(
      sx * cy * cz + cx * sy * sz,
      cx * sy * cz - sx * cy * sz,
      cx * cy * sz + sx * sy * cz,
      cx * cy * cz - sx * sy * sz,
    );
  }

  static betweenUnits(from: Vec3Like, to: Vec3Like): Quat {
    const dot = from.x * to.x + from.y * to.y + from.z * to.z;
    if (dot < -0.999999) {
      // Pick an orthogonal axis to flip 180°.
      let ax = 1;
      let ay = 0;
      const az = 0;
      if (Math.abs(from.x) > 0.9) {
        ax = 0;
        ay = 1;
      }
      const cx = ay * from.z - az * from.y;
      const cy = az * from.x - ax * from.z;
      const cz = ax * from.y - ay * from.x;
      const len = Math.hypot(cx, cy, cz) || 1;
      return new Quat(cx / len, cy / len, cz / len, 0);
    }
    const cx = from.y * to.z - from.z * to.y;
    const cy = from.z * to.x - from.x * to.z;
    const cz = from.x * to.y - from.y * to.x;
    const w = 1 + dot;
    const len = Math.hypot(cx, cy, cz, w) || 1;
    return new Quat(cx / len, cy / len, cz / len, w / len);
  }

  invert(): this {
    this.x = -this.x;
    this.y = -this.y;
    this.z = -this.z;
    return this;
  }

  multiplyLeft(left: Quat): this {
    const ax = left.x;
    const ay = left.y;
    const az = left.z;
    const aw = left.w;
    const bx = this.x;
    const by = this.y;
    const bz = this.z;
    const bw = this.w;
    this.x = aw * bx + ax * bw + ay * bz - az * by;
    this.y = aw * by - ax * bz + ay * bw + az * bx;
    this.z = aw * bz + ax * by - ay * bx + az * bw;
    this.w = aw * bw - ax * bx - ay * by - az * bz;
    return this;
  }

  toEulerXYZ(): [number, number, number] {
    const { x, y, z, w } = this;
    const m00 = 1 - 2 * (y * y + z * z);
    const m01 = 2 * (x * y - z * w);
    const m02 = 2 * (x * z + y * w);
    const m11 = 1 - 2 * (x * x + z * z);
    const m12 = 2 * (y * z - x * w);
    const m21 = 2 * (y * z + x * w);
    const m22 = 1 - 2 * (x * x + y * y);

    const clamped = Math.max(-1, Math.min(1, m02));
    const ry = Math.asin(clamped);
    if (Math.abs(m02) < 0.9999999) {
      return [Math.atan2(-m12, m22), ry, Math.atan2(-m01, m00)];
    }
    return [Math.atan2(m21, m11), ry, 0];
  }
}

export class Mat4 {
  readonly elements: Mat4Tuple;

  constructor(elements?: Mat4Tuple) {
    this.elements = elements ?? [
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ];
  }

  static translation(x: number, y: number, z: number): Mat4 {
    return new Mat4([
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      x, y, z, 1,
    ]);
  }

  static scale(sx: number, sy: number, sz: number): Mat4 {
    return new Mat4([
      sx, 0, 0, 0,
      0, sy, 0, 0,
      0, 0, sz, 0,
      0, 0, 0, 1,
    ]);
  }

  static rotationEulerXYZ(rx: number, ry: number, rz: number): Mat4 {
    const cx = Math.cos(rx);
    const sx = Math.sin(rx);
    const cy = Math.cos(ry);
    const sy = Math.sin(ry);
    const cz = Math.cos(rz);
    const sz = Math.sin(rz);
    // Intrinsic XYZ rotation matrix stored column-major.
    const r00 = cy * cz;
    const r01 = -cy * sz;
    const r02 = sy;
    const r10 = cx * sz + sx * sy * cz;
    const r11 = cx * cz - sx * sy * sz;
    const r12 = -sx * cy;
    const r20 = sx * sz - cx * sy * cz;
    const r21 = sx * cz + cx * sy * sz;
    const r22 = cx * cy;
    return new Mat4([
      r00, r10, r20, 0,
      r01, r11, r21, 0,
      r02, r12, r22, 0,
      0, 0, 0, 1,
    ]);
  }

  multiply(rhs: Mat4): this {
    const a = this.elements;
    const b = rhs.elements;
    const out: number[] = new Array(16);
    for (let col = 0; col < 4; col++) {
      const c4 = col * 4;
      const b0 = b[c4]!;
      const b1 = b[c4 + 1]!;
      const b2 = b[c4 + 2]!;
      const b3 = b[c4 + 3]!;
      out[c4] = a[0]! * b0 + a[4]! * b1 + a[8]! * b2 + a[12]! * b3;
      out[c4 + 1] = a[1]! * b0 + a[5]! * b1 + a[9]! * b2 + a[13]! * b3;
      out[c4 + 2] = a[2]! * b0 + a[6]! * b1 + a[10]! * b2 + a[14]! * b3;
      out[c4 + 3] = a[3]! * b0 + a[7]! * b1 + a[11]! * b2 + a[15]! * b3;
    }
    for (let i = 0; i < 16; i++) this.elements[i] = out[i]!;
    return this;
  }

  determinant(): number {
    const e = this.elements;
    const m00 = e[0]!, m01 = e[4]!, m02 = e[8]!;
    const m10 = e[1]!, m11 = e[5]!, m12 = e[9]!;
    const m20 = e[2]!, m21 = e[6]!, m22 = e[10]!;
    return (
      m00 * (m11 * m22 - m12 * m21) -
      m01 * (m10 * m22 - m12 * m20) +
      m02 * (m10 * m21 - m11 * m20)
    );
  }

  toArray(): Mat4Tuple {
    return [...this.elements] as Mat4Tuple;
  }
}
