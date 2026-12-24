import { ChevronDown } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import quickFilamentsImg from "@/assets/printers/quick-filaments.webp";
import quickSettingsImg from "@/assets/printers/quick-settings.webp";
import quickThermalImg from "@/assets/printers/quick-thermal.webp";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { t } from "@/i18n/pt-BR";
import { BRIXELL_EASE, panelUnveil, staggerRise } from "@/lib/motion";
import { inDesktopApp } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { useAccounts } from "../accounts/AccountsContext";
import { useSlicer } from "../slicer/SlicerContext";
import { printerPhoto } from "../slicer/ui/printerPhoto";
import { colorPlanOf, colorProgress } from "./colorPlan";
import { runningJob, usePrinterGlance } from "./usePrinterGlance";
import { formatGrams } from "./workbench/filamentTracker";
import { primaryBtn } from "./workbench/pillStyles";
import { setWorkbenchTab, type WorkbenchSideTab } from "./workbench/workbenchNav";

/**
 * A glance at the printer and its shortcuts, next to the printer tab.
 * Fetches live telemetry strictly on open (zero idle network traffic).
 */
export function PrinterQuickMenu() {
  const { state, dispatch } = useSlicer();
  const accounts = useAccounts();
  const [open, setOpen] = useState(false);
  const { glance: snap, loading } = usePrinterGlance(open);

  const goTo = (tab: WorkbenchSideTab) => {
    setOpen(false);
    setWorkbenchTab(tab);
    dispatch({ type: "setView", view: "printer" });
  };

  const q = t.printer.quickMenu;
  const detail = snap?.detail ?? null;
  const activeJob = runningJob(snap?.job);
  const plan = activeJob ? colorPlanOf(activeJob) : null;
  const colors = plan && activeJob && detail ? colorProgress(plan, activeJob, detail) : null;
  const photo = printerPhoto(detail?.printer.model ?? state.setup?.machine.model);

  const statusText = !detail?.printer.online ? t.printer.offline : detail.printer.busy ? t.printer.busy : t.printer.online;

  const allSlots = detail?.ace.flatMap((b) => b.slots) ?? [];
  const loadedSlots = allSlots.filter((s) => s.loaded);
  const lowestGrams = loadedSlots
    .map((s) => snap?.spools[String(s.index)]?.remainingGrams)
    .filter((v): v is number => v !== undefined)
    .sort((a, b) => a - b)[0];

  const filamentsSub =
    detail && allSlots.length > 0
      ? q.filamentsSummary(loadedSlots.length, allSlots.length, lowestGrams !== undefined ? formatGrams(lowestGrams) : null)
      : q.filamentsHint;

  const thermalSub = detail
    ? q.thermalSummary(
        detail.temperatures.nozzle !== null ? String(detail.temperatures.nozzle) : "—",
        detail.temperatures.bed !== null ? String(detail.temperatures.bed) : "—",
      )
    : q.thermalHint;

  const showConnect = inDesktopApp() && snap !== null && !snap.signedIn;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={q.open}
          className="inline-flex size-6.5 shrink-0 items-center justify-center rounded-full bg-transparent text-muted-foreground/75 transition-colors outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:text-foreground"
        >
          <ChevronDown className={cn("size-3.5 transition-transform duration-150", open && "rotate-180")} />
        </button>
      </PopoverTrigger>

      <PopoverContent align="start" sideOffset={10} className="glass-dense w-[min(500px,calc(100vw-2rem))] overflow-hidden rounded-2xl p-0">
        <motion.div {...panelUnveil} className="relative overflow-hidden">
          <div className="grid grid-cols-[196px_minmax(0,1fr)] gap-3 p-3.5 max-[520px]:grid-cols-1">
            <motion.button
              type="button"
              {...staggerRise(0, 0.02)}
              whileTap={{ scale: 0.985 }}
              onClick={() => goTo("overview")}
              className="group flex flex-col overflow-hidden rounded-xl text-left text-foreground outline-none focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="stage flex h-28 w-full items-center justify-center rounded-xl p-2.5">
                {photo && <img src={photo.src} alt="" draggable={false} className="max-h-full object-contain drop-shadow-lg" />}
              </span>
              <span className="flex w-full flex-col gap-0.5 px-1 pt-2.5">
                <span className="truncate text-sm font-semibold">{detail?.printer.name ?? q.connectTitle}</span>
                {loading && !detail ? (
                  <span className="text-xs text-muted-foreground">{q.loading}</span>
                ) : activeJob ? (
                  <>
                    <span className="truncate text-xs text-muted-foreground">
                      <span className="font-num text-foreground">{activeJob.progress}%</span> {activeJob.name}
                    </span>
                    {colors && (
                      <span className={cn("truncate text-xs", colors.now ? "font-medium text-foreground" : "text-muted-foreground")}>
                        {colors.now && colors.next
                          ? t.colorChanges[colors.now](colors.next.filament)
                          : `${t.colorChanges.label}: ${t.colorChanges.of(colors.done, colors.total)}`}
                      </span>
                    )}
                    <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-muted">
                      <span className="block h-full rounded-full bg-primary" style={{ width: `${activeJob.progress}%` }} />
                    </span>
                  </>
                ) : detail ? (
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className={cn("size-2 rounded-full", detail.printer.online ? "bg-success" : "bg-muted-foreground/60")} />
                    {statusText}
                  </span>
                ) : (
                  <span className="text-xs leading-snug text-pretty text-muted-foreground">{q.connectBody}</span>
                )}
              </span>
            </motion.button>

            {/* Right quick-jump rows */}
            <div className="flex flex-col justify-center gap-1.5">
              <MenuRow index={1} image={quickFilamentsImg} title={q.filamentsTitle} subtitle={filamentsSub} onClick={() => goTo("ace")} />
              <MenuRow index={2} image={quickThermalImg} title={q.thermalTitle} subtitle={thermalSub} onClick={() => goTo("thermal")} />
              <MenuRow index={3} image={quickSettingsImg} title={q.settingsTitle} subtitle={q.settingsHint} onClick={() => goTo("settings")} />
            </div>
          </div>

          <motion.div {...staggerRise(4, 0.04)} className="p-3.5 pt-0">
            {showConnect ? (
              <Button
                className={cn("w-full", primaryBtn)}
                onClick={() => {
                  setOpen(false);
                  accounts.setOpen(true);
                }}
              >
                {q.connectAccount}
              </Button>
            ) : (
              <Button variant="secondary" className="w-full" onClick={() => goTo("overview")}>
                {q.openPanel}
              </Button>
            )}
          </motion.div>
        </motion.div>
      </PopoverContent>
    </Popover>
  );
}

function MenuRow({ index, image, title, subtitle, onClick }: { index: number; image: string; title: string; subtitle: string; onClick: () => void }) {
  return (
    <motion.button
      type="button"
      {...staggerRise(index, 0.04)}
      whileHover={{ x: 2 }}
      whileTap={{ scale: 0.985 }}
      onClick={onClick}
      className="group flex w-full items-center gap-3 rounded-2xl p-2 text-left transition-colors outline-none hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <span className="size-11 shrink-0 overflow-hidden rounded-xl shadow-sm ring-1 ring-inset ring-white/20">
        <img
          src={image}
          alt=""
          aria-hidden="true"
          draggable={false}
          style={{ transitionTimingFunction: `cubic-bezier(${BRIXELL_EASE.join(",")})` }}
          className="size-full object-cover transition-transform duration-300 group-hover:scale-108"
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-foreground">{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{subtitle}</span>
      </span>
    </motion.button>
  );
}
