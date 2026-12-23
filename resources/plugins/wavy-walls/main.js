// A weave changes side after this many millimetres of height.
const BAND = 1.2;

/** Waves that depend on the place and not on the line, so layers line up. */
function waved(points, z, { pattern, depth, length }, bed) {
  const p = brixell.geo.split(points, Math.min(length / 8, 1));
  const n = p.length / 2;
  const closed = Math.hypot(p[0] - p[2 * n - 2], p[1] - p[2 * n - 1]) < 0.001;
  let lean = 0;
  if (pattern === "twist") lean = z / length;
  if (pattern === "weave") lean = Math.floor(z / BAND) % 2 ? 0.5 : 0;
  const wave = (v) => Math.sin(2 * Math.PI * (v / length + lean));
  const out = new Array(2 * n);
  for (let i = 0; i < n; i++) {
    // The points around this one tell where the wall is going.
    const before = i > 0 ? i - 1 : closed ? n - 2 : 0;
    const after = i < n - 1 ? i + 1 : closed ? 1 : n - 1;
    const tx = p[2 * after] - p[2 * before];
    const ty = p[2 * after + 1] - p[2 * before + 1];
    const size = Math.hypot(tx, ty) || 1;
    const [ux, uy] = [tx / size, ty / size];
    const [x, y] = [p[2 * i], p[2 * i + 1]];
    const move = depth * (ux * ux * wave(x) + uy * uy * wave(y));
    out[2 * i] = Math.min(Math.max(x + uy * move, bed[0]), bed[2]);
    out[2 * i + 1] = Math.min(Math.max(y - ux * move, bed[1]), bed[3]);
  }
  return out;
}

brixell.register({
  printModes: {
    waves: {
      layer({ index, z, paths }, { print, settings }) {
        // The first layer has to hold on to the bed.
        if (index === 0 || !paths.some((p) => p.feature === "outerWall")) return;
        return paths.map((p) => {
          // A line that already changes height keeps its own points.
          if (p.feature !== "outerWall" || p.z) return p;
          return { ...p, points: waved(p.points, z, settings, print.bed) };
        });
      },
    },
  },
});
