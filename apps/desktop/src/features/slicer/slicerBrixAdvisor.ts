import { t } from "@/i18n";
import { formatDuration, formatGrams, formatMoney, formatNumber } from "@/lib/format";
import { foldText, mentions } from "@/lib/text";
import { analyzeMeshPrintability, bedOf, bestBaseNormal, checkFit, layOnFace, type MeshPrintability } from "./geometry";
import { adviceValues } from "./advice";
import { outerMesh } from "./volumes";
import { allPlates, type PlateObject, type SlicerState } from "./state";
import { FAR_REACH, type Falls } from "./supportNeed";

type SlicerTopic = keyof typeof t.assistant.topics;

export type SlicerBrixActionId =
  | "smartPrep"
  | "arrange"
  | "orient"
  | "fitOutOfBounds"
  | "repairOpenMeshes"
  | "enableSupports"
  | "fillCopies"
  | "addFile"
  | "slice"
  | "clear"
  | "openPrinter"
  | "openHub";

export interface MeshLike {
  positions: Float32Array;
  indices: Uint32Array;
}

export type MeshLookup = (id: number) => MeshLike | undefined;

export interface PlateDiagnosis {
  tone: "ok" | "warn" | "busy" | "error";
  badge: string;
  headline: string;
  summary: string;
  outOfBoundsIds: number[];
  openMeshIds: number[];
  needsSupportIds: number[];
  reducibleSupportIds: number[];
  lowAdhesionIds: number[];
  maxOverhangPct: number;
  bestOverhangPct: number;
  supportsEnabled: boolean;
  stale: boolean;
}

export interface SlicerBrixReply {
  text: string;
  action?: { id: SlicerBrixActionId; label: string };
}

interface CachedMeshInsight {
  key: string;
  current: MeshPrintability;
  optimal: MeshPrintability;
}

// Cache per mesh vertex buffer so repeated renders in Assistant cost ~0ms.
const insightCache = new WeakMap<Float32Array, CachedMeshInsight>();

function getMeshInsight(obj: PlateObject, mesh: MeshLike, overhangDeg: number): CachedMeshInsight {
  const [rx, ry, rz] = obj.placement.rotation;
  const [ax, ay, az] = obj.placement.axes ?? [1, 1, 1];
  const key = `${rx.toFixed(1)},${ry.toFixed(1)},${rz.toFixed(1)},${obj.placement.scale.toFixed(3)},${ax},${ay},${az},${overhangDeg}`;
  const hit = insightCache.get(mesh.positions);
  if (hit && hit.key === key) return hit;

  const current = analyzeMeshPrintability(mesh.positions, mesh.indices, obj.placement, overhangDeg);
  let optimal = current;
  if (current.needsSupports || current.lowAdhesion) {
    const bestDir = bestBaseNormal(mesh.positions, mesh.indices, overhangDeg);
    if (bestDir) {
      const bestRot = layOnFace([0, 0, 0], bestDir);
      optimal = analyzeMeshPrintability(mesh.positions, mesh.indices, { ...obj.placement, rotation: bestRot }, overhangDeg);
    }
  }
  const entry = { key, current, optimal };
  insightCache.set(mesh.positions, entry);
  return entry;
}

