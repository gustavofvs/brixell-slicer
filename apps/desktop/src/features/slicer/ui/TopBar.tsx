import { Check, ChevronDown, Download, RefreshCw, Search, Settings, UserRound } from "@/components/icons";
import { AnimatePresence, motion } from "motion/react";
import { lazy, memo, Suspense, useMemo, useSyncExternalStore } from "react";
import { BrandMark } from "@/components/brand/BrandMark";
import { useLens } from "@/components/glass/useLens";
import { LanguageMenu } from "@/components/LanguageMenu";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { BRIXELL_EASE } from "@/lib/motion";
import { isMac, modKeyLabel } from "@/lib/platform";
import { plateRef } from "../plateNames";
import { useAccounts } from "../../accounts/AccountsContext";
import { JobsButton } from "../../erp/JobsButton";
import { DownloadQueuePopover } from "../../hub/ui/DownloadQueuePopover";
import { PrinterQuickMenu } from "../../printer/PrinterQuickMenu";

const PluginPrintDialog = lazy(() => import("../../plugins/ui/PluginPrintDialog").then((m) => ({ default: m.PluginPrintDialog })));
const SendToPrinterDialog = lazy(() => import("../../printer/SendToPrinterDialog").then((m) => ({ default: m.SendToPrinterDialog })));
import { jobName } from "../../printer/mapping";
import { setSendTo } from "../../plugins/sendTo";
import { ConnectGuide } from "../../printer/bambu/ConnectGuide";
import { nozzleOf, twoNozzles } from "../nozzles";
import { useSlicer } from "../SlicerContext";
import { allPlates, allSlices, pausesOf, type View } from "../state";
import { firstSlot } from "../swaps";
import { useShell } from "./ShellContext";
import { saveWithToast } from "./saveWithToast";
import { usePrintOut } from "./usePrintOut";

const TABS: readonly Exclude<View, "jobs">[] = ["home", "hub", "community", "plugins", "prepare", "preview", "printer"];

const swap = {
  initial: { opacity: 0, y: -4 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: 4, transition: { duration: 0.1 } },
  transition: { duration: 0.18, ease: BRIXELL_EASE },
};

/** Whether the window is narrower than `px`. */
function useNarrower(px: number): boolean {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener("resize", cb);
      return () => window.removeEventListener("resize", cb);
    },
    () => window.innerWidth < px,
    () => false,
  );
}

