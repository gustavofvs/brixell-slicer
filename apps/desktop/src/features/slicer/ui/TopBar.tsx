import { Download, Layers2, Loader2, Printer, RefreshCw, Search, Settings, UserRound } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import { BrandMark } from "@/components/brand/BrandMark";
import { LanguageMenu } from "@/components/LanguageMenu";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { isMac, modKeyLabel } from "@/lib/platform";
import { useAccounts } from "../../accounts/AccountsContext";
import { DownloadQueuePopover } from "../../hub/ui/DownloadQueuePopover";
import { PrinterQuickMenu } from "../../printer/PrinterQuickMenu";
import { SendToPrinterDialog } from "../../printer/SendToPrinterDialog";
import { useSlicer } from "../SlicerContext";
import { pausesOf, type View } from "../state";
import { useShell } from "./ShellContext";
import { HomeTabIcon, HubTabIcon, PrepareTabIcon, PreviewTabIcon, PrinterTabIcon, type TopBarIconProps } from "./TopBarIcons";

const TABS: { view: View; Icon: (props: TopBarIconProps) => React.ReactNode }[] = [
  { view: "home", Icon: HomeTabIcon },
  { view: "hub", Icon: HubTabIcon },
  { view: "prepare", Icon: PrepareTabIcon },
  { view: "preview", Icon: PreviewTabIcon },
  { view: "printer", Icon: PrinterTabIcon },
];

const swap = {
  initial: { opacity: 0, y: -4 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: 4, transition: { duration: 0.1 } },
  transition: { duration: 0.16, ease: [0.2, 0.8, 0.2, 1] as const },
};

