import { ArrowRight, ChevronDown } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import quickFilamentsImg from "@/assets/printers/quick-filaments.webp";
import quickSettingsImg from "@/assets/printers/quick-settings.webp";
import quickThermalImg from "@/assets/printers/quick-thermal.webp";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SplashSheen } from "@/components/ui/SplashSheen";
import { t } from "@/i18n/pt-BR";
import { BRIXELL_EASE, panelUnveil, staggerRise } from "@/lib/motion";
import { inDesktopApp } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { useAccounts } from "../accounts/AccountsContext";
import { useSlicer } from "../slicer/SlicerContext";
import { printerPhoto } from "../slicer/ui/printerPhoto";
import { cloudApi, pickPrinter, type CloudJob, type PrinterDetail } from "./cloudApi";
import { formatGrams, loadSpoolInventory, type SpoolInventory } from "./workbench/filamentTracker";
import { setWorkbenchTab, type WorkbenchSideTab } from "./workbench/workbenchNav";

interface QuickSnapshot {
  signedIn: boolean;
  detail: PrinterDetail | null;
  job: CloudJob | null;
  spools: SpoolInventory;
}

/**
 * OpenBot-style two-column glass mega-menu next to the Impressora tab.
 * Fetches live telemetry strictly on open (zero idle network traffic).
 */
