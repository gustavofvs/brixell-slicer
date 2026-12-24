/** Thingiverse pads photos to a square with white; a card that fills itself with one would show the bars. */

interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface PhotoArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** JPEG leaves near white next to an edge, never this dark. */
const WHITE = 246;
/** A padding row is all white; the first row of a photo is mostly not. */
const PADDING = 0.985;
const PHOTO = 0.5;
/** Less than this share of the side is not worth cutting. */
const LEAST = 0.02;
/** Rows between the bar and the photo that JPEG blurs together. */
const BLUR = 3;

/** How many lines of white start and end the picture along one axis; [0, 0] unless both are bars with a hard edge. */
function bars({ data, width, height }: Pixels, rows: boolean): [number, number] {
  const lines = rows ? height : width;
  const across = rows ? width : height;
  const white = (line: number) => {
    let n = 0;
    for (let i = 0; i < across; i++) {
      const at = 4 * (rows ? line * width + i : i * width + line);
      if (data[at + 3]! > 250 && data[at]! >= WHITE && data[at + 1]! >= WHITE && data[at + 2]! >= WHITE) n++;
    }
    return n / across;
  };
  const from = (at: (i: number) => number) => {
    let n = 0;
    while (n < lines / 2 && white(at(n)) >= PADDING) n++;
    if (n < lines * LEAST || n >= lines / 2) return 0;
    // A part shot on a white table fades in; padding stops at once.
    return white(at(n + BLUR)) <= PHOTO ? n + BLUR : 0;
  };
  const start = from((i) => i);
  const end = from((i) => lines - 1 - i);
  return start > 0 && end > 0 && Math.abs(start - end) <= lines * LEAST + 1 ? [start, end] : [0, 0];
}

/** The photo inside its white padding, or null when it has none. */
export function photoArea(pixels: Pixels): PhotoArea | null {
  const [top, bottom] = bars(pixels, true);
  const [left, right] = top > 0 ? [0, 0] : bars(pixels, false);
  if (top + left === 0) return null;
  return { x: left, y: top, width: pixels.width - left - right, height: pixels.height - top - bottom };
}

/** The picture without its padding; as it came when there is none or it cannot be read here. */
export async function trimPhoto(photo: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== "function") return photo;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(photo);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return photo;
    ctx.drawImage(bitmap, 0, 0);
    const area = photoArea(ctx.getImageData(0, 0, canvas.width, canvas.height));
    if (!area) return photo;
    canvas.width = area.width;
    canvas.height = area.height;
    ctx.drawImage(bitmap, -area.x, -area.y);
    return await new Promise((done) => canvas.toBlob((cut) => done(cut ?? photo), "image/jpeg", 0.92));
  } catch {
    return photo;
  } finally {
    bitmap?.close();
  }
}
