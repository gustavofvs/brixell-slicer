import { ArrowRight, Box, ChevronRight, Compass, FilePlus2, FolderOpen, Shapes, X, type LucideIcon } from "lucide-react";
import { motion } from "motion/react";
import { forwardRef, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Hint } from "@/components/ui/tooltip";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { BrandMark } from "@/components/brand/BrandMark";
import { t } from "@/i18n/pt-BR";
import { formatDuration, formatGrams, formatNumber } from "@/lib/format";
import { BRIXELL_EASE } from "@/lib/motion";
import { modKeyLabel } from "@/lib/platform";
import { inDesktopApp } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { hubApi } from "../../hub/api";
import { HomeCatalogStrip } from "../../hub/ui/HomeCatalogStrip";
import { useSlicer } from "../SlicerContext";
import { PrinterArt } from "./PrinterArt";
import { printerPhoto } from "./printerPhoto";
import { ShapeMenu } from "./ShapeMenu";
import { useShell } from "./ShellContext";

const rise = {
  hidden: { opacity: 0, y: 10, scale: 0.988 },
  show: (i: number) => ({
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      delay: 0.035 * i,
      duration: 0.32,
      ease: BRIXELL_EASE,
    },
  }),
};

export function HomeScreen() {
  const { state, dispatch, actions, recent, printers } = useSlicer();
  const shell = useShell();
  const ready = state.setup !== null;
  const machine = state.setup?.machine;
  const photo = printerPhoto(machine?.model);
  const hour = new Date().getHours();
  const mod = modKeyLabel();
  const toPrepare = () => dispatch({ type: "setView", view: "prepare" });
  const toHub = () => dispatch({ type: "setView", view: "hub" });

  const newProject = actions.newProject;
  const filamentsByName = new Map((state.setup?.filaments ?? []).map((f) => [f.name, f]));
  const activeSlots = machine?.multiMaterial ? state.slots : state.slots.slice(0, 1);

  return (
    <ScrollArea className="h-full">
      <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)_300px] gap-6 px-8 py-10 max-[900px]:grid-cols-1">
        <div className="flex min-w-0 flex-col gap-7">
          <motion.header variants={rise} initial="hidden" animate="show" custom={0} className="flex items-center gap-4">
            <BrandMark className="size-12 shrink-0 text-foreground" />
            <div className="min-w-0">
              <p className="text-sm text-muted-foreground">{t.home.greeting(hour)}</p>
              <h1 className="mt-0.5 text-xl font-semibold tracking-tight text-balance">{t.home.question}</h1>
              {!inDesktopApp() && <p className="mt-2 text-sm text-warning">{t.plate.desktopOnly}</p>}
            </div>
          </motion.header>

          <div className="grid grid-cols-4 gap-3 max-[860px]:grid-cols-2 max-[520px]:grid-cols-1">
            {state.objects.length > 0 ? (
              <motion.div variants={rise} initial="hidden" animate="show" custom={1}>
                <ActionCard
                  icon={Box}
                  title={t.home.continue}
                  hint={t.home.continueHint(state.objects.length)}
                  onClick={toPrepare}
                  onPointerEnter={() => shell.prefetchView("prepare")}
                  primary
                />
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
              <ActionCard
                icon={Compass}
                title={t.home.exploreModels}
                hint={t.home.exploreModelsHint}
                onClick={toHub}
                onPointerEnter={() => shell.prefetchView("hub")}
              />
            </motion.div>
          </div>

          <motion.section variants={rise} initial="hidden" animate="show" custom={4} aria-labelledby="recent-title" className="flex flex-col gap-2">
            <h2 id="recent-title" className="px-1 text-sm font-medium text-muted-foreground">
              {t.home.recent}
            </h2>
            {recent.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border-strong px-4 py-8 text-center text-sm text-pretty text-muted-foreground">
                {t.home.recentEmpty}
              </p>
            ) : (
              <ul className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
                {recent.map((r) => (
                  <li key={r.path} className="group relative flex h-14 items-center gap-3 border-b border-border px-3 last:border-b-0">
                    <button
                      type="button"
                      disabled={!ready}
                      onClick={() => void actions.openFiles([r.path]).then(toPrepare)}
                      className="absolute inset-0 transition-colors duration-100 outline-none hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
                      aria-label={`${t.home.reopen} ${r.name}`}
                    />
                    <span className="pointer-events-none relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted text-muted-foreground">
                      <RecentThumb path={r.path} name={r.name} />
                    </span>
                    <span className="pointer-events-none relative min-w-0 flex-1">
                      <span className="block truncate font-medium">{r.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">{r.path}</span>
                    </span>
                    <span className="pointer-events-none relative shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                      {r.lastSliceSeconds !== undefined && r.lastSliceGrams !== undefined && (
                        <span className="mr-2 font-medium text-foreground/80">
                          {formatDuration(r.lastSliceSeconds)} · {formatGrams(r.lastSliceGrams)} ·
                        </span>
                      )}
                      {t.home.ago(new Date(r.openedAt))}
                    </span>
                    <Hint label={t.home.forget}>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`${t.home.forget}: ${r.name}`}
                        onClick={() => actions.forgetRecent(r.path)}
                        className="relative opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      >
                        <X />
                      </Button>
                    </Hint>
                  </li>
                ))}
              </ul>
            )}
          </motion.section>

          <motion.div variants={rise} initial="hidden" animate="show" custom={5}>
            <HomeCatalogStrip />
          </motion.div>
        </div>

        <motion.aside variants={rise} initial="hidden" animate="show" custom={3} className="flex flex-col gap-3">
          <section aria-labelledby="printer-title" className="rounded-2xl border border-border bg-card p-4 shadow-card">
            <h2 id="printer-title" className="text-sm font-medium text-muted-foreground">
              {t.home.printer}
            </h2>
            <div className="my-3 rounded-xl bg-muted/70 px-6 py-4">
              {photo ? (
                <img src={photo.src} alt={photo.alt} draggable={false} className="mx-auto aspect-square w-full max-w-52 object-contain drop-shadow-lg" />
              ) : (
                <PrinterArt className="mx-auto w-full max-w-52" slots={state.slots.map((s) => s.color)} />
              )}
            </div>
            {machine ? (
              <>
                <p className="font-semibold">{machine.name}</p>
                <dl className="mt-2 flex flex-col text-sm">
                  <Spec
                    label="Mesa"
                    value={`${formatNumber(machine.bedSize[0])} × ${formatNumber(machine.bedSize[1])} × ${formatNumber(machine.maxHeight)} mm`}
                  />
                  <Spec label="Bico" value={`${formatNumber(machine.nozzleDiameter, 1)} mm`} />
                  {state.process && <Spec label={t.home.qualityPreset} value={state.process.replace(/ @.*$/, "")} />}
                </dl>
                <div className="mt-2.5 flex flex-col gap-1.5">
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
                            <span className="font-medium tabular-nums">{i + 1}</span>
                            <span className="max-w-20 truncate text-muted-foreground">{shortMat}</span>
                          </button>
                        </Hint>
                      );
                    })}
                  </div>
                </div>
                <div className="mt-3 flex flex-col gap-1.5">
                  <span id="change-printer" className="text-xs text-muted-foreground">
                    {t.home.changePrinter}
                  </span>
                  <Select value={machine.name} onValueChange={(v) => void actions.choosePrinter(v)}>
                    <SelectTrigger aria-labelledby="change-printer">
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
                  <p className="text-xs text-muted-foreground">{t.home.morePrinters}</p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3 w-full"
                  onClick={() => dispatch({ type: "setView", view: "printer" })}
                  onPointerEnter={() => shell.prefetchView("printer")}
                >
                  {t.home.openWorkbench}
                  <ArrowRight />
                </Button>
              </>
            ) : (
              <InlineLoader size="sm" label={t.plate.loading} />
            )}
          </section>

          <section aria-label="Atalhos" className="rounded-2xl border border-border bg-card p-4 shadow-card">
            <ul className="flex flex-col gap-2 text-sm">
              <Shortcut label={t.launcher.open} keys={`${mod}K`} />
              <Shortcut label={t.home.openFile} keys={`${mod}O`} />
              <Shortcut label={t.slice.button} keys={`${mod}R`} />
            </ul>
          </section>
        </motion.aside>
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
  return <Box className="size-4.5" />;
}

function Spec({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex h-7 items-center justify-between gap-2 border-b border-border last:border-b-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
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
        "group flex h-full min-h-32 w-full flex-col items-start justify-start gap-4 rounded-2xl border border-border bg-card p-4 text-left shadow-card outline-none",
        "transition-[transform,border-color,box-shadow,background-color] duration-200 ease-out-soft hover:-translate-y-0.5 hover:border-border-strong hover:shadow-pop active:translate-y-0 active:scale-[0.985]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45 aria-expanded:border-primary",
        className,
      )}
      {...props}
    >
      <span className="flex w-full items-center justify-between">
        <span className={cn("flex size-9 items-center justify-center rounded-xl", primary ? "bg-primary text-primary-foreground" : "bg-muted text-foreground")}>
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
