import { t } from "@/i18n";
import { foldText, mentions } from "@/lib/text";
import type { CloudJob, PrinterDetail } from "../cloudApi";
import type { BedReport } from "./bedApi";
import { bedReportText } from "./bedText";
import { recommendDrying } from "./dryingAdvisor";
import { formatGrams, spoolFillLevel, type SpoolInventory } from "./filamentTracker";
import type { LubricationStatus } from "./lubrication";

type PrinterTopic = keyof typeof t.printer.workbench.copilot.topics;

const r = () => t.printer.workbench.copilot.replies;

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
  | "syncAce"
  | "openLubrication";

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
  bedCheck: BedReport | null;
  lightOn: boolean;
  spools?: SpoolInventory;
  /** Null when the printer did not send its hours, or gives this notice itself. */
  lubrication?: LubricationStatus | null;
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

/** What a printer that only lets itself be watched still does. */
const WATCH_ONLY: BrixActionId[] = ["openCamera", "toggleLight", "syncAce", "openLubrication"];

/**
 * A Bambu Lab in the local network: its plate is not judged by the camera, not
 * every box dries, and with Developer Mode off it takes no orders.
 */
function fitted(message: BrixMessage, d: PrinterDetail): BrixMessage {
  if (!d.local || !message.actions) return message;
  const locked = d.local.control === "readOnly";
  const actions = message.actions.filter((a) => a.id !== "checkBed" && (!locked || WATCH_ONLY.includes(a.id)));
  return { ...message, actions };
}

const canDry = (d: PrinterDetail) => d.ace.some((b) => b.dryMax !== null);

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
          ? r().spoolEmpty(urgentSpool.index + 1, urgentSpool.material)
          : r().spoolLow(urgentSpool.index + 1, urgentSpool.material, formatGrams(urgentSpool.remainingGrams)),
    });
  }

  if (ctx.lubrication?.notify) {
    tips.push({
      id: "tip-lubrication",
      role: "brix",
      text: active ? r().lubricateAfter : r().lubricateNow,
      actions: [{ id: "openLubrication", label: r().showHow }],
    });
  }

  if (ctx.bedCheck && ctx.bedCheck.status !== "clear") {
    tips.push({
      id: `tip-bed-${ctx.bedCheck.status}`,
      role: "brix",
      text: bedReportText(ctx.bedCheck),
      actions: [{ id: "checkBed", label: r().checkAgain }],
    });
  } else if (!active && d.printer.online && !d.local) {
    tips.push({
      id: "tip-check-bed",
      role: "brix",
      text: r().offerBedCheck,
      actions: [{ id: "checkBed", label: r().checkBed }],
    });
  }

  const dryingNow = d.ace.some((b) => b.drying?.active);
  if (d.printer.online && canDry(d) && !dryingNow && d.local?.control !== "readOnly") {
    const highHumidity = d.ace.some((b) => b.humidity !== null && b.humidity >= 35);
    tips.push({
      id: "tip-dry",
      role: "brix",
      text: highHumidity ? r().humidityUp(rec.temp, rec.hours) : `${rec.reason}`,
      actions: [{ id: "startRecommendedDry", label: r().dry(rec.temp, rec.hours) }],
    });
  }

  if (active && active.state === "printing" && active.remainingMinutes !== null) {
    const actions: BrixAction[] = [];
    if (active.speedModes.some((m) => m.title.toLowerCase().includes("silen") || m.mode === 1)) {
      actions.push({ id: "silentMode", label: r().silentMode });
    }
    tips.push({
      id: "tip-job",
      role: "brix",
      text: r().printing(active.name, active.progress, active.remainingMinutes),
      actions,
    });
  }

  return tips.slice(0, 3).map((tip) => fitted(tip, d));
}

export function answerUserQuestion(rawQuery: string, ctx: BrixContext): BrixMessage {
  const answer = answerTo(rawQuery, ctx);
  return ctx.detail ? fitted(answer, ctx.detail) : answer;
}