export function PrinterQuickMenu() {
  const { state, dispatch } = useSlicer();
  const accounts = useAccounts();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [snap, setSnap] = useState<QuickSnapshot | null>(null);

  useEffect(() => {
    if (!open || !inDesktopApp()) return;
    let alive = true;
    const timer = window.setTimeout(() => setLoading(true), 0);

    void (async () => {
      try {
        const status = await cloudApi.status();
        if (!alive) return;
        if (!status.signedIn) {
          setSnap({ signedIn: false, detail: null, job: null, spools: {} });
          return;
        }
        const list = await cloudApi.printers();
        if (!alive) return;
        const pick = pickPrinter(list);
        if (!pick) {
          setSnap({ signedIn: true, detail: null, job: null, spools: {} });
          return;
        }
        const [detail, job] = await Promise.all([cloudApi.printerDetail(pick.id), cloudApi.job(pick.id)]);
        if (!alive) return;
        setSnap({ signedIn: true, detail, job, spools: loadSpoolInventory(pick.id) });
      } catch {
        if (alive) setSnap({ signedIn: false, detail: null, job: null, spools: {} });
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [open]);

  const goTo = (tab: WorkbenchSideTab) => {
    setOpen(false);
    setWorkbenchTab(tab);
    dispatch({ type: "setView", view: "printer" });
  };

  const q = t.printer.quickMenu;
  const detail = snap?.detail ?? null;
  const job = snap?.job ?? null;
  const activeJob = job && (job.state === "printing" || job.state === "paused" || job.state === "preparing");
  const photo = printerPhoto(detail?.printer.model ?? state.setup?.machine.model);

  const badgeText = !detail
    ? q.badgeConnect
    : !detail.printer.online
      ? q.badgeOffline
      : activeJob || detail.printer.busy
        ? q.badgeLive
        : q.badgeReady;

  const allSlots = detail?.ace.flatMap((b) => b.slots) ?? [];
  const loadedSlots = allSlots.filter((s) => s.loaded);
  const lowestGrams = loadedSlots
    .map((s) => snap?.spools[String(s.index)]?.remainingGrams)
    .filter((v): v is number => v !== undefined)
    .sort((a, b) => a - b)[0];

  const filamentsSub = detail && allSlots.length > 0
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

      <PopoverContent align="start" sideOffset={10} className="w-[min(500px,calc(100vw-2rem))] overflow-hidden rounded-3xl p-0">
        <motion.div {...panelUnveil} className="relative overflow-hidden">
          <SplashSheen delay={0.04} className="opacity-70" />
          <div className="grid grid-cols-[196px_minmax(0,1fr)] gap-3 p-3.5 max-[520px]:grid-cols-1">
            {/* Left featured card */}
            <motion.button
              type="button"
              {...staggerRise(0, 0.02)}
              whileHover={{ scale: 1.012 }}
              whileTap={{ scale: 0.985 }}
              onClick={() => goTo("overview")}
              className="group relative flex min-h-[196px] flex-col justify-between overflow-hidden rounded-2xl bg-gradient-to-br from-blue-600 via-blue-700 to-slate-950 p-3.5 text-left text-white shadow-card focus-visible:outline-2 focus-visible:outline-ring"
            >
              <SplashSheen delay={0.12} />
              <div className="pointer-events-none absolute -top-10 -right-10 size-36 rounded-full bg-sky-300/25 blur-2xl" aria-hidden="true" />
              {photo && (
                <img
                  src={photo.src}
                  alt=""
                  draggable={false}
                  className="pointer-events-none absolute -right-4 bottom-8 size-28 object-contain opacity-30 transition-transform duration-300 group-hover:scale-105"
                />
              )}

              <span className="relative inline-flex w-fit items-center gap-1.5 rounded-full border border-white/25 bg-white/12 px-2.5 py-0.5 text-2xs font-semibold tracking-wide backdrop-blur-md">
                {badgeText === q.badgeLive && <span className="size-1.5 rounded-full bg-emerald-300" />}
                {badgeText}
              </span>

              <div className="relative flex flex-col gap-1">
                <p className="truncate text-sm font-semibold">{detail?.printer.name ?? q.connectTitle}</p>
                {loading && !detail ? (
                  <p className="text-xs text-white/75">{q.loading}</p>
                ) : activeJob ? (
                  <>
                    <p className="truncate text-xs text-white/85">
                      {job.name} · <span className="font-num">{job.progress}%</span>
                    </p>
                    <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-white/20">
                      <div className="h-full rounded-full bg-white" style={{ width: `${job.progress}%` }} />
                    </div>
                  </>
                ) : detail ? (
                  <p className="text-xs text-white/80 font-num">{thermalSub}</p>
                ) : (
                  <p className="text-xs leading-snug text-white/80">{q.connectBody}</p>
                )}
              </div>
            </motion.button>

            {/* Right quick-jump rows */}
            <div className="flex flex-col justify-center gap-1.5">
              <MenuRow
                index={1}
                image={quickFilamentsImg}
                title={q.filamentsTitle}
                subtitle={filamentsSub}
                onClick={() => goTo("ace")}
              />
              <MenuRow
                index={2}
                image={quickThermalImg}
                title={q.thermalTitle}
                subtitle={thermalSub}
                onClick={() => goTo("thermal")}
              />
              <MenuRow
                index={3}
                image={quickSettingsImg}
                title={q.settingsTitle}
                subtitle={q.settingsHint}
                onClick={() => goTo("settings")}
              />
            </div>
          </div>

          {/* Bottom footer strip */}
          <motion.div
            {...staggerRise(4, 0.04)}
            className="flex items-center justify-between gap-3 border-t border-border bg-muted/35 px-4 py-2.5 text-xs"
          >
            <span className="truncate text-muted-foreground">{q.footerHint}</span>
            {showConnect ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  accounts.setOpen(true);
                }}
                className="inline-flex shrink-0 items-center gap-1 font-semibold text-foreground transition-colors hover:text-primary"
              >
                {q.connectAccount}
                <ArrowRight className="size-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => goTo("overview")}
                className="inline-flex shrink-0 items-center gap-1 font-semibold text-foreground transition-colors hover:text-primary"
              >
                {q.openPanel}
                <ArrowRight className="size-3.5" />
              </button>
            )}
          </motion.div>
        </motion.div>
      </PopoverContent>
    </Popover>
  );
}

function MenuRow({
  index,
  image,
  title,
  subtitle,
  onClick,
}: {
  index: number;
  image: string;
  title: string;
  subtitle: string;
  onClick: () => void;
}) {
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
