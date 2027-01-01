import { BrickIcon } from "@/components/brand/BrickIcon";
import emptyRecentDark from "@/assets/banners/empty-recent-dark.webp";
import emptyRecentLight from "@/assets/banners/empty-recent-light.webp";
import { ThemedArt } from "@/components/brand/ThemedArt";
import { Droplets, X } from "@/components/icons";
import { memo, useEffect, useRef, useState } from "react";
import type * as React from "react";
import { RevealWords } from "@/components/glass/Reveal";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { readableOn } from "@/lib/color";
import { formatDuration, formatGrams, formatNumber, midSentence } from "@/lib/format";
import { modKeyLabel } from "@/lib/platform";
import type { RecentFile } from "@/lib/recent";
import { inDesktopApp } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { useAccounts } from "../../accounts/AccountsContext";
import { hubApi } from "../../hub/api";
import { HomeCatalogStrip } from "../../hub/ui/HomeCatalogStrip";
import { hexOf } from "../../printer/aceSync";
import { isOtherModel } from "../../printer/mapping";
import { runningJob, useLastGlance, usePrinterGlance, type PrinterGlance } from "../../printer/usePrinterGlance";
import { setWorkbenchTab } from "../../printer/workbench/workbenchNav";
import { openDoctor } from "../../doctor/doctor";
import { openMaker } from "../../maker/maker";
import { preloadMaker } from "../../maker/MakerHost";
import { useSlicer } from "../SlicerContext";
import { HomeWorld } from "./HomeWorld";
import { printerPhoto } from "./printerPhoto";
import { severalFilaments } from "../state";
import { ShapeMenu } from "./ShapeMenu";
import { PrinterDialog } from "./sidebar/PrinterDialog";
import { useShell } from "./ShellContext";

const PRINTER_REFRESH_MS = 20_000;
/** One row; the rest opens with "Ver todos". */
const RECENT_FIRST = 6;
/** Height of the window bar. */
const BAR_PX = 56;
/** How far the page starts over the landscape, for its rounded corners. */
const SHEET_OVER_PX = 28;

/** `onCovered` tells the bar above when the page has slid over the landscape and needs a ground of its own. */
export const HomeScreen = memo(function HomeScreen({ onCovered }: { onCovered?: (covered: boolean) => void }) {
  const world = useRef<HTMLElement>(null);
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scroller = sheet.current?.closest<HTMLElement>("[data-radix-scroll-area-viewport]");
    if (!onCovered || !scroller) return;
    const read = () => onCovered(scroller.scrollTop > (world.current?.offsetHeight ?? 0) - SHEET_OVER_PX - BAR_PX);
    read();
    scroller.addEventListener("scroll", read, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", read);
      onCovered(false);
    };
  }, [onCovered]);

  return (
    <ScrollArea className="h-full">
      {/* Stays in place while the page slides over it. */}
      <section ref={world} className="sticky top-0 bg-[#b9dcff] dark:bg-[#2c3a78]">
        <World />
        <div className="mx-auto grid min-h-[max(488px,100dvh-max(248px,108px+9.8vw))] max-w-[max(1440px,84vw)] grid-cols-[minmax(0,1fr)_288px] items-center gap-6 px-10 pt-18 pb-12">
          <StartActions />
          <PrinterPanel />
        </div>
      </section>

      <div ref={sheet} className="relative -mt-7 rounded-t-[28px] bg-background shadow-[0_-12px_40px_-12px_rgb(1_22_39/0.35)]">
        <div className="mx-auto flex max-w-[max(1440px,84vw)] flex-col gap-11 px-10 pt-5 pb-16">
          <RecentFiles />
          <HomeCatalogStrip />
        </div>
      </div>
    </ScrollArea>
  );
});

/**
 * The last reading, only when it is of the printer chosen here: a linked Bambu Lab
 * must not lend its print to a Kobra, nor the other way round.
 */
function useChosenGlance(glance: PrinterGlance | null): PrinterGlance | null {
  const { state, printers } = useSlicer();
  const machine = state.setup?.machine;
  if (!machine) return null;
  if (!glance?.detail) return glance;
  // Until the list of models is here, only the same name counts as the same printer.
  const known = printers.length > 0 ? printers.map((p) => p.model) : [glance.detail.printer.model];
  return isOtherModel(glance.detail.printer.model, machine.model, known) ? null : glance;
}

