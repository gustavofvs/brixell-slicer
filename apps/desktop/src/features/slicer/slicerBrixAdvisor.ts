import { t } from "@/i18n/pt-BR";
import { formatDuration, formatGrams, formatMoney, formatNumber } from "@/lib/format";
import { analyzeMeshPrintability, bedOf, bestBaseNormal, checkFit, layOnFace, type MeshPrintability } from "./geometry";
import { adviceValues } from "./advice";
import { allPlates, type PlateObject, type SlicerState } from "./state";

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

function norm(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

export function diagnosePlate(state: SlicerState, meshLookup?: MeshLookup): PlateDiagnosis {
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
  let maxOverhangPct = 0;
  let bestOverhangPct = 0;
  let analyzedAnyMesh = false;

  if (meshLookup && partsCount > 0) {
    // Check selected piece first if present, otherwise inspect all parts on plate.
    const focused = state.selectedId !== null ? state.objects.filter((o) => o.id === state.selectedId) : state.objects;
    const inspectList = focused.length > 0 ? focused : state.objects;
    for (const obj of inspectList) {
      const mesh = meshLookup(obj.id);
      if (!mesh || mesh.indices.length < 3) continue;
      analyzedAnyMesh = true;
      const { current, optimal } = getMeshInsight(obj, mesh, overhangDeg);
      const curPct = Math.round(current.overhangRatio * 100);
      const optPct = Math.round(optimal.overhangRatio * 100);

      if (current.needsSupports && !supportless) {
        needsSupportIds.push(obj.id);
        if (curPct > maxOverhangPct) {
          maxOverhangPct = curPct;
          bestOverhangPct = optPct;
        }
        if (optimal.overhangAreaMm2 < current.overhangAreaMm2 * 0.65 && (current.overhangAreaMm2 - optimal.overhangAreaMm2) > 8) {
          reducibleSupportIds.push(obj.id);
        }
      }
      if (current.lowAdhesion) {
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

export function answerSlicerQuestion(rawQuery: string, state: SlicerState, meshLookup?: MeshLookup): SlicerBrixReply {
  const q = norm(rawQuery.trim());
  const d = diagnosePlate(state, meshLookup);
  const a = t.assistant;

  if (/suporte|balanco|overhang|pendur/.test(q)) {
    if (state.objects.length === 0) {
      return { text: "Coloque uma peça na mesa primeiro e eu analiso os balanços reais dela.", action: { id: "addFile", label: a.actions.addFile } };
    }
    if (d.reducibleSupportIds.length > 0) {
      return {
        text: `Detectei ${Math.max(1, d.maxOverhangPct)}% de área em balanço nesta posição — mas girar a peça reduz para ~${d.bestOverhangPct}%! Quer otimizar agora?`,
        action: { id: "orient", label: a.actions.optimizeOrient },
      };
    }
    if (d.needsSupportIds.length > 0) {
      return d.supportsEnabled
        ? {
            text: `A peça tem ~${Math.max(1, d.maxOverhangPct)}% em balanço, mas os suportes já estão ativados neste perfil.`,
            action: { id: "slice", label: a.actions.slice },
          }
        : {
            text: `A peça tem ~${Math.max(1, d.maxOverhangPct)}% em balanço mesmo na melhor posição. Recomendo ativar suportes antes de fatiar.`,
            action: { id: "enableSupports", label: a.actions.enableSupports },
          };
    }
    if (/evitar|reduzir|sem/.test(q)) {
      return {
        text: "Auto-orientar encontra a base com menos balanços para evitar suportes sempre que possível.",
        action: { id: "orient", label: a.actions.optimizeOrient },
      };
    }
    return {
      text: "Ótima notícia! A geometria atual está bem apoiada e não exige suportes.",
      action: { id: "slice", label: a.actions.slice },
    };
  }

  if (/verifica|checa|diagnost|problem|erro|malha|furo|repara/.test(q)) {
    if (state.objects.length === 0) {
      return { text: "A mesa está vazia ainda. Adicione um STL ou 3MF para eu analisar limites, balanços e malha.", action: { id: "addFile", label: a.actions.addFile } };
    }
    if (d.outOfBoundsIds.length > 0) {
      return {
        text: `Encontrei ${a.diagnostics.outOfBounds(d.outOfBoundsIds.length)}. Posso ajustar a escala e centralizar automaticamente.`,
        action: { id: "fitOutOfBounds", label: a.actions.fit },
      };
    }
    if (d.openMeshIds.length > 0) {
      return {
        text: `Encontrei ${a.diagnostics.openMesh(d.openMeshIds.length)}. Um reparo automático costuma deixar o fatiamento bem mais confiável.`,
        action: { id: "repairOpenMeshes", label: a.actions.repair },
      };
    }
    if (d.reducibleSupportIds.length > 0) {
      return {
        text: `Malha ok, mas ${d.maxOverhangPct}% está em balanço. Girar para a melhor base reduz para ~${d.bestOverhangPct}%.`,
        action: { id: "orient", label: a.actions.optimizeOrient },
      };
    }
    if (d.needsSupportIds.length > 0 && !d.supportsEnabled) {
      return {
        text: `Malha ok, mas há ~${Math.max(1, d.maxOverhangPct)}% em balanço sem suportes ativados.`,
        action: { id: "enableSupports", label: a.actions.enableSupports },
      };
    }
    if (d.stale) {
      return {
        text: "Nenhuma falha na malha, mas a placa mudou desde o último fatiamento. Fatie de novo para atualizar tempo e custo.",
        action: { id: "slice", label: a.actions.sliceAgain },
      };
    }
    return {
      text: "Placa verificada: limites ok, malha íntegra e sem balanços críticos. Pronta para fatiar!",
      action: { id: "slice", label: a.actions.slice },
    };
  }

  if (/orient|deita|face|posicao|melhor/.test(q)) {
    if (state.objects.length === 0) {
      return { text: "Coloque uma peça na mesa primeiro e eu calculo a melhor posição sem suportes.", action: { id: "addFile", label: a.actions.addFile } };
    }
    return {
      text: "Auto-orientar analisa todas as faces e eixos para minimizar balanços, maximizar contato com a mesa e reduzir suportes.",
      action: { id: "orient", label: a.actions.optimizeOrient },
    };
  }

  if (/copia|encher|multiplic|caber|maximo/.test(q)) {
    if (state.objects.length === 0) {
      return { text: "Adicione uma peça na mesa para eu encher de cópias no melhor encaixe.", action: { id: "addFile", label: a.actions.addFile } };
    }
    return {
      text: "Posso reorganizar e girar as peças em 0°/90° no eixo Z para caber o máximo possível sem mexer na posição de impressão.",
      action: { id: "fillCopies", label: a.actions.fillCopies },
    };
  }

  if (/custo|preco|tempo|filamento|grama|quanto|gasto/.test(q)) {
    if (state.slice.status === "done") {
      const s = state.slice.result.summary;
      const totalGrams = s.gramsPerFilament.reduce((acc, g) => acc + g, 0);
      const staleNote = state.slice.stale ? " (desatualizado — fatie novamente)" : "";
      return {
        text: `Estimativa atual${staleNote}: ${formatDuration(s.printSeconds)}, ${formatGrams(totalGrams)} de filamento e custo real de ${formatMoney(state.slice.result.cost.total)}.`,
        action: state.slice.stale ? { id: "slice", label: a.actions.sliceAgain } : { id: "openPrinter", label: a.actions.openPrinter },
      };
    }
    return {
      text: "Para calcular tempo exato, gramas de filamento e custo real, preciso fatiar a placa primeiro.",
      action: state.objects.length > 0 ? { id: "slice", label: a.actions.slice } : { id: "addFile", label: a.actions.addFile },
    };
  }

  if (/qualidade|camada|rapido|detalhe|forca|resist|perfil|parede/.test(q)) {
    const preset = state.process || "padrão";
    return {
      text: `Você está no perfil "${preset}". Para peças rápidas use 0.24–0.28 mm; para equilíbrio diário 0.20 mm; para miniaturas e acabamento fino 0.12–0.16 mm. Mais paredes aumentam a resistência melhor que só subir o preenchimento.`,
      action: state.objects.length > 0 ? { id: "slice", label: a.actions.slice } : undefined,
    };
  }

  if (/organiz|arruma|espalha|espac/.test(q)) {
    return {
      text: state.objects.length > 0 ? "Posso organizar todas as peças girando em 0°/90° se precisar para aproveitar melhor a mesa." : "Adicione peças primeiro para organizar a mesa.",
      action: state.objects.length > 0 ? { id: "arrange", label: a.actions.arrange } : { id: "addFile", label: a.actions.addFile },
    };
  }

  if (/limpa|esvazia|apaga tudo|tira tudo/.test(q)) {
    return {
      text: state.objects.length > 0 ? "Posso limpar todas as peças desta placa (com confirmação antes)." : "A placa já está vazia.",
      action: state.objects.length > 0 ? { id: "clear", label: a.actions.clear } : undefined,
    };
  }

  if (/impressora|kobra|camera|secagem|luz/.test(q)) {
    return {
      text: "Para ver câmera, temperaturas, luz remota e secagem inteligente, abra o Brix da impressora no painel ao vivo.",
      action: { id: "openPrinter", label: a.actions.openPrinter },
    };
  }

  if (/modelo|hub|baixar|thingiverse|ideia/.test(q)) {
    return {
      text: "Quer achar uma peça pronta para imprimir? Posso abrir o catálogo de modelos.",
      action: { id: "openHub", label: a.actions.openHub },
    };
  }

  if (/fati|slice|gcode/.test(q)) {
    return {
      text: state.objects.length > 0 ? "Posso fatiar a placa agora com seu perfil atual." : "Adicione uma peça antes de fatiar.",
      action: state.objects.length > 0 ? { id: "slice", label: a.actions.slice } : { id: "addFile", label: a.actions.addFile },
    };
  }

  if (/adiciona|abri|importa|arquivo|stl|3mf/.test(q)) {
    return {
      text: "Escolha um STL, 3MF, OBJ, AMF, SVG ou STEP do seu computador.",
      action: { id: "addFile", label: a.actions.addFile },
    };
  }

  if (state.objects.length === 0) {
    return {
      text: "Estou por aqui! Adicione um modelo para eu preparar, analisar suportes e estimar sua impressão.",
      action: { id: "addFile", label: a.actions.addFile },
    };
  }

  return {
    text: `${d.summary} na mesa · ${d.badge}. Posso preparar tudo em 1 clique (otimizar posição, ajustar limites e organizar).`,
    action: { id: "smartPrep", label: a.actions.smartPrep },
  };
}