/** Window title bar: the app draws it so it matches the rest (macOS keeps its traffic lights). */
export function TopBar() {
  const { state, dispatch, actions } = useSlicer();
  const shell = useShell();
  const sliced = state.slice.status === "done";
  const mod = modKeyLabel();
  const [sendOpen, setSendOpen] = useState(false);
  const accounts = useAccounts();

  const exportGcode = () =>
    void actions.saveGcode().then((ok) => {
      if (ok) toast.success(t.slice.exported);
    });

  const mode =
    state.view === "home" || state.view === "hub" || state.view === "printer"
      ? null
      : state.slice.status === "slicing"
        ? "slicing"
        : state.view === "preview" && sliced
          ? "export"
          : "slice";

  return (
    <header
      data-tauri-drag-region
      className={`relative z-30 grid h-14 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 border-b border-border bg-sidebar/85 pr-3 backdrop-blur-xl ${isMac() ? "pl-21" : "pl-4"}`}
    >
      <div data-tauri-drag-region className="flex min-w-0 items-center">
        <span data-tauri-drag-region className="flex items-center gap-2 text-sm font-semibold tracking-tight">
          <Logo />
          Brixell
        </span>
      </div>

      <div className="inline-flex h-10 items-center gap-0.5 rounded-full border border-border-strong/75 bg-transparent px-1.5">
        <MotionConfig reducedMotion="user">
          <Tabs value={state.view} onValueChange={(v) => dispatch({ type: "setView", view: v as View })}>
            <TabsList variant="pill" aria-label={t.nav.home} className="h-auto border-0 bg-transparent p-0">
              {TABS.map(({ view, Icon }) => {
                const disabled = view === "preview" && !sliced;
                const active = state.view === view;
                const trigger = (
                  <TabsTrigger key={view} value={view} disabled={disabled}>
                    <motion.span
                      className="inline-flex items-center gap-1.5"
                      whileTap={disabled ? undefined : { scale: 0.96 }}
                      transition={{ duration: 0.12 }}
                    >
                      <motion.span
                        className={`inline-flex ${active ? "text-primary" : "text-current transition-colors duration-200"}`}
                        animate={{ scale: active ? 1.07 : 1, y: active ? -0.5 : 0 }}
                        transition={{ type: "spring", stiffness: 520, damping: 32, mass: 0.45 }}
                      >
                        <Icon active={active} />
                      </motion.span>
                      <span>{t.nav[view]}</span>
                    </motion.span>
                    {active && (
                      <motion.span
                        layoutId="topbar-tab-indicator"
                        aria-hidden="true"
                        transition={{ type: "spring", stiffness: 520, damping: 38, mass: 0.5 }}
                        className="pointer-events-none absolute right-3.5 bottom-0.5 left-3.5 h-[2px] rounded-full bg-primary"
                      />
                    )}
                  </TabsTrigger>
                );
                return disabled ? (
                  <Hint key={view} label={t.nav.sliceFirst}>
                    <span tabIndex={-1}>{trigger}</span>
                  </Hint>
                ) : (
                  trigger
                );
              })}
            </TabsList>
          </Tabs>
        </MotionConfig>
        <PrinterQuickMenu />
      </div>

      <div data-tauri-drag-region className="flex min-w-0 items-center justify-end gap-2">
        <button
          type="button"
          onClick={shell.openLauncher}
          aria-label={t.launcher.open}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border-strong/75 bg-transparent px-3 text-xs text-muted-foreground transition-colors outline-none hover:bg-muted/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Search className="size-3.5" />
          <Kbd>{mod}K</Kbd>
        </button>
        <DownloadQueuePopover />
        <AnimatePresence mode="popLayout" initial={false}>
          {mode === "slicing" && (
            <motion.div key="slicing" {...swap} className="flex items-center gap-2">
              <span className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                <Loader2 className="size-4 animate-spin text-primary" />
                {t.slice.slicing}
              </span>
              <Button variant="outline" size="sm" className="h-9 rounded-full px-3.5" onClick={actions.cancelSlice}>
                {t.slice.cancel}
              </Button>
            </motion.div>
          )}
          {mode === "export" && (
            <motion.div key="export" {...swap} className="flex items-center gap-1.5">
              {state.slice.status === "done" && state.slice.stale && (
                <Button variant="outline" size="sm" className="h-9 rounded-full px-3.5" onClick={() => void actions.slice()}>
                  <RefreshCw />
                  {t.slice.again}
                </Button>
              )}
              <Hint label={t.slice.export}>
                <Button variant="outline" size="icon-sm" className="size-9 rounded-full border-border-strong/75" aria-label={t.slice.export} onClick={exportGcode}>
                  <Download />
                </Button>
              </Hint>
              <Button size="sm" className="h-9 rounded-full px-4" onClick={() => setSendOpen(true)}>
                <Printer />
                {t.printer.send}
              </Button>
            </motion.div>
          )}
          {mode === "slice" && (
            <motion.div key="slice" {...swap}>
              <Hint label={t.slice.button} keys={`${mod}R`}>
                <Button size="sm" className="h-9 rounded-full px-4" disabled={!state.setup || state.objects.length === 0} onClick={() => void actions.slice()}>
                  <Layers2 />
                  {t.slice.button}
                </Button>
              </Hint>
            </motion.div>
          )}
        </AnimatePresence>
        <LanguageMenu />
        <Hint label={t.accounts.title}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t.accounts.title}
            className="relative size-9 rounded-full border border-border-strong/75 bg-transparent hover:bg-muted/60"
            onClick={() => accounts.setOpen(true)}
          >
            <UserRound />
            {accounts.connectedCount > 0 && <span aria-hidden className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-success" />}
          </Button>
        </Hint>
        <Hint label={t.nav.settings} keys={`${mod},`}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t.nav.settings}
            className="size-9 rounded-full border border-border-strong/75 bg-transparent hover:bg-muted/60"
            onClick={() => shell.openSettings()}
          >
            <Settings />
          </Button>
        </Hint>
      </div>
      {state.slice.status === "done" && (
        <SendToPrinterDialog
          open={sendOpen}
          onOpenChange={setSendOpen}
          gcode={state.slice.result.gcodePath}
          gramsPerFilament={state.slice.result.summary.gramsPerFilament}
          plateMaterials={state.slots.map((s) => s.filament)}
          objectNames={state.objects.map((o) => o.name)}
          stale={state.slice.stale}
          pauses={pausesOf(state.slice)}
          machine={state.setup?.machine.name}
          onOpenWorkbench={() => dispatch({ type: "setView", view: "printer" })}
        />
      )}
    </header>
  );
}

/** Brixell mark, from the official logo. */
function Logo() {
  return <BrandMark className="size-5 text-foreground" />;
}
