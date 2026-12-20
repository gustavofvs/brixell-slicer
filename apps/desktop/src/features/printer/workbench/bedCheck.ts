/**
 * Client-side computer vision checker that inspects a camera frame to tell
 * whether the build plate is clear or still has a printed part/object on it.
 *
 * Supports two modes:
 * 1. Calibrated (`reference` saved): compares an 8×6 grid of RGB, luminance-
 *    normalized contrast, and Sobel edge energy against a user-saved clean plate.
 * 2. Heuristic (zero-setup): estimates the plate surface from the median cell
 *    colors and flags contiguous edge + color anomaly clusters.
 */

export interface BedRoi {
  /** Normalized coordinates (0..1) relative to the video frame. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export const DEFAULT_BED_ROI: BedRoi = {
  x: 0.14,
  y: 0.24,
  width: 0.72,
  height: 0.62,
};

export const GRID_COLS = 8;
export const GRID_ROWS = 6;
const SAMPLE_WIDTH = 160;
const SAMPLE_HEIGHT = 90;

export interface CellFeature {
  r: number;
  g: number;
  b: number;
  luma: number;
  edge: number;
  variance: number;
}

export interface BedSignature {
  cols: number;
  rows: number;
  roi: BedRoi;
  meanLuma: number;
  cells: CellFeature[];
  savedAt: string;
}

export type BedStatus = "clear" | "occupied" | "tooDark";

export interface NormalizedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BedCheckResult {
  status: BedStatus;
  mode: "calibrated" | "heuristic";
  confidence: number;
  meanBrightness: number;
  occupiedCells: number;
  totalCells: number;
  boundingBox: NormalizedBox | null;
  regionLabel: string | null;
  checkedAt: string;
}

export interface FramePixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

const REF_PREFIX = "brixell.bedRef.";

export function loadBedReference(printerId: number): BedSignature | null {
  try {
    const raw = localStorage.getItem(`${REF_PREFIX}${printerId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BedSignature;
    if (
      parsed.cols !== GRID_COLS ||
      parsed.rows !== GRID_ROWS ||
      !Array.isArray(parsed.cells) ||
      parsed.cells.length !== GRID_COLS * GRID_ROWS
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveBedReference(printerId: number, sig: BedSignature) {
  try {
    localStorage.setItem(`${REF_PREFIX}${printerId}`, JSON.stringify(sig));
  } catch {
    // Storage blocked: keep calibration in memory only.
  }
}

export function clearBedReference(printerId: number) {
  try {
    localStorage.removeItem(`${REF_PREFIX}${printerId}`);
  } catch {
    // Ignore storage errors.
  }
}

/** Grabs the active `<video>` element inside `container` onto a small canvas. */
export function captureVideoFrame(container: HTMLElement | null): FramePixels | null {
  const video = container?.querySelector("video");
  if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE_WIDTH;
  canvas.height = SAMPLE_HEIGHT;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.drawImage(video, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
    const img = ctx.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
    return { width: img.width, height: img.height, data: img.data };
  } catch {
    return null;
  }
}

function lumaAt(data: Uint8ClampedArray, width: number, x: number, y: number): number {
  const idx = (y * width + x) * 4;
  return 0.299 * (data[idx] ?? 0) + 0.587 * (data[idx + 1] ?? 0) + 0.114 * (data[idx + 2] ?? 0);
}

export function computeGridSignature(frame: FramePixels, roi: BedRoi = DEFAULT_BED_ROI): BedSignature {
  const x0 = Math.max(0, Math.floor(roi.x * frame.width));
  const y0 = Math.max(0, Math.floor(roi.y * frame.height));
  const x1 = Math.min(frame.width, Math.ceil((roi.x + roi.width) * frame.width));
  const y1 = Math.min(frame.height, Math.ceil((roi.y + roi.height) * frame.height));
  const roiW = Math.max(1, x1 - x0);
  const roiH = Math.max(1, y1 - y0);

  const cells: CellFeature[] = [];
  let totalLuma = 0;

  for (let row = 0; row < GRID_ROWS; row++) {
    const cy0 = y0 + Math.floor((row * roiH) / GRID_ROWS);
    const cy1 = y0 + Math.max(cy0 - y0 + 1, Math.floor(((row + 1) * roiH) / GRID_ROWS));
    for (let col = 0; col < GRID_COLS; col++) {
      const cx0 = x0 + Math.floor((col * roiW) / GRID_COLS);
      const cx1 = x0 + Math.max(cx0 - x0 + 1, Math.floor(((col + 1) * roiW) / GRID_COLS));

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumL = 0;
      let sumL2 = 0;
      let sumEdge = 0;
      let count = 0;

      for (let y = cy0; y < cy1; y++) {
        for (let x = cx0; x < cx1; x++) {
          const idx = (y * frame.width + x) * 4;
          const r = frame.data[idx] ?? 0;
          const g = frame.data[idx + 1] ?? 0;
          const b = frame.data[idx + 2] ?? 0;
          const l = 0.299 * r + 0.587 * g + 0.114 * b;
          sumR += r;
          sumG += g;
          sumB += b;
          sumL += l;
          sumL2 += l * l;

          const lx = x > 0 ? lumaAt(frame.data, frame.width, x - 1, y) : l;
          const rx = x + 1 < frame.width ? lumaAt(frame.data, frame.width, x + 1, y) : l;
          const uy = y > 0 ? lumaAt(frame.data, frame.width, x, y - 1) : l;
          const dy = y + 1 < frame.height ? lumaAt(frame.data, frame.width, x, y + 1) : l;
          sumEdge += Math.abs(rx - lx) + Math.abs(dy - uy);
          count++;
        }
      }

      const inv = count > 0 ? 1 / count : 0;
      const meanL = sumL * inv;
      const variance = Math.max(0, sumL2 * inv - meanL * meanL);
      totalLuma += meanL;
      cells.push({
        r: sumR * inv,
        g: sumG * inv,
        b: sumB * inv,
        luma: meanL,
        edge: sumEdge * inv,
        variance,
      });
    }
  }

  return {
    cols: GRID_COLS,
    rows: GRID_ROWS,
    roi,
    meanLuma: cells.length > 0 ? totalLuma / cells.length : 0,
    cells,
    savedAt: new Date().toISOString(),
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2 : (sorted[mid] ?? 0);
}

/** Finds the largest 4-connected cluster of flagged cells. */
function largestCluster(flagged: boolean[]): number[] {
  const visited = new Array<boolean>(flagged.length).fill(false);
  let best: number[] = [];

  for (let i = 0; i < flagged.length; i++) {
    if (!flagged[i] || visited[i]) continue;
    const queue = [i];
    const cluster: number[] = [];
    visited[i] = true;
    while (queue.length > 0) {
      const cur = queue.pop()!;
      cluster.push(cur);
      const r = Math.floor(cur / GRID_COLS);
      const c = cur % GRID_COLS;
      const neighbors = [
        r > 0 ? cur - GRID_COLS : -1,
        r + 1 < GRID_ROWS ? cur + GRID_COLS : -1,
        c > 0 ? cur - 1 : -1,
        c + 1 < GRID_COLS ? cur + 1 : -1,
      ];
      for (const nb of neighbors) {
        if (nb >= 0 && flagged[nb] && !visited[nb]) {
          visited[nb] = true;
          queue.push(nb);
        }
      }
    }
    if (cluster.length > best.length) best = cluster;
  }
  return best;
}

function regionLabelFor(box: NormalizedBox, roi: BedRoi): string {
  const cx = (box.x + box.width / 2 - roi.x) / roi.width;
  const cy = (box.y + box.height / 2 - roi.y) / roi.height;
  const horiz = cx < 0.36 ? "esquerda" : cx > 0.64 ? "direita" : "centro";
  const vert = cy < 0.36 ? "fundo" : cy > 0.64 ? "frente" : "";
  if (horiz === "centro" && !vert) return "no centro da mesa";
  if (!vert) return `à ${horiz} da mesa`;
  if (horiz === "centro") return `na ${vert} da mesa`;
  return `${vert} (${horiz}) da mesa`;
}

export function analyzeBed(
  frame: FramePixels,
  reference: BedSignature | null,
  roi: BedRoi = DEFAULT_BED_ROI,
): BedCheckResult {
  const now = new Date().toISOString();
  const sig = computeGridSignature(frame, roi);
  const meanBrightness = Math.round(sig.meanLuma);
  const totalCells = sig.cells.length;

  if (sig.meanLuma < 22) {
    return {
      status: "tooDark",
      mode: reference ? "calibrated" : "heuristic",
      confidence: 0,
      meanBrightness,
      occupiedCells: 0,
      totalCells,
      boundingBox: null,
      regionLabel: null,
      checkedAt: now,
    };
  }

  const flagged = new Array<boolean>(totalCells).fill(false);
  let mode: "calibrated" | "heuristic";

  if (reference && reference.cells.length === totalCells) {
    mode = "calibrated";
    // Gain factor cancels uniform ambient lighting changes (e.g. cloud passing / lamp dimming).
    const gain = reference.meanLuma > 5 ? sig.meanLuma / reference.meanLuma : 1;
    const clampedGain = Math.max(0.5, Math.min(2.0, gain));

    for (let i = 0; i < totalCells; i++) {
      const cur = sig.cells[i]!;
      const ref = reference.cells[i]!;
      const dr = Math.abs(cur.r - ref.r * clampedGain);
      const dg = Math.abs(cur.g - ref.g * clampedGain);
      const db = Math.abs(cur.b - ref.b * clampedGain);
      const colorDiff = (dr + dg + db) / 3;
      const edgeDiff = Math.abs(cur.edge - ref.edge);
      const varDiff = Math.abs(Math.sqrt(cur.variance) - Math.sqrt(ref.variance));
      const score = colorDiff + edgeDiff * 1.15 + varDiff * 0.65;
      if (score > 26) flagged[i] = true;
    }
  } else {
    mode = "heuristic";
    const medR = median(sig.cells.map((c) => c.r));
    const medG = median(sig.cells.map((c) => c.g));
    const medB = median(sig.cells.map((c) => c.b));
    const medEdge = median(sig.cells.map((c) => c.edge));

    for (let i = 0; i < totalCells; i++) {
      const c = sig.cells[i]!;
      const colorDist = Math.hypot(c.r - medR, c.g - medG, c.b - medB);
      const edgeExcess = Math.max(0, c.edge - medEdge - 10);
      if (colorDist > 38 || edgeExcess > 24 || (colorDist > 26 && c.edge > medEdge + 12)) {
        flagged[i] = true;
      }
    }
  }

  const occupiedCells = flagged.filter(Boolean).length;
  const cluster = largestCluster(flagged);
  const minCluster = mode === "calibrated" ? 2 : 2;
  const occupied = cluster.length >= minCluster;

  if (!occupied) {
    const cleanRatio = 1 - occupiedCells / totalCells;
    const baseConf = mode === "calibrated" ? 96 : 82;
    return {
      status: "clear",
      mode,
      confidence: Math.max(55, Math.min(99, Math.round(baseConf * cleanRatio))),
      meanBrightness,
      occupiedCells,
      totalCells,
      boundingBox: null,
      regionLabel: null,
      checkedAt: now,
    };
  }

  let minCol = GRID_COLS;
  let maxCol = 0;
  let minRow = GRID_ROWS;
  let maxRow = 0;
  for (const idx of cluster) {
    const r = Math.floor(idx / GRID_COLS);
    const c = idx % GRID_COLS;
    if (c < minCol) minCol = c;
    if (c > maxCol) maxCol = c;
    if (r < minRow) minRow = r;
    if (r > maxRow) maxRow = r;
  }

  const boundingBox: NormalizedBox = {
    x: roi.x + (minCol / GRID_COLS) * roi.width,
    y: roi.y + (minRow / GRID_ROWS) * roi.height,
    width: ((maxCol - minCol + 1) / GRID_COLS) * roi.width,
    height: ((maxRow - minRow + 1) / GRID_ROWS) * roi.height,
  };

  const strength = Math.min(1, cluster.length / 8);
  const baseConf = mode === "calibrated" ? 78 : 68;
  const confidence = Math.max(60, Math.min(98, Math.round(baseConf + strength * 19)));

  return {
    status: "occupied",
    mode,
    confidence,
    meanBrightness,
    occupiedCells: cluster.length,
    totalCells,
    boundingBox,
    regionLabel: regionLabelFor(boundingBox, roi),
    checkedAt: now,
  };
}