/** Window title bar: the app draws it so it matches the rest (macOS keeps its traffic lights). `clear` lets the screen show behind it. */
export const TopBar = memo(function TopBar({ clear = false }: { clear?: boolean }) {
  const { state, dispatch, actions, printers } = useSlicer();
  const shell = useShell();
  const sliced = state.slice.status === "done";
  const mod = modKeyLabel();
  const accounts = useAccounts();
  const lens = useLens({ bezel: 12, strength: 18 });
  const working = state.view === "prepare" || state.view === "preview";
  const small = useNarrower(1180);
  // Every tab keeps its name, so in a small window what the settings also hold steps aside for slicing and sending.
  const tight = small && working;
  // Sending and saving side by side: below this their full names push the settings out of the window.
  const compact = useNarrower(1440);

  const out = usePrintOut();
  const machine = state.setup?.machine;
  const knownModels = useMemo(() => printers.map((p) => p.model), [printers]);

  const slices = allSlices(state);
  const withParts = allPlates(state).filter((p) => p.length > 0).length;
  const upToDate = slices.filter((sl) => sl.status === "done" && !sl.stale).length;
  const exportLabel = machine?.gcode3mf ? t.slice.export3mf : t.slice.export;

  const mode =
    state.view === "home" || state.view === "hub" || state.view === "community" || state.view === "plugins" || state.view === "printer" || state.view === "jobs"
      ? null
      : slices.some((sl) => sl.status === "slicing")
        ? "slicing"
        : state.view === "preview" && sliced
          ? "export"
          : "slice";

  return (
    <header
      data-tauri-drag-region
      className={`relative z-30 flex h-14 shrink-0 items-center justify-between gap-2 pr-3 transition-colors duration-200 ${clear ? "bg-transparent" : "bg-background"} ${isMac() ? "pl-23" : "pl-4"}`}
    >
      <div data-tauri-drag-region className="flex min-w-max flex-1 items-center">
        <span data-tauri-drag-region className="flex items-center gap-2 text-sm font-semibold tracking-tight">
          <Logo />
          {!tight && "Brixell"}
        </span>
      </div>

      <div ref={lens} className="glass inline-flex h-10 shrink-0 items-center gap-0.5 rounded-full px-1">
        <Tabs value={state.view} onValueChange={(v) => dispatch({ type: "setView", view: v as View })}>
          <TabsList variant="pill" aria-label={t.nav.home} className="h-auto border-0 bg-transparent p-0">
            {TABS.map((view) => {
              const disabled = view === "preview" && !sliced;
              const trigger = (
                <TabsTrigger aria-controls={undefined}
                  data-lesson={`tab-${view}`}
                  value={view}
                  className={tight ? "px-2.5! text-[13px]!" : undefined}
                  disabled={disabled}
                  onPointerEnter={() => shell.prefetchView(view)}
                  onFocus={() => shell.prefetchView(view)}
                >
                  <motion.span
                    className="inline-flex items-center"
                    whileTap={disabled ? undefined : { scale: 0.96 }}
                    transition={{ duration: 0.12 }}
                  >
                    {t.nav[view]}
                  </motion.span>
                </TabsTrigger>
              );
              return (
                <Hint key={view} label={t.nav.sliceFirst} off={!disabled}>
                  <span role="presentation">{trigger}</span>
                </Hint>
              );
            })}
          </TabsList>
        </Tabs>
        <PrinterQuickMenu />
      </div>

      <div data-tauri-drag-region className="flex min-w-max flex-1 items-center justify-end gap-1.5">
        <button
          type="button"
          data-lesson="search"
          onClick={shell.openLauncher}
          aria-label={t.launcher.open}
          className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-full bg-transparent px-2.5 text-xs text-muted-foreground transition-colors outline-none hover:bg-accent/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring xl:px-3"
        >
          <Search className="size-3.5" />
          <Kbd className="hidden xl:inline-flex">{mod}K</Kbd>
        </button>
        <DownloadQueuePopover />
        <AnimatePresence mode="popLayout" initial={false}>
          {mode === "slicing" && (
            <motion.div key="slicing" {...swap} className="flex items-center gap-2">
              <InlineLoader size="sm" label={t.slice.slicing} />
              <Button variant="outline" size="sm" className="h-8.5 rounded-full px-3" onClick={actions.cancelSlice}>
                {t.slice.cancel}
              </Button>
            </motion.div>
          )}
          {mode === "export" && (
            <motion.div key="export" data-lesson="send" {...swap} className="flex items-center gap-1.5">
              {state.slice.status === "done" && state.slice.stale && (
                <Hint label={t.slice.again} off={!compact}>
                  <Button variant="outline" size="sm" className="h-8.5 rounded-full px-3" aria-label={t.slice.again} onClick={() => void actions.slice()}>
                    {compact ? <RefreshCw /> : t.slice.again}
                  </Button>
                </Hint>
              )}
              {/* Only what this printer can do: most have no way in from here but a file. */}
              {out.way === "file" ? (
                <ExportButton label={exportLabel} plates={upToDate} onSave={out.save} main />
              ) : (
                <>
                  <ExportButton label={exportLabel} plates={upToDate} onSave={out.save} tight={tight} compact={compact} />
                  <Button size="sm" className="h-8.5 rounded-full px-3.5" onClick={() => out.print("manual")}>
                    {out.way === "bambu" ? t.printer.bambuConnect : t.printer.send}
                  </Button>
                </>
              )}
              {machine?.gcode3mf && out.choices.length === 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" className="size-8.5 rounded-full" aria-label={t.plugins.printer.sendTo}>
                      <ChevronDown />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-64">
                    <DropdownMenuLabel>{t.plugins.printer.sendTo}</DropdownMenuLabel>
                    {/* Without a linked printer the window offers to link one. */}
                    <DropdownMenuItem onSelect={() => shell.setPrinting("manual")}>
                      <span className="flex flex-col">
                        {t.bambu.send.direct}
                        <span className="text-xs text-muted-foreground">{t.bambu.send.directHint}</span>
                      </span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={out.openBambuConnect}>
                      <span className="flex flex-col">
                        {t.printer.bambuConnect}
                        <span className="text-xs text-muted-foreground">{t.bambu.send.connectHint}</span>
                      </span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => shell.setConnectGuide(true)}>{t.bambu.connect.how}</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {out.choices.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" className="size-8.5 rounded-full" aria-label={t.plugins.printer.sendTo}>
                      <ChevronDown />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-64">
                    <DropdownMenuLabel>{t.plugins.printer.sendTo}</DropdownMenuLabel>
                    <DropdownMenuItem onSelect={() => setSendTo(null)}>
                      <Check className={out.plugin ? "invisible" : undefined} />
                      {t.plugins.printer.ways[out.own]}
                    </DropdownMenuItem>
                    {out.choices.map(({ manifest: m }) => (
                      <DropdownMenuItem key={m.id} onSelect={() => setSendTo(m.id)}>
                        <Check className={out.plugin?.manifest.id === m.id ? undefined : "invisible"} />
                        <span className="truncate">{m.contributes.printer!.name}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </motion.div>
          )}
          {mode === "slice" && (
            <motion.div key="slice" data-lesson="slice" {...swap} className="flex items-center gap-1.5">
              {withParts > 1 && (
                <Hint label={t.plates.sliceAllHint}>
                  <Button variant="outline" size="sm" className="h-8.5 rounded-full px-3" disabled={!state.setup} onClick={shell.sliceAll}>
                    {t.plates.sliceAllShort}
                  </Button>
                </Hint>
              )}
              <Hint label={t.slice.button} keys={`${mod}R`}>
                <Button size="sm" className="h-8.5 rounded-full px-3.5" disabled={!state.setup || state.objects.length === 0} onClick={() => void actions.slice()}>
                  {t.slice.button}
                </Button>
              </Hint>
            </motion.div>
          )}
        </AnimatePresence>
        <JobsButton tight={tight} />
        {!tight && (
          <>
            <LanguageMenu />
            <Hint label={t.accounts.title}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t.accounts.title}
                className="relative size-8.5 rounded-full bg-transparent hover:bg-accent/70"
                onClick={() => accounts.setOpen(true)}
              >
                <UserRound />
                {accounts.connectedCount > 0 && <span aria-hidden className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-success" />}
              </Button>
            </Hint>
          </>
        )}
        <Hint label={t.nav.settings} keys={`${mod},`}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t.nav.settings}
            className="size-8.5 rounded-full bg-transparent hover:bg-accent/70"
            onClick={() => shell.openSettings()}
          >
            <Settings />
          </Button>
        </Hint>
      </div>
      {state.slice.status === "done" && machine && shell.printing !== null && out.plugin && (
        <Suspense fallback={null}>
          <PluginPrintDialog
            plugin={out.plugin}
            result={state.slice.result}
            name={jobName(state.objects.map((o) => o.name))}
            pauses={pausesOf(state.slice)}
            machine={machine.name}
            stale={state.slice.stale}
            onClose={() => shell.setPrinting(null)}
            onSent={() => {
              shell.setPrinting(null);
              dispatch({ type: "setView", view: "printer" });
            }}
          />
        </Suspense>
      )}
      {state.slice.status === "done" && shell.printing !== null && !out.plugin && (
        <Suspense fallback={null}>
          <SendToPrinterDialog
            open
            guided={shell.printing === "guided"}
            onOpenChange={(open) => !open && shell.setPrinting(null)}
            gcode={state.slice.result.gcodePath}
            gramsPerFilament={state.slice.result.summary.gramsPerFilament}
            plateMaterials={state.slots.map((s) => s.filament)}
            plateColors={state.slots.map((s) => s.color)}
            plateNozzles={machine && twoNozzles(machine) ? state.slots.map((_, i) => nozzleOf(state, i)) : undefined}
            printSeconds={state.slice.result.summary.printSeconds}
            changes={state.slice.result.summary.changes}
            fileLayers={state.slice.result.summary.fileLayers}
            objectNames={state.objects.map((o) => o.name)}
            stale={state.slice.stale}
            pauses={pausesOf(state.slice)}
            inAir={state.slice.result.summary}
            byHand={state.manualSwap ? { swaps: state.slice.result.summary.swaps?.length ?? 0, start: firstSlot(state.slice.result.summary) } : undefined}
            machine={machine?.name}
            model={machine?.model}
            knownModels={knownModels}
            bambu={machine?.gcode3mf}
            onBambuConnect={() => {
              shell.setPrinting(null);
              out.openBambuConnect();
            }}
            onOpenWorkbench={() => dispatch({ type: "setView", view: "printer" })}
          />
        </Suspense>
      )}
      {shell.connectGuide && <ConnectGuide onOpen={out.handToConnect} onSave={out.save} onClose={() => shell.setConnectGuide(false)} />}
    </header>
  );
});

/** Saves the G-code to a file, for printers that read it from a card or USB stick. With several plates sliced it asks which. */
function ExportButton({ label, plates, onSave, main = false, tight = false, compact = false }: { label: string; plates: number; onSave: () => void; main?: boolean; tight?: boolean; compact?: boolean }) {
  const { state, actions } = useSlicer();
  const several = plates > 1;
  const button = (
    <Button
      variant={main ? "default" : tight ? "ghost" : "outline"}
      size={tight ? "icon-sm" : "sm"}
      className={tight ? "size-8.5 rounded-full" : "h-8.5 rounded-full px-3.5"}
      aria-label={label}
      onClick={several ? undefined : onSave}
    >
      {tight ? <Download /> : compact ? "G-code" : label}
      {several && !tight && <ChevronDown />}
    </Button>
  );
  const hint = main ? t.printer.fileOnly : tight ? label : t.slice.exportHint;
  if (!several) return <Hint label={hint}>{button}</Hint>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>{hint}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={onSave}>{t.plates.exportOne(plateRef(state.plateNames, state.plate))}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void saveWithToast(actions.saveAllGcode, t.plates.exportedAll)}>{t.plates.exportEvery(plates)}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Brixell mark, from the official logo. */
function Logo() {
  return <BrandMark className="size-5 text-foreground" />;
}
