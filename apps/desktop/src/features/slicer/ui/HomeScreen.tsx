import {
  ArrowRight,
  BookmarkCheck,
  Box,
  ChevronRight,
  Circle,
  Clock,
  Compass,
  Cylinder,
  Disc3,
  FilePlus2,
  FolderOpen,
  Printer,
  Search,
  Shapes,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { motion } from "motion/react";
import { forwardRef, useEffect, useState } from "react";
import { BrandMark } from "@/components/brand/BrandMark";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { formatDuration, formatGrams, formatMoney, formatNumber } from "@/lib/format";
import { BRIXELL_EASE } from "@/lib/motion";
import { modKeyLabel } from "@/lib/platform";
import { inDesktopApp } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { hubApi } from "../../hub/api";
import { useHub } from "../../hub/HubContext";
import { HomeCatalogStrip } from "../../hub/ui/HomeCatalogStrip";
import { useSlicer } from "../SlicerContext";
import { PrinterArt } from "./PrinterArt";
import { printerPhoto } from "./printerPhoto";
import { ShapeMenu } from "./ShapeMenu";
import { useShell } from "./ShellContext";

const rise = {
  hidden: { opacity: 0, y: 10, scale: 0.99 },
  show: (i: number) => ({
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      delay: 0.03 * i,
      duration: 0.28,
      ease: BRIXELL_EASE,
    },
  }),
};

