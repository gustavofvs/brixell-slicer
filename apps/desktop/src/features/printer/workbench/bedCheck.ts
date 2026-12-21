/**
 * Client-side computer vision checker that inspects a camera frame to tell
 * whether the build plate is clear, occupied, too dark, or misaligned.
 *
 * Supports two modes:
 * 1. Calibrated (`version: 2` reference saved at a repeatable centered pose):
 *    fits a 2D robust illumination ratio plane (IRLS) to cancel ambient light
 *    shifts and uneven gradients, then fuses RGB difference, normalized chroma
 *    delta, directional Sobel edge jumps (catching black PLA on black PEI),
 *    and texture variance delta with Canny-style hysteresis clustering.
 * 2. Heuristic (zero-setup): checks for an uncentered bed / chassis split,
 *    fits a 2D robust RGB surface plane across the ROI, and flags contiguous
 *    edge/color/texture anomalies while rejecting smooth LED glare.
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

export const GRID_COLS = 12;
export const GRID_ROWS = 8;
export const SAMPLE_WIDTH = 240;
export const SAMPLE_HEIGHT = 135;
export const SIGNATURE_VERSION = 2;

export interface CellFeature {
  r: number;
  g: number;
  b: number;
  luma: number;
  edge: number;
  edgeH: number;
  edgeV: number;
  variance: number;
}

export interface BedSignature {
  version: number;
  cols: number;
  rows: number;
  roi: BedRoi;
  meanLuma: number;
  cells: CellFeature[];
  centerYMm?: number;
  savedAt: string;
}

export interface BedCheckConfig {
  /** Safely lifts Z, homes XY, and centers Y before inspecting or calibrating. */
  autoPosition: boolean;
  /** Upward Z clearance (mm) sent BEFORE homing XY to avoid hitting parts on the bed. */
  zClearanceMm: number;
  /** Target Y travel (mm) from home (Y=0) to center the plate under the camera. */
  centerYMm: number;
  /** Normalized inspection region of interest inside the video frame. */
  roi: BedRoi;
}

export type BedStatus = "clear" | "occupied" | "tooDark" | "misaligned";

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
  framesUsed?: number;
  positioned?: boolean;
}

export interface FramePixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

const REF_PREFIX = "brixell.bedRef.";
const CFG_PREFIX = "brixell.bedCfg.";

