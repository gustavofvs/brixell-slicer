import { describe, expect, it } from "vitest";
import {
  analyzeBed,
  averageFrames,
  computeFrameDelta,
  computeGridSignature,
  DEFAULT_BED_ROI,
  SAMPLE_HEIGHT,
  SAMPLE_WIDTH,
  type FramePixels,
} from "./bedCheck";

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

/** Deterministic PRNG (Mulberry32) so synthetic PEI grain noise is repeatable. */
function makeRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeFrame(width: number, height: number, fill: [number, number, number]): FramePixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function makeTexturedPei(
  base: [number, number, number] = [56, 58, 62],
  noiseAmp = 5,
  seed = 1337,
): FramePixels {
  const rng = makeRng(seed);
  const data = new Uint8ClampedArray(SAMPLE_WIDTH * SAMPLE_HEIGHT * 4);
  for (let i = 0; i < SAMPLE_WIDTH * SAMPLE_HEIGHT; i++) {
    const grain = (rng() * 2 - 1) * noiseAmp;
    data[i * 4] = clampByte(base[0] + grain);
    data[i * 4 + 1] = clampByte(base[1] + grain);
    data[i * 4 + 2] = clampByte(base[2] + grain);
    data[i * 4 + 3] = 255;
  }
  return { width: SAMPLE_WIDTH, height: SAMPLE_HEIGHT, data };
}

function addDirectionalGradient(frame: FramePixels, dxAmp: number, dyAmp: number): FramePixels {
  const out = new Uint8ClampedArray(frame.data.length);
  for (let y = 0; y < frame.height; y++) {
    const ny = (y / (frame.height - 1)) * 2 - 1;
    for (let x = 0; x < frame.width; x++) {
      const nx = (x / (frame.width - 1)) * 2 - 1;
      const boost = nx * dxAmp + ny * dyAmp;
      const idx = (y * frame.width + x) * 4;
      out[idx] = clampByte((frame.data[idx] ?? 0) + boost);
      out[idx + 1] = clampByte((frame.data[idx + 1] ?? 0) + boost);
      out[idx + 2] = clampByte((frame.data[idx + 2] ?? 0) + boost);
      out[idx + 3] = 255;
    }
  }
  return { width: frame.width, height: frame.height, data: out };
}

function addSpotlightGlare(
  frame: FramePixels,
  cxNorm: number,
  cyNorm: number,
  radiusNorm: number,
  peakBoost: number,
): FramePixels {
  const out = new Uint8ClampedArray(frame.data.length);
  for (let y = 0; y < frame.height; y++) {
    const ny = y / frame.height;
    for (let x = 0; x < frame.width; x++) {
      const nx = x / frame.width;
      const d2 = ((nx - cxNorm) / radiusNorm) ** 2 + ((ny - cyNorm) / radiusNorm) ** 2;
      const boost = peakBoost * Math.exp(-d2);
      const idx = (y * frame.width + x) * 4;
      out[idx] = clampByte((frame.data[idx] ?? 0) + boost * 0.96);
      out[idx + 1] = clampByte((frame.data[idx + 1] ?? 0) + boost);
      out[idx + 2] = clampByte((frame.data[idx + 2] ?? 0) + boost * 1.05);
      out[idx + 3] = 255;
    }
  }
  return { width: frame.width, height: frame.height, data: out };
}

function cloneFrame(frame: FramePixels): FramePixels {
  return { width: frame.width, height: frame.height, data: new Uint8ClampedArray(frame.data) };
}

function drawRect(frame: FramePixels, x0: number, y0: number, x1: number, y1: number, color: [number, number, number]) {
  for (let y = Math.max(0, y0); y < Math.min(frame.height, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(frame.width, x1); x++) {
      const idx = (y * frame.width + x) * 4;
      frame.data[idx] = color[0];
      frame.data[idx + 1] = color[1];
      frame.data[idx + 2] = color[2];
    }
  }
}

