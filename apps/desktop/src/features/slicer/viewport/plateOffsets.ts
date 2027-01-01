/**
 * Where each plate sits, as Orca lays them out: a grid, left to right and
 * then a row further forward, with a gap between sheets. The open plate is
 * kept at the origin (all the editing tools work in its millimetres), so the
 * grid is shifted to put it there.
 */
export function plateOffsets(count: number, open: number, [w, d]: [number, number]): [number, number][] {
  const cols = Math.max(1, Math.ceil(Math.sqrt(count)));
  const gap = Math.max(w, d) * 0.3;
  const at = (i: number): [number, number] => [(i % cols) * (w + gap), -Math.floor(i / cols) * (d + gap)];
  const [ox, oy] = at(open);
  return Array.from({ length: count }, (_, i) => {
    const [x, y] = at(i);
    return [x - ox, y - oy];
  });
}
