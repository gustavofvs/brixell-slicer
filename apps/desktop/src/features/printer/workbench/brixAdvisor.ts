import type { CloudJob, PrinterDetail } from "../cloudApi";
import type { BedCheckResult } from "./bedCheck";
import { recommendDrying } from "./dryingAdvisor";
import { formatGrams, spoolFillLevel, type SpoolInventory } from "./filamentTracker";

export type BrixActionId =
  | "checkBed"
  | "startRecommendedDry"
  | "preheatPla"
  | "preheatPetg"
  | "coolDown"
  | "toggleLight"
  | "silentMode"
  | "homeAll"
  | "openCamera"
  | "syncAce";

export interface BrixAction {
  id: BrixActionId;
  label: string;
}

export interface BrixMessage {
  id: string;
  role: "brix" | "user";
  text: string;
  actions?: BrixAction[];
}

export interface BrixContext {
  detail: PrinterDetail | null;
  job: CloudJob | null;
  bedCheck: BedCheckResult | null;
  lightOn: boolean;
  spools?: SpoolInventory;
}

function lowSpoolsOf(ctx: BrixContext) {
  const d = ctx.detail;
  const inv = ctx.spools;
  if (!d || !inv) return [];
  const items: { index: number; material: string; remainingGrams: number; status: "empty" | "critical" | "low" }[] = [];
  for (const box of d.ace) {
    for (const slot of box.slots) {
      if (!slot.loaded) continue;
      const entry = inv[String(slot.index)];
      if (!entry) continue;
      const level = spoolFillLevel(entry.remainingGrams, entry.capacityGrams);
      if (level.status !== "ok") {
        items.push({
          index: slot.index,
          material: slot.material || entry.material || "PLA",
          remainingGrams: entry.remainingGrams,
          status: level.status,
        });
      }
    }
  }
  return items;
}

function activeJobOf(ctx: BrixContext): CloudJob | null {
  if (!ctx.job) return null;
  return ctx.job.state === "printing" || ctx.job.state === "paused" || ctx.job.state === "preparing" ? ctx.job : null;
}

export function buildProactiveTips(ctx: BrixContext): BrixMessage[] {
  const tips: BrixMessage[] = [];
  const d = ctx.detail;
  if (!d) return tips;

  const active = activeJobOf(ctx);
  const allSlots = d.ace.flatMap((b) => b.slots);
  const rec = recommendDrying(allSlots);

  const lowSpools = lowSpoolsOf(ctx);
  const urgentSpool = lowSpools.find((s) => s.status === "empty" || s.status === "critical") ?? lowSpools[0];
  if (urgentSpool) {
    tips.push({
      id: `tip-spool-${urgentSpool.index}`,
      role: "brix",
      text:
        urgentSpool.status === "empty"
          ? `O carretel do slot ${urgentSpool.index + 1} (${urgentSpool.material}) está marcado como vazio. Troque o rolo ou atualize o peso.`
          : `O slot ${urgentSpool.index + 1} (${urgentSpool.material}) está com cerca de ${formatGrams(urgentSpool.remainingGrams)}. Bom conferir antes de iniciar uma peça grande.`,
    });
  }

  if (ctx.bedCheck?.status === "occupied") {
    tips.push({
      id: "tip-bed-occupied",
      role: "brix",
      text: `Vi algo ${ctx.bedCheck.regionLabel ?? "na mesa"} (${ctx.bedCheck.confidence}%). Confira e retire antes de iniciar outro trabalho.`,
      actions: [{ id: "checkBed", label: "Verificar de novo" }],
    });
  } else if (ctx.bedCheck?.status === "misaligned") {
    tips.push({
      id: "tip-bed-misaligned",
      role: "brix",
      text: "A mesa parece fora de posição na câmera. Posso subir o Z com segurança, centralizar a mesa e checar de novo.",
      actions: [{ id: "checkBed", label: "Centralizar e verificar" }],
    });
  } else if (ctx.bedCheck?.status === "tooDark") {
    tips.push({
      id: "tip-bed-dark",
      role: "brix",
      text: "A câmera ficou escura demais para avaliar a mesa. Ligue a luz e tente de novo.",
      actions: [{ id: "toggleLight", label: ctx.lightOn ? "Alternar luz" : "Ligar luz" }, { id: "checkBed", label: "Verificar mesa" }],
    });
  } else if (!active && d.printer.online) {
    tips.push({
      id: "tip-check-bed",
      role: "brix",
      text: "Antes de enviar uma nova placa, posso olhar a câmera para ver se a mesa está livre.",
      actions: [{ id: "checkBed", label: "Verificar mesa" }],
    });
  }

  const dryingNow = d.ace.some((b) => b.drying?.active);
  if (d.printer.online && d.ace.length > 0 && !dryingNow) {
    const highHumidity = d.ace.some((b) => b.humidity !== null && b.humidity >= 35);
    tips.push({
      id: "tip-dry",
      role: "brix",
      text: highHumidity
        ? `Umidade subiu no ACE. Recomendo secar agora a ${rec.temp}°C por ${rec.hours} h.`
        : `${rec.reason}`,
      actions: [{ id: "startRecommendedDry", label: `Secar ${rec.temp}°C · ${rec.hours}h` }],
    });
  }

  if (active && active.state === "printing" && active.remainingMinutes !== null) {
    const actions: BrixAction[] = [];
    if (active.speedModes.some((m) => m.title.toLowerCase().includes("silen") || m.mode === 1)) {
      actions.push({ id: "silentMode", label: "Modo silencioso" });
    }
    tips.push({
      id: "tip-job",
      role: "brix",
      text: `Imprimindo ${active.name} (${active.progress}%). Faltam cerca de ${active.remainingMinutes} min.`,
      actions,
    });
  }

  return tips.slice(0, 3);
}

