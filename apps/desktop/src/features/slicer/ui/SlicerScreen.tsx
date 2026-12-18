import { getCurrentWebview } from "@tauri-apps/api/webview";
import { lazy, Suspense, useEffect, useState } from "react";
import { PRODUCT } from "../../../config/product";
import { t } from "../../../i18n/pt-BR";
import { inDesktopApp } from "../../../lib/tauri";
import { api } from "../api";
import { errorMessage } from "../errors";
import { useSlicer } from "../SlicerContext";
import type { LayerPaths, SliceResult } from "../types";
import { AcePanel } from "./AcePanel";
import { AppSettingsDialog } from "./AppSettingsDialog";
import { ObjectPanel } from "./ObjectPanel";
import { PreviewControls } from "./PreviewControls";
import { SettingsPanel } from "./SettingsPanel";
import { SlicePanel } from "./SlicePanel";

// three.js is the heaviest part of the app; load it after the first paint.
const Viewport = lazy(() => import("../viewport/Viewport").then((m) => ({ default: m.Viewport })));

const MODEL_EXT = /\.(stl|3mf)$/i;

export function SlicerScreen() {
  const { state, dispatch, actions, setupError, openErrors, dismissOpenErrors } = useSlicer();
  const [showSettings, setShowSettings] = useState(false);
  const [dragging, setDragging] = useState(false);
  const desktop = inDesktopApp();

  // Files dropped on the window.
  useEffect(() => {
    if (!desktop) return;
    const unlisten = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "enter" || payload.type === "over") setDragging(true);
      else if (payload.type === "leave") setDragging(false);
      else if (payload.type === "drop") {
        setDragging(false);
        const files = payload.paths.filter((p) => MODEL_EXT.test(p));
        if (files.length > 0) void actions.openFiles(files);
      }
    });
    return () => void unlisten.then((stop) => stop());
  }, [desktop, actions]);

  // Delete / Backspace removes the selected part, unless typing in a box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input, select, textarea, [contenteditable]")) return;
      if ((e.key === "Delete" || e.key === "Backspace") && state.selectedId !== null) {
        e.preventDefault();
        actions.remove(state.selectedId);
      }
      if (e.key === "Escape") dispatch({ type: "select", id: null });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.selectedId, actions, dispatch]);

  const result = state.slice.status === "done" ? state.slice.result : null;
  const preview = usePreview(state.view === "preview" ? result : null);
  const setup = state.setup;

  return (
    <div className="grid h-dvh grid-rows-[auto_1fr] overflow-hidden select-none">
      <header className="flex h-12 items-center gap-3 border-b border-border px-4">
        <h1 className="text-sm font-semibold">{PRODUCT.name}</h1>
        <nav aria-label={t.slicer.prepare} className="ml-4 flex rounded-md border border-border p-0.5 text-sm">
          <button
            type="button"
            aria-pressed={state.view === "prepare"}
            onClick={() => dispatch({ type: "setView", view: "prepare" })}
            className="rounded px-3 py-1 aria-pressed:bg-surface-sunken aria-pressed:font-medium"
          >
            {t.slicer.prepare}
          </button>
          <button
            type="button"
            aria-pressed={state.view === "preview"}
            disabled={!result}
            title={result ? undefined : t.slicer.previewDisabled}
            onClick={() => dispatch({ type: "setView", view: "preview" })}
            className="rounded px-3 py-1 disabled:opacity-50 aria-pressed:bg-surface-sunken aria-pressed:font-medium"
          >
            {t.slicer.preview}
          </button>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className="btn btn-primary" disabled={!setup} onClick={() => void actions.openFiles()}>
            {t.slicer.open}
          </button>
          <button type="button" className="btn" onClick={() => setShowSettings(true)}>
            {t.slicer.settingsButton}
          </button>
        </div>
      </header>

      <div className="grid min-h-0 grid-cols-[17rem_1fr_21rem]">
        <aside className="flex min-h-0 flex-col gap-6 overflow-auto border-r border-border p-4">
          <ObjectPanel />
          <AcePanel />
        </aside>

        <main className="relative min-h-0 bg-[#1b1e23]">
          {!desktop ? (
            <CenterNote>{t.slicer.desktopOnly}</CenterNote>
          ) : setupError ? (
            <CenterNote>
              {t.slicer.setupError}
              <span className="mt-1 block font-mono text-xs opacity-70">{setupError.detail}</span>
            </CenterNote>
          ) : !setup ? (
            <CenterNote>{t.slicer.loading}</CenterNote>
          ) : (
            <Suspense fallback={<CenterNote>{t.slicer.loading}</CenterNote>}>
              <Viewport
                bed={setup.machine.bedSize}
                maxHeight={setup.machine.maxHeight}
                objects={state.objects}
                slotColors={state.slots.map((s) => s.color)}
                selectedId={state.selectedId}
                onSelect={(id) => dispatch({ type: "select", id })}
                onMove={actions.place}
                preview={preview.layers ? { layers: preview.layers, upTo: preview.upTo, colorBy: preview.colorBy } : null}
              />
            </Suspense>
          )}

          {setup && state.objects.length === 0 && state.view === "prepare" && (
            <div className="pointer-events-none absolute inset-x-0 top-6 flex justify-center">
              <div className="rounded-lg bg-black/50 px-4 py-3 text-center text-sm text-white">
                <p className="font-medium">{t.slicer.emptyTitle}</p>
                <p className="opacity-80">{t.slicer.emptyBody}</p>
              </div>
            </div>
          )}

          {state.view === "preview" && preview.loading && <CenterNote>{t.preview.loading}</CenterNote>}
          {state.view === "preview" && preview.layers && preview.layers.length > 0 && (
            <div className="pointer-events-none absolute inset-0">
              <PreviewControls
                layers={preview.layers}
                upTo={preview.upTo}
                onUpTo={preview.setUpTo}
                colorBy={preview.colorBy}
                onColorBy={preview.setColorBy}
                slotColors={state.slots.map((s) => s.color)}
              />
            </div>
          )}

          {openErrors.length > 0 && (
            <div role="alert" className="absolute top-3 left-3 max-w-sm rounded-lg bg-surface-raised p-3 text-sm shadow-lg">
              <div className="flex items-start justify-between gap-2">
                <p className="font-medium">{t.slicer.openErrors}</p>
                <button type="button" className="text-muted hover:text-fg" aria-label={t.slicer.dismiss} onClick={dismissOpenErrors}>
                  ×
                </button>
              </div>
              <ul className="mt-1 flex flex-col gap-1 text-xs">
                {openErrors.map((e) => (
                  <li key={e.path}>
                    <span className="font-mono break-all">{e.path.split(/[\\/]/).pop()}</span>: {errorMessage(e.error)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {dragging && (
            <div className="pointer-events-none absolute inset-3 flex items-center justify-center rounded-xl border-2 border-dashed border-accent bg-accent/10 text-lg font-medium text-white">
              {t.slicer.dropTitle}
            </div>
          )}
        </main>

        <aside className="flex min-h-0 flex-col border-l border-border">
          <div className="min-h-0 flex-1 overflow-auto p-4">
            <SettingsPanel />
          </div>
          <div className="border-t border-border p-4">
            <SlicePanel />
          </div>
        </aside>
      </div>

      {showSettings && <AppSettingsDialog onClose={() => setShowSettings(false)} />}
    </div>
  );
}

function CenterNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center p-8">
      <p className="max-w-sm text-center text-sm text-pretty text-white/80">{children}</p>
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
