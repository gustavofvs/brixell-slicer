import { ArrowRight, Box, ChevronRight, Compass, FilePlus2, FolderOpen, Shapes, X, type LucideIcon } from "lucide-react";
import { motion } from "motion/react";
import { forwardRef, useEffect, useState } from "react";
import { BrandMark } from "@/components/brand/BrandMark";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SplashSheen } from "@/components/ui/SplashSheen";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { formatDuration, formatGrams, formatNumber } from "@/lib/format";
import { BRIXELL_EASE } from "@/lib/motion";
import { modKeyLabel } from "@/lib/platform";
import { inDesktopApp } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { hubApi } from "../../hub/api";
import { HomeCatalogStrip } from "../../hub/ui/HomeCatalogStrip";
import { useSlicer } from "../SlicerContext";
import { BrixFace } from "./Brix";
import { PrinterArt } from "./PrinterArt";
import { printerPhoto } from "./printerPhoto";
import { ShapeMenu } from "./ShapeMenu";
import { useShell } from "./ShellContext";

const rise = {
  hidden: { opacity: 0, y: 12, scale: 0.986 },
  show: (i: number) => ({
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      delay: 0.04 * i,
      duration: 0.34,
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
  const toPrinter = () => dispatch({ type: "setView", view: "printer" });

  const newProject = actions.newProject;
  const filamentsByName = new Map((state.setup?.filaments ?? []).map((f) => [f.name, f]));
  const activeSlots = machine?.multiMaterial ? state.slots : state.slots.slice(0, 1);
  const pieceCount = state.objects.length;

  return (
    <ScrollArea className="relative h-full">
      {/* Subtle studio ambient glow inspired by the 3D slicer viewport */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-12 h-80 bg-[radial-gradient(ellipse_62%_55%_at_50%_-12%,color-mix(in_srgb,var(--primary)_11%,transparent),transparent_72%)]"
      />

      <div className="relative mx-auto grid max-w-[1120px] grid-cols-[minmax(0,1fr)_312px] gap-7 px-8 py-9 max-[940px]:grid-cols-1 max-[640px]:px-5">
        <div className="flex min-w-0 flex-col gap-7">
          {/* Calm studio header with animated BrandMark + live Brix status pill */}
          <motion.header
            variants={rise}
            initial="hidden"
            animate="show"
            custom={0}
            className="flex flex-wrap items-center justify-between gap-4"
          >
            <div className="flex min-w-0 items-center gap-4">
              <motion.span
                whileHover={{ scale: 1.05, rotate: -2 }}
                transition={{ type: "spring", stiffness: 420, damping: 24 }}
                className="relative flex size-13 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-border-strong/70 bg-gradient-to-br from-card to-muted/70 shadow-card"
              >
                <BrandMark className="size-8 text-foreground" />
                <SplashSheen delay={0.14} />
              </motion.span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-muted-foreground">{t.home.greeting(hour)}</p>
                <h1 className="mt-0.5 text-2xl font-semibold tracking-tight text-balance">{t.home.question}</h1>
                {!inDesktopApp() && <p className="mt-1 text-xs text-warning">{t.plate.desktopOnly}</p>}
              </div>
            </div>

            <motion.button
              type="button"
              whileHover={{ scale: 1.02, y: -1 }}
              whileTap={{ scale: 0.98 }}
              transition={{ type: "spring", stiffness: 440, damping: 28 }}
              onClick={toPrepare}
              className="group inline-flex items-center gap-2.5 rounded-full border border-border bg-card/85 py-1.5 pr-3.5 pl-2 text-left shadow-card transition-colors outline-none hover:border-primary/40 hover:bg-card focus-visible:outline-2 focus-visible:outline-ring"
            >
              <BrixFace size={28} />
              <span className="flex flex-col leading-tight">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <span className={cn("size-1.5 rounded-full", pieceCount > 0 ? "bg-primary" : "bg-success")} />
                  {pieceCount > 0 ? t.home.continueHint(pieceCount) : "Mesa pronta"}
                </span>
                <span className="text-2xs text-muted-foreground">
                  {pieceCount > 0 ? "Ir para Preparar" : "Estúdio Brixell"}
                </span>
              </span>
              <ChevronRight className="size-3.5 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-foreground" />
            </motion.button>
          </motion.header>

          {/* 4 tactile primary action cards */}
          <div className="grid grid-cols-4 gap-3.5 max-[880px]:grid-cols-2 max-[520px]:grid-cols-1">
            {pieceCount > 0 ? (
              <motion.div variants={rise} initial="hidden" animate="show" custom={1}>
                <ActionCard icon={Box} title={t.home.continue} hint={t.home.continueHint(pieceCount)} onClick={toPrepare} primary />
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

          {/* Sleek recent files card */}
          <motion.section variants={rise} initial="hidden" animate="show" custom={4} aria-labelledby="recent-title" className="flex flex-col gap-2.5">
            <h2 id="recent-title" className="px-0.5 text-sm font-medium text-muted-foreground">
              {t.home.recent}
            </h2>
            {recent.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border-strong/75 bg-card/45 px-4 py-8 text-center text-sm text-pretty text-muted-foreground">
                {t.home.recentEmpty}
              </p>
            ) : (
              <ul className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
                {recent.map((r) => (
                  <li
                    key={r.path}
                    className="group relative flex h-15 items-center gap-3 border-b border-border/80 px-3.5 transition-colors last:border-b-0"
                  >
                    <button
                      type="button"
                      disabled={!ready}
                      onClick={() => void actions.openFiles([r.path]).then(toPrepare)}
                      className="absolute inset-0 transition-colors duration-150 outline-none hover:bg-accent/55 focus-visible:bg-accent/55 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
                      aria-label={`${t.home.reopen} ${r.name}`}
                    />
                    <span className="pointer-events-none relative flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border/70 bg-muted/70 text-muted-foreground transition-transform duration-200 group-hover:scale-[1.04]">
                      <RecentThumb path={r.path} name={r.name} />
                    </span>
                    <span className="pointer-events-none relative min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium tracking-tight">{r.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">{r.path}</span>
                    </span>
                    <span className="pointer-events-none relative flex shrink-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
                      {r.lastSliceSeconds !== undefined && r.lastSliceGrams !== undefined && (
                        <span className="rounded-full border border-border/80 bg-muted/55 px-2.5 py-0.5 font-medium text-foreground/85">
                          {formatDuration(r.lastSliceSeconds)} · {formatGrams(r.lastSliceGrams)}
                        </span>
                      )}
                      <span>{t.home.ago(new Date(r.openedAt))}</span>
                    </span>
                    <Hint label={t.home.forget}>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`${t.home.forget}: ${r.name}`}
                        onClick={() => actions.forgetRecent(r.path)}
                        className="relative opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                      >
                        <X />
                      </Button>
                    </Hint>
                  </li>
                ))}
              </ul>
            )}
          </motion.section>

          {/* Clean 3-column catalog strip */}
          <motion.div variants={rise} initial="hidden" animate="show" custom={5}>
            <HomeCatalogStrip />
          </motion.div>
        </div>

        {/* Right Column: Studio-lit Printer Stage Card + Compact Shortcuts */}
        <motion.aside variants={rise} initial="hidden" animate="show" custom={3} className="flex flex-col gap-3.5">
          <section
            aria-labelledby="printer-title"
            className="overflow-hidden rounded-2xl border border-border bg-card shadow-card"
          >
            {/* Mini 3D studio stage for the active printer */}
            <div className="relative overflow-hidden border-b border-border/80 bg-[radial-gradient(ellipse_75%_65%_at_50%_38%,color-mix(in_srgb,var(--primary)_13%,var(--muted)),var(--muted)_78%)] px-6 pt-5 pb-4">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-25 [background-image:linear-gradient(to_right,currentColor_1px,transparent_1px),linear-gradient(to_bottom,currentColor_1px,transparent_1px)] [background-size:22px_22px] [mask-image:radial-gradient(ellipse_70%_70%_at_50%_62%,black,transparent)] text-border-strong"
              />
              <div className="relative mb-2 flex items-center justify-between gap-2">
                <h2 id="printer-title" className="text-xs font-medium text-muted-foreground">
                  {t.home.printer}
                </h2>
                {machine && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-card/75 px-2 py-0.5 text-2xs font-medium text-foreground/85 tabular-nums">
                    <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
                    {formatNumber(machine.nozzleDiameter, 1)} mm
                  </span>
                )}
              </div>
              <motion.div
                whileHover={{ y: -2, scale: 1.02 }}
                transition={{ type: "spring", stiffness: 320, damping: 26 }}
                className="relative"
              >
                {photo ? (
                  <img
                    src={photo.src}
                    alt={photo.alt}
                    draggable={false}
                    className="mx-auto aspect-square w-full max-w-48 object-contain drop-shadow-[0_14px_24px_rgba(0,0,0,0.32)]"
                  />
                ) : (
                  <PrinterArt className="mx-auto w-full max-w-48" slots={state.slots.map((s) => s.color)} />
                )}
              </motion.div>
            </div>

            <div className="p-4">
              {machine ? (
                <>
                  <p className="font-semibold tracking-tight">{machine.name}</p>
                  <dl className="mt-2 flex flex-col text-sm">
                    <Spec
                      label="Mesa"
                      value={`${formatNumber(machine.bedSize[0])} × ${formatNumber(machine.bedSize[1])} × ${formatNumber(machine.maxHeight)} mm`}
                    />
                    <Spec label="Bico" value={`${formatNumber(machine.nozzleDiameter, 1)} mm`} />
                    {state.process && <Spec label={t.home.qualityPreset} value={state.process.replace(/ @.*$/, "")} />}
                  </dl>
                  <div className="mt-3 flex flex-col gap-1.5">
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
                              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-muted/45 px-2.5 text-xs transition-all duration-150 hover:border-border-strong hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring active:scale-95"
                            >
                              <span
                                className="size-2.5 shrink-0 rounded-full ring-1 ring-border-strong"
                                style={{ background: slot.color, boxShadow: `0 0 8px ${slot.color}55` }}
                              />
                              <span className="font-medium tabular-nums">{i + 1}</span>
                              <span className="max-w-20 truncate text-muted-foreground">{shortMat}</span>
                            </button>
                          </Hint>
                        );
                      })}
                    </div>
                  </div>
                  <div className="mt-3.5 flex flex-col gap-1.5">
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
                    variant="outline"
                    size="sm"
                    className="group mt-3.5 w-full rounded-full border-primary/35 bg-primary/8 text-foreground hover:border-primary/60 hover:bg-primary/14"
                    onClick={toPrinter}
                  >
                    {t.home.openWorkbench}
                    <ArrowRight className="transition-transform duration-200 group-hover:translate-x-0.5" />
                  </Button>
                </>
              ) : (
                <InlineLoader size="sm" label={t.plate.loading} />
              )}
            </div>
          </section>

          <section aria-label="Atalhos" className="rounded-2xl border border-border bg-card p-4 shadow-card">
            <ul className="flex flex-col gap-2.5 text-sm">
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
    <div className="flex h-7.5 items-center justify-between gap-2 border-b border-border/75 last:border-b-0">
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

/** A sleek clickable action card. forwardRef so it can be a menu trigger (asChild). */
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
        "group relative flex h-full min-h-34 w-full flex-col items-start justify-start gap-4 overflow-hidden rounded-2xl border p-4 text-left shadow-card outline-none",
        primary
          ? "border-primary/35 bg-gradient-to-br from-primary/14 via-card to-card hover:border-primary/60"
          : "border-border bg-card hover:border-border-strong",
        "transition-[transform,border-color,box-shadow,background-color] duration-200 ease-out-soft hover:-translate-y-1 hover:shadow-pop active:translate-y-0 active:scale-[0.98]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45 aria-expanded:border-primary",
        className,
      )}
      {...props}
    >
      {primary && <SplashSheen delay={0.28} />}
      <span className="relative flex w-full items-center justify-between">
        <span
          className={cn(
            "flex size-9.5 items-center justify-center rounded-xl transition-transform duration-200 group-hover:scale-105",
            primary
              ? "bg-primary text-primary-foreground shadow-[0_6px_16px_-4px_color-mix(in_srgb,var(--primary)_65%,transparent)]"
              : "border border-border/80 bg-muted/75 text-foreground",
          )}
        >
          <Icon className="size-4.5" />
        </span>
        {keys ? (
          <Kbd>{keys}</Kbd>
        ) : (
          <ArrowRight className="size-4 -translate-x-1 text-muted-foreground opacity-0 transition-[opacity,transform] duration-200 group-hover:translate-x-0 group-hover:opacity-100" />
        )}
      </span>
      <span className="relative">
        <span className="flex items-center gap-1 font-semibold tracking-tight">
          {title}
          <ChevronRight className="size-3.5 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5" />
        </span>
        <span className="mt-0.5 block text-xs text-pretty text-muted-foreground">{hint}</span>
      </span>
    </button>
  );
});