export function defaultBedCheckConfig(bedDepthMm?: number | null): BedCheckConfig {
  const depth = bedDepthMm && bedDepthMm >= 100 && bedDepthMm <= 500 ? bedDepthMm : 260;
  return {
    autoPosition: true,
    zClearanceMm: 100,
    centerYMm: clamp(Math.round(depth / 2), 50, 220),
    roi: { ...DEFAULT_BED_ROI },
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function sanitizeConfig(raw: Partial<BedCheckConfig>, bedDepthMm?: number | null): BedCheckConfig {
  const base = defaultBedCheckConfig(bedDepthMm);
  const roi = raw.roi;
  const validRoi =
    roi &&
    Number.isFinite(roi.x) &&
    Number.isFinite(roi.y) &&
    Number.isFinite(roi.width) &&
    Number.isFinite(roi.height) &&
    roi.width >= 0.2 &&
    roi.height >= 0.2
      ? {
          x: clamp(roi.x, 0, 0.8),
          y: clamp(roi.y, 0, 0.8),
          width: clamp(roi.width, 0.2, 1 - clamp(roi.x, 0, 0.8)),
          height: clamp(roi.height, 0.2, 1 - clamp(roi.y, 0, 0.8)),
        }
      : base.roi;

  return {
    autoPosition: typeof raw.autoPosition === "boolean" ? raw.autoPosition : base.autoPosition,
    zClearanceMm:
      typeof raw.zClearanceMm === "number" && Number.isFinite(raw.zClearanceMm)
        ? clamp(Math.round(raw.zClearanceMm), 50, 150)
        : base.zClearanceMm,
    centerYMm:
      typeof raw.centerYMm === "number" && Number.isFinite(raw.centerYMm)
        ? clamp(Math.round(raw.centerYMm), 50, 220)
        : base.centerYMm,
    roi: validRoi,
  };
}

export function loadBedCheckConfig(printerId: number, bedDepthMm?: number | null): BedCheckConfig {
  try {
    const raw = localStorage.getItem(`${CFG_PREFIX}${printerId}`);
    if (!raw) return defaultBedCheckConfig(bedDepthMm);
    return sanitizeConfig(JSON.parse(raw) as Partial<BedCheckConfig>, bedDepthMm);
  } catch {
    return defaultBedCheckConfig(bedDepthMm);
  }
}

export function saveBedCheckConfig(printerId: number, config: BedCheckConfig): void {
  try {
    localStorage.setItem(`${CFG_PREFIX}${printerId}`, JSON.stringify(sanitizeConfig(config)));
  } catch {
    // Storage blocked: keep configuration in memory only.
  }
}

export function loadBedReference(printerId: number): BedSignature | null {
  try {
    const raw = localStorage.getItem(`${REF_PREFIX}${printerId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BedSignature;
    if (
      parsed.version !== SIGNATURE_VERSION ||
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

/** Returns mean absolute luminance difference (0..255) over a subsampled grid. */
export function computeFrameDelta(a: FramePixels, b: FramePixels): number {
  if (a.width !== b.width || a.height !== b.height || a.data.length !== b.data.length) {
    return 255;
  }
  const stepX = Math.max(1, Math.floor(a.width / 40));
  const stepY = Math.max(1, Math.floor(a.height / 24));
  let sum = 0;
  let count = 0;
  for (let y = 0; y < a.height; y += stepY) {
    for (let x = 0; x < a.width; x += stepX) {
      sum += Math.abs(lumaAt(a.data, a.width, x, y) - lumaAt(b.data, b.width, x, y));
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

/** Computes mean luminance of a frame (fast subsampled pass). */
export function frameMeanLuma(frame: FramePixels): number {
  const stepX = Math.max(1, Math.floor(frame.width / 40));
  const stepY = Math.max(1, Math.floor(frame.height / 24));
  let sum = 0;
  let count = 0;
  for (let y = 0; y < frame.height; y += stepY) {
    for (let x = 0; x < frame.width; x += stepX) {
      sum += lumaAt(frame.data, frame.width, x, y);
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Averages multiple captured frames pixel-wise to eliminate H.264 compression
 * glitches, Agora bitrate shimmer, and LED PWM flicker.
 */
export function averageFrames(frames: FramePixels[]): FramePixels {
  const first = frames[0];
  if (!first) {
    return { width: SAMPLE_WIDTH, height: SAMPLE_HEIGHT, data: new Uint8ClampedArray(SAMPLE_WIDTH * SAMPLE_HEIGHT * 4) };
  }
  const compatible = frames.filter(
    (f) => f.width === first.width && f.height === first.height && f.data.length === first.data.length,
  );
  if (compatible.length <= 1) return first;

  const out = new Uint8ClampedArray(first.data.length);
  const inv = 1 / compatible.length;
  for (let i = 0; i < out.length; i += 4) {
    let r = 0;
    let g = 0;
    let b = 0;
    for (const frame of compatible) {
      r += frame.data[i] ?? 0;
      g += frame.data[i + 1] ?? 0;
      b += frame.data[i + 2] ?? 0;
    }
    out[i] = Math.round(r * inv);
    out[i + 1] = Math.round(g * inv);
    out[i + 2] = Math.round(b * inv);
    out[i + 3] = 255;
  }
  return { width: first.width, height: first.height, data: out };
}

export function computeGridSignature(
  frame: FramePixels,
  roi: BedRoi = DEFAULT_BED_ROI,
  centerYMm?: number,
): BedSignature {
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
      let sumEdgeH = 0;
      let sumEdgeV = 0;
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
          sumEdgeH += Math.abs(rx - lx);
          sumEdgeV += Math.abs(dy - uy);
          count++;
        }
      }

      const inv = count > 0 ? 1 / count : 0;
      const meanL = sumL * inv;
      const variance = Math.max(0, sumL2 * inv - meanL * meanL);
      const edgeH = sumEdgeH * inv;
      const edgeV = sumEdgeV * inv;
      totalLuma += meanL;
      cells.push({
        r: sumR * inv,
        g: sumG * inv,
        b: sumB * inv,
        luma: meanL,
        edge: edgeH + edgeV,
        edgeH,
        edgeV,
        variance,
      });
    }
  }

  return {
    version: SIGNATURE_VERSION,
    cols: GRID_COLS,
    rows: GRID_ROWS,
    roi: { ...roi },
    meanLuma: cells.length > 0 ? totalLuma / cells.length : 0,
    cells,
    ...(centerYMm !== undefined ? { centerYMm } : {}),
    savedAt: new Date().toISOString(),
  };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = clamp(p, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo] ?? 0;
  const frac = idx - lo;
  return (sorted[lo] ?? 0) * (1 - frac) + (sorted[hi] ?? 0) * frac;
}

function median(values: number[]): number {
  return percentile(values, 0.5);
}

export interface IlluminationPlane {
  a: number;
  bx: number;
  by: number;
}

function solveLinear3x3(m: number[][], rhs: number[]): [number, number, number] {
  const a = m.map((row, i) => [...row, rhs[i] ?? 0]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(a[row]?.[col] ?? 0) > Math.abs(a[pivot]?.[col] ?? 0)) pivot = row;
    }
    const tmp = a[col];
    a[col] = a[pivot]!;
    a[pivot] = tmp!;

    const diag = a[col]?.[col] ?? 0;
    if (Math.abs(diag) < 1e-8) return [0, 0, 0];

    for (let j = col; j <= 3; j++) a[col]![j] = (a[col]![j] ?? 0) / diag;
    for (let row = 0; row < 3; row++) {
      if (row === col) continue;
      const factor = a[row]![col] ?? 0;
      for (let j = col; j <= 3; j++) {
        a[row]![j] = (a[row]![j] ?? 0) - factor * (a[col]![j] ?? 0);
      }
    }
  }
  return [a[0]![3] ?? 0, a[1]![3] ?? 0, a[2]![3] ?? 0];
}

function fitWeightedPlane(
  values: number[],
  cols: number,
  rows: number,
  weights: number[],
): IlluminationPlane {
  const m = [
    [1e-4, 0, 0],
    [0, 1e-4, 0],
    [0, 0, 1e-4],
  ];
  const rhs = [0, 0, 0];
  const denomX = Math.max(1, cols - 1);
  const denomY = Math.max(1, rows - 1);

  for (let r = 0; r < rows; r++) {
    const ny = (r / denomY) * 2 - 1;
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const nx = (c / denomX) * 2 - 1;
      const w = weights[idx] ?? 1;
      const v = values[idx] ?? 0;
      m[0]![0]! += w;
      m[0]![1]! += w * nx;
      m[0]![2]! += w * ny;
      m[1]![1]! += w * nx * nx;
      m[1]![2]! += w * nx * ny;
      m[2]![2]! += w * ny * ny;
      rhs[0]! += w * v;
      rhs[1]! += w * nx * v;
      rhs[2]! += w * ny * v;
    }
  }
  m[1]![0] = m[0]![1]!;
  m[2]![0] = m[0]![2]!;
  m[2]![1] = m[1]![2]!;

  const [a, bx, by] = solveLinear3x3(m, rhs);
  return { a, bx, by };
}

function evalPlane(plane: IlluminationPlane, col: number, row: number, cols: number, rows: number): number {
  const nx = (col / Math.max(1, cols - 1)) * 2 - 1;
  const ny = (row / Math.max(1, rows - 1)) * 2 - 1;
  return plane.a + plane.bx * nx + plane.by * ny;
}

/**
 * Fits a 2D linear plane `P(c, r) = a + bx*nx + by*ny` using 2-pass IRLS so
 * foreground objects on the plate do not corrupt the fitted lighting surface.
 */
export function fitIlluminationPlane(
  values: number[],
  cols: number,
  rows: number,
  baseWeights?: number[],
  minScale = 6,
): IlluminationPlane {
  const n = values.length;
  const w1 = baseWeights ? [...baseWeights] : new Array<number>(n).fill(1);
  const first = fitWeightedPlane(values, cols, rows, w1);

  const absRes: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      absRes.push(Math.abs((values[idx] ?? 0) - evalPlane(first, c, r, cols, rows)));
    }
  }
  const mad = median(absRes) * 1.4826;
  const scale = Math.max(minScale, mad * 2.2);

  const w2 = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const res = absRes[i] ?? 0;
    const robust = res > scale * 2.5 ? 0.04 : 1 / (1 + (res / scale) ** 2);
    w2[i] = (w1[i] ?? 1) * robust;
  }
  return fitWeightedPlane(values, cols, rows, w2);
}

/** Finds all 4-connected clusters using hysteresis (seed >= seedThresh, grow >= growThresh). */
function hysteresisClusters(
  scores: number[],
  seedThresh: number,
  growThresh: number,
): number[][] {
  const visited = new Array<boolean>(scores.length).fill(false);
  const clusters: number[][] = [];

  for (let i = 0; i < scores.length; i++) {
    if (visited[i] || (scores[i] ?? 0) < seedThresh) continue;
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
        if (nb >= 0 && !visited[nb] && (scores[nb] ?? 0) >= growThresh) {
          visited[nb] = true;
          queue.push(nb);
        }
      }
    }
    clusters.push(cluster);
  }
  return clusters;
}

function largestRegion(mask: boolean[]): number[] {
  const visited = new Array<boolean>(mask.length).fill(false);
  let best: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || visited[i]) continue;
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
        if (nb >= 0 && mask[nb] && !visited[nb]) {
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

function bboxForCluster(cluster: number[], roi: BedRoi): NormalizedBox {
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
  return {
    x: roi.x + (minCol / GRID_COLS) * roi.width,
    y: roi.y + (minRow / GRID_ROWS) * roi.height,
    width: ((maxCol - minCol + 1) / GRID_COLS) * roi.width,
    height: ((maxRow - minRow + 1) / GRID_ROWS) * roi.height,
  };
}

function detectChassisSplitMisalignment(cells: CellFeature[]): boolean {
  const lumas = cells.map((c) => c.luma);
  const p10 = percentile(lumas, 0.1);
  const p85 = percentile(lumas, 0.85);
  if (p85 - p10 <= 95) return false;

  const brightMask = cells.map((c) => c.luma > 140);
  const brightCount = brightMask.filter(Boolean).length;
  const darkCount = cells.filter((c) => c.luma < 68).length;
  if (brightCount / cells.length < 0.38 || darkCount / cells.length < 0.06) return false;

  const brightRegion = largestRegion(brightMask);
  if (brightRegion.length < 18) return false;

  // Verify the bright region reaches the ROI edge (characteristic of shifted printer chassis).
  let touchesEdge = 0;
  let touchesTop = false;
  let touchesBottom = false;
  let touchesLeft = false;
  let touchesRight = false;
  const brightEdges: number[] = [];
  for (const idx of brightRegion) {
    const r = Math.floor(idx / GRID_COLS);
    const c = idx % GRID_COLS;
    if (r === 0) touchesTop = true;
    if (r === GRID_ROWS - 1) touchesBottom = true;
    if (c === 0) touchesLeft = true;
    if (c === GRID_COLS - 1) touchesRight = true;
    brightEdges.push(cells[idx]?.edge ?? 0);
  }
  if (touchesTop) touchesEdge++;
  if (touchesBottom) touchesEdge++;
  if (touchesLeft) touchesEdge++;
  if (touchesRight) touchesEdge++;

  // Use the median edge energy so the sharp seam between dark PEI and white chassis
  // doesn't mask an otherwise smooth shifted printer carriage.
  const medianBrightEdge = median(brightEdges);
  return touchesEdge >= 2 && medianBrightEdge < 28;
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

  const scores = new Array<number>(totalCells).fill(0);
  const mode: "calibrated" | "heuristic" =
    reference && reference.cells.length === totalCells ? "calibrated" : "heuristic";

  let seedThresh = 28;
  let growThresh = 17;
  let flaggedCount = 0;

  if (mode === "calibrated" && reference) {
    const ratios = sig.cells.map((cur, i) => {
      const refL = Math.max(8, reference.cells[i]?.luma ?? 8);
      return clamp(cur.luma / refL, 0.35, 2.5);
    });
    const ratioPlane = fitIlluminationPlane(ratios, GRID_COLS, GRID_ROWS, undefined, 0.12);

    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const i = r * GRID_COLS + c;
        const cur = sig.cells[i]!;
        const ref = reference.cells[i]!;
        const g = clamp(evalPlane(ratioPlane, c, r, GRID_COLS, GRID_ROWS), 0.45, 2.2);

        const dr = Math.abs(cur.r - ref.r * g);
        const dg = Math.abs(cur.g - ref.g * g);
        const db = Math.abs(cur.b - ref.b * g);
        const colorDiff = (dr + dg + db) / 3;

        const cSum = Math.max(20, cur.r + cur.g + cur.b);
        const rSum = Math.max(20, ref.r + ref.g + ref.b);
        const chromaDiff =
          (Math.abs(cur.r / cSum - ref.r / rSum) +
            Math.abs(cur.g / cSum - ref.g / rSum) +
            Math.abs(cur.b / cSum - ref.b / rSum)) *
          120;

        const sqrtG = Math.sqrt(g);
        const edgeDiff = Math.abs(cur.edge - ref.edge * sqrtG);
        const dirDiff =
          (Math.abs(cur.edgeH - ref.edgeH * sqrtG) + Math.abs(cur.edgeV - ref.edgeV * sqrtG)) * 0.45;
        const stdDiff = Math.abs(Math.sqrt(cur.variance) - Math.sqrt(ref.variance) * g);

        // Strong boost on directional edge jumps so black PLA on black PEI triggers reliably.
        const score = colorDiff + chromaDiff * 0.55 + (edgeDiff + dirDiff) * 1.15 + stdDiff * 0.7;
        scores[i] = score;
        if (score >= seedThresh) flaggedCount++;
      }
    }

    if (flaggedCount / totalCells > 0.65) {
      return {
        status: "misaligned",
        mode,
        confidence: Math.min(97, Math.round(70 + (flaggedCount / totalCells) * 28)),
        meanBrightness,
        occupiedCells: flaggedCount,
        totalCells,
        boundingBox: null,
        regionLabel: null,
        checkedAt: now,
      };
    }
  } else {
    // Zero-setup heuristic mode: first catch glaring shifted bed / chassis split.
    if (detectChassisSplitMisalignment(sig.cells)) {
      const brightCount = sig.cells.filter((c) => c.luma > 140).length;
      return {
        status: "misaligned",
        mode,
        confidence: Math.min(96, Math.round(72 + (brightCount / totalCells) * 25)),
        meanBrightness,
        occupiedCells: brightCount,
        totalCells,
        boundingBox: null,
        regionLabel: null,
        checkedAt: now,
      };
    }

    const rPlane = fitIlluminationPlane(sig.cells.map((c) => c.r), GRID_COLS, GRID_ROWS);
    const gPlane = fitIlluminationPlane(sig.cells.map((c) => c.g), GRID_COLS, GRID_ROWS);
    const bPlane = fitIlluminationPlane(sig.cells.map((c) => c.b), GRID_COLS, GRID_ROWS);

    const baseEdge = percentile(sig.cells.map((c) => c.edge), 0.35);
    const baseStd = percentile(sig.cells.map((c) => Math.sqrt(c.variance)), 0.35);

    seedThresh = 36;
    growThresh = 22;

    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const i = r * GRID_COLS + c;
        const cell = sig.cells[i]!;
        const pr = evalPlane(rPlane, c, r, GRID_COLS, GRID_ROWS);
        const pg = evalPlane(gPlane, c, r, GRID_COLS, GRID_ROWS);
        const pb = evalPlane(bPlane, c, r, GRID_COLS, GRID_ROWS);

        const planeColorDist = Math.hypot(cell.r - pr, cell.g - pg, cell.b - pb);
        const edgeExcess = Math.max(0, cell.edge - baseEdge - 8);
        const stdExcess = Math.max(0, Math.sqrt(cell.variance) - baseStd - 7);

        // Slight rim attenuation reduces false positives from build-plate clips/bezel edges.
        const isBorder = r === 0 || r === GRID_ROWS - 1 || c === 0 || c === GRID_COLS - 1;
        const rimWeight = isBorder ? 0.82 : 1;

        // Smooth LED glare lacks sharp edges: require edge confirmation or very strong contrast.
        let rawScore: number;
        if (edgeExcess >= 10) {
          rawScore = Math.max(planeColorDist * 0.95 + edgeExcess * 1.35 + stdExcess * 0.65, edgeExcess * 1.9);
        } else if (planeColorDist >= 68) {
          rawScore = planeColorDist * 0.85 + stdExcess * 0.6;
        } else if (planeColorDist >= 26 && edgeExcess >= 3) {
          rawScore = planeColorDist * 0.72 + edgeExcess * 1.8 + stdExcess * 0.6;
        } else {
          rawScore = planeColorDist * 0.35 + edgeExcess * 1.1 + stdExcess * 0.35;
        }

        const score = rawScore * rimWeight;
        scores[i] = score;
        if (score >= seedThresh) flaggedCount++;
      }
    }
  }

  const clusters = hysteresisClusters(scores, seedThresh, growThresh).filter((cluster) => {
    if (cluster.length >= 2) return true;
    const only = cluster[0];
    if (only === undefined) return false;
    return (scores[only] ?? 0) >= (mode === "calibrated" ? 48 : 56);
  });

  if (clusters.length === 0) {
    const cleanRatio = 1 - flaggedCount / totalCells;
    const baseConf = mode === "calibrated" ? 96 : 84;
    return {
      status: "clear",
      mode,
      confidence: Math.max(58, Math.min(99, Math.round(baseConf * cleanRatio))),
      meanBrightness,
      occupiedCells: flaggedCount,
      totalCells,
      boundingBox: null,
      regionLabel: null,
      checkedAt: now,
    };
  }

  clusters.sort((a, b) => b.length - a.length);
  const bestCluster = clusters[0]!;
  const allOccupiedCells = clusters.reduce((acc, c) => acc + c.length, 0);
  const boundingBox = bboxForCluster(bestCluster, roi);
  const peakScore = Math.max(...bestCluster.map((idx) => scores[idx] ?? 0));
  const sizeBoost = Math.min(1, bestCluster.length / 8);
  const scoreBoost = Math.min(1, (peakScore - seedThresh) / 45);
  const baseConf = mode === "calibrated" ? 78 : 70;
  const confidence = Math.max(62, Math.min(98, Math.round(baseConf + sizeBoost * 12 + scoreBoost * 8)));

  return {
    status: "occupied",
    mode,
    confidence,
    meanBrightness,
    occupiedCells: allOccupiedCells,
    totalCells,
    boundingBox,
    regionLabel: regionLabelFor(boundingBox, roi),
    checkedAt: now,
  };
}
