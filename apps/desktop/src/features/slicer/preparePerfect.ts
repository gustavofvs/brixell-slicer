import { t } from "@/i18n/pt-BR";
import {
  analyzeMeshPrintability,
  arrangeSmart,
  bestBaseNormal,
  checkFit,
  footprint,
  layOnFace,
  orientMatrix,
  rotateFootprint90,
  scaleToFit,
  type Footprint,
  type Placement,
} from "./geometry";
import type { PlateObject } from "./state";
import type { MachineInfo, SettingValue } from "./types";

export interface MeshBuffers {
  positions: Float32Array;
  indices: Uint32Array;
}

export interface PreparePerfectReport {
  totalParts: number;
  repaired: number;
  oriented: number;
  scaledToFit: number;
  overflowCount: number;
  supports: "tree" | "off";
  brim: "brim" | "auto";
  durationMs?: number;
}

export interface PreparePerfectPlan {
  places: { id: number; placement: Placement; footprint: Footprint }[];
  overrides: Record<string, SettingValue>;
  report: Omit<PreparePerfectReport, "repaired">;
}

function sameRotation(a: [number, number, number], b: [number, number, number]): boolean {
  return Math.abs(a[0] - b[0]) < 0.5 && Math.abs(a[1] - b[1]) < 0.5 && Math.abs(a[2] - b[2]) < 0.5;
}

/**
 * Computes an atomic, collision-free print-preparation plan for the whole plate:
 * 1. Orients every part to its optimal printable face (minimizing overhangs & maximizing bed contact).
 * 2. Scales down any oversized part that exceeds the printer volume.
 * 3. Packs all freshly oriented parts side-by-side (`arrangeSmart`), staging overflow outside the bed.
 * 4. Recommends optimal support & brim overrides from the final oriented geometry.
 */
export function planPerfectPlate(
  objects: readonly PlateObject[],
  meshLookup: (id: number) => MeshBuffers | undefined,
  machine: Pick<MachineInfo, "bedSize" | "maxHeight">,
  currentValues: Record<string, SettingValue>,
): PreparePerfectPlan {
  const rawAngle = Number(currentValues.support_threshold_angle ?? 45);
  const overhangDeg = Number.isFinite(rawAngle) && rawAngle >= 15 && rawAngle <= 75 ? rawAngle : 45;

  let oriented = 0;
  let scaledToFit = 0;

  const prepared = objects.map((obj) => {
    const mesh = meshLookup(obj.id);
    if (!mesh || mesh.positions.length < 9 || mesh.indices.length < 3) {
      return { id: obj.id, report: obj.report, placement: obj.placement, footprint: obj.footprint, footprint90: undefined as Footprint | undefined };
    }

    let nextPlacement: Placement = obj.placement;
    const normal = bestBaseNormal(mesh.positions, mesh.indices, overhangDeg);
    if (normal) {
      const candidateRot = layOnFace([0, 0, 0], normal);
      if (!sameRotation(candidateRot, obj.placement.rotation)) {
        nextPlacement = { ...nextPlacement, rotation: candidateRot };
        oriented += 1;
      }
    }

    let nextFootprint = footprint(mesh.positions, orientMatrix(obj.report, nextPlacement));

    // Scale down uniformly if the oriented part still exceeds the printer build volume.
    if (checkFit(nextPlacement, nextFootprint, machine.bedSize, machine.maxHeight)) {
      const dimsScale = scaleToFit(nextFootprint, machine.bedSize, machine.maxHeight, 2);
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
  const packed = arrangeSmart(prepared, machine.bedSize, 5);
  const places = packed.map(({ id, placement, footprint: fp }) => ({ id, placement, footprint: fp }));

  let overflowCount = 0;
  let anyNeedsSupports = false;
  let anyLowAdhesion = false;

  for (const placed of places) {
    if (checkFit(placed.placement, placed.footprint, machine.bedSize, machine.maxHeight)) {
      overflowCount += 1;
    }
    const mesh = meshLookup(placed.id);
    if (!mesh || mesh.positions.length < 9 || mesh.indices.length < 3) continue;
    const stats = analyzeMeshPrintability(mesh.positions, mesh.indices, placed.placement, overhangDeg);
    if (stats.needsSupports) anyNeedsSupports = true;
    if (stats.lowAdhesion) anyLowAdhesion = true;
  }

  const overrides: Record<string, SettingValue> = anyNeedsSupports
    ? { enable_support: true, support_type: "tree(auto)", support_on_build_plate_only: true }
    : { enable_support: false };

  if (anyLowAdhesion) {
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
      supports: anyNeedsSupports ? "tree" : "off",
      brim: anyLowAdhesion ? "brim" : "auto",
    },
  };
}

export function formatPreparePerfectSummary(report: PreparePerfectReport): string {
  return t.toolbar.perfectDone(report);
}