describe("bedCheck vision benchmark suite", () => {
  it("reports tooDark when camera brightness is very low", () => {
    const dark = makeFrame(SAMPLE_WIDTH, SAMPLE_HEIGHT, [8, 8, 10]);
    const res = analyzeBed(dark, null);
    expect(res.status).toBe("tooDark");
    expect(res.meanBrightness).toBeLessThan(22);
  });

  it("reports clear on textured dark PEI with grain noise (heuristic & calibrated)", () => {
    const refPei = makeTexturedPei([58, 60, 65], 6, 101);
    const refSig = computeGridSignature(refPei, DEFAULT_BED_ROI, 130);
    const nextPei = makeTexturedPei([58, 60, 65], 6, 202);

    expect(analyzeBed(nextPei, null).status).toBe("clear");
    const cal = analyzeBed(nextPei, refSig);
    expect(cal.status).toBe("clear");
    expect(cal.mode).toBe("calibrated");
    expect(cal.confidence).toBeGreaterThanOrEqual(85);
  });

  it("ignores strong smooth LED spotlight glare on textured dark PEI", () => {
    const pei = makeTexturedPei([54, 56, 62], 5, 303);
    const glared = addSpotlightGlare(pei, 0.5, 0.55, 0.34, 48);

    const heur = analyzeBed(glared, null);
    expect(heur.status).toBe("clear");

    const refSig = computeGridSignature(glared, DEFAULT_BED_ROI, 130);
    const slightlyBrighter = addSpotlightGlare(makeTexturedPei([62, 64, 70], 5, 304), 0.5, 0.55, 0.34, 54);
    expect(analyzeBed(slightlyBrighter, refSig).status).toBe("clear");
  });

  it("ignores ±40% uniform ambient lighting shift against calibrated reference", () => {
    const refFrame = makeTexturedPei([84, 86, 90], 4, 404);
    const reference = computeGridSignature(refFrame, DEFAULT_BED_ROI);

    const brighter = makeTexturedPei([118, 121, 126], 5, 405);
    const dimmer = makeTexturedPei([50, 52, 54], 3, 406);

    expect(analyzeBed(brighter, reference).status).toBe("clear");
    expect(analyzeBed(dimmer, reference).status).toBe("clear");
  });

  it("ignores uneven side-to-side lighting gradient against calibrated reference", () => {
    const refFrame = makeTexturedPei([80, 82, 86], 4, 505);
    const reference = computeGridSignature(refFrame, DEFAULT_BED_ROI);
    const sideLit = addDirectionalGradient(makeTexturedPei([80, 82, 86], 4, 506), 28, -14);

    expect(analyzeBed(sideLit, reference).status).toBe("clear");
  });

  it("detects a small colored cube at center, left, and front with accurate region labels", () => {
    const refFrame = makeTexturedPei([64, 66, 70], 4, 606);
    const reference = computeGridSignature(refFrame, DEFAULT_BED_ROI);

    const center = cloneFrame(refFrame);
    drawRect(center, 102, 58, 134, 84, [235, 80, 30]);
    const centerRes = analyzeBed(center, reference);
    expect(centerRes.status).toBe("occupied");
    expect(centerRes.boundingBox).not.toBeNull();
    expect(centerRes.regionLabel).toContain("centro");

    const left = cloneFrame(refFrame);
    drawRect(left, 44, 60, 74, 86, [30, 140, 235]);
    const leftRes = analyzeBed(left, reference);
    expect(leftRes.status).toBe("occupied");
    expect(leftRes.regionLabel).toContain("esquerda");

    const front = cloneFrame(refFrame);
    drawRect(front, 104, 88, 136, 110, [40, 200, 90]);
    const frontRes = analyzeBed(front, reference);
    expect(frontRes.status).toBe("occupied");
    expect(frontRes.regionLabel).toContain("frente");
  });

  it("detects a black PLA part on dark PEI via beveled edges and shadow contrast", () => {
    const refFrame = makeTexturedPei([56, 58, 62], 3, 707);
    const reference = computeGridSignature(refFrame, DEFAULT_BED_ROI);

    const withBlackPart = cloneFrame(refFrame);
    // Cast dark shadow + dark body + crisp specular rim bevels.
    drawRect(withBlackPart, 102, 58, 138, 86, [24, 25, 28]);
    drawRect(withBlackPart, 104, 58, 136, 62, [118, 122, 130]); // top bevel highlight
    drawRect(withBlackPart, 104, 62, 106, 84, [96, 100, 108]); // left bevel highlight
    drawRect(withBlackPart, 104, 84, 136, 86, [12, 12, 14]); // base shadow line

    const res = analyzeBed(withBlackPart, reference);
    expect(res.status).toBe("occupied");
    expect(res.boundingBox).not.toBeNull();
    expect(res.regionLabel).toContain("centro");
  });

  it("detects a white PLA part on dark PEI in both calibrated and heuristic modes", () => {
    const clean = makeTexturedPei([58, 60, 64], 4, 808);
    const refSig = computeGridSignature(clean, DEFAULT_BED_ROI);
    const withWhitePart = cloneFrame(clean);
    drawRect(withWhitePart, 100, 56, 136, 86, [238, 240, 244]);

    const heur = analyzeBed(withWhitePart, null);
    const cal = analyzeBed(withWhitePart, refSig);
    expect(heur.status).toBe("occupied");
    expect(heur.mode).toBe("heuristic");
    expect(heur.boundingBox).not.toBeNull();
    expect(cal.status).toBe("occupied");
    expect(cal.mode).toBe("calibrated");
  });

  it("detects thin spaghetti / scattered print scraps across the plate", () => {
    const clean = makeTexturedPei([60, 62, 66], 4, 909);
    const refSig = computeGridSignature(clean, DEFAULT_BED_ROI);
    const messy = cloneFrame(clean);
    // Draw tangled bright filament loops in the middle of the plate.
    for (let i = 0; i < 6; i++) {
      drawRect(messy, 82 + i * 8, 52 + (i % 2) * 4, 132 - i * 3, 55 + (i % 2) * 4, [215, 195, 70]);
      drawRect(messy, 92 + i * 6, 48, 95 + i * 6, 86, [220, 200, 80]);
    }

    expect(analyzeBed(messy, refSig).status).toBe("occupied");
    expect(analyzeBed(messy, null).status).toBe("occupied");
  });

  it("flags an uncentered Kobra 4 bed / white chassis split as misaligned", () => {
    // Reproduce the user's screenshot: dark PEI only in upper-left, bright white chassis below/right.
    const uncentered = makeFrame(SAMPLE_WIDTH, SAMPLE_HEIGHT, [185, 192, 200]);
    // Dark PEI tucked in upper-left corner of the frame
    drawRect(uncentered, 0, 0, 96, 62, [28, 30, 34]);
    // Subtle chassis seam glow
    const glaredUncentered = addSpotlightGlare(uncentered, 0.56, 0.72, 0.25, 36);

    const heur = analyzeBed(glaredUncentered, null);
    expect(heur.status).toBe("misaligned");

    // In calibrated mode against a centered dark PEI plate, the huge shift also returns misaligned.
    const centeredPei = makeTexturedPei([56, 58, 62], 4, 1111);
    const refSig = computeGridSignature(centeredPei, DEFAULT_BED_ROI);
    const cal = analyzeBed(glaredUncentered, refSig);
    expect(cal.status).toBe("misaligned");
  });

  it("suppresses single-frame compression glitches with averageFrames", () => {
    const base = makeTexturedPei([60, 62, 66], 3, 1212);
    const f1 = cloneFrame(base);
    const f2 = cloneFrame(base);
    const glitch = cloneFrame(base);
    drawRect(glitch, 96, 56, 134, 86, [180, 185, 195]);

    const averaged = averageFrames([f1, f2, glitch]);
    // Glitch contribution diluted to ~1/3 intensity.
    const rawDiff = computeFrameDelta(base, glitch);
    const avgDiff = computeFrameDelta(base, averaged);
    expect(avgDiff).toBeLessThan(rawDiff * 0.45);
    const sampleIdx = (70 * SAMPLE_WIDTH + 110) * 4;
    const baseVal = base.data[sampleIdx] ?? 0;
    const glitchBoost = (glitch.data[sampleIdx] ?? 0) - baseVal;
    const avgBoost = (averaged.data[sampleIdx] ?? 0) - baseVal;
    expect(avgBoost).toBeLessThan(glitchBoost * 0.4);
  });

  it("distinguishes moving vs settled frames via computeFrameDelta", () => {
    const a = makeTexturedPei([60, 62, 66], 2, 1313);
    const settled = makeTexturedPei([60, 62, 66], 2, 1314);
    const moved = cloneFrame(a);
    drawRect(moved, 40, 20, 200, 115, [190, 195, 205]);

    expect(computeFrameDelta(a, settled)).toBeLessThan(3);
    expect(computeFrameDelta(a, moved)).toBeGreaterThan(60);
  });
});
