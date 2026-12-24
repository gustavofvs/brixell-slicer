import type { AceUnit, CloudAceSlot, LiveJob, LiveStatus, Stage } from "../cloudApi";

/** One reading kept for the temperature chart. */
export interface TempSample {
  at: number;
  nozzle: number | null;
  bed: number | null;
  nozzleTarget: number | null;
  bedTarget: number | null;
}

/** Something that happened on the printer, for the activity list. */
export interface PrinterEvent {
  id: string;
  at: number;
  kind: EventKind;
  /** Words for the screen, already in Portuguese. */
  text: string;
  /** Worth a toast when the panel is not open. */
  important: boolean;
}

export type EventKind = "stage" | "layer" | "temp" | "ace" | "drying" | "online" | "message" | "firmware";

/** Steps shown on the job timeline, in order. */
export const FLOW: Stage[] = ["downloading", "checking", "preheating", "printing", "finished"];

export type StepState = "done" | "current" | "todo" | "failed";

export interface Step {
  stage: Stage;
  state: StepState;
  /** When the panel first saw this step (ms). */
  at: number | null;
}

const RUNNING: Stage[] = ["downloading", "checking", "preheating", "slicing", "printing", "paused"];

export const isRunning = (job: LiveJob | null | undefined): boolean => !!job && RUNNING.includes(job.stage);

/** Position of a stage on the timeline (paused counts as printing). */
function flowIndex(stage: Stage): number {
  if (stage === "paused") return FLOW.indexOf("printing");
  if (stage === "slicing") return FLOW.indexOf("checking");
  if (stage === "cancelled") return -1;
  return FLOW.indexOf(stage);
}

/** Timeline of the job: what is done, what is happening, what is next. */
export function timeline(job: LiveJob, seen: Partial<Record<Stage, number>>): Step[] {
  const cancelled = job.stage === "cancelled";
  // A cancelled job stops on the furthest step it reached.
  const reached = cancelled ? Math.max(-1, ...FLOW.map((s, i) => (seen[s] !== undefined ? i : -1))) : flowIndex(job.stage);
  return FLOW.map((stage, i) => {
    let state: StepState;
    if (cancelled) state = i < reached ? "done" : i === reached ? "failed" : "todo";
    else if (job.stage === "finished") state = "done";
    else state = i < reached ? "done" : i === reached ? "current" : "todo";
    return { stage, state, at: seen[stage] ?? null };
  });
}

/** Clock time when the job should end. */
export function finishAt(remainingMinutes: number | null, now: number): Date | null {
  if (remainingMinutes === null || remainingMinutes < 0) return null;
  return new Date(now + remainingMinutes * 60_000);
}

export function duration(min: number | null): string {
  if (min === null) return "—";
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h < 24) return rest ? `${h} h ${rest} min` : `${h} h`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

/** "21:50", or "amanhã 06:10" when it ends on another day. */
export function clock(date: Date | null, now: number): string {
  if (!date) return "—";
  const hm = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const today = new Date(now);
  const tomorrow = new Date(now + 86_400_000);
  if (date.toDateString() === today.toDateString()) return hm;
  if (date.toDateString() === tomorrow.toDateString()) return `amanhã ${hm}`;
  return `${date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${hm}`;
}

/** Keeps readings of the last `keepMs` (30 min by default). */
export function pushSample(list: TempSample[], s: TempSample, keepMs = 30 * 60_000): TempSample[] {
  const from = s.at - keepMs;
  return [...list.filter((x) => x.at >= from && x.at < s.at), s];
}

export function sampleOf(status: LiveStatus, at: number): TempSample {
  return {
    at,
    nozzle: status.temps.nozzle,
    bed: status.temps.bed,
    nozzleTarget: status.temps.nozzleTarget,
    bedTarget: status.temps.bedTarget,
  };
}

/** 0..1 of the way from room temperature to the target. */
export function heatShare(current: number | null, target: number | null, room = 25): number {
  if (current === null || target === null || target <= room) return current !== null && target !== null && target > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, (current - room) / (target - room)));
}

/** Within 3 °C of a target that is really on. */
export const atTarget = (current: number | null, target: number | null): boolean =>
  current !== null && target !== null && target > 0 && Math.abs(current - target) <= 3;

export function rgbCss([r, g, b]: [number, number, number]): string {
  return `rgb(${r} ${g} ${b})`;
}

/** Dark or light text on top of a colour. */
export function inkOn([r, g, b]: [number, number, number]): "dark" | "light" {
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum > 0.6 ? "dark" : "light";
}

const PLA_DRY = { material: "PLA", temp: 45, minutes: 240 };

const COLOR_NAMES: [string, [number, number, number]][] = [
  ["preto", [20, 20, 20]],
  ["branco", [245, 245, 245]],
  ["cinza", [128, 128, 128]],
  ["vermelho", [220, 30, 40]],
  ["laranja", [245, 130, 30]],
  ["amarelo", [245, 215, 40]],
  ["verde", [60, 190, 60]],
  ["azul", [40, 90, 220]],
  ["ciano", [40, 200, 220]],
  ["roxo", [130, 60, 190]],
  ["rosa", [240, 120, 180]],
  ["marrom", [120, 75, 40]],
];

/** Nearest everyday colour name, for messages ("PLA verde"). */
export function colorName(rgb: [number, number, number]): string {
  let best = "";
  let dist = Infinity;
  for (const c of COLOR_NAMES) {
    const d = (c[1][0] - rgb[0]) ** 2 + (c[1][1] - rgb[1]) ** 2 + (c[1][2] - rgb[2]) ** 2;
    if (d < dist) {
      dist = d;
      best = c[0];
    }
  }
  return best;
}

