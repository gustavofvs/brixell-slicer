import { t } from "@/i18n";
import { DEFAULT_FLUSH, flushMatrix, type FlushSettings } from "./flush";
import {
  analyzeMeshPrintability,
  arrangeSmart,
  bestBaseNormal,
  checkFit,
  countGreedyToolSwaps,
  downLocalOf,
  estimatePaintedColorBands,
  evaluateOrientationScore,
  footprint,
  layOnFace,
  orientMatrix,
  rotateFootprint90,
  scaleToFit,
  type Footprint,
  type OrientationContext,
  type Placement,
  bedOf,
} from "./geometry";
import { keepsUpright, volumeSlot, type ColorChange, type PlateObject } from "./state";
import { paintedColors } from "./paint";
import { outerMesh, wholeMesh } from "./volumes";
import { AUTO_SUPPORT } from "./simple";
import type { Falls } from "./supportNeed";
import type { MachineInfo, SettingValue } from "./types";

const FILAMENT_AREA_MM2 = Math.PI * 0.875 * 0.875;
const PLA_DENSITY_G_CM3 = 1.24;
const KOBRA4_RETRACT_CREDIT_MM = 34;
const DEFAULT_PURGE_G_PER_SWAP = 0.35;
const PRIME_TOWER_G_PER_SWAP = 0.12;
const SECONDS_PER_ACE_SWAP = 70;
const SUPPORT_FILL_FACTOR = 0.18;
const SUPPORT_GRAMS_PER_SEC = 0.012;

export interface MeshBuffers {
  positions: Float32Array;
  indices: Uint32Array;
}

export interface PreparePerfectOptions {
  slotColors?: readonly string[];
  flush?: FlushSettings;
  colorChanges?: readonly ColorChange[];
  /** Leaves parts too big for the printer at their size (off the plate) instead of shrinking them. */
  keepSize?: boolean;
  /** Which parts would fall without support, from the engine; the triangles guess without it. */
  falls?: Falls;
  /** The parts will be pulled or bent: they lie so that this does not part their layers. */
  strong?: boolean;
  /** Space between parts, mm. */
  gap?: number;
}

export interface PreparePerfectSavings {
  timeSavedMinutes: number;
  filamentSavedGrams: number;
  overhangReductionPct: number;
  adhesionGainPct: number;
  aceSwapsBefore: number;
  aceSwapsAfter: number;
  aceSwapsSaved: number;
}

export interface PreparePerfectReport {
  totalParts: number;
  repaired: number;
  oriented: number;
  scaledToFit: number;
  overflowCount: number;
  supports: "tree" | "off";
  brim: "brim" | "auto";
  savings: PreparePerfectSavings;
  durationMs?: number;
}

export interface PreparePerfectPlan {
  places: { id: number; placement: Placement; footprint: Footprint }[];
  overrides: Record<string, SettingValue>;
  report: Omit<PreparePerfectReport, "repaired">;
}

interface PlateMetrics {
  overhangAreaMm2: number;
  overhangVolumeMm3: number;
  bedContactMm2: number;
  anyNeedsSupports: boolean;
  anyLowAdhesion: boolean;
  aceSwaps: number;
}

function sameRotation(a: [number, number, number], b: [number, number, number]): boolean {
  return Math.abs(a[0] - b[0]) < 0.5 && Math.abs(a[1] - b[1]) < 0.5 && Math.abs(a[2] - b[2]) < 0.5;
}

function scaleTuple(p: Placement): [number, number, number] {
  return [p.scale * (p.axes?.[0] ?? 1), p.scale * (p.axes?.[1] ?? 1), p.scale * (p.axes?.[2] ?? 1)];
}

function estimatePurgeGramsPerSwap(options: PreparePerfectOptions | undefined, maxSlot: number): number {
  const colors = options?.slotColors;
  if (!colors || colors.length < 2 || maxSlot < 2) return DEFAULT_PURGE_G_PER_SWAP;
  const count = Math.min(colors.length, Math.max(2, maxSlot));
  const flush = options?.flush ?? DEFAULT_FLUSH;
  const matrix = flushMatrix(flush, [...colors.slice(0, count)]);
  let sum = 0;
  let pairs = 0;
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) {
      if (i === j) continue;
      sum += matrix[i]?.[j] ?? 0;
      pairs += 1;
    }
  }
  if (pairs === 0) return DEFAULT_PURGE_G_PER_SWAP;
  const avgVolMm3 = (sum / pairs) * (flush.multiplier ?? 1);
  const rawMm = avgVolMm3 / FILAMENT_AREA_MM2;
  const netMm = Math.max(10, rawMm - KOBRA4_RETRACT_CREDIT_MM);
  const netGrams = (netMm * FILAMENT_AREA_MM2 * PLA_DENSITY_G_CM3) / 1000;
  return Math.max(0.05, netGrams + PRIME_TOWER_G_PER_SWAP);
}