export function HomeScreen() {
  const { state, dispatch, actions, recent, printers } = useSlicer();
  const { library } = useHub();
  const shell = useShell();
  const ready = state.setup !== null;
  const machine = state.setup?.machine;
  const photo = printerPhoto(machine?.model);
  const hour = new Date().getHours();
  const mod = modKeyLabel();
  const toPrepare = () => dispatch({ type: "setView", view: "prepare" });
  const toHub = () => dispatch({ type: "setView", view: "hub" });
  const toPrinter = () => dispatch({ type: "setView", view: "printer" });

  const newProject = actions.newProject;
  const filamentsByName = new Map((state.setup?.filaments ?? []).map((f) => [f.name, f]));
  const activeSlots = machine?.multiMaterial ? state.slots : state.slots.slice(0, 1);
  const queueCount = library.savedThings.filter((s) => s.inPrintQueue).length;
  const firstKgPrice = state.cost.pricePerKg[0] ?? 0;

  return (
    <ScrollArea className="h-full">
      <div className="mx-auto flex max-w-[1360px] flex-col gap-6 px-7 py-7">
        {/* Hero header + inline launcher search + live Workshop KPI strip */}
        <motion.header
          variants={rise}
          initial="hidden"
          animate="show"
          custom={0}
          className="flex flex-col gap-4 rounded-3xl border border-border bg-gradient-to-br from-card via-card to-muted/40 p-5 shadow-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3.5">
              <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl border border-primary/20 bg-primary/10 text-foreground">
                <BrandMark className="size-7 text-foreground" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted-foreground">{t.home.greeting(hour)}</p>
                <h1 className="mt-0.5 text-xl font-semibold tracking-tight text-balance">{t.home.question}</h1>
                {!inDesktopApp() && <p className="mt-1 text-xs text-warning">{t.plate.desktopOnly}</p>}
              </div>
            </div>

            <button
              type="button"
              onClick={shell.openLauncher}
              className="flex h-10 w-full max-w-sm items-center gap-2.5 rounded-full border border-border-strong/75 bg-background/65 px-4 text-left text-xs text-muted-foreground transition-colors outline-none hover:border-border-strong hover:bg-background hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Search className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{t.launcher.open}…</span>
              <Kbd>{mod}K</Kbd>
            </button>
          </div>

          <div className="grid grid-cols-4 gap-2.5 border-t border-border/70 pt-3.5 max-[900px]:grid-cols-2 max-[520px]:grid-cols-1">
            <KpiChip
              icon={Printer}
              label={t.home.printer}
              value={machine ? `${formatNumber(machine.bedSize[0])}×${formatNumber(machine.bedSize[1])} mm · ${formatNumber(machine.nozzleDiameter, 1)} mm` : "—"}
              onClick={toPrinter}
            />
            <KpiChip
              icon={Disc3}
              label={t.home.filaments}
              value={t.filamentPanel.count(activeSlots.length)}
              onClick={toPrepare}
            />
            <KpiChip
              icon={BookmarkCheck}
              label={t.hub.tabs.queue}
              value={`${queueCount}`}
              onClick={toHub}
            />
            <KpiChip
              icon={Clock}
              label={t.home.recent}
              value={`${recent.length}`}
              onClick={() => void actions.openFiles().then(toPrepare)}
            />
          </div>
        </motion.header>

        {/* Main 2-column studio layout */}
        <div className="grid grid-cols-[minmax(0,1fr)_340px] items-start gap-6 max-[1060px]:grid-cols-1">
          <div className="flex min-w-0 flex-col gap-6">
            {/* Quick-start action cards */}
            <div className="grid grid-cols-4 gap-3 max-[860px]:grid-cols-2 max-[520px]:grid-cols-1">
              {state.objects.length > 0 ? (
                <motion.div variants={rise} initial="hidden" animate="show" custom={1}>
                  <ActionCard icon={Box} title={t.home.continue} hint={t.home.continueHint(state.objects.length)} onClick={toPrepare} primary />
                </motion.div>
              ) : (
                <motion.div variants={rise} initial="hidden" animate="show" custom={1}>
                  <ActionCard icon={FilePlus2} title={t.home.newProject} hint={t.home.newProjectHint} onClick={newProject} disabled={!ready} primary />
                </motion.div>
              )}
              <motion.div variants={rise} initial="hidden" animate="show" custom={2}>
                <ActionCard
                  icon={FolderOpen}
                  title={t.home.openFile}
                  hint={t.home.openFileHint}
                  keys={`${mod}O`}
                  onClick={() => void actions.openFiles().then(toPrepare)}
                  disabled={!ready}
                />
              </motion.div>
              <motion.div variants={rise} initial="hidden" animate="show" custom={3}>
                <ShapeMenu
                  onPick={(kind) => {
                    void actions.addPrimitive(kind);
                    toPrepare();
                  }}
                >
                  <ActionCard icon={Shapes} title={t.home.shapes} hint={t.home.shapesHint} disabled={!ready} />
                </ShapeMenu>
              </motion.div>
              <motion.div variants={rise} initial="hidden" animate="show" custom={4}>
                <ActionCard icon={Compass} title={t.home.exploreModels} hint={t.home.exploreModelsHint} onClick={toHub} />
              </motion.div>
            </div>

            {/* 1-click quick-create templates strip */}
            <motion.div variants={rise} initial="hidden" animate="show" custom={2} className="flex flex-wrap items-center gap-2">
              <QuickTemplatePill
                icon={Box}
                label={t.extras.shapes.cube}
                disabled={!ready}
                onClick={() => {
                  void actions.addPrimitive("cube");
                  toPrepare();
                }}
              />
              <QuickTemplatePill
                icon={Cylinder}
                label={t.extras.shapes.cylinder}
                disabled={!ready}
                onClick={() => {
                  void actions.addPrimitive("cylinder");
                  toPrepare();
                }}
              />
              <QuickTemplatePill
                icon={Circle}
                label={t.extras.shapes.sphere}
                disabled={!ready}
                onClick={() => {
                  void actions.addPrimitive("sphere");
                  toPrepare();
                }}
              />
              <span aria-hidden="true" className="mx-1 h-4 w-px bg-border max-[640px]:hidden" />
              <QuickTemplatePill icon={Printer} label={t.home.openWorkbench} onClick={toPrinter} />
              <QuickTemplatePill icon={Wallet} label={t.appSettings.sections.costs} onClick={() => shell.openSettings("costs")} />
            </motion.div>

            {/* Recent projects 2-column grid */}
            <motion.section variants={rise} initial="hidden" animate="show" custom={3} aria-labelledby="recent-title" className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2 px-1">
                <h2 id="recent-title" className="text-sm font-semibold text-foreground">
                  {t.home.recent}
                </h2>
                {recent.length > 0 && (
                  <Button variant="ghost" size="xs" disabled={!ready} onClick={() => void actions.openFiles().then(toPrepare)}>
                    <FolderOpen className="size-3.5" />
                    {t.home.openFile}
                  </Button>
                )}
              </div>

              {recent.length === 0 ? (
                <button
                  type="button"
                  disabled={!ready}
                  onClick={() => void actions.openFiles().then(toPrepare)}
                  className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border-strong bg-muted/20 px-6 py-8 text-center transition-colors outline-none hover:border-primary/45 hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-45"
                >
                  <span className="flex size-10 items-center justify-center rounded-2xl border border-border bg-card text-muted-foreground shadow-card">
                    <FolderOpen className="size-5" />
                  </span>
                  <span className="max-w-sm text-sm text-pretty text-muted-foreground">{t.home.recentEmpty}</span>
                </button>
              ) : (
                <ul className="grid grid-cols-2 gap-3 max-[720px]:grid-cols-1">
                  {recent.map((r) => (
                    <li
                      key={r.path}
                      className="group relative flex items-center gap-3 overflow-hidden rounded-2xl border border-border bg-card p-3 shadow-card transition-[border-color,box-shadow] duration-150 hover:border-border-strong hover:shadow-pop"
                    >
                      <button
                        type="button"
                        disabled={!ready}
                        onClick={() => void actions.openFiles([r.path]).then(toPrepare)}
                        className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50"
                        aria-label={`${t.home.reopen} ${r.name}`}
                      />
                      <span className="pointer-events-none relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted text-muted-foreground">
                        <RecentThumb path={r.path} name={r.name} />
                      </span>
                      <span className="pointer-events-none relative flex min-w-0 flex-1 flex-col gap-1">
                        <span className="truncate text-sm font-semibold text-foreground">{r.name}</span>
                        <span className="truncate text-2xs text-muted-foreground">{r.path}</span>
                        <span className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground tabular-nums">
                          {r.lastSliceSeconds !== undefined && r.lastSliceGrams !== undefined && (
                            <span className="rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">
                              {formatDuration(r.lastSliceSeconds)} · {formatGrams(r.lastSliceGrams)}
                            </span>
                          )}
                          <span>{t.home.ago(new Date(r.openedAt))}</span>
                        </span>
                      </span>
                      <Hint label={t.home.forget}>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`${t.home.forget}: ${r.name}`}
                          onClick={() => actions.forgetRecent(r.path)}
                          className="relative self-start opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                        >
                          <X />
                        </Button>
                      </Hint>
                    </li>
                  ))}
                </ul>
              )}
            </motion.section>

            {/* Enhanced Hub strip (4-column grid + discovery tile) */}
            <motion.div variants={rise} initial="hidden" animate="show" custom={4}>
              <HomeCatalogStrip />
            </motion.div>
          </div>

          {/* Right Workshop column */}
          <motion.aside variants={rise} initial="hidden" animate="show" custom={2} className="flex flex-col gap-4">
            <section aria-labelledby="printer-title" className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
              <div className="flex items-center justify-between gap-2 px-4 pt-4">
                <h2 id="printer-title" className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {t.home.printer}
                </h2>
                {machine && (
                  <span className="rounded-full border border-border bg-muted/45 px-2 py-0.5 font-num text-2xs text-muted-foreground">
                    {formatNumber(machine.nozzleDiameter, 1)} mm
                  </span>
                )}
              </div>

              <div className="relative mx-4 my-3 flex h-48 items-center justify-center overflow-hidden rounded-2xl border border-border/60 bg-gradient-to-b from-muted/35 via-muted/65 to-muted/95 p-3">
                <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-radial from-primary/14 via-transparent to-transparent" />
                {photo ? (
                  <img src={photo.src} alt={photo.alt} draggable={false} className="relative z-10 max-h-44 w-auto object-contain drop-shadow-xl" />
                ) : (
                  <PrinterArt className="relative z-10 h-40 w-auto" slots={state.slots.map((s) => s.color)} />
                )}
              </div>

              <div className="flex flex-col gap-3 px-4 pb-4">
                {machine ? (
                  <>
                    <p className="text-sm font-semibold">{machine.name}</p>
                    <dl className="grid grid-cols-3 gap-1.5 text-center">
                      <SpecPill label="Mesa" value={`${formatNumber(machine.bedSize[0])}×${formatNumber(machine.bedSize[1])}`} />
                      <SpecPill label="Bico" value={`${formatNumber(machine.nozzleDiameter, 1)} mm`} />
                      <SpecPill label={t.home.qualityPreset} value={state.process ? state.process.replace(/ @.*$/, "") : "—"} />
                    </dl>

                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs text-muted-foreground">{t.home.filaments}</span>
                      <div className="flex flex-wrap gap-1.5">
                        {activeSlots.map((slot, i) => {
                          const info = filamentsByName.get(slot.filament);
                          const cleanName = slot.filament.replace(/ @.*$/, "");
                          const shortMat = info?.material ?? cleanName;
                          return (
                            <Hint key={i} label={t.home.editFilamentHint(i + 1, cleanName)}>
                              <button
                                type="button"
                                onClick={() => shell.openProfiles({ kind: "filament", name: slot.filament, slot: i })}
                                aria-label={t.home.editFilamentHint(i + 1, cleanName)}
                                className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-muted/50 px-2.5 text-xs transition-colors hover:border-border-strong hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                              >
                                <span className="size-2.5 shrink-0 rounded-full ring-1 ring-border-strong" style={{ background: slot.color }} />
                                <span className="font-num text-2xs">{i + 1}</span>
                                <span className="max-w-20 truncate text-muted-foreground">{shortMat}</span>
                              </button>
                            </Hint>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <span id="change-printer" className="text-xs text-muted-foreground">
                        {t.home.changePrinter}
                      </span>
                      <Select value={machine.name} onValueChange={(v) => void actions.choosePrinter(v)}>
                        <SelectTrigger aria-labelledby="change-printer" className="rounded-xl">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(printers.length > 0 ? printers : [machine]).map((p) => (
                            <SelectItem key={p.name} value={p.name}>
                              {p.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-2xs text-muted-foreground">{t.home.morePrinters}</p>
                    </div>

                    <Button
                      size="sm"
                      className="w-full rounded-full bg-primary text-primary-foreground hover:bg-primary-hover"
                      onClick={toPrinter}
                    >
                      {t.home.openWorkbench}
                      <ArrowRight />
                    </Button>
                  </>
                ) : (
                  <InlineLoader size="sm" label={t.plate.loading} />
                )}
              </div>
            </section>

            {/* Workshop Costs & Shortcuts card */}
            <section aria-label={t.appSettings.sections.costs} className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-card">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  <Wallet className="size-3.5 text-primary" />
                  {t.appSettings.sections.costs}
                </h3>
                <button
                  type="button"
                  onClick={() => shell.openSettings("costs")}
                  className="text-2xs font-medium text-primary hover:underline"
                >
                  Editar
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => shell.openSettings("costs")}
                  className="rounded-xl border border-border bg-muted/35 p-2.5 text-left transition-colors hover:border-border-strong hover:bg-muted/60"
                >
                  <span className="block text-2xs text-muted-foreground">Slot 1 / kg</span>
                  <span className="font-num text-sm text-foreground">{formatMoney(firstKgPrice)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => shell.openSettings("costs")}
                  className="rounded-xl border border-border bg-muted/35 p-2.5 text-left transition-colors hover:border-border-strong hover:bg-muted/60"
                >
                  <span className="block text-2xs text-muted-foreground">Energia / kWh</span>
                  <span className="font-num text-sm text-foreground">{formatMoney(state.cost.energyPriceKwh)}</span>
                </button>
              </div>

              <ul className="flex flex-col gap-1.5 border-t border-border/70 pt-3 text-xs">
                <Shortcut label={t.launcher.open} keys={`${mod}K`} />
                <Shortcut label={t.home.openFile} keys={`${mod}O`} />
                <Shortcut label={t.slice.button} keys={`${mod}R`} />
              </ul>
            </section>
          </motion.aside>
        </div>
      </div>
    </ScrollArea>
  );
}

function RecentThumb({ path, name }: { path: string; name: string }) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!inDesktopApp() || !path.toLowerCase().endsWith(".3mf")) return;
    let live = true;
    void hubApi.recentThumbnailUrl(path).then((url) => {
      if (live) setSrc(url);
    });
    return () => {
      live = false;
    };
  }, [path]);

  if (src) {
    return <img src={src} alt={name} draggable={false} className="size-full object-cover" />;
  }
  return <Box className="size-5 opacity-60" />;
}

function KpiChip({
  icon: Icon,
  label,
  value,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-2.5 rounded-2xl border border-border/75 bg-card/70 px-3 py-2 text-left transition-colors hover:border-border-strong hover:bg-card focus-visible:outline-2 focus-visible:outline-ring"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-muted text-primary">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-2xs text-muted-foreground">{label}</span>
        <span className="font-num block truncate text-xs text-foreground">{value}</span>
      </span>
    </button>
  );
}

function QuickTemplatePill({
  icon: Icon,
  label,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-muted-foreground transition-colors outline-none hover:border-border-strong hover:bg-accent/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-45"
    >
      <Icon className="size-3.5 text-primary" />
      {label}
    </button>
  );
}

function SpecPill({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-border/70 bg-muted/35 px-2 py-2">
      <dt className="truncate text-2xs text-muted-foreground">{label}</dt>
      <dd className="font-num mt-0.5 truncate text-xs text-foreground">{value}</dd>
    </div>
  );
}

function Shortcut({ label, keys }: { label: string; keys: string }) {
  return (
    <li className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <Kbd>{keys}</Kbd>
    </li>
  );
}

/** A big clickable card. forwardRef so it can be a menu trigger (asChild). */
const ActionCard = forwardRef<
  HTMLButtonElement,
  {
    icon: LucideIcon;
    title: string;
    hint: string;
    keys?: string;
    primary?: boolean;
  } & React.ComponentProps<"button">
>(function ActionCard({ icon: Icon, title, hint, keys, primary, className, ...props }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        "group flex h-full min-h-32 w-full flex-col items-start justify-start gap-3.5 rounded-2xl border p-4 text-left shadow-card outline-none",
        primary ? "border-primary/30 bg-gradient-to-br from-primary/10 via-card to-card" : "border-border bg-card",
        "transition-[transform,border-color,box-shadow,background-color] duration-200 ease-out-soft hover:-translate-y-0.5 hover:border-border-strong hover:shadow-pop active:translate-y-0 active:scale-[0.985]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45 aria-expanded:border-primary",
        className,
      )}
      {...props}
    >
      <span className="flex w-full items-center justify-between">
        <span className={cn("flex size-9 items-center justify-center rounded-xl", primary ? "bg-primary text-primary-foreground shadow-sm" : "bg-muted text-foreground")}>
          <Icon className="size-4.5" />
        </span>
        {keys ? (
          <Kbd>{keys}</Kbd>
        ) : (
          <ArrowRight className="size-4 -translate-x-1 text-muted-foreground opacity-0 transition-[opacity,transform] duration-200 group-hover:translate-x-0 group-hover:opacity-100" />
        )}
      </span>
      <span>
        <span className="flex items-center gap-1 font-semibold">
          {title}
          <ChevronRight className="size-3.5 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5" />
        </span>
        <span className="mt-0.5 block text-xs text-pretty text-muted-foreground">{hint}</span>
      </span>
    </button>
  );
});