export function answerUserQuestion(rawQuery: string, ctx: BrixContext): BrixMessage {
  const q = rawQuery
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  const d = ctx.detail;
  const active = activeJobOf(ctx);
  const id = `brix-${Date.now()}`;

  if (!d) {
    return {
      id,
      role: "brix",
      text: "Ainda estou aguardando os dados da sua impressora. Assim que ela responder, posso recomendar secagem, temperaturas e verificar a mesa.",
    };
  }

  if (!d.printer.online) {
    return {
      id,
      role: "brix",
      text: `${d.printer.name} está desligada ou sem internet agora. Ligue a impressora para eu checar a mesa ou enviar comandos.`,
    };
  }

  const allSlots = d.ace.flatMap((b) => b.slots);
  const rec = recommendDrying(allSlots);

  if (q.includes("sec") || q.includes("umidad") || q.includes("molhad") || q.includes("dry")) {
    return {
      id,
      role: "brix",
      text: `${rec.reason} Se quiser, já inicio esse ciclo seguro no primeiro ACE.`,
      actions: [{ id: "startRecommendedDry", label: `Secar a ${rec.temp}°C por ${rec.hours}h` }],
    };
  }

  if (q.includes("mesa") || q.includes("livre") || q.includes("peca") || q.includes("limp") || q.includes("camera") || q.includes("cam")) {
    if (ctx.bedCheck?.status === "clear") {
      return {
        id,
        role: "brix",
        text: `Na última leitura (${ctx.bedCheck.mode === "calibrated" ? "calibrada" : "rápida"}), a mesa parecia livre (${ctx.bedCheck.confidence}%). Posso checar novamente agora.`,
        actions: [{ id: "checkBed", label: "Verificar de novo" }, { id: "openCamera", label: "Abrir câmera" }],
      };
    }
    if (ctx.bedCheck?.status === "occupied") {
      return {
        id,
        role: "brix",
        text: `Detectei um possível objeto ${ctx.bedCheck.regionLabel ?? "na mesa"} (${ctx.bedCheck.confidence}%). Vale retirar antes de imprimir.`,
        actions: [{ id: "checkBed", label: "Verificar de novo" }, { id: "openCamera", label: "Abrir câmera" }],
      };
    }
    if (ctx.bedCheck?.status === "misaligned") {
      return {
        id,
        role: "brix",
        text: "A mesa parece fora de posição na imagem da câmera. Posso subir o Z com segurança, alinhar XY, centralizar a mesa e verificar novamente.",
        actions: [{ id: "checkBed", label: "Centralizar e verificar" }, { id: "openCamera", label: "Abrir câmera" }],
      };
    }
    return {
      id,
      role: "brix",
      text: "Posso abrir a câmera e analisar a mesa agora para procurar peças ou restos de impressão.",
      actions: [{ id: "checkBed", label: "Verificar mesa agora" }, { id: "openCamera", label: "Abrir câmera" }],
    };
  }

  if (q.includes("esfri") || q.includes("resfri") || q.includes("deslig") && (q.includes("bico") || q.includes("temp"))) {
    return {
      id,
      role: "brix",
      text: "Posso zerar as temperaturas do bico e da mesa agora mesmo.",
      actions: [{ id: "coolDown", label: "Resfriar tudo" }],
    };
  }

  if (q.includes("aquec") || q.includes("temp") || q.includes("pla") || q.includes("petg") || q.includes("bico")) {
    const cur = `Bico em ${d.temperatures.nozzle ?? "—"}°C e mesa em ${d.temperatures.bed ?? "—"}°C.`;
    return {
      id,
      role: "brix",
      text: `${cur} Quer pré-aquecer para PLA (210/60°C), PETG (240/75°C) ou resfriar tudo?`,
      actions: [
        { id: "preheatPla", label: "Pré-aquecer PLA" },
        { id: "preheatPetg", label: "Pré-aquecer PETG" },
        { id: "coolDown", label: "Resfriar tudo" },
      ],
    };
  }

  if (q.includes("luz") || q.includes("escur") || q.includes("ilumin")) {
    return {
      id,
      role: "brix",
      text: ctx.lightOn ? "A luz está ligada. Quer desligar?" : "A luz ajuda muito na câmera e na verificação da mesa. Quer ligar?",
      actions: [{ id: "toggleLight", label: ctx.lightOn ? "Desligar luz" : "Ligar luz" }],
    };
  }

  if (q.includes("home") || q.includes("eixo") || q.includes("calibr") || q.includes("mover")) {
    if (active) {
      return {
        id,
        role: "brix",
        text: "Os eixos ficam travados enquanto há uma impressão em andamento por segurança.",
      };
    }
    return {
      id,
      role: "brix",
      text: "A impressora está livre. Posso enviar o Home completo (XY seguido de Z) agora.",
      actions: [{ id: "homeAll", label: "Home todos" }],
    };
  }

  if (q.includes("gram") || q.includes("peso") || q.includes("sobr") || q.includes("quanto") || q.includes("resta") || q.includes("acabando")) {
    const loaded = allSlots.filter((s) => s.loaded);
    if (loaded.length === 0) {
      return { id, role: "brix", text: "Nenhum carretel carregado no ACE agora." };
    }
    const parts = loaded.map((s) => {
      const tracked = ctx.spools?.[String(s.index)];
      const mat = s.material || "PLA";
      if (!tracked) return `Slot ${s.index + 1} (${mat}): sem peso definido`;
      return `Slot ${s.index + 1} (${mat}): ${formatGrams(tracked.remainingGrams)}`;
    });
    const low = lowSpoolsOf(ctx);
    const tail = low.length > 0 ? ` Atenção: ${low.length} ${low.length === 1 ? "rolo está acabando" : "rolos estão acabando"}.` : " Todos com boa margem.";
    return {
      id,
      role: "brix",
      text: `${parts.join(" · ")}.${tail}`,
      actions: [{ id: "syncAce", label: "Sincronizar ACE" }],
    };
  }

  if (q.includes("ace") || q.includes("filamento") || q.includes("carretel") || q.includes("cor") || q.includes("sync")) {
    const loaded = allSlots.filter((s) => s.loaded).length;
    const low = lowSpoolsOf(ctx);
    const lowNote = low.length > 0 ? ` (${low.length} com estoque baixo.)` : "";
    return {
      id,
      role: "brix",
      text: `Há ${loaded} de ${allSlots.length} slots carregados no ACE.${lowNote} Posso sincronizar cores e materiais com a mesa do fatiador.`,
      actions: [{ id: "syncAce", label: "Sincronizar ACE" }],
    };
  }

  if (q.includes("impress") || q.includes("progres") || q.includes("tempo") || q.includes("status") || q.includes("acaba") || q.includes("silen")) {
    if (!active) {
      return {
        id,
        role: "brix",
        text: `${d.printer.name} está livre agora. Bico em ${d.temperatures.nozzle ?? "—"}°C, mesa em ${d.temperatures.bed ?? "—"}°C.`,
        actions: [{ id: "checkBed", label: "Verificar mesa" }],
      };
    }
    const layers = active.currentLayer !== null && active.totalLayers !== null ? ` Camada ${active.currentLayer}/${active.totalLayers}.` : "";
    const rem = active.remainingMinutes !== null ? ` Faltam ~${active.remainingMinutes} min.` : "";
    return {
      id,
      role: "brix",
      text: `${active.name} está em ${active.progress}%.${layers}${rem}`,
      actions: active.speedModes.length > 0 ? [{ id: "silentMode", label: "Modo silencioso" }] : undefined,
    };
  }

  // Helpful general overview & checklist
  return {
    id,
    role: "brix",
    text: active
      ? `Estou acompanhando ${active.name} (${active.progress}%). Você pode perguntar sobre secagem, temperatura, luz, velocidade ou câmera.`
      : `${d.printer.name} está pronta. Checklist rápido: conferir a mesa pela câmera, sincronizar o ACE e secar (${rec.temp}°C · ${rec.hours}h) se necessário.`,
    actions: active
      ? [{ id: "toggleLight", label: ctx.lightOn ? "Desligar luz" : "Ligar luz" }, { id: "openCamera", label: "Abrir câmera" }]
      : [
          { id: "checkBed", label: "Verificar mesa" },
          { id: "startRecommendedDry", label: `Secar ${rec.temp}°C · ${rec.hours}h` },
          { id: "syncAce", label: "Sincronizar ACE" },
        ],
  };
}