function measurePlateMetrics(
  objects: readonly PlateObject[],
  placements: ReadonlyMap<number, { placement: Placement; footprint: Footprint }>,
  meshLookup: (id: number) => MeshBuffers | undefined,
  overhangDeg: number,
  layerHeightMm: number,
  isMulticolorPlate: boolean,
  colorChanges: readonly ColorChange[],
  falls: Falls | undefined,
): PlateMetrics {
  let overhangAreaMm2 = 0;
  let overhangVolumeMm3 = 0;
  let bedContactMm2 = 0;
  let anyNeedsSupports = false;
  let anyLowAdhesion = false;
  let maxZ = 0;

  const objectBands: { obj: PlateObject; bands: Uint32Array }[] = [];

  for (const obj of objects) {
    const placed = placements.get(obj.id);
    if (!placed) continue;
    if (placed.footprint.height > maxZ) maxZ = placed.footprint.height;

    const mesh = meshLookup(obj.id);
    if (!mesh || mesh.positions.length < 9 || mesh.indices.length < 3) continue;

    const outer = outerMesh(obj, meshLookup) ?? mesh;
    const stats = analyzeMeshPrintability(outer.positions, outer.indices, placed.placement, overhangDeg);
    overhangAreaMm2 += stats.overhangAreaMm2;
    overhangVolumeMm3 += stats.overhangVolumeMm3;
    bedContactMm2 += stats.bedContactMm2;
    if (falls?.({ ...obj, placement: placed.placement }) ?? stats.needsSupports) anyNeedsSupports = true;
    if (stats.lowAdhesion) anyLowAdhesion = true;

    if (isMulticolorPlate) {
      const band = estimatePaintedColorBands(
        mesh.positions,
        mesh.indices,
        downLocalOf(placed.placement.rotation),
        scaleTuple(placed.placement),
        obj.filament,
        paintedColors(obj.paint),
        layerHeightMm,
      );
      objectBands.push({ obj, bands: band.layerMasks });
    }
  }

  let aceSwaps = 0;
  if (isMulticolorPlate && maxZ > 0) {
    const rawLayers = Math.max(1, Math.ceil(maxZ / layerHeightMm));
    const maxLayers = 2000;
    const stepZ = rawLayers > maxLayers ? maxZ / maxLayers : layerHeightMm;
    const layerCount = Math.min(rawLayers, maxLayers);
    const plateMasks = new Uint32Array(layerCount);

    for (const { bands } of objectBands) {
      const len = Math.min(layerCount, bands.length);
      for (let i = 0; i < len; i++) {
        plateMasks[i] = plateMasks[i]! | bands[i]!;
      }
    }

    if (colorChanges.length > 0) {
      const sorted = [...colorChanges].sort((a, b) => a.z - b.z);
      for (let i = 0; i < layerCount; i++) {
        if (plateMasks[i] === 0) continue;
        const z = (i + 1) * stepZ;
        let forced: number | undefined;
        for (let c = sorted.length - 1; c >= 0; c--) {
          if (z + 0.005 >= sorted[c]!.z) {
            forced = sorted[c]!.slot;
            break;
          }
        }
        if (forced !== undefined) {
          plateMasks[i] = 1 << Math.max(0, Math.min(30, Math.round(forced) - 1));
        }
      }
    }

    aceSwaps = countGreedyToolSwaps(plateMasks).estimatedSwaps;
  }

  return {
    overhangAreaMm2,
    overhangVolumeMm3,
    bedContactMm2,
    anyNeedsSupports,
    anyLowAdhesion,
    aceSwaps,
  };
}

function estimateOverhead(m: PlateMetrics, purgeGramsPerSwap: number): { grams: number; seconds: number } {
  const supportGrams = m.anyNeedsSupports ? (m.overhangVolumeMm3 * SUPPORT_FILL_FACTOR * PLA_DENSITY_G_CM3) / 1000 : 0;
  const purgeGrams = m.aceSwaps * purgeGramsPerSwap;
  const supportSeconds = supportGrams / SUPPORT_GRAMS_PER_SEC;
  const swapSeconds = m.aceSwaps * SECONDS_PER_ACE_SWAP;
  return { grams: supportGrams + purgeGrams, seconds: supportSeconds + swapSeconds };
}

