import { AnimatePresence, motion } from "motion/react";
import { lazy, Suspense, useEffect, useState } from "react";
import { t } from "../../../i18n/pt-BR";
import { inDesktopApp } from "../../../lib/tauri";
import { api } from "../api";
import { errorMessage, SELF_EXPLAINING } from "../errors";
import { useSlicer } from "../SlicerContext";
import type { LayerPaths, SliceResult } from "../types";
import type { ViewKind, ViewRequest } from "../viewport/CameraRig";
import { Assistant } from "./Assistant";
import { CanvasToolbar } from "./CanvasToolbar";
import { CloseIcon, CubeIcon, FitIcon, ViewFrontIcon, ViewIsoIcon, ViewTopIcon } from "./icons";
import { PreviewOverlay } from "./PreviewOverlay";
import { FilamentSection } from "./sidebar/FilamentSection";
import { ObjectsSection } from "./sidebar/ObjectsSection";
import { PrinterSection } from "./sidebar/PrinterSection";
import { ProcessSection } from "./sidebar/ProcessSection";
import { TransformPanel } from "./TransformPanel";

// three.js and its helpers are the heaviest part of the app; load them after the first paint.
const Viewport = lazy(() => import("../viewport/Viewport").then((m) => ({ default: m.Viewport })));

/** Prepare and Preview share this layout: settings on the left, the plate on the right. */
export function Workspace() {
  const { state, dispatch, actions, setupError, openErrors, dismissOpenErrors } = useSlicer();
  const [view, setView] = useState<ViewRequest>({ kind: "iso", n: 0 });
  const requestView = (kind: ViewKind) => setView((v) => ({ kind, n: v.n + 1 }));
  const setup = state.setup;
  const result = state.slice.status === "done" ? state.slice.result : null;
  const preview = usePreview(state.view === "preview" ? result : null);
  const selected = state.view === "prepare" ? state.objects.find((o) => o.id === state.selectedId) : undefined;
  const slicingSince = state.slice.status === "slicing" ? state.slice.startedAt : null;

  // Camera shortcuts, as in Orca: 0 3D, 1 top, 3 front, Z fit.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, select, textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
      const kind = ({ "0": "iso", "1": "top", "3": "front", z: "fit", Z: "fit" } as Record<string, ViewKind>)[e.key];
      if (kind) requestView(kind);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="grid h-full min-h-0 grid-cols-[clamp(280px,24vw,360px)_minmax(0,1fr)]">
      <aside className="flex min-h-0 flex-col gap-2 overflow-hidden border-r border-white/6 bg-ink p-2">
        <PrinterSection />
        <FilamentSection />
        <ObjectsSection />
        <ProcessSection />
      </aside>

      <main className="stage relative min-h-0 overflow-hidden">
        {!inDesktopApp() ? (
          <CenterNote>{t.plate.desktopOnly}</CenterNote>
        ) : setupError ? (
          <CenterNote>
            {t.plate.setupError}
            <span className="selectable mt-1 block font-mono text-xs opacity-70">{setupError.detail}</span>
          </CenterNote>
        ) : !setup ? (
          <CenterNote>{t.plate.loading}</CenterNote>
        ) : (
          <Suspense fallback={<CenterNote>{t.plate.loading}</CenterNote>}>
            <Viewport
              bed={setup.machine.bedSize}
              maxHeight={setup.machine.maxHeight}
              printerName={setup.machine.name.replace(/ \d\.\d nozzle$/, "")}
              objects={state.objects}
              slotColors={state.slots.map((s) => s.color)}
              selectedId={state.selectedId}
              tool={state.tool}
              onSelect={(id) => dispatch({ type: "select", id })}
              onPlace={actions.place}
              onLayFace={(id, normal) => {
                actions.layOnFace(id, normal);
                dispatch({ type: "setTool", tool: "move" });
              }}
              preview={state.view === "preview" && preview.layers ? { layers: preview.layers, upTo: preview.upTo, colorBy: preview.colorBy } : null}
              slicingSince={slicingSince}
              view={view}
            />
          </Suspense>
        )}

        <div className="pointer-events-none absolute inset-0">
          {state.view === "prepare" && setup && <CanvasToolbar />}

          <AnimatePresence>{selected && slicingSince === null && <TransformPanel key={selected.id} object={selected} />}</AnimatePresence>

          {state.view === "prepare" && setup && state.objects.length === 0 && <EmptyPlate />}

          {state.view === "preview" && preview.loading && <CenterNote>{t.preview.loading}</CenterNote>}
          {state.view === "preview" && result && preview.layers && preview.layers.length > 0 && (
            <PreviewOverlay
              layers={preview.layers}
              upTo={preview.upTo}
              onUpTo={preview.setUpTo}
              colorBy={preview.colorBy}
              onColorBy={preview.setColorBy}
              result={result}
            />
          )}

          <ViewButtons onView={requestView} shifted={state.view === "preview"} />

          {state.slice.status === "error" && state.view === "prepare" && <SliceError />}

          <AnimatePresence>
            {openErrors.length > 0 && (
              <motion.div
                role="alert"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="glass pointer-events-auto absolute top-16 left-3 z-30 max-w-sm rounded-2xl p-3 text-[13px]"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold text-danger">{t.plate.openErrors}</p>
                  <button type="button" className="text-faint hover:text-fg" aria-label={t.plate.dismiss} onClick={dismissOpenErrors}>
                    <CloseIcon size={14} />
                  </button>
                </div>
                <ul className="mt-1 flex flex-col gap-1 text-xs text-muted">
                  {openErrors.map((e) => (
                    <li key={e.path}>
                      <span className="font-medium text-fg">{e.path.split(/[\\/]/).pop()}</span>: {errorMessage(e.error)}
                    </li>
                  ))}
                </ul>
              </motion.div>
            )}
          </AnimatePresence>

          <Assistant />
        </div>
      </main>
    </div>
  );
}

