/**
 * The bend of a glass slab, as an image a displacement filter can read: red moves the
 * backdrop sideways, green up and down, and mid gray leaves it alone. The middle of the
 * slab is flat, so text stays readable; only the rounded rim refracts.
 */
export interface LensShape {
  width: number;
  height: number;
  radius: number;
  /** How far in from the edge the glass curves, in pixels. */
  bezel: number;
}

/** Displacement at a point, from -1 to 1 on each axis (0 in the flat middle). */
export function lensVector(x: number, y: number, { width, height, radius, bezel }: LensShape): [number, number] {
  const r = Math.min(radius, width / 2, height / 2);
  const px = x - width / 2;
  const py = y - height / 2;
  const qx = Math.abs(px) - (width / 2 - r);
  const qy = Math.abs(py) - (height / 2 - r);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const depth = r - outside - Math.min(Math.max(qx, qy), 0);
  if (depth >= bezel || depth < 0) return [0, 0];
  let nx = 0;
  let ny = 0;
  if (qx > 0 && qy > 0) {
    nx = (qx / (outside || 1)) * Math.sign(px);
    ny = (qy / (outside || 1)) * Math.sign(py);
  } else if (qx > qy) nx = Math.sign(px);
  else ny = Math.sign(py);
  // Profile of a quarter circle: no bend where the slab is flat, strongest at the rim.
  const t = 1 - depth / bezel;
  const bend = 1 - Math.sqrt(1 - t * t);
  return [-nx * bend, -ny * bend];
}

/** The map as a data URL, at half size: the filter smooths it when it scales up. */
export function lensMap(shape: LensShape): string | null {
  const w = Math.max(1, Math.round(shape.width / 2));
  const h = Math.max(1, Math.round(shape.height / 2));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const image = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [dx, dy] = lensVector((x + 0.5) * 2, (y + 0.5) * 2, shape);
      const i = (y * w + x) * 4;
      image.data[i] = 128 + dx * 127;
      image.data[i + 1] = 128 + dy * 127;
      image.data[i + 2] = 128;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL();
}
