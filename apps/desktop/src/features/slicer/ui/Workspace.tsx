import type { ColorBy } from "../colorModes";
import { useLens } from "@/components/glass/useLens";
import { Box, Boxes, BoxSelect, Eraser, FileWarning, Layers, LayoutGrid, Maximize, Plus, Square, Wand2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { BrixellLogoLoader } from "@/components/brand/BrixellLogoLoader";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { inDesktopApp } from "@/lib/tauri";
import { useTheme } from "@/lib/theme";
import { api } from "../api";
import { errorMessage, SELF_EXPLAINING } from "../errors";
import { useSlicer } from "../SlicerContext";
import { allPlates, pausesOf } from "../state";
import type { LayerPaths, SliceResult } from "../types";
import type { ViewKind } from "../viewport/CameraRig";
import type { PlateButton } from "../viewport/PlateControls";
import { bedModelFor } from "../viewport/bedModels";
import { Assistant } from "./Assistant";
import { CanvasToolbar } from "./CanvasToolbar";
import { PlateBar } from "./PlateBar";
import { PreviewOverlay } from "./PreviewOverlay";
import { ProjectTabBar } from "./ProjectTabBar";
import { useShell } from "./ShellContext";
import { FilamentSection } from "./sidebar/FilamentSection";
import { ObjectsSection } from "./sidebar/ObjectsSection";
import { PrinterSection } from "./sidebar/PrinterSection";
import { ProcessSection } from "./sidebar/ProcessSection";
import { addPoint, type MeasurePoint } from "../measure";
import { CutPanel } from "./CutPanel";
import { MeasurePanel } from "./MeasurePanel";
import { PaintPanel } from "./PaintPanel";
import { TextDialog, type TextTarget } from "./TextDialog";
import { applyStroke, EMPTY_PAINT, type ObjectPaint, type PaintMode } from "../paint";
import { ObjectExtrasDialog, type ExtrasTarget } from "./ObjectExtras";
import { PartMenu, type PartMenuAt } from "./PartMenu";
import { TransformPanel } from "./TransformPanel";

// three.js and its helpers are the heaviest part of the app; load them after the first paint.
const Viewport = lazy(() => import("../viewport/Viewport").then((m) => ({ default: m.Viewport })));

/** Prepare and Preview share this layout: settings on the left, the plate on the right (Orca / Anycubic Slicer Next structure). */
export function Workspace() {
  const { state, dispatch, actions, setupError } = useSlicer();
  const { view, requestView } = useShell();
  const { resolved } = useTheme();
  const setup = state.setup;
  const result = state.slice.status === "done" ? state.slice.result : null;
  const preview = usePreview(state.view === "preview" ? result : null);
  const selected = state.view === "prepare" ? state.objects.find((o) => o.id === state.selectedId) : undefined;
  // Cut tool: plane height per part, half way up until moved.
  const cutting = state.tool === "cut" && state.slice.status !== "slicing" ? selected : undefined;
  const [cutPlane, setCutPlane] = useState<{ id: number; h: number; tilt: [number, number] } | null>(null);
  const cutAt = cutting ? (cutPlane?.id === cutting.id ? cutPlane.h : cutting.footprint.height / 2) : 0;
  const cutTilt: [number, number] = cutting && cutPlane?.id === cutting.id ? cutPlane.tilt : [0, 0];
  const slicingSince = state.slice.status === "slicing" ? state.slice.startedAt : null;
  const measuring = state.tool === "measure" && state.view === "prepare" && slicingSince === null;
  const [measurePoints, setMeasurePoints] = useState<MeasurePoint[]>([]);
  const [menu, setMenu] = useState<PartMenuAt | null>(null);
  const [extras, setExtras] = useState<ExtrasTarget | null>(null);
  const [textFor, setTextFor] = useState<TextTarget | null>(null);
  // Paint tool: brush, size, and the stroke being drawn (saved as one undo step when the button goes up).
  const painting = state.tool === "paint" && state.view === "prepare" && slicingSince === null;
  const [paintMode, setPaintMode] = useState<PaintMode>("supportEnforce");
  const [paintRadius, setPaintRadius] = useState(2);
  const [draft, setDraft] = useState<{ id: number; paint: ObjectPaint } | null>(null);
  const draftRef = useRef<{ id: number; paint: ObjectPaint } | null>(null);
  const objectsRef = useRef(state.objects);
  useEffect(() => {
    objectsRef.current = state.objects;
  }, [state.objects]);
  const brush = useMemo(
    () => ({
      radius: paintRadius,
      onStroke: (id: number, tris: number[], erase: boolean, done: boolean) => {
        const cur = draftRef.current?.id === id ? draftRef.current.paint : (objectsRef.current.find((o) => o.id === id)?.paint ?? EMPTY_PAINT);
        const next = applyStroke(cur, paintMode, tris, erase);
        if (done) {
          if (draftRef.current?.id === id) dispatch({ type: "setObjectExtras", id, extras: { paint: next } });
          draftRef.current = null;
          setDraft(null);
        } else if (next !== cur || draftRef.current?.id !== id) {
          draftRef.current = { id, paint: next };
          setDraft(draftRef.current);
        }
      },
    }),
    [paintRadius, paintMode, dispatch],
  );
  const previewing = state.view === "preview";
  const has = state.objects.length > 0;
  const slotColors = useMemo(() => state.slots.map((s) => s.color), [state.slots]);

  // Shortcuts on the floor beside the plate, like Anycubic Slicer Next's plate icons.
  const plateButtons = useMemo<PlateButton[]>(
    () => [
      { id: "slice", label: t.slice.button, icon: Layers, primary: true, disabled: !has, onClick: () => void actions.slice() },
      { id: "add", label: t.toolbar.addFile, icon: Plus, onClick: () => void actions.openFiles() },
      { id: "arrange", label: t.toolbar.arrange, keys: "A", icon: LayoutGrid, disabled: !has, onClick: actions.arrangeAll },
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

  // Camera shortcuts, as in Orca: 0 3D, 1 top, 3 front, Z fit.
  useEffect(() => {
    if (state.view !== "prepare" && state.view !== "preview") return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, [role=dialog], [role=menu], [role=listbox]") || e.metaKey || e.ctrlKey || e.altKey) return;
      const kind = ({ "0": "iso", "1": "top", "3": "front", z: "fit", Z: "fit" } as Record<string, ViewKind>)[e.key];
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
        <aside aria-label="Configurações da impressão" className="glass-dense m-2.5 mr-0 bg-popover! flex min-h-0 flex-col overflow-hidden rounded-[22px]">
          <ScrollArea className="h-full">
            <PrinterSection />
            <FilamentSection />
            <ObjectsSection onExtras={setExtras} />
            <ProcessSection />
          </ScrollArea>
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
                maxHeight={setup.machine.maxHeight}
                plateName={t.plate.name(state.plate + 1)}
                plateText={t.sidebar.plateText}
                objects={state.objects}
                slotColors={slotColors}
                selection={state.selection}
                primaryId={state.selectedId}
                tool={state.tool}
                onSelect={(id, additive) => dispatch({ type: "select", id, additive })}
                onBox={(ids) => dispatch({ type: "selectMany", ids, additive: true })}
                cut={cutting ? { id: cutting.id, height: cutAt, tilt: cutTilt } : null}
                measure={measuring ? { points: measurePoints, onPoint: (p) => setMeasurePoints((pts) => addPoint(pts, p)) } : null}
                paint={painting ? { brush, draft } : null}
                onMenu={(id, x, y) => setMenu({ id, x, y })}
                onPlace={actions.place}
                onLayFace={(id, normal) => {
                  actions.layOnFace(id, normal);
                  dispatch({ type: "setTool", tool: "move" });
                }}
                preview={
                  previewing && preview.layers
                    ? {
                        layers: preview.layers,
                        upTo: preview.upTo,
                        moves: preview.moves,
                        colorBy: preview.colorBy,
                        hidden: preview.hidden,
                      }
                    : null
                }
                slicingSince={slicingSince}
                view={view}
                cubeLabels={t.view.cube}
                plateButtons={state.view === "prepare" ? plateButtons : null}
                bedModel={bedModelFor(setup.machine.name)}
                plates={
                  state.view === "prepare"
                    ? {
                        all: allPlates(state),
                        open: state.plate,
                        name: t.plate.name,
                        onOpen: (index) => dispatch({ type: "selectPlate", index }),
                        onAdd: () => dispatch({ type: "addPlate" }),
                        addLabel: t.plates.add,
                      }
                    : null
                }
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
              {painting ? (
                <PaintPanel
                  key="paint"
                  mode={paintMode}
                  onMode={setPaintMode}
                  radius={paintRadius}
                  onRadius={setPaintRadius}
                  slotColors={slotColors}
                  paint={selected ? (selected.paint ?? EMPTY_PAINT) : undefined}
                  onClear={selected ? () => dispatch({ type: "setObjectExtras", id: selected.id, extras: { paint: undefined } }) : null}
                />
              ) : measuring ? (
                <MeasurePanel key="measure" points={measurePoints} onClear={() => setMeasurePoints([])} />
              ) : cutting ? (
                <CutPanel
                  key={`cut-${cutting.id}`}
                  object={cutting}
                  height={cutAt}
                  tilt={cutTilt}
                  onPlane={(h, tilt) => setCutPlane({ id: cutting.id, h, tilt })}
                />
              ) : (
                selected && slicingSince === null && <TransformPanel key={selected.id} object={selected} />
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

            {setup && <ViewButtons onView={requestView} />}

            <AnimatePresence>{state.slice.status === "error" && state.view === "prepare" && <SliceError />}</AnimatePresence>

            <Assistant className={previewing ? "bottom-40 left-4" : "bottom-4 left-[300px]"} />
          </div>
        </main>
      </div>
    </div>
  );
}

/** Camera presets next to the view cube (bottom left, as in Anycubic Slicer Next). */
function ViewButtons({ onView }: { onView: (kind: ViewKind) => void }) {
  const lens = useLens();
  const items: {
    kind: ViewKind;
    label: string;
    key: string;
    Icon: typeof Box;
  }[] = [
    { kind: "iso", label: t.view.iso, key: "0", Icon: Boxes },
    { kind: "top", label: t.view.top, key: "1", Icon: Square },
    { kind: "front", label: t.view.front, key: "3", Icon: Box },
    { kind: "fit", label: t.view.fit, key: "Z", Icon: Maximize },
  ];
  return (
    <div role="toolbar" aria-label="Vistas" ref={lens} className="glass pointer-events-auto absolute bottom-4 left-[136px] z-10 flex gap-0.5 rounded-full p-1">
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
        <FileWarning className="size-4" />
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

/** Loads the toolpaths of a slice once, when the layer view first opens. */
function usePreview(result: SliceResult | null) {
  const [loaded, setLoaded] = useState<{
    for: SliceResult;
    layers: LayerPaths[];
  } | null>(null);
  const [upTo, setLayer] = useState(Number.MAX_SAFE_INTEGER);
  // Moves shown in the top layer; null shows the whole layer.
  const [moves, setMoves] = useState<number | null>(null);
  const setUpTo = (layer: number) => {
    setLayer(layer);
    setMoves(null);
  };
  const [colorBy, setColorBy] = useState<ColorBy>("feature");
  // Line types ("f3") and ACE slots ("t1") hidden in the preview.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setHidden((h) => {
      const next = new Set(h);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  useEffect(() => {
    if (!result) {
      if (inDesktopApp()) void api.releasePreviewCache?.().catch(() => {});
      return;
    }
    let live = true;
    api
      .toolpaths(result.gcodePath)
      .then((layers) => {
        if (!live) return;
        setLoaded({ for: result, layers });
        setLayer(layers.length - 1);
        setMoves(null);
      })
      .catch(() => live && setLoaded({ for: result, layers: [] }));
    return () => {
      live = false;
      setLoaded(null);
    };
  }, [result]);

  const layers = result && loaded?.for === result ? loaded.layers : null;
  return {
    layers,
    loading: result !== null && layers === null,
    upTo,
    setUpTo,
    moves,
    setMoves,
    colorBy,
    setColorBy,
    hidden,
    toggle,
  };
}