/**
 * Computes an atomic, collision-free print-preparation plan for the whole plate:
 * 1. Orients every part with multi-criteria scoring (overhang volume, ACE color swaps, bed adhesion, stability).
 * 2. Scales down any oversized part that exceeds the printer volume.
 * 3. Packs all freshly oriented parts side-by-side (`arrangeSmart`), staging overflow outside the bed.
 * 4. Recommends optimal support & brim overrides and estimates time/filament savings.
 */
export function planPerfectPlate(
  objects: readonly PlateObject[],
  meshLookup: (id: number) => MeshBuffers | undefined,
  machine: Pick<MachineInfo, "bedSize" | "blocked" | "maxHeight">,
  currentValues: Record<string, SettingValue>,
  options?: PreparePerfectOptions,
): PreparePerfectPlan {
  const rawAngle = Number(currentValues.support_threshold_angle ?? 45);
  const overhangDeg = Number.isFinite(rawAngle) && rawAngle >= 15 && rawAngle <= 75 ? rawAngle : 45;
  const rawLayerH = Number(currentValues.layer_height ?? 0.2);
  const layerHeightMm = Number.isFinite(rawLayerH) && rawLayerH >= 0.05 && rawLayerH <= 1.0 ? rawLayerH : 0.2;
  const colorChanges = options?.colorChanges ?? [];

  const usedSlots = new Set<number>();
  let maxSlot = 1;
  for (const obj of objects) {
    usedSlots.add(obj.filament);
    if (obj.filament > maxSlot) maxSlot = obj.filament;
    const colors = paintedColors(obj.paint);
    if (colors) {
      for (const [, slot] of colors) {
        usedSlots.add(slot);
        if (slot > maxSlot) maxSlot = slot;
      }
    }
    for (const v of obj.volumes ?? []) {
      const slot = volumeSlot(v) ?? obj.filament;
      usedSlots.add(slot);
      if (slot > maxSlot) maxSlot = slot;
    }
  }
  for (const cc of colorChanges) {
    usedSlots.add(cc.slot);
    if (cc.slot > maxSlot) maxSlot = cc.slot;
  }
  const isMulticolorPlate = usedSlots.size > 1;
  const purgeGramsPerSwap = estimatePurgeGramsPerSwap(options, maxSlot);

  const beforeMap = new Map<number, { placement: Placement; footprint: Footprint }>();
  for (const obj of objects) {
    beforeMap.set(obj.id, { placement: obj.placement, footprint: obj.footprint });
  }
  const beforeMetrics = measurePlateMetrics(
    objects,
    beforeMap,
    meshLookup,
    overhangDeg,
    layerHeightMm,
    isMulticolorPlate,
    colorChanges,
    options?.falls,
  );

  let oriented = 0;
  let scaledToFit = 0;

  const prepared = objects.map((obj) => {
    const mesh = wholeMesh(obj, meshLookup);
    if (!mesh || mesh.positions.length < 9 || mesh.indices.length < 3) {
      return { id: obj.id, report: obj.report, placement: obj.placement, footprint: obj.footprint, footprint90: undefined as Footprint | undefined };
    }

    const ctx: OrientationContext = {
      scale: scaleTuple(obj.placement),
      paintedColors: paintedColors(obj.paint),
      baseFilament: obj.filament,
      isMulticolorPlate,
      layerHeightMm,
      purgeGramsPerSwap,
      strong: options?.strong,
    };

    let nextPlacement: Placement = obj.placement;
    const normal = keepsUpright(obj) ? null : bestBaseNormal(mesh.positions, mesh.indices, overhangDeg, ctx);
    if (normal) {
      const candidateRot = layOnFace([0, 0, 0], normal);
      if (!sameRotation(candidateRot, obj.placement.rotation)) {
        const curScore = evaluateOrientationScore(mesh.positions, mesh.indices, downLocalOf(obj.placement.rotation), overhangDeg, ctx);
        const nextScore = evaluateOrientationScore(mesh.positions, mesh.indices, normal, overhangDeg, ctx);
        if (nextScore + 1e-4 < curScore) {
          nextPlacement = { ...nextPlacement, rotation: candidateRot };
          oriented += 1;
        }
      }
    }

    let nextFootprint = footprint(mesh.positions, orientMatrix(obj.report, nextPlacement));

    // Scale down uniformly if the oriented part still exceeds the printer build volume.
    if (!options?.keepSize && checkFit(nextPlacement, nextFootprint, bedOf(machine), machine.maxHeight)) {
      const dimsScale = scaleToFit(nextFootprint, bedOf(machine), machine.maxHeight, 2);
      if (Number.isFinite(dimsScale) && dimsScale > 0 && dimsScale < 0.999) {
        nextPlacement = { ...nextPlacement, scale: nextPlacement.scale * dimsScale };
        nextFootprint = footprint(mesh.positions, orientMatrix(obj.report, nextPlacement));
        scaledToFit += 1;
      }
    }

    const flatZ = Math.abs(nextPlacement.rotation[0]) < 0.01 && Math.abs(nextPlacement.rotation[1]) < 0.01;
    const footprint90 = flatZ ? rotateFootprint90(nextFootprint) : nextFootprint;

    return {
      id: obj.id,
      report: obj.report,
      placement: nextPlacement,
      footprint: nextFootprint,
      footprint90,
    };
  });

  // Pack strictly using the freshly oriented & scaled footprints (never stale pre-orient state).
  const packed = arrangeSmart(prepared, bedOf(machine), options?.gap ?? 5);
  const places = packed.map(({ id, placement, footprint: fp }) => ({ id, placement, footprint: fp }));

  const afterMap = new Map<number, { placement: Placement; footprint: Footprint }>();
  let overflowCount = 0;
  for (const placed of places) {
    afterMap.set(placed.id, { placement: placed.placement, footprint: placed.footprint });
    if (checkFit(placed.placement, placed.footprint, bedOf(machine), machine.maxHeight)) {
      overflowCount += 1;
    }
  }

  const afterMetrics = measurePlateMetrics(
    objects,
    afterMap,
    meshLookup,
    overhangDeg,
    layerHeightMm,
    isMulticolorPlate,
    colorChanges,
    options?.falls,
  );

  const beforeOverhead = estimateOverhead(beforeMetrics, purgeGramsPerSwap);
  const afterOverhead = estimateOverhead(afterMetrics, purgeGramsPerSwap);

  const overhangReductionPct =
    beforeMetrics.overhangAreaMm2 > 1
      ? Math.max(0, Math.round(((beforeMetrics.overhangAreaMm2 - afterMetrics.overhangAreaMm2) / beforeMetrics.overhangAreaMm2) * 100))
      : 0;
  const adhesionGainPct =
    beforeMetrics.bedContactMm2 > 1
      ? Math.max(0, Math.round(((afterMetrics.bedContactMm2 - beforeMetrics.bedContactMm2) / beforeMetrics.bedContactMm2) * 100))
      : 0;
  const aceSwapsSaved = Math.max(0, beforeMetrics.aceSwaps - afterMetrics.aceSwaps);
  const filamentSavedGrams = Math.max(0, Math.round((beforeOverhead.grams - afterOverhead.grams) * 10) / 10);
  const timeSavedMinutes = Math.max(0, Math.round((beforeOverhead.seconds - afterOverhead.seconds) / 60));

  const chosenByHand = objects.some((o) => (o.paint?.supportEnforce.length ?? 0) > 0 || o.volumes?.some((v) => v.kind === "supportEnforcer"));
  const supported = afterMetrics.anyNeedsSupports || chosenByHand;
  const overrides: Record<string, SettingValue> = afterMetrics.anyNeedsSupports
    ? { ...AUTO_SUPPORT }
    : { enable_support: chosenByHand };

  if (afterMetrics.anyLowAdhesion) {
    overrides.brim_type = "outer_only";
    overrides.brim_width = 8;
  } else {
    overrides.brim_type = "auto_brim";
  }

  return {
    places,
    overrides,
    report: {
      totalParts: objects.length,
      oriented,
      scaledToFit,
      overflowCount,
      supports: supported ? "tree" : "off",
      brim: afterMetrics.anyLowAdhesion ? "brim" : "auto",
      savings: {
        timeSavedMinutes,
        filamentSavedGrams,
        overhangReductionPct,
        adhesionGainPct,
        aceSwapsBefore: beforeMetrics.aceSwaps,
        aceSwapsAfter: afterMetrics.aceSwaps,
        aceSwapsSaved,
      },
    },
  };
}

export function formatPreparePerfectSummary(report: PreparePerfectReport): string {
  return t.toolbar.perfectDone(report);
}
