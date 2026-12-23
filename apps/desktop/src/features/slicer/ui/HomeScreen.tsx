import emptyRecentDark from "@/assets/banners/empty-recent-dark.webp";
import emptyRecentLight from "@/assets/banners/empty-recent-light.webp";
import { ThemedArt } from "@/components/brand/ThemedArt";
import heroDark from "@/assets/banners/home-dark.webp";
import heroLight from "@/assets/banners/home-light.webp";
import { useTheme } from "@/lib/theme";
import { tiltHandlers } from "@/lib/tilt";
import { Box, Compass, Droplets, FilePlus2, FolderOpen, Shapes, X } from "lucide-react";
import { useEffect, useState } from "react";
import type * as React from "react";
import { RevealWords } from "@/components/glass/Reveal";
import { useLens } from "@/components/glass/useLens";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { readableOn } from "@/lib/color";
import { formatDuration, formatGrams, formatNumber } from "@/lib/format";
import { modKeyLabel } from "@/lib/platform";
import type { RecentFile } from "@/lib/recent";
import { inDesktopApp } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { useAccounts } from "../../accounts/AccountsContext";
import { hubApi } from "../../hub/api";
import { HomeCatalogStrip } from "../../hub/ui/HomeCatalogStrip";
import { hexOf } from "../../printer/aceSync";
import { runningJob, usePrinterGlance } from "../../printer/usePrinterGlance";
import { setWorkbenchTab } from "../../printer/workbench/workbenchNav";
import { useSlicer } from "../SlicerContext";
import { printerPhoto } from "./printerPhoto";
import { severalFilaments } from "../state";
import { ShapeMenu } from "./ShapeMenu";
import { PrinterDialog } from "./sidebar/PrinterDialog";
import { useShell } from "./ShellContext";

const PRINTER_REFRESH_MS = 20_000;
/** One row on a common window; the rest opens with "Ver todos". */
const RECENT_FIRST = 5;

export function HomeScreen() {
  return (
    <ScrollArea className="h-full">
      <div className="mx-auto flex max-w-[1240px] flex-col gap-12 px-6 pt-3 pb-16">
        {/* Brix and a glass benchy on the plate; the left side of the art melts into the page for the title. */}
        <section className="hero relative grid min-h-[440px] grid-cols-[minmax(0,1fr)_minmax(0,340px)_288px] items-stretch overflow-hidden rounded-[32px] border border-border max-[1080px]:grid-cols-[minmax(0,1fr)_288px] max-[720px]:grid-cols-1">
          <HeroArt />
          <StartActions />
          {/* The art's subject stands in this column. */}
          <div aria-hidden="true" className="max-[1080px]:hidden" />
          <PrinterPanel />
        </section>

        <RecentFiles />
        <HomeCatalogStrip />
      </div>
    </ScrollArea>
  );
}

