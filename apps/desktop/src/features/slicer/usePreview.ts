import { useEffect, useState } from "react";
import { inDesktopApp } from "@/lib/tauri";
import { api } from "./api";
import { filamentsUsed } from "./colorChanges";
import { isGradient, type ColorBy } from "./colorModes";
import type { PreviewPaths, SliceResult } from "./types";

const NO_PATHS: PreviewPaths = {
  layers: [],
  total: 0,
  beads: new Uint16Array(),
  features: new Uint8Array(),
  origin: [0, 0, 0],
  step: [1, 1, 1],
};

/** The lines of the last slice, asked for while its animation ends. */
let early: { path: string; paths: Promise<PreviewPaths> } | null = null;

/** Brings the lines of a slice before the layer view opens, so it opens with them. */
export async function preparePreview(result: SliceResult): Promise<void> {
  early = { path: result.gcodePath, paths: api.toolpaths(result.gcodePath) };
  await early.paths.catch(() => {});
}

function toolpathsOf(path: string): Promise<PreviewPaths> {
  const ready = early?.path === path ? early.paths : null;
  early = null;
  return ready ?? api.toolpaths(path);
}

/** Loads the toolpaths of a slice once, when the layer view first opens. */
export function usePreview(result: SliceResult | null) {
  const [loaded, setLoaded] = useState<{
    for: SliceResult;
    paths: PreviewPaths;
  } | null>(null);
  const [upTo, setLayer] = useState(Number.MAX_SAFE_INTEGER);
  // Moves shown in the top layer; null shows the whole layer.
  const [moves, setMoves] = useState<number | null>(null);
  const setUpTo = (layer: number) => {
    setLayer(layer);
    setMoves(null);
  };
  // A print of several colors opens in them; the choice made on one of a single color does not carry over.
  const several = result !== null && filamentsUsed(result.summary) > 1;
  const [picked, setPicked] = useState<{ by: ColorBy; several: boolean } | null>(null);
  const colorBy: ColorBy = picked && (isGradient(picked.by) || picked.several === several) ? picked.by : several ? "filament" : "feature";
  const setColorBy = (by: ColorBy) => setPicked({ by, several });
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
    toolpathsOf(result.gcodePath)
      .then((paths) => {
        if (!live) return;
        setLoaded({ for: result, paths });
        setLayer(paths.layers.length - 1);
        setMoves(null);
      })
      .catch(() => live && setLoaded({ for: result, paths: NO_PATHS }));
    return () => {
      live = false;
      setLoaded(null);
    };
  }, [result]);

  const paths = result && loaded?.for === result ? loaded.paths : null;
  return {
    paths,
    layers: paths?.layers ?? null,
    loading: result !== null && paths === null,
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
