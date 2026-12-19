/** Variable layer height curves: (z mm, layer height mm) going up. */

export interface Sample {
  z: number;
  h: number;
}

/** Height on `profile` at `z`: straight lines between points, the end values past them. */
export function heightAt(profile: [number, number][], z: number, base: number): number {
  const first = profile[0];
  if (!first) return base;
  if (z <= first[0]) return first[1];
  for (let i = 1; i < profile.length; i++) {
    const [z1, h1] = profile[i]!;
    const [z0, h0] = profile[i - 1]!;
    if (z <= z1) return z1 > z0 ? h0 + ((h1 - h0) * (z - z0)) / (z1 - z0) : h1;
  }
  return profile.at(-1)![1];
}

/** The curve as evenly spaced samples from 0 to `top`, for drawing and brushing. */
export function samples(profile: [number, number][], base: number, top: number, count = 120): Sample[] {
  const n = Math.max(2, count);
  return Array.from({ length: n }, (_, i) => {
    const z = (top * i) / (n - 1);
    return { z, h: heightAt(profile, z, base) };
  });
}

/** Pulls the curve toward height `h` around `z`, strongest at `z` and fading out over `radius` mm. */
export function brush(list: Sample[], z: number, h: number, radius: number, limits: [number, number]): Sample[] {
  const r = Math.max(0.1, radius);
  return list.map((s) => {
    const d = (s.z - z) / r;
    const w = Math.exp(-d * d * 2);
    if (w < 0.01) return s;
    return { z: s.z, h: clamp(s.h + (h - s.h) * w, limits) };
  });
}

/** Averages each sample with its neighbours, evening out steps (Orca's "smooth"). */
export function smooth(list: Sample[], radius = 2): Sample[] {
  return list.map((s, i) => {
    const near = list.slice(Math.max(0, i - radius), i + radius + 1);
    return { z: s.z, h: near.reduce((a, x) => a + x.h, 0) / near.length };
  });
}

/** Back to a profile; none when the curve is the preset's height everywhere. */
export function toProfile(list: Sample[], base: number): [number, number][] | undefined {
  if (list.every((s) => Math.abs(s.h - base) < 1e-4)) return undefined;
  return list.map((s) => [round(s.z, 3), round(s.h, 4)]);
}

/** Layers the curve gives a part `top` mm tall, the first one at `first` mm. */
export function layerCount(profile: [number, number][], base: number, first: number, top: number): number {
  let z = first;
  let n = 1;
  while (z < top - 0.002 && n < 100000) {
    z += Math.max(0.01, heightAt(profile, z + base / 2, base));
    n++;
  }
  return n;
}

const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v));
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