function HeroArt() {
  const { resolved } = useTheme();
  return (
    <>
      <img
        src={resolved === "dark" ? heroDark : heroLight}
        alt=""
        draggable={false}
        className="pointer-events-none absolute inset-0 size-full object-cover object-center max-[1080px]:object-left"
      />
      {/* In a narrow window the subject slides under the title, which then needs a veil to stay legible. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 hidden bg-linear-to-r from-background from-30% via-background/80 via-50% to-transparent max-[1080px]:block" />
    </>
  );
}

function StartActions() {
  const { state, dispatch, actions } = useSlicer();
  const shell = useShell();
  const ready = state.setup !== null;
  const mod = modKeyLabel();
  const toPrepare = () => dispatch({ type: "setView", view: "prepare" });
  const onPlate = state.objects.length;
  const quiet = "h-9 px-3 text-foreground/80 hover:text-foreground";

  return (
    <div className="relative flex flex-col justify-center gap-7 py-10 pl-11 max-[720px]:px-7 max-[720px]:pb-4">
      <div>
        <h1 className="max-w-[11ch] text-[clamp(2.75rem,4.6vw,3.75rem)] leading-[0.98] font-medium tracking-[-0.055em] text-balance">
          <RevealWords text={t.home.question} />
        </h1>
        <p className={cn("mt-4 max-w-[36ch] text-base text-pretty", inDesktopApp() ? "text-foreground/80" : "font-medium")}>
          {inDesktopApp() ? t.home.dropHint : t.plate.desktopOnly}
        </p>
      </div>

      <div className="flex flex-col items-start gap-2.5">
        <div className="flex flex-wrap gap-2.5">
          {onPlate > 0 ? (
            <Button className="h-12 px-6 text-base font-semibold" onClick={toPrepare} onPointerEnter={() => shell.prefetchView("prepare")}>
              <Box />
              {t.home.continue}
              <span className="font-normal opacity-85">{t.home.continueHint(onPlate)}</span>
            </Button>
          ) : (
            <Button
              className="h-12 px-6 text-base font-semibold"
              disabled={!ready}
              onClick={actions.newProject}
              onPointerEnter={() => shell.prefetchView("prepare")}
            >
              <FilePlus2 />
              {t.home.newProject}
            </Button>
          )}
          <Button
            variant="ghost"
            className="glass h-12 px-5 text-base text-foreground hover:bg-accent/60"
            disabled={!ready}
            onClick={() => void actions.openFiles().then(toPrepare)}
          >
            <FolderOpen />
            {t.home.openFile}
            <Kbd className="ml-1">{mod}O</Kbd>
          </Button>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <ShapeMenu
            onPick={(kind) => {
              void actions.addPrimitive(kind);
              toPrepare();
            }}
          >
            <Button variant="ghost" className={quiet} disabled={!ready}>
              <Shapes />
              {t.home.shapes}
            </Button>
          </ShapeMenu>
          <Button variant="ghost" className={quiet} onClick={() => dispatch({ type: "setView", view: "hub" })} onPointerEnter={() => shell.prefetchView("hub")}>
            <Compass />
            {t.home.exploreModels}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Glass panel over the stage: what the printer is doing now and what is loaded for the next print. */
function PrinterPanel() {
  const { state, dispatch, actions, printers } = useSlicer();
  const shell = useShell();
  const accounts = useAccounts();
  const lens = useLens({ bezel: 20, strength: 40, blur: 9 });
  const { glance } = usePrinterGlance(true, PRINTER_REFRESH_MS);
  const machine = state.setup?.machine;
  const project = severalFilaments(state) ? state.slots : state.slots.slice(0, 1);
  const [picking, setPicking] = useState(false);
  // The live panel is the Anycubic cloud's: with another printer chosen here it would show the wrong one.
  const live = machine?.cloud !== false;
  const detail = live ? (glance?.detail ?? null) : null;
  const job = live ? runningJob(glance?.job) : null;
  const prepStage = job?.state === "preparing" ? glance?.prep?.stage : null;
  const photo = printerPhoto(machine?.model);
  const online = detail?.printer.online ?? false;
  // What is in the printer beats what the project is set for.
  const ace = (online ? (detail?.ace ?? []) : []).flatMap((b) => b.slots).sort((a, b) => a.index - b.index);

  return (
    <aside
      ref={lens}
      aria-labelledby="home-printer"
      className="glass relative m-4 flex flex-col rounded-3xl p-5 max-[720px]:mt-0"
    >
      {!machine ? (
        inDesktopApp() ? (
          <InlineLoader size="sm" label={t.plate.loading} className="m-auto" />
        ) : (
          <h2 id="home-printer" className="text-sm font-semibold">
            {t.home.printer}
          </h2>
        )
      ) : (
        <>
          <h2 id="home-printer" className="truncate text-base font-semibold">
            {detail?.printer.name ?? machine.model}
          </h2>
          <p className="text-xs text-muted-foreground tabular-nums">
            {t.home.bed(...(machine.bedSize.map((n) => formatNumber(n)) as [string, string]), formatNumber(machine.maxHeight))}
            {", "}
            {t.home.nozzle(formatNumber(machine.nozzleDiameter, 1)).toLowerCase()}
          </p>

          <div className="mt-4 flex min-h-[86px] flex-col justify-center" aria-live="polite">
            {!live && photo ? (
              <img src={photo.src} alt={photo.alt} draggable={false} className="mx-auto h-28 object-contain" />
            ) : !live ? null : job ? (
              <>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-num text-3xl leading-none">{job.progress}%</span>
                  {job.remainingMinutes !== null && (
                    <span className="text-xs text-muted-foreground tabular-nums">{t.printer.remaining(job.remainingMinutes)}</span>
                  )}
                </div>
                <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-foreground/12">
                  <div className={cn("h-full rounded-full", job.state === "paused" ? "bg-warning" : "bg-primary")} style={{ width: `${job.progress}%` }} />
                </div>
                <p className="mt-2 truncate text-xs text-muted-foreground">
                  {prepStage ? t.printer.prep.now[prepStage] : t.printer.jobState[job.state]}: {job.name}
                </p>
              </>
            ) : detail ? (
              <>
                <p className="flex items-center gap-2 text-sm font-medium">
                  <span aria-hidden="true" className={cn("size-2 rounded-full", online ? "bg-success" : "bg-muted-foreground")} />
                  {online ? (detail.printer.busy ? t.printer.busy : t.home.printerIdle) : t.home.printerOffline}
                </p>
                {online && (
                  <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">
                    {t.printer.quickMenu.thermalSummary(String(detail.temperatures.nozzle ?? "—"), String(detail.temperatures.bed ?? "—"))}
                  </p>
                )}
              </>
            ) : glance ? (
              <p className="text-xs text-pretty text-muted-foreground">{t.home.printerNotConnected}</p>
            ) : inDesktopApp() ? (
              <div aria-hidden="true" className="flex flex-col gap-2">
                <span className="h-4 w-36 animate-pulse rounded-md bg-foreground/10" />
                <span className="h-3 w-24 animate-pulse rounded-md bg-foreground/10" />
              </div>
            ) : null}
            {live && glance?.lubricationDue && (
              <button
                type="button"
                onClick={() => {
                  setWorkbenchTab("device");
                  dispatch({ type: "setView", view: "printer" });
                }}
                className="mt-2 flex items-center gap-1.5 rounded-md text-left text-xs font-medium text-amber-700 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ring dark:text-amber-300"
              >
                <Droplets aria-hidden="true" className="size-3.5 shrink-0" />
                {t.printer.workbench.lubrication.noticeTitle}
              </button>
            )}
          </div>

          <div className="mt-auto pt-3">
            <p className="text-xs text-muted-foreground">{ace.length > 0 ? t.home.aceNow : t.home.projectFilaments}</p>
            <div className="mt-1.5 grid grid-cols-4 gap-1.5">
              {ace.map((slot) => {
                const hint = t.home.aceSlotHint(slot.index + 1, slot.loaded ? slot.material : null);
                return (
                  <Hint key={slot.index} label={hint}>
                    <button
                      type="button"
                      onClick={() => {
                        setWorkbenchTab("ace");
                        dispatch({ type: "setView", view: "printer" });
                      }}
                      aria-label={hint}
                      className="flex min-w-0 flex-col items-center gap-1 rounded-xl p-0.5 outline-none focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <span
                        className={cn("flex h-10 w-full items-center justify-center rounded-xl text-sm font-semibold tabular-nums", slot.loaded ? "keycap" : "bg-foreground/10 text-muted-foreground")}
                        style={slot.loaded ? ({ "--key": hexOf(slot.color), color: readableOn(hexOf(slot.color)) } as React.CSSProperties) : undefined}
                      >
                        {slot.index + 1}
                      </span>
                      <span className="w-full truncate text-center text-2xs text-muted-foreground">{slot.loaded ? slot.material : t.home.aceEmpty}</span>
                    </button>
                  </Hint>
                );
              })}
              {(ace.length > 0 ? [] : project).map((slot, i) => {
                const name = slot.filament.replace(/ @.*$/, "");
                const material = state.setup?.filaments.find((f) => f.name === slot.filament)?.material ?? name;
                return (
                  <Hint key={i} label={t.home.editFilamentHint(i + 1, name)}>
                    <button
                      type="button"
                      onClick={() => shell.openProfiles({ kind: "filament", name: slot.filament, slot: i })}
                      aria-label={t.home.editFilamentHint(i + 1, name)}
                      className="flex min-w-0 flex-col items-center gap-1 rounded-xl p-0.5 outline-none"
                    >
                      <span
                        className="keycap flex h-10 w-full items-center justify-center rounded-xl text-sm font-semibold tabular-nums"
                        style={{ "--key": slot.color, color: readableOn(slot.color) } as React.CSSProperties}
                      >
                        {i + 1}
                      </span>
                      <span className="w-full truncate text-center text-2xs text-muted-foreground">{material}</span>
                    </button>
                  </Hint>
                );
              })}
            </div>
          </div>

          {printers.length > 1 && (
            <>
              <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={() => setPicking(true)}>
                {t.home.changePrinter}
              </Button>
              <PrinterDialog open={picking} onOpenChange={setPicking} printers={printers} machine={machine} onChange={(name) => void actions.choosePrinter(name)} />
            </>
          )}

          {!live ? null : glance && !glance.signedIn ? (
            <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={() => accounts.setOpen(true)}>
              {t.home.connect}
            </Button>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              className="mt-3 w-full"
              onClick={() => dispatch({ type: "setView", view: "printer" })}
              onPointerEnter={() => shell.prefetchView("printer")}
            >
              {t.home.openWorkbench}
            </Button>
          )}
        </>
      )}
    </aside>
  );
}

function RecentFiles() {
  const { state, dispatch, actions, recent } = useSlicer();
  const [all, setAll] = useState(false);
  const shown = all ? recent : recent.slice(0, RECENT_FIRST);

  return (
    <section aria-labelledby="recent-title">
      <div className="flex h-8 items-center justify-between gap-3">
        <h2 id="recent-title" className="text-2xl font-medium tracking-[-0.035em]">
          {t.home.recent}
        </h2>
        {recent.length > RECENT_FIRST && (
          <Button variant="ghost" size="sm" aria-expanded={all} className="aria-expanded:bg-transparent" onClick={() => setAll((v) => !v)}>
            {all ? t.home.recentLess : t.home.recentAll(recent.length)}
          </Button>
        )}
      </div>
      {recent.length === 0 ? (
        <div className="mt-3 flex flex-col items-center text-center">
          <ThemedArt light={emptyRecentLight} dark={emptyRecentDark} className="h-44 w-auto" />
          <p className="max-w-[60ch] text-sm text-pretty text-muted-foreground">{t.home.recentEmpty}</p>
        </div>
      ) : (
        <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(188px,1fr))] gap-x-4 gap-y-6">
          {shown.map((r) => (
            <RecentTile
              key={r.path}
              file={r}
              disabled={state.setup === null}
              onOpen={() => void actions.openFiles([r.path]).then(() => dispatch({ type: "setView", view: "prepare" }))}
              onForget={() => actions.forgetRecent(r.path)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function RecentTile({ file, disabled, onOpen, onForget }: { file: RecentFile; disabled: boolean; onOpen: () => void; onForget: () => void }) {
  const dot = file.name.lastIndexOf(".");
  const sliced = file.lastSliceSeconds !== undefined && file.lastSliceGrams !== undefined;
  return (
    <li {...tiltHandlers} className="group relative min-w-0 [perspective:900px]">
      <button
        type="button"
        disabled={disabled}
        onClick={onOpen}
        title={file.path}
        aria-label={`${t.home.reopen} ${file.name}`}
        className="block w-full rounded-[28px] text-left outline-offset-4 disabled:opacity-50"
      >
        <span className="stage tilt relative block aspect-[4/5] overflow-hidden rounded-[28px]">
          <RecentThumb file={file} extension={dot > 0 ? file.name.slice(dot + 1).toUpperCase() : ""} />
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-[28px] border border-border transition-colors duration-150 group-hover:border-foreground/30"
          />
          <span className="absolute inset-x-0 bottom-0 block bg-gradient-to-t from-black/85 via-black/55 to-transparent px-4 pt-12 pb-3.5 text-white">
            <span className="block truncate text-[15px] font-semibold tracking-[-0.015em]">{file.name}</span>
            <span className="block truncate text-xs text-white/75 tabular-nums">
              {t.home.ago(new Date(file.openedAt))}
              {sliced && `, ${formatDuration(file.lastSliceSeconds!)}, ${formatGrams(file.lastSliceGrams!)}`}
            </span>
          </span>
          <span aria-hidden="true" className="tilt-sheen pointer-events-none absolute inset-0" />
        </span>
      </button>
      <Hint label={t.home.forget}>
        <button
          type="button"
          aria-label={`${t.home.forget}: ${file.name}`}
          onClick={onForget}
          className="absolute top-2 right-2 flex size-7 items-center justify-center rounded-lg bg-black/60 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100 hover:bg-black/80 focus-visible:opacity-100"
        >
          <X className="size-3.5" />
        </button>
      </Hint>
    </li>
  );
}

function RecentThumb({ file, extension }: { file: RecentFile; extension: string }) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!inDesktopApp() || !file.path.toLowerCase().endsWith(".3mf")) return;
    let live = true;
    void hubApi.recentThumbnailUrl(file.path).then((url) => {
      if (live) setSrc(url);
    });
    return () => {
      live = false;
    };
  }, [file.path]);

  if (src) return <img src={src} alt="" draggable={false} className="size-full object-cover" />;
  return (
    <span className="flex size-full flex-col items-center justify-center gap-2 text-foreground/70">
      <Box className="size-9" strokeWidth={1.25} />
      {extension && <span className="text-xs font-medium">{extension}</span>}
    </span>
  );
}
