import { useLens } from "@/components/glass/useLens";
import { Box, Boxes, BoxSelect, Eraser, FromBelow, Layers, LayoutGrid, Maximize, Plates, Plus, Square, Wand2 } from "@/components/icons";
import { AnimatePresence, motion } from "motion/react";
import { type ComponentProps, lazy, memo, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { BrixellLogoLoader } from "@/components/brand/BrixellLogoLoader";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { inDesktopApp } from "@/lib/tauri";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { useHolding } from "../dropPlate";
import { errorMessage, SELF_EXPLAINING } from "../errors";
import { useSlicer } from "../SlicerContext";
import { plateTitle } from "../plateNames";
import { allPlates, pausesOf } from "../state";
import { usePreview } from "../usePreview";
import type { ViewKind } from "../viewport/CameraRig";
import type { PlateButton } from "../viewport/PlateControls";
import { bedOf, type BedArea } from "../geometry";
import { bedModelFor } from "../viewport/bedModels";
import { useLessonPhase, useTourIndex } from "../../welcome/lesson";
import { TOUR } from "../../welcome/tourSteps";
import { Assistant } from "./Assistant";
import { CanvasToolbar } from "./CanvasToolbar";
import { PlateBar } from "./PlateBar";
import { PreviewOverlay } from "./PreviewOverlay";
import { ProjectTabBar } from "./ProjectTabBar";
import { useShell } from "./ShellContext";
import { Sidebar } from "./sidebar/Sidebar";
import { useGuideRequest } from "../guide/ask";
import { useAssemble } from "../assemble/useAssemble";
import { useMeasure } from "../measure/useMeasure";
import { BrixGuide } from "./guide/BrixGuide";
import { CutPanel, CutPick } from "./CutPanel";
import { AssemblePanel } from "./AssemblePanel";
import { MeasurePanel } from "./MeasurePanel";
import { PaintPanel } from "./PaintPanel";
import { TextDialog, type TextTarget } from "./TextDialog";
import { useCut } from "../cut/useCut";
import { useEars } from "../ears/useEars";
import { EarsPanel } from "./EarsPanel";
import { usePainting } from "../painting/usePainting";
import { ObjectExtrasDialog, type ExtrasTarget } from "./ObjectExtras";
import { PartMenu, type PartMenuAt } from "./PartMenu";
import { TransformPanel } from "./TransformPanel";

// three.js and its helpers are the heaviest part of the app; load them after the first paint.
const Viewport = lazy(() => import("../viewport/Viewport").then((m) => ({ default: m.Viewport })));

/** Prepare and Preview share this layout: settings on the left, the plate on the right (Orca / Anycubic Slicer Next structure). */
export const Workspace = memo(function Workspace() {
  const { state, dispatch, actions, setupError } = useSlicer();
  const { view, requestView } = useShell();
  const { resolved } = useTheme();
  const lesson = useLessonPhase();
  const teaching = useTourIndex() < TOUR.length - 1 && lesson === "tour";
  const setup = state.setup;
  const result = state.slice.status === "done" ? state.slice.result : null;
  const preview = usePreview(state.view === "preview" ? result : null);
  const selected = state.view === "prepare" ? state.objects.find((o) => o.id === state.selectedId) : undefined;
  const cutting = state.tool === "cut" && state.slice.status !== "slicing" ? selected : undefined;
  const cut = useCut(cutting);
  const slicingSince = state.slice.status === "slicing" ? state.slice.startedAt : null;
  const cutOut = state.tool === "cut" && state.view === "prepare" && slicingSince === null;
  const measuring = state.tool === "measure" && state.view === "prepare" && slicingSince === null;
  const earing = state.tool === "brimEars" && state.view === "prepare" && slicingSince === null;
  const ears = useEars(earing ? selected : undefined);
  const measure = useMeasure(measuring ? state.objects : null);
  const assemble = useAssemble(state.tool === "assemble" && state.view === "prepare" && slicingSince === null);
  const [menu, setMenu] = useState<PartMenuAt | null>(null);
  const [extras, setExtras] = useState<ExtrasTarget | null>(null);
  const [textFor, setTextFor] = useState<TextTarget | null>(null);
  const painting = usePainting(state.tool === "paint" && state.view === "prepare" && slicingSince === null);
  // One thing at a time: the numbers of the part wait for the answer.
  const asking = useGuideRequest() !== null;
  const previewing = state.view === "preview";
  const has = state.objects.length > 0;
  const slotColors = useMemo(() => state.slots.map((s) => s.color), [state.slots]);
  const machine = state.setup?.machine;
  const area = useMemo((): BedArea => (machine ? bedOf(machine) : [0, 0]), [machine]);
  const bedModel = useMemo(() => (machine ? bedModelFor(machine) : null), [machine]);

  // Shortcuts on the floor beside the plate, like Anycubic Slicer Next's plate icons.
  const plateButtons = useMemo<PlateButton[]>(
    () => [
      { id: "slice", label: t.slice.button, icon: Layers, primary: true, disabled: !has, onClick: () => void actions.slice() },
      { id: "add", label: t.toolbar.addFile, icon: Plus, onClick: () => void actions.openFiles() },
      { id: "arrange", label: t.toolbar.arrange, keys: "A", icon: LayoutGrid, disabled: !has, onClick: () => actions.arrangeAll() },
      {
        id: "orient",
        label: t.toolbar.autoOrient,
        icon: Wand2,
        disabled: !has,
        onClick: () => toast.success(t.assistant.toasts.oriented(actions.autoOrient())),
      },
      { id: "selectAll", label: t.toolbar.selectAll, icon: BoxSelect, disabled: !has, onClick: () => dispatch({ type: "selectAll" }) },
      { id: "clear", label: t.launcher.clear, icon: Eraser, danger: true, disabled: !has, onClick: actions.clearPlate },
    ],
    [has, actions, dispatch],
  );

  // The plate is drawn again only when something it shows changes, so what it gets keeps its identity.
  const { paths, upTo, moves, colorBy, hidden } = preview;
  const shown = useMemo(() => (previewing && paths ? { paths, upTo, moves, colorBy, hidden } : null), [previewing, paths, upTo, moves, colorBy, hidden]);
  const { objects, plates: parkedPlates, plate, plateNames } = state;
  const inPrepare = state.view === "prepare";
  const plates = useMemo(
    () =>
      inPrepare
        ? {
            all: allPlates({ objects, plates: parkedPlates, plate }),
            open: plate,
            names: plateNames,
            onOpen: (index: number) => dispatch({ type: "selectPlate", index }),
            onOpenPart: (index: number, part: number) => dispatch({ type: "selectPlate", index, part }),
            onMoveToPlate: (ids: number[], from: number, to: number, spots?: Record<number, { x: number; y: number }>) =>
              dispatch({ type: "moveToPlate", ids, from, plate: to, spots, open: true }),
            onAdd: () => dispatch({ type: "addPlate" }),
            addLabel: t.plates.add,
          }
        : null,
    [inPrepare, objects, parkedPlates, plate, plateNames, dispatch],
  );
  const select = useCallback((id: number | null, additive?: boolean) => dispatch({ type: "select", id, additive }), [dispatch]);
  const { place } = actions;
  const moveParts = useCallback(
    (spots: Record<number, { x: number; y: number }>) => {
      const moved = objects.filter((o) => spots[o.id]).map((o) => ({ id: o.id, placement: { ...o.placement, ...spots[o.id] }, footprint: o.footprint }));
      if (moved.length === 1) place(moved[0]!.id, moved[0]!.placement);
      else if (moved.length > 1) dispatch({ type: "placeMany", places: moved });
    },
    [objects, place, dispatch],
  );
  const selectBox = useCallback((ids: number[]) => dispatch({ type: "selectMany", ids, additive: true }), [dispatch]);
  const openMenu = useCallback((id: number, x: number, y: number) => setMenu({ id, x, y }), []);
  const { layOnFace } = actions;
  const layFace = useCallback<ComponentProps<typeof Viewport>["onLayFace"]>(
    (id, normal) => {
      layOnFace(id, normal);
      dispatch({ type: "setTool", tool: "move" });
    },
    [layOnFace, dispatch],
  );
  const sidebarMenu = useCallback((id: number, x: number, y: number) => inPrepare && setMenu({ id, x, y }), [inPrepare]);

  // Camera shortcuts, as in Orca: 0 3D, 1 top, 2 bottom, 3 front, 4 all the plates, Z fit.
  useEffect(() => {
    if (state.view !== "prepare" && state.view !== "preview") return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, [role=dialog], [role=alertdialog], [role=menu], [role=listbox]") || e.metaKey || e.ctrlKey || e.altKey) return;
      const kind = ({ "0": "iso", "1": "top", "2": "bottom", "3": "front", "4": "plates", z: "fit", Z: "fit" } as Record<string, ViewKind>)[e.key];
      if (kind) requestView(kind);
      // T: 3D text, as in Orca (on the selected part, if there is one).
      if ((e.key === "t" || e.key === "T") && state.view === "prepare") {
        e.preventDefault();
        setTextFor({ id: state.selectedId ?? undefined });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [requestView, state.view, state.selectedId]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ProjectTabBar />
      {/* One studio from edge to edge: the settings float on it as a slab, next to the plate. */}
      <div className="stage mx-2 mb-2 grid min-h-0 flex-1 grid-cols-[clamp(296px,24vw,368px)_minmax(0,1fr)] overflow-hidden rounded-3xl border border-border">
        <aside aria-label={t.sidebar.region} className="glass-dense m-2.5 mr-0 bg-popover! flex min-h-0 flex-col overflow-hidden rounded-[22px]">
          <Sidebar onExtras={setExtras} onMenu={sidebarMenu} />
        </aside>

        <main className="relative min-h-0 overflow-hidden">
          {!inDesktopApp() ? (
            <CenterNote>{t.plate.desktopOnly}</CenterNote>
          ) : setupError ? (
            <CenterNote>
              {t.plate.setupError}
              <span className="selectable mt-1 block font-mono text-xs opacity-70">{setupError.detail}</span>
            </CenterNote>
          ) : !setup ? (
            <div className="flex h-full items-center justify-center p-8">
              <BrixellLogoLoader size={64} label={t.plate.loading} />
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center p-8">
                  <BrixellLogoLoader size={64} label={t.plate.loading} />
                </div>
              }
            >
              <Viewport
                theme={resolved}
                bed={setup.machine.bedSize}
                area={area}
                maxHeight={setup.machine.maxHeight}
                plateName={plateTitle(plateNames, state.plate)}
                objects={state.objects}
                slotColors={slotColors}
                selection={state.selection}
                primaryId={state.selectedId}
                tool={state.tool}
                onSelect={select}
                onBox={selectBox}
                cut={cut}
                measure={measure}
                assemble={assemble}
                ears={ears}
                painter={painting.painter}
                onMenu={openMenu}
                onMove={moveParts}
                onPlace={actions.place}
                onLayFace={layFace}
                preview={shown}
                slicingSince={slicingSince}
                view={view}
                cubeLabels={t.view.cube}
                plateButtons={state.view === "prepare" ? plateButtons : null}
                bedModel={bedModel}
                plates={plates}
              />
            </Suspense>
          )}

          <PartMenu at={state.view === "prepare" ? menu : null} onClose={() => setMenu(null)} onExtras={setExtras} onText={(id) => setTextFor({ id })} />
          <ObjectExtrasDialog target={extras} onClose={() => setExtras(null)} />
          <TextDialog target={textFor} onClose={() => setTextFor(null)} />

          <div className="pointer-events-none absolute inset-0">
            {state.view === "prepare" && setup && <CanvasToolbar onText={() => setTextFor({ id: state.selectedId ?? undefined })} />}
            {state.view !== "home" && setup && (state.view === "prepare" || state.plates.length > 1) && <PlateBar />}

            <AnimatePresence>
              {painting.painter ? (
                <PaintPanel key="paint" painting={painting} />
              ) : measure ? (
                <MeasurePanel key="measure" tool={measure} />
              ) : assemble && state.objects.length > 0 ? (
                <AssemblePanel key="assemble" tool={assemble} />
              ) : earing && state.objects.length > 0 ? (
                <EarsPanel key="ears" tool={ears} />
              ) : cut ? (
                <CutPanel key={`cut-${cut.object.id}`} tool={cut} />
              ) : cutOut && state.objects.length > 0 ? (
                <CutPick key="cut-pick" />
              ) : (
                selected && !asking && slicingSince === null && <OutOfTheWay key={selected.id}><TransformPanel object={selected} /></OutOfTheWay>
              )}
            </AnimatePresence>

            {previewing && preview.loading && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="glass rounded-full px-5 py-3">
                  <InlineLoader size="sm" label={t.preview.loading} />
                </div>
              </div>
            )}
            {previewing && result && preview.layers && preview.layers.length > 0 && (
              <PreviewOverlay
                layers={preview.layers}
                paths={preview.paths!}
                upTo={preview.upTo}
                onUpTo={preview.setUpTo}
                moves={preview.moves}
                onMoves={preview.setMoves}
                colorBy={preview.colorBy}
                onColorBy={preview.setColorBy}
                hidden={preview.hidden}
                onToggle={preview.toggle}
                result={result}
                pauses={pausesOf(state.slice)}
                onPauses={(pauses) => dispatch({ type: "setPauses", pauses })}
              />
            )}

            {setup && <ViewButtons onView={requestView} plates={inPrepare && state.plates.length > 1} />}

            <AnimatePresence>{state.slice.status === "error" && state.view === "prepare" && <SliceError />}</AnimatePresence>

            {/* His questions wait while the brush, the knife or the ruler is out: they would cover the part being worked on. */}
            {setup && !teaching && (
              <div className={painting.painter || cutOut || measuring || assemble || earing ? "hidden" : "contents"}>
                <BrixGuide />
              </div>
            )}
            {/* There is one Brix: while he teaches, or suggests colours in the paint panel, he is not in his corner. */}
            {!teaching && !painting.painter && (
              <Assistant
                quiet={Boolean(cutting)}
                // With more plates there is one more view to choose, and he makes room for it.
                className={previewing ? "bottom-40 left-4" : state.plates.length > 1 ? "bottom-4 left-[370px]" : "bottom-4 left-[334px]"}
                // Beside the summary and the G-code on the preview, beside the edge of the window when preparing.
                tipClassName={previewing ? "max-w-[min(460px,calc(100vw-51rem))]" : undefined}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
});

/** Steps aside while a part is carried: it may be on its way to the plate behind. */
function OutOfTheWay({ children }: { children: React.ReactNode }) {
  const holding = useHolding();
  return <div className={cn("transition-opacity duration-150", holding && "opacity-0 *:pointer-events-none!")}>{children}</div>;
}

/** Camera presets next to the view cube (bottom left, as in Anycubic Slicer Next). */
function ViewButtons({ onView, plates }: { onView: (kind: ViewKind) => void; plates: boolean }) {
  const lens = useLens();
  const items: {
    kind: ViewKind;
    label: string;
    key: string;
    Icon: typeof Box;
  }[] = [
    { kind: "iso", label: t.view.iso, key: "0", Icon: Boxes },
    { kind: "top", label: t.view.top, key: "1", Icon: Square },
    { kind: "bottom", label: t.view.bottom, key: "2", Icon: FromBelow },
    { kind: "front", label: t.view.front, key: "3", Icon: Box },
    { kind: "fit", label: t.view.fit, key: "Z", Icon: Maximize },
    ...(plates ? [{ kind: "plates" as const, label: t.view.plates, key: "4", Icon: Plates }] : []),
  ];
  return (
    <div role="toolbar" aria-label={t.view.region} ref={lens} className="glass pointer-events-auto absolute bottom-4 left-[136px] z-10 flex gap-0.5 rounded-full p-1">
      {items.map(({ kind, label, key, Icon }) => (
        <Hint key={kind} label={label} keys={key} side="top">
          <button
            type="button"
            aria-label={label}
            onClick={() => onView(kind)}
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground outline-none transition-[color,background-color,transform] duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring active:scale-90"
          >
            <Icon className="size-4" />
          </button>
        </Hint>
      ))}
    </div>
  );
}

function SliceError() {
  const { state } = useSlicer();
  if (state.slice.status !== "error") return null;
  const { error } = state.slice;
  return (
    <motion.div
      role="alert"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 6, transition: { duration: 0.12 } }}
      className="glass pointer-events-auto absolute bottom-20 left-1/2 z-20 w-[min(520px,calc(100%-2rem))] -translate-x-1/2 rounded-3xl p-4 text-sm"
    >
      <p className="flex items-center gap-2 font-semibold text-destructive">
        {t.slice.failed}
      </p>
      <p className="mt-0.5 text-muted-foreground">{errorMessage(error)}</p>
      {!SELF_EXPLAINING.has(error.code) && error.detail && (
        <Collapsible defaultOpen={error.code === "sliceFailed"} className="mt-1">
          <CollapsibleTrigger className="text-xs text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring">
            {t.slice.details}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <pre className="selectable mt-1 max-h-40 overflow-auto rounded-lg bg-muted p-2 font-mono text-xs whitespace-pre-wrap">{error.detail}</pre>
          </CollapsibleContent>
        </Collapsible>
      )}
    </motion.div>
  );
}

function CenterNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center p-8">
      <p className="max-w-sm text-center text-sm text-pretty text-muted-foreground">{children}</p>
    </div>
  );
}
