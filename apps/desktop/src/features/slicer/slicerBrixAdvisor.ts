import { t } from "@/i18n/pt-BR";
import { formatDuration, formatGrams, formatMoney } from "@/lib/format";
import { checkFit } from "./geometry";
import { allPlates, type SlicerState } from "./state";

export type SlicerBrixActionId =
  | "smartPrep"
  | "arrange"
  | "orient"
  | "fitOutOfBounds"
  | "repairOpenMeshes"
  | "addFile"
  | "slice"
  | "clear"
  | "openPrinter"
  | "openHub";

export interface PlateDiagnosis {
  tone: "ok" | "warn" | "busy" | "error";
  badge: string;
  headline: string;
  summary: string;
  outOfBoundsIds: number[];
  openMeshIds: number[];
  stale: boolean;
}

export interface SlicerBrixReply {
  text: string;
  action?: { id: SlicerBrixActionId; label: string };
}

function norm(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

export function diagnosePlate(state: SlicerState): PlateDiagnosis {
  const a = t.assistant;
  const platesCount = allPlates(state).length;
  const partsCount = state.objects.length;
  const summary = a.diagnostics.plateSummary(partsCount, platesCount);

  if (!state.setup) {
    return { tone: "busy", badge: a.status.empty, headline: a.tips.noSetup, summary, outOfBoundsIds: [], openMeshIds: [], stale: false };
  }

  const { bedSize, maxHeight } = state.setup.machine;
  const outOfBoundsIds = state.objects
    .filter((o) => Boolean(checkFit(o.placement, o.footprint, bedSize, maxHeight)))
    .map((o) => o.id);
  const openMeshIds = state.objects
    .filter((o) => o.report.openEdges > 0 || !o.report.isWatertight || o.report.isInverted)
    .map((o) => o.id);
  const stale = state.slice.status === "done" && state.slice.stale;

  if (state.slice.status === "slicing") {
    return { tone: "busy", badge: a.status.slicing, headline: a.tips.slicing, summary, outOfBoundsIds, openMeshIds, stale: false };
  }
  if (state.slice.status === "error") {
    return { tone: "error", badge: a.status.error, headline: a.tips.error, summary, outOfBoundsIds, openMeshIds, stale: false };
  }
  if (partsCount === 0) {
    return { tone: "ok", badge: a.status.empty, headline: a.tips.empty, summary, outOfBoundsIds, openMeshIds, stale: false };
  }
  if (outOfBoundsIds.length > 0) {
    return {
      tone: "warn",
      badge: a.status.warning,
      headline: a.diagnostics.outOfBounds(outOfBoundsIds.length),
      summary,
      outOfBoundsIds,
      openMeshIds,
      stale,
    };
  }
  if (openMeshIds.length > 0) {
    return {
      tone: "warn",
      badge: a.status.warning,
      headline: a.diagnostics.openMesh(openMeshIds.length),
      summary,
      outOfBoundsIds,
      openMeshIds,
      stale,
    };
  }
  if (stale) {
    return {
      tone: "warn",
      badge: a.status.stale,
      headline: a.diagnostics.staleSlice,
      summary,
      outOfBoundsIds,
      openMeshIds,
      stale: true,
    };
  }
  if (state.slice.status === "done") {
    return {
      tone: "ok",
      badge: a.status.sliced,
      headline: a.tips.done(formatDuration(state.slice.result.summary.printSeconds), formatMoney(state.slice.result.cost.total)),
      summary,
      outOfBoundsIds,
      openMeshIds,
      stale: false,
    };
  }

  return {
    tone: "ok",
    badge: a.status.ready,
    headline: state.selectedId !== null ? a.tips.selected : a.tips.ready,
    summary,
    outOfBoundsIds,
    openMeshIds,
    stale: false,
  };
}

export function answerSlicerQuestion(rawQuery: string, state: SlicerState): SlicerBrixReply {
  const q = norm(rawQuery.trim());
  const d = diagnosePlate(state);
  const a = t.assistant;

  if (/verifica|checa|diagnost|problem|erro|malha|furo|repara/.test(q)) {
    if (state.objects.length === 0) {
      return { text: "A mesa está vazia ainda. Adicione um STL ou 3MF para eu analisar limites e malha.", action: { id: "addFile", label: a.actions.addFile } };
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
    if (d.stale) {
      return {
        text: "Nenhuma falha na malha, mas a placa mudou desde o último fatiamento. Fatie de novo para atualizar tempo e custo.",
        action: { id: "slice", label: a.actions.sliceAgain },
      };
    }
    return {
      text: "Placa verificada: todas as peças estão dentro dos limites e com malha íntegra. Pronta para fatiar!",
      action: { id: "slice", label: a.actions.slice },
    };
  }

  if (/suporte|orient|deita|face|overhang|balanco/.test(q)) {
    if (state.objects.length === 0) {
      return { text: "Coloque uma peça na mesa primeiro e eu encontro a melhor face plana para apoiar.", action: { id: "addFile", label: a.actions.addFile } };
    }
    return {
      text: "Auto-orientar gira cada peça para apoiar o maior lado plano na mesa, reduzindo suportes e melhorando a aderência.",
      action: { id: "orient", label: a.actions.orient },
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
      text: state.objects.length > 0 ? "Posso espalhar todas as peças na mesa sem encostar." : "Adicione peças primeiro para organizar a mesa.",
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
      text: "Escolha um STL, 3MF, OBJ, AMF ou SVG do seu computador.",
      action: { id: "addFile", label: a.actions.addFile },
    };
  }

  if (state.objects.length === 0) {
    return {
      text: "Estou por aqui! Adicione um modelo para eu preparar, diagnosticar e estimar sua impressão.",
      action: { id: "addFile", label: a.actions.addFile },
    };
  }

  return {
    text: `${d.summary} na mesa · ${d.badge}. Posso preparar tudo em 1 clique (orientar, ajustar limites e organizar).`,
    action: { id: "smartPrep", label: a.actions.smartPrep },
  };
}