function answerTo(rawQuery: string, ctx: BrixContext): BrixMessage {
  const q = foldText(rawQuery);
  const asks = (topic: PrinterTopic) => mentions(q, t.printer.workbench.copilot.topics[topic]);
  const d = ctx.detail;
  const active = activeJobOf(ctx);
  const id = `brix-${Date.now()}`;

  if (!d) {
    return {
      id,
      role: "brix",
      text: r().waitingData,
    };
  }

  if (asks("lubrication")) {
    const l = ctx.lubrication;
    return {
      id,
      role: "brix",
      text: !l
        ? r().noHours
        : l.due
          ? r().lubricateNow
          : r().lubricateLater(Math.ceil(l.remainingHours)),
      actions: l ? [{ id: "openLubrication", label: r().showHow }] : undefined,
    };
  }

  if (!d.printer.online) {
    return {
      id,
      role: "brix",
      text: r().offline(d.printer.name),
    };
  }

  const allSlots = d.ace.flatMap((b) => b.slots);
  const rec = recommendDrying(allSlots);

  if (d.local) {
    if (asks("bed")) return { id, role: "brix", text: t.bambu.noBedCheck, actions: [{ id: "openCamera", label: r().openCamera }] };
    if (asks("drying") && !canDry(d)) return { id, role: "brix", text: t.bambu.noDryer };
    if (d.local.control === "readOnly" && (asks("cool") || asks("heat") || asks("axes") || asks("drying"))) return { id, role: "brix", text: t.bambu.watching };
  }

  if (asks("drying")) {
    return {
      id,
      role: "brix",
      text: r().offerDrying(rec.reason),
      actions: [{ id: "startRecommendedDry", label: r().dryFor(rec.temp, rec.hours) }],
    };
  }

  if (asks("bed")) {
    if (ctx.bedCheck) {
      return {
        id,
        role: "brix",
        text: r().lastCheck(bedReportText(ctx.bedCheck)),
        actions: [
          { id: "checkBed", label: r().checkAgain },
          { id: "openCamera", label: r().openCamera },
        ],
      };
    }
    return {
      id,
      role: "brix",
      text: r().offerCamera,
      actions: [
        { id: "checkBed", label: r().checkBedNow },
        { id: "openCamera", label: r().openCamera },
      ],
    };
  }

  if (asks("cool")) {
    return {
      id,
      role: "brix",
      text: r().offerCoolDown,
      actions: [{ id: "coolDown", label: r().coolDown }],
    };
  }

  if (asks("heat")) {
    return {
      id,
      role: "brix",
      text: r().offerPreheat(String(d.temperatures.nozzle ?? "—"), String(d.temperatures.bed ?? "—")),
      actions: [
        { id: "preheatPla", label: r().preheat("PLA") },
        { id: "preheatPetg", label: r().preheat("PETG") },
        { id: "coolDown", label: r().coolDown },
      ],
    };
  }

  if (asks("light")) {
    return {
      id,
      role: "brix",
      text: ctx.lightOn ? r().lightIsOn : r().lightIsOff,
      actions: [{ id: "toggleLight", label: ctx.lightOn ? r().lightOff : r().lightOn }],
    };
  }

  if (asks("axes")) {
    if (active) {
      return {
        id,
        role: "brix",
        text: r().axesLocked,
      };
    }
    return {
      id,
      role: "brix",
      text: r().offerHome,
      actions: [{ id: "homeAll", label: r().homeAll }],
    };
  }

  if (asks("weight")) {
    const loaded = allSlots.filter((s) => s.loaded);
    if (loaded.length === 0) {
      return { id, role: "brix", text: r().noSpools };
    }
    const parts = loaded.map((s) => {
      const tracked = ctx.spools?.[String(s.index)];
      const mat = s.material || "PLA";
      if (!tracked) return r().slotUnknown(s.index + 1, mat);
      return r().slotGrams(s.index + 1, mat, formatGrams(tracked.remainingGrams));
    });
    const low = lowSpoolsOf(ctx);
    return {
      id,
      role: "brix",
      text: r().spoolSummary(parts.join(" · "), low.length),
      actions: [{ id: "syncAce", label: r().syncAce }],
    };
  }

  if (asks("ace")) {
    const loaded = allSlots.filter((s) => s.loaded).length;
    const low = lowSpoolsOf(ctx);
    return {
      id,
      role: "brix",
      text: r().slotsLoaded(loaded, allSlots.length, low.length),
      actions: [{ id: "syncAce", label: r().syncAce }],
    };
  }

  if (asks("job")) {
    if (!active) {
      return {
        id,
        role: "brix",
        text: r().idle(d.printer.name, String(d.temperatures.nozzle ?? "—"), String(d.temperatures.bed ?? "—")),
        actions: [{ id: "checkBed", label: r().checkBed }],
      };
    }
    if (active.state === "preparing") {
      return { id, role: "brix", text: r().preparing(active.name) };
    }
    const layers = active.currentLayer !== null && active.totalLayers !== null ? `${active.currentLayer}/${active.totalLayers}` : null;
    return {
      id,
      role: "brix",
      text: r().progress(active.name, active.progress, layers, active.remainingMinutes),
      actions: active.speedModes.length > 0 ? [{ id: "silentMode", label: r().silentMode }] : undefined,
    };
  }

  // Helpful general overview & checklist
  return {
    id,
    role: "brix",
    text: active
      ? r().watching(active.name, active.progress)
      : r().ready(d.printer.name, rec.temp, rec.hours),
    actions: active
      ? [
          { id: "toggleLight", label: ctx.lightOn ? r().lightOff : r().lightOn },
          { id: "openCamera", label: r().openCamera },
        ]
      : [
          { id: "checkBed", label: r().checkBed },
          { id: "startRecommendedDry", label: r().dry(rec.temp, rec.hours) },
          { id: "syncAce", label: r().syncAce },
        ],
  };
}