export function diagnosePlate(state: SlicerState, meshLookup?: MeshLookup, falls?: Falls): PlateDiagnosis {
  const a = t.assistant;
  const platesCount = allPlates(state).length;
  const partsCount = state.objects.length;
  const summary = a.diagnostics.plateSummary(partsCount, platesCount);
  const values = adviceValues(state);
  const supportsEnabled = Boolean(values.enable_support);
  // The arcs of this mode hold what hangs, so asking for supports would contradict the choice.
  const supportless = values.brixell_supportless === true;
  const rawAngle = Number(values.support_threshold_angle ?? 45);
  const overhangDeg = Number.isFinite(rawAngle) && rawAngle >= 15 && rawAngle <= 75 ? rawAngle : 45;

  if (!state.setup) {
    return {
      tone: "busy",
      badge: a.status.empty,
      headline: a.tips.noSetup,
      summary,
      outOfBoundsIds: [],
      openMeshIds: [],
      needsSupportIds: [],
      reducibleSupportIds: [],
      lowAdhesionIds: [],
      maxOverhangPct: 0,
      bestOverhangPct: 0,
      supportsEnabled,
      stale: false,
    };
  }

  const { maxHeight } = state.setup.machine;
  const bedSize = bedOf(state.setup.machine);
  const outOfBoundsIds = state.objects
    .filter((o) => Boolean(checkFit(o.placement, o.footprint, bedSize, maxHeight)))
    .map((o) => o.id);
  const openMeshIds = state.objects
    .filter((o) => !o.report.isWatertight)
    .map((o) => o.id);
  const stale = state.slice.status === "done" && state.slice.stale;

  const needsSupportIds: number[] = [];
  const reducibleSupportIds: number[] = [];
  const lowAdhesionIds: number[] = [];
  // Sliced with supports or a brim on: that is the answer, turning is no longer worth a warning.
  const sliced = state.slice.status === "done";
  const settled = sliced && supportsEnabled;
  const held = sliced && values.brim_type !== undefined && values.brim_type !== "no_brim";
  let maxOverhangPct = 0;
  let bestOverhangPct = 0;
  let analyzedAnyMesh = false;

  if (meshLookup && partsCount > 0) {
    // Check selected piece first if present, otherwise inspect all parts on plate.
    const focused = state.selectedId !== null ? state.objects.filter((o) => o.id === state.selectedId) : state.objects;
    const inspectList = focused.length > 0 ? focused : state.objects;
    for (const obj of inspectList) {
      // A calibration tower is thin on purpose: turning it or holding it up would spoil the test.
      if (obj.calibration) continue;
      const mesh = outerMesh(obj, meshLookup);
      if (!mesh || mesh.indices.length < 3) continue;
      analyzedAnyMesh = true;
      const { current, optimal } = getMeshInsight(obj, mesh, overhangDeg);
      const curPct = Math.round(current.overhangRatio * 100);
      const optPct = Math.round(optimal.overhangRatio * 100);

      if ((falls?.(obj) ?? current.needsSupports) && !supportless) {
        needsSupportIds.push(obj.id);
        if (curPct > maxOverhangPct) {
          maxOverhangPct = curPct;
          bestOverhangPct = optPct;
        }
        if (!settled && optimal.overhangAreaMm2 < current.overhangAreaMm2 * 0.65 && (current.overhangAreaMm2 - optimal.overhangAreaMm2) > 8) {
          reducibleSupportIds.push(obj.id);
        }
      }
      if (current.lowAdhesion && !held) {
        lowAdhesionIds.push(obj.id);
      }
    }
  }

  const base = {
    summary,
    outOfBoundsIds,
    openMeshIds,
    needsSupportIds,
    reducibleSupportIds,
    lowAdhesionIds,
    maxOverhangPct,
    bestOverhangPct,
    supportsEnabled,
  };

  if (state.slice.status === "slicing") {
    return { ...base, tone: "busy", badge: a.status.slicing, headline: a.tips.slicing, stale: false };
  }
  if (state.slice.status === "error") {
    return { ...base, tone: "error", badge: a.status.error, headline: a.tips.error, stale: false };
  }
  if (partsCount === 0) {
    return { ...base, tone: "ok", badge: a.status.empty, headline: a.tips.empty, stale: false };
  }
  if (outOfBoundsIds.length > 0) {
    return { ...base, tone: "warn", badge: a.status.warning, headline: a.diagnostics.outOfBounds(outOfBoundsIds.length), stale };
  }
  if (openMeshIds.length > 0) {
    return { ...base, tone: "warn", badge: a.status.warning, headline: a.diagnostics.openMesh(openMeshIds.length), stale };
  }
  if (reducibleSupportIds.length > 0) {
    return {
      ...base,
      tone: "warn",
      badge: a.status.warning,
      headline: a.diagnostics.supportsReducible(Math.max(1, maxOverhangPct), bestOverhangPct),
      stale,
    };
  }
  if (needsSupportIds.length > 0 && !supportsEnabled) {
    return {
      ...base,
      tone: "warn",
      badge: a.status.warning,
      headline: a.diagnostics.supportsNeeded(Math.max(1, maxOverhangPct)),
      stale,
    };
  }
  if (lowAdhesionIds.length > 0) {
    return { ...base, tone: "warn", badge: a.status.warning, headline: a.diagnostics.lowAdhesion, stale };
  }
  if (stale) {
    return { ...base, tone: "warn", badge: a.status.stale, headline: a.diagnostics.staleSlice, stale: true };
  }
  const floating = state.slice.status === "done" ? (state.slice.result.summary.floatingStarts ?? []) : [];
  if (floating[0] !== undefined) {
    return {
      ...base,
      tone: "warn",
      badge: a.status.warning,
      headline: t.supportless.floating(floating.length, formatNumber(floating[0], 1)),
      stale: false,
    };
  }
  const reach = state.slice.status === "done" ? (state.slice.result.summary.waveReach ?? 0) : 0;
  if (reach > FAR_REACH) {
    return { ...base, tone: "warn", badge: a.status.warning, headline: t.supportless.farReach(formatNumber(reach, 0)), stale: false };
  }
  if (state.slice.status === "done") {
    return {
      ...base,
      tone: "ok",
      badge: a.status.sliced,
      headline: a.tips.done(formatDuration(state.slice.result.summary.printSeconds), formatMoney(state.slice.result.cost.total)),
      stale: false,
    };
  }
  if (needsSupportIds.length > 0 && supportsEnabled) {
    return {
      ...base,
      tone: "ok",
      badge: a.status.ready,
      headline: a.diagnostics.supportsActiveOk(Math.max(1, maxOverhangPct)),
      stale: false,
    };
  }
  if (analyzedAnyMesh && state.selectedId !== null) {
    return { ...base, tone: "ok", badge: a.status.ready, headline: a.diagnostics.supportFree, stale: false };
  }

  return {
    ...base,
    tone: "ok",
    badge: a.status.ready,
    headline: state.selectedId !== null ? a.tips.selected : a.tips.ready,
    stale: false,
  };
}

