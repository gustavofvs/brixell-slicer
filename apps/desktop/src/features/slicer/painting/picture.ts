import { Vector3 } from "three";
import type { MeshData } from "../api";
import type { Turn } from "./swaps";

/** A part seen from the front, once: which triangle each dot shows, so any painting can be coloured in at once. */
export interface PartView {
  width: number;
  height: number;
  /** Triangle under each dot; -1 for the background. */
  tri: Int32Array;
  /** Height over the plate of the surface under each dot, mm. */
  z: Float32Array;
  /** How lit it is, 0 to 1. */
  light: Float32Array;
}

/** The camera of the plate, a little lower: front, right and top of the part. */
const RIGHT = new Vector3(0.86, 0.51, 0).normalize();
const UP = new Vector3(-0.19, 0.32, 0.93).normalize();
const LAMP = new Vector3(0.25, -0.65, 0.72).normalize();

/** Draws the part (turned by `orient`, standing at `lift`) into `width` × `height` dots. */
export function viewOf(mesh: MeshData, orient: Turn, lift: number, width: number, height: number): PartView {
  const { positions, indices } = mesh;
  const e = orient.elements;
  const n = positions.length / 3;
  const toEye = new Vector3().crossVectors(RIGHT, UP).normalize();
  const up = new Vector3().crossVectors(toEye, RIGHT);
  const at = new Float32Array(n * 3);
  const high = new Float32Array(n);
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    const [px, py, pz] = [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!];
    const x = e[0]! * px + e[4]! * py + e[8]! * pz + e[12]!;
    const y = e[1]! * px + e[5]! * py + e[9]! * pz + e[13]!;
    const z = e[2]! * px + e[6]! * py + e[10]! * pz + e[14]!;
    const sx = x * RIGHT.x + y * RIGHT.y + z * RIGHT.z;
    const sy = x * up.x + y * up.y + z * up.z;
    at[i * 3] = sx;
    at[i * 3 + 1] = sy;
    at[i * 3 + 2] = x * toEye.x + y * toEye.y + z * toEye.z;
    high[i] = z + lift;
    x0 = Math.min(x0, sx);
    x1 = Math.max(x1, sx);
    y0 = Math.min(y0, sy);
    y1 = Math.max(y1, sy);
  }
  const scale = Math.min((width - 4) / Math.max(1e-6, x1 - x0), (height - 4) / Math.max(1e-6, y1 - y0));
  const ox = width / 2 - ((x0 + x1) / 2) * scale;
  const oy = height / 2 + ((y0 + y1) / 2) * scale;
  const tri = new Int32Array(width * height).fill(-1);
  const zs = new Float32Array(width * height);
  const light = new Float32Array(width * height);
  const depth = new Float32Array(width * height).fill(-Infinity);
  // A mirrored part has its faces inside out.
  const across = new Vector3(e[0], e[1], e[2]).cross(new Vector3(e[4], e[5], e[6]));
  const side = across.dot(new Vector3(e[8], e[9], e[10])) < 0 ? -1 : 1;
  for (let t = 0; t < indices.length / 3; t++) {
    const [a, b, c] = [indices[t * 3]!, indices[t * 3 + 1]!, indices[t * 3 + 2]!];
    const ax = at[a * 3]! * scale + ox;
    const ay = oy - at[a * 3 + 1]! * scale;
    const bx = at[b * 3]! * scale + ox;
    const by = oy - at[b * 3 + 1]! * scale;
    const cx = at[c * 3]! * scale + ox;
    const cy = oy - at[c * 3 + 1]! * scale;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    // Screen y goes down, so a face towards the eye turns the other way.
    if (area * side >= 0) continue;
    const [da, db, dc] = [at[a * 3 + 2]!, at[b * 3 + 2]!, at[c * 3 + 2]!];
    let lit = -1;
    const top = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
    const bottom = Math.min(height - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
    const left = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
    const right = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
    for (let y = top; y <= bottom; y++)
      for (let x = left; x <= right; x++) {
        const [qx, qy] = [x + 0.5, y + 0.5];
        const wa = ((bx - qx) * (cy - qy) - (by - qy) * (cx - qx)) / area;
        const wb = ((cx - qx) * (ay - qy) - (cy - qy) * (ax - qx)) / area;
        const wc = 1 - wa - wb;
        if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
        const d = wa * da + wb * db + wc * dc;
        const i = y * width + x;
        if (d <= depth[i]!) continue;
        if (lit < 0) lit = lightOn(at, a, b, c, side, toEye, up);
        depth[i] = d;
        tri[i] = t;
        zs[i] = wa * high[a]! + wb * high[b]! + wc * high[c]!;
        light[i] = lit;
      }
  }
  return { width, height, tri, z: zs, light };
}

function lightOn(at: Float32Array, a: number, b: number, c: number, side: number, toEye: Vector3, up: Vector3): number {
  const u = new Vector3(at[b * 3]! - at[a * 3]!, at[b * 3 + 1]! - at[a * 3 + 1]!, at[b * 3 + 2]! - at[a * 3 + 2]!);
  const v = new Vector3(at[c * 3]! - at[a * 3]!, at[c * 3 + 1]! - at[a * 3 + 1]!, at[c * 3 + 2]! - at[a * 3 + 2]!);
  const n = u.cross(v).multiplyScalar(side).normalize();
  // The lamp as the camera sees it.
  const lamp = n.x * LAMP.dot(RIGHT) + n.y * LAMP.dot(up) + n.z * LAMP.dot(toEye);
  return 0.45 + 0.55 * Math.max(0, lamp);
}

/** The view coloured in: `colorAt` gives the colour of a triangle at a height, 0 to 255 each. */
export function colorIn(view: PartView, colorAt: (tri: number, z: number) => readonly [number, number, number]): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(view.tri.length * 4);
  for (let i = 0; i < view.tri.length; i++) {
    const t = view.tri[i]!;
    if (t < 0) continue;
    const [r, g, b] = colorAt(t, view.z[i]!);
    const l = view.light[i]!;
    out[i * 4] = r * l;
    out[i * 4 + 1] = g * l;
    out[i * 4 + 2] = b * l;
    out[i * 4 + 3] = 255;
  }
  return out;
}