function ViewButtons({ onView, shifted }: { onView: (kind: ViewKind) => void; shifted: boolean }) {
  const items: { kind: ViewKind; label: string; key: string; icon: React.ReactNode }[] = [
    { kind: "iso", label: t.view.iso, key: "0", icon: <ViewIsoIcon size={16} /> },
    { kind: "top", label: t.view.top, key: "1", icon: <ViewTopIcon size={16} /> },
    { kind: "front", label: t.view.front, key: "3", icon: <ViewFrontIcon size={16} /> },
    { kind: "fit", label: t.view.fit, key: "Z", icon: <FitIcon size={16} /> },
  ];
  return (
    <div className={`glass pointer-events-auto absolute bottom-4 z-10 flex flex-col gap-0.5 rounded-xl p-1 ${shifted ? "right-4" : "right-3"}`}>
      {items.map((i) => (
        <button
          key={i.kind}
          type="button"
          aria-label={i.label}
          title={`${i.label} (${i.key})`}
          onClick={() => onView(i.kind)}
          className="flex size-8 items-center justify-center rounded-lg text-muted hover:bg-white/8 hover:text-fg active:scale-90"
        >
          {i.icon}
        </button>
      ))}
    </div>
  );
}

function EmptyPlate() {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      className="absolute inset-x-0 top-1/3 flex flex-col items-center gap-2 text-center"
    >
      <span className="flex size-14 items-center justify-center rounded-2xl border border-dashed border-accent/60 bg-accent/10 text-accent">
        <CubeIcon size={26} />
      </span>
      <p className="text-base font-semibold">{t.plate.empty}</p>
      <p className="text-sm text-muted">{t.plate.emptyHint}</p>
    </motion.div>
  );
}

function SliceError() {
  const { state } = useSlicer();
  if (state.slice.status !== "error") return null;
  const { error } = state.slice;
  return (
    <motion.div
      role="alert"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass pointer-events-auto absolute bottom-4 left-1/2 z-20 w-[min(520px,calc(100%-24rem))] -translate-x-1/2 rounded-2xl border-danger/40 p-3 text-[13px]"
    >
      <p className="font-semibold text-danger">{t.slice.failed}</p>
      <p className="mt-0.5 text-muted">{errorMessage(error)}</p>
      {!SELF_EXPLAINING.has(error.code) && error.detail && (
        <details className="mt-1 text-xs text-faint" open={error.code === "sliceFailed"}>
          <summary className="w-fit">{t.slice.details}</summary>
          <pre className="selectable mt-1 max-h-40 overflow-auto rounded-lg bg-black/30 p-2 font-mono whitespace-pre-wrap">{error.detail}</pre>
        </details>
      )}
    </motion.div>
  );
}

function CenterNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center p-8">
      <p className="max-w-sm text-center text-sm text-pretty text-muted">{children}</p>
    </div>
  );
}

/** Loads the toolpaths of a slice once, when the layer view first opens. */
function usePreview(result: SliceResult | null) {
  const [loaded, setLoaded] = useState<{ for: SliceResult; layers: LayerPaths[] } | null>(null);
  const [upTo, setUpTo] = useState(Number.MAX_SAFE_INTEGER);
  const [colorBy, setColorBy] = useState<"feature" | "filament">("feature");

  useEffect(() => {
    if (!result || loaded?.for === result) return;
    let live = true;
    api
      .toolpaths()
      .then((layers) => {
        if (!live) return;
        setLoaded({ for: result, layers });
        setUpTo(layers.length - 1);
      })
      .catch(() => live && setLoaded({ for: result, layers: [] }));
    return () => {
      live = false;
    };
  }, [result, loaded]);

  const layers = result && loaded?.for === result ? loaded.layers : null;
  return { layers, loading: result !== null && layers === null, upTo, setUpTo, colorBy, setColorBy };
}
