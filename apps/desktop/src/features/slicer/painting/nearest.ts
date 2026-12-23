/** Finds the nearest of many points fast: they are sorted into the cells of a grid. */
export class NearestPoint {
  private readonly min: [number, number, number];
  private readonly cell: number;
  private readonly dims: [number, number, number];
  private readonly starts: Uint32Array;
  private readonly order: Uint32Array;

  /** `points` is x, y, z after x, y, z. */
  constructor(private readonly points: Float32Array) {
    const n = points.length / 3;
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < points.length; i++) {
      const a = i % 3;
      min[a] = Math.min(min[a]!, points[i]!);
      max[a] = Math.max(max[a]!, points[i]!);
    }
    const size = max.map((m, a) => Math.max(m - min[a]!, 1e-6)) as [number, number, number];
    // Points lie on a surface: about eight per cell the surface crosses. Smaller cells
    // make a place far from all of them slow to answer.
    const across = Math.min(128, Math.max(1, Math.sqrt(n / 24)));
    this.min = min;
    this.cell = Math.max(...size) / across;
    this.dims = size.map((s) => Math.floor(s / this.cell) + 1) as [number, number, number];
    const cells = new Uint32Array(n);
    this.starts = new Uint32Array(this.dims[0] * this.dims[1] * this.dims[2] + 1);
    for (let i = 0; i < n; i++) {
      const c = this.index(this.clamp(points[i * 3]!, 0), this.clamp(points[i * 3 + 1]!, 1), this.clamp(points[i * 3 + 2]!, 2));
      cells[i] = c;
      this.starts[c + 1]!++;
    }
    for (let c = 1; c < this.starts.length; c++) this.starts[c]! += this.starts[c - 1]!;
    const next = this.starts.slice();
    this.order = new Uint32Array(n);
    for (let i = 0; i < n; i++) this.order[next[cells[i]!]!++] = i;
  }

  private index(x: number, y: number, z: number) {
    return x + this.dims[0] * (y + this.dims[1] * z);
  }

  private clamp(v: number, axis: 0 | 1 | 2) {
    return Math.min(this.dims[axis] - 1, Math.max(0, Math.floor((v - this.min[axis]) / this.cell)));
  }

  /** Index of the point nearest to (x, y, z); -1 when there are none. */
  find(x: number, y: number, z: number): number {
    const { points, dims, cell } = this;
    const cx = this.clamp(x, 0);
    const cy = this.clamp(y, 1);
    const cz = this.clamp(z, 2);
    // How far the asked point is outside the grid does not change which cell ring comes next.
    let best = -1;
    let d2 = Infinity;
    const far = Math.max(...dims);
    for (let r = 0; r <= far; r++) {
      for (let k = Math.max(0, cz - r); k <= Math.min(dims[2] - 1, cz + r); k++)
        for (let j = Math.max(0, cy - r); j <= Math.min(dims[1] - 1, cy + r); j++) {
          const shell = Math.abs(k - cz) === r || Math.abs(j - cy) === r;
          // Inside the ring only its two ends are new.
          const step = shell ? 1 : 2 * r;
          for (let i = shell ? Math.max(0, cx - r) : cx - r; i <= Math.min(dims[0] - 1, cx + r); i += step) {
            if (i < 0) continue;
            const c = this.index(i, j, k);
            for (let at = this.starts[c]!; at < this.starts[c + 1]!; at++) {
              const p = this.order[at]!;
              const d = (points[p * 3]! - x) ** 2 + (points[p * 3 + 1]! - y) ** 2 + (points[p * 3 + 2]! - z) ** 2;
              if (d < d2) {
                d2 = d;
                best = p;
              }
            }
          }
        }
      // Anything in the next ring is at least r cells away.
      if (best >= 0 && d2 <= (r * cell) ** 2) break;
    }
    return best;
  }
}