/** The landscape, with the lighthouse as tall as the print that is running. */
function World() {
  const glance = useChosenGlance(useLastGlance());
  const job = runningJob(glance?.job);
  return <HomeWorld progress={job ? job.progress : null} />;
}

function StartActions() {
  const { state, dispatch, actions } = useSlicer();
  const shell = useShell();
  const ready = state.setup !== null;
  const mod = modKeyLabel();
  const toPrepare = () => dispatch({ type: "setView", view: "prepare" });
  const onPlate = state.objects.length;
  const main = "h-12 bg-[#d93d0c] bg-none px-6 text-base font-semibold text-white shadow-[0_10px_24px_-12px_rgb(120_30_0/0.7)] hover:bg-[#b93208] dark:from-transparent dark:to-transparent";
  const quiet = "h-9 bg-popover/75 px-3.5 text-foreground hover:bg-popover dark:hover:bg-popover";

  return (
    <div className="relative flex flex-col justify-center gap-6">
      <div>
        <h1 className="max-w-[14ch] font-display text-[clamp(3rem,4.7vw,4.5rem)] leading-[0.96] font-semibold tracking-[-0.045em] text-balance">
          <RevealWords text={t.home.question} />
        </h1>
        <p className={cn("mt-4 max-w-[38ch] text-[15px] leading-snug text-pretty", !inDesktopApp() && "font-medium")}>
          {inDesktopApp() ? t.home.dropHint : t.plate.desktopOnly}
        </p>
      </div>

      <div className="flex flex-col items-start gap-2.5">
        <div className="flex flex-wrap gap-2.5">
          {onPlate > 0 ? (
            <Button className={main} onClick={toPrepare} onPointerEnter={() => shell.prefetchView("prepare")}>
              {t.home.continue}
              <span className="font-normal opacity-85">{t.home.continueHint(onPlate)}</span>
            </Button>
          ) : (
            <Button
              className={main}
              disabled={!ready}
              onClick={actions.newProject}
              onPointerEnter={() => shell.prefetchView("prepare")}
            >
              {t.home.newProject}
            </Button>
          )}
          <Button
            variant="ghost"
            className="h-12 bg-popover px-5 text-base text-foreground hover:bg-accent dark:hover:bg-accent"
            disabled={!ready}
            onClick={() => void actions.openFiles().then(toPrepare)}
          >
            {t.home.openFile}
            <Kbd className="ml-1">{mod}O</Kbd>
          </Button>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Button variant="ghost" className={quiet} disabled={!ready} onClick={openMaker} onPointerEnter={preloadMaker}>
            {t.maker.title}
          </Button>
          <ShapeMenu
            onPick={(kind) => {
              void actions.addPrimitive(kind);
              toPrepare();
            }}
          >
            <Button variant="ghost" className={quiet} disabled={!ready}>
              {t.home.shapes}
            </Button>
          </ShapeMenu>
          <Button variant="ghost" className={quiet} onClick={() => dispatch({ type: "setView", view: "hub" })} onPointerEnter={() => shell.prefetchView("hub")}>
            {t.home.exploreModels}
          </Button>
          <Button variant="ghost" className={quiet} disabled={!ready} onClick={() => openDoctor()}>
            {t.doctor.title}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** What the printer is doing now and what is loaded for the next print. */
function PrinterPanel() {
  const { state, dispatch, actions, printers, setupError } = useSlicer();
  const shell = useShell();
  const accounts = useAccounts();
  const { glance: seen } = usePrinterGlance(true, PRINTER_REFRESH_MS);
  const glance = useChosenGlance(seen);
  const machine = state.setup?.machine;
  const project = severalFilaments(state) ? state.slots : state.slots.slice(0, 1);
  const [picking, setPicking] = useState(false);
  const detail = glance?.detail ?? null;
  const job = runningJob(glance?.job);
  // Without a reading of its own, only one of the Anycubic Cloud has something to connect here.
  const live = detail !== null || (machine?.cloud !== false && !seen?.detail);
  const prepStage = job?.state === "preparing" ? glance?.prep?.stage : null;
  const photo = printerPhoto(machine?.model);
  const online = detail?.printer.online ?? false;
  // What is in the printer beats what the project is set for.
  const ace = (online ? (detail?.ace ?? []) : []).flatMap((b) => b.slots).sort((a, b) => a.index - b.index);
  // Two AMS or more: small keys without the material under them, or the card would not fit.
  const many = ace.length > 4;

  return (
    <aside
      aria-labelledby="home-printer"
      // Solid on purpose: glass over a landscape that moves would be blurred again on every frame.
      className="relative flex max-h-[430px] min-h-[340px] flex-col self-stretch rounded-[28px] bg-popover p-5 shadow-pop"
    >
      {!machine ? (
        setupError ? (
          <div role="alert" className="m-auto text-center text-sm text-pretty">
            <h2 id="home-printer" className="font-medium">
              {t.plate.setupError}
            </h2>
            <span className="selectable mt-1 block font-mono text-xs break-words opacity-70">{setupError.detail}</span>
          </div>
        ) : inDesktopApp() ? (
          <InlineLoader size="sm" label={t.plate.loading} className="m-auto" />
        ) : (
          <h2 id="home-printer" className="text-sm font-semibold">
            {t.home.printer}
          </h2>
        )
      ) : (
        <>
          <h2 id="home-printer" className="shrink-0 truncate text-base font-semibold">
            {detail?.printer.name ?? machine.model}
          </h2>
          <p className="text-xs text-muted-foreground tabular-nums">
            {t.home.bed(...(machine.bedSize.map((n) => formatNumber(n)) as [string, string]), formatNumber(machine.maxHeight))}
            {", "}
            {midSentence(t.home.nozzle(formatNumber(machine.nozzleDiameter, 1)))}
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
            <div className={cn("mt-1.5 grid gap-1.5", many ? "grid-cols-5 gap-y-1" : "grid-cols-4")}>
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
                        className={cn(many ? "h-8" : "h-10", "flex w-full items-center justify-center rounded-xl text-sm font-semibold tabular-nums", slot.loaded ? "keycap" : "bg-foreground/10 text-muted-foreground")}
                        style={slot.loaded ? ({ "--key": hexOf(slot.color), color: readableOn(hexOf(slot.color)) } as React.CSSProperties) : undefined}
                      >
                        {slot.index + 1}
                      </span>
                      {!many && <span className="w-full truncate text-center text-2xs text-muted-foreground">{slot.loaded ? slot.material : t.home.aceEmpty}</span>}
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
        <h2 id="recent-title" className="font-display text-2xl font-semibold tracking-[-0.03em]">
          {t.home.recent}
        </h2>
        {recent.length > RECENT_FIRST && (
          <Button variant="ghost" size="sm" aria-expanded={all} className="aria-expanded:bg-transparent" onClick={() => setAll((v) => !v)}>
            {all ? t.home.recentLess : t.home.recentAll(recent.length)}
          </Button>
        )}
      </div>
      {recent.length === 0 ? (
        <div className="mt-2 flex items-center justify-center gap-6">
          <ThemedArt light={emptyRecentLight} dark={emptyRecentDark} className="h-40 w-auto" />
          <p className="max-w-[34ch] text-base text-pretty text-muted-foreground">{t.home.recentEmpty}</p>
        </div>
      ) : (
        <ul className="mt-3 grid grid-cols-6 gap-x-4 gap-y-5">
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
    <li className="group relative min-w-0">
      <button
        type="button"
        disabled={disabled}
        onClick={onOpen}
        title={file.path}
        aria-label={`${t.home.reopen} ${file.name}`}
        className="block w-full rounded-[20px] text-left outline-offset-4 disabled:opacity-50"
      >
        <span className="stage relative block aspect-[4/3] overflow-hidden rounded-[20px]">
          <span className="block size-full transition-transform duration-300 ease-out group-hover:scale-[1.04]">
            <RecentThumb file={file} extension={dot > 0 ? file.name.slice(dot + 1).toUpperCase() : ""} />
          </span>
        </span>
        <span className="mt-2 block truncate px-1 text-sm font-semibold">{file.name}</span>
        <span className="block truncate px-1 text-xs text-muted-foreground tabular-nums">
          {t.home.ago(new Date(file.openedAt))}
          {sliced && `, ${formatDuration(file.lastSliceSeconds!)}, ${formatGrams(file.lastSliceGrams!)}`}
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
      <BrickIcon name="plate" className="size-12!" />
      {extension && <span className="text-xs font-medium">{extension}</span>}
    </span>
  );
}