export function answerSlicerQuestion(rawQuery: string, state: SlicerState, meshLookup?: MeshLookup, falls?: Falls): SlicerBrixReply {
  const q = foldText(rawQuery.trim());
  const asks = (topic: SlicerTopic) => mentions(q, t.assistant.topics[topic]);
  const d = diagnosePlate(state, meshLookup, falls);
  const a = t.assistant;
  const say = a.answers;

  if (asks("support")) {
    if (state.objects.length === 0) {
      return { text: say.supportNoPart, action: { id: "addFile", label: a.actions.addFile } };
    }
    if (d.reducibleSupportIds.length > 0) {
      return {
        text: say.turnHelps(Math.max(1, d.maxOverhangPct), d.bestOverhangPct),
        action: { id: "orient", label: a.actions.optimizeOrient },
      };
    }
    if (d.needsSupportIds.length > 0) {
      return d.supportsEnabled
        ? {
            text: say.supportsOn(Math.max(1, d.maxOverhangPct)),
            action: { id: "slice", label: a.actions.slice },
          }
        : {
            text: say.supportsNeeded(Math.max(1, d.maxOverhangPct)),
            action: { id: "enableSupports", label: a.actions.enableSupports },
          };
    }
    if (asks("avoid")) {
      return {
        text: say.orientAvoids,
        action: { id: "orient", label: a.actions.optimizeOrient },
      };
    }
    return {
      text: say.noSupports,
      action: { id: "slice", label: a.actions.slice },
    };
  }

  if (asks("check")) {
    if (state.objects.length === 0) {
      return { text: say.checkNoPart, action: { id: "addFile", label: a.actions.addFile } };
    }
    if (d.outOfBoundsIds.length > 0) {
      return {
        text: say.foundOutside(a.diagnostics.outOfBounds(d.outOfBoundsIds.length)),
        action: { id: "fitOutOfBounds", label: a.actions.fit },
      };
    }
    if (d.openMeshIds.length > 0) {
      return {
        text: say.foundHoles(a.diagnostics.openMesh(d.openMeshIds.length)),
        action: { id: "repairOpenMeshes", label: a.actions.repair },
      };
    }
    if (d.reducibleSupportIds.length > 0) {
      return {
        text: say.meshOkTurn(d.maxOverhangPct, d.bestOverhangPct),
        action: { id: "orient", label: a.actions.optimizeOrient },
      };
    }
    if (d.needsSupportIds.length > 0 && !d.supportsEnabled) {
      return {
        text: say.meshOkNoSupports(Math.max(1, d.maxOverhangPct)),
        action: { id: "enableSupports", label: a.actions.enableSupports },
      };
    }
    if (d.stale) {
      return {
        text: say.meshOkStale,
        action: { id: "slice", label: a.actions.sliceAgain },
      };
    }
    return {
      text: say.plateOk,
      action: { id: "slice", label: a.actions.slice },
    };
  }

  if (asks("orient")) {
    if (state.objects.length === 0) {
      return { text: say.orientNoPart, action: { id: "addFile", label: a.actions.addFile } };
    }
    return {
      text: say.orientHow,
      action: { id: "orient", label: a.actions.optimizeOrient },
    };
  }

  if (asks("copies")) {
    if (state.objects.length === 0) {
      return { text: say.copiesNoPart, action: { id: "addFile", label: a.actions.addFile } };
    }
    return {
      text: say.copiesHow,
      action: { id: "fillCopies", label: a.actions.fillCopies },
    };
  }

  if (asks("cost")) {
    if (state.slice.status === "done") {
      const s = state.slice.result.summary;
      const totalGrams = s.gramsPerFilament.reduce((acc, g) => acc + g, 0);
      return {
        text: say.estimate(formatDuration(s.printSeconds), formatGrams(totalGrams), formatMoney(state.slice.result.cost.total), state.slice.stale),
        action: state.slice.stale ? { id: "slice", label: a.actions.sliceAgain } : { id: "openPrinter", label: a.actions.openPrinter },
      };
    }
    return {
      text: say.estimateFirst,
      action: state.objects.length > 0 ? { id: "slice", label: a.actions.slice } : { id: "addFile", label: a.actions.addFile },
    };
  }

  if (asks("quality")) {
    return {
      text: say.quality(state.process || null),
      action: state.objects.length > 0 ? { id: "slice", label: a.actions.slice } : undefined,
    };
  }

  if (asks("arrange")) {
    return {
      text: state.objects.length > 0 ? say.arrangeHow : say.arrangeNoPart,
      action: state.objects.length > 0 ? { id: "arrange", label: a.actions.arrange } : { id: "addFile", label: a.actions.addFile },
    };
  }

  if (asks("clear")) {
    return {
      text: state.objects.length > 0 ? say.clearHow : say.alreadyEmpty,
      action: state.objects.length > 0 ? { id: "clear", label: a.actions.clear } : undefined,
    };
  }

  if (asks("printer")) {
    return {
      text: say.askPrinterBrix,
      action: { id: "openPrinter", label: a.actions.openPrinter },
    };
  }

  if (asks("models")) {
    return {
      text: say.findModel,
      action: { id: "openHub", label: a.actions.openHub },
    };
  }

  if (asks("slice")) {
    return {
      text: state.objects.length > 0 ? say.sliceNow : say.sliceNoPart,
      action: state.objects.length > 0 ? { id: "slice", label: a.actions.slice } : { id: "addFile", label: a.actions.addFile },
    };
  }

  if (asks("add")) {
    return {
      text: say.pickFile,
      action: { id: "addFile", label: a.actions.addFile },
    };
  }

  if (state.objects.length === 0) {
    return {
      text: say.hello,
      action: { id: "addFile", label: a.actions.addFile },
    };
  }

  return {
    text: say.overview(d.summary, d.badge),
    action: { id: "smartPrep", label: a.actions.smartPrep },
  };
}