export function slotLabel(slot: CloudAceSlot): string {
  return [slot.material || "Filamento", colorName(slot.color)].join(" ");
}

/** Drying presets inside what the ACE accepts (35–55 °C). */
export const DRY_PRESETS: { material: string; temp: number; minutes: number }[] = [
  PLA_DRY,
  { material: "PETG", temp: 55, minutes: 360 },
  { material: "TPU", temp: 50, minutes: 360 },
  { material: "ABS/ASA", temp: 55, minutes: 360 },
  { material: "PA/PC", temp: 55, minutes: 720 },
];

/** Preheat presets: nozzle and bed per material. */
export const HEAT_PRESETS: { material: string; nozzle: number; bed: number }[] = [
  { material: "PLA", nozzle: 210, bed: 60 },
  { material: "PETG", nozzle: 240, bed: 80 },
  { material: "TPU", nozzle: 225, bed: 50 },
  { material: "ABS", nozzle: 250, bed: 100 },
];

/** Which preset fits the spool loaded the most. */
export function dryPresetFor(ace: AceUnit): (typeof DRY_PRESETS)[number] {
  const materials = ace.slots.filter((s) => s.loaded).map((s) => s.material.toUpperCase());
  const find = (m: string) => DRY_PRESETS.find((p) => p.material.split("/").some((x) => m.startsWith(x)));
  for (const m of materials) {
    const p = find(m);
    if (p && p.material !== "PLA") return p;
  }
  return PLA_DRY;
}

const STAGE_WORDS: Record<Stage, string> = {
  downloading: "A impressora está baixando o arquivo",
  checking: "Conferindo o arquivo",
  preheating: "Aquecendo bico e mesa",
  slicing: "Preparando o arquivo na nuvem",
  printing: "Imprimindo",
  paused: "Impressão pausada",
  finished: "Impressão terminada",
  cancelled: "Impressão cancelada",
  unknown: "Estado desconhecido",
};

/** What changed between two readings, as events for the activity list. */
export function diffEvents(prev: LiveStatus | null, next: LiveStatus, at: number): PrinterEvent[] {
  const out: PrinterEvent[] = [];
  const add = (kind: EventKind, text: string, important = false) => out.push({ id: `${at}-${out.length}-${kind}`, at, kind, text, important });
  if (!prev) return out;

  if (prev.printer.online !== next.printer.online) {
    add("online", next.printer.online ? "A impressora voltou a ficar on-line" : "A impressora ficou off-line ou sem internet", true);
  }

  const a = prev.job;
  const b = next.job;
  if (b && (!a || a.projectId !== b.projectId)) {
    add("stage", `Novo trabalho: ${b.name || "sem nome"}`, true);
  }
  if (b && a && a.projectId === b.projectId) {
    if (a.stage !== b.stage) {
      const important = ["printing", "paused", "finished", "cancelled"].includes(b.stage);
      add("stage", b.stage === "printing" && a.stage === "paused" ? "Impressão retomada" : STAGE_WORDS[b.stage], important);
    }
    if (b.currentLayer !== null && a.currentLayer !== null && b.currentLayer > a.currentLayer) {
      if (a.currentLayer < 2 && b.currentLayer >= 2) add("layer", "Primeira camada pronta: dê uma olhada se grudou bem", true);
      const total = b.totalLayers;
      if (total) {
        const before = Math.floor((a.currentLayer / total) * 4);
        const after = Math.floor((b.currentLayer / total) * 4);
        if (after > before && after > 0 && after < 4) add("layer", `${after * 25}% das camadas (${b.currentLayer} de ${total})`);
      }
    }
    if (b.message && b.message !== a.message) add("message", `A impressora avisou: ${b.message}`, true);
  }

  const heated = (name: string, pc: number | null, pt: number | null, nc: number | null, nt: number | null) => {
    if (!atTarget(pc, pt) && atTarget(nc, nt) && nt !== null) add("temp", `${name} chegou a ${Math.round(nt)} °C`);
  };
  heated("Bico", prev.temps.nozzle, prev.temps.nozzleTarget, next.temps.nozzle, next.temps.nozzleTarget);
  heated("Mesa", prev.temps.bed, prev.temps.bedTarget, next.temps.bed, next.temps.bedTarget);

  for (const box of next.ace) {
    const old = prev.ace.find((x) => x.id === box.id);
    if (!old) continue;
    if (box.activeSlot !== null && box.activeSlot !== old.activeSlot) {
      const slot = box.slots.find((s) => s.index === box.activeSlot);
      add("ace", `ACE trocou para o slot ${box.activeSlot + 1}${slot ? ` (${slotLabel(slot)})` : ""}`);
    }
    for (const s of box.slots) {
      const was = old.slots.find((x) => x.index === s.index);
      if (was && was.loaded && !s.loaded) add("ace", `O slot ${s.index + 1} ficou vazio`, true);
      if (was && !was.loaded && s.loaded) add("ace", `Rolo colocado no slot ${s.index + 1}: ${slotLabel(s)}`);
    }
    const dw = old.drying?.active ?? false;
    const dn = box.drying?.active ?? false;
    if (!dw && dn) add("drying", `Secagem ligada: ${box.drying?.targetTemp ?? 0} °C por ${duration(box.drying?.durationMinutes ?? 0)}`);
    if (dw && !dn) add("drying", "Secagem terminou", true);
  }

  if (!prev.device.firmwareUpdate && next.device.firmwareUpdate) {
    add("firmware", `Firmware ${next.device.firmwareUpdate} disponível para a impressora`);
  }
  return out;
}
