import { getCurrentWebview } from "@tauri-apps/api/webview";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { t } from "../../../i18n/pt-BR";
import { inDesktopApp } from "../../../lib/tauri";
import { useSlicer } from "../SlicerContext";
import type { Tool } from "../state";
import { AppSettingsDialog } from "./AppSettingsDialog";
import { HomeScreen } from "./HomeScreen";
import { TopBar } from "./TopBar";
import { Workspace } from "./Workspace";

const MODEL_EXT = /\.(stl|3mf)$/i;
const TOOL_KEYS: Record<string, Tool> = { v: "select", m: "move", r: "rotate", s: "scale", f: "layFace" };

export function AppShell() {
  const { state, dispatch, actions } = useSlicer();
  const [showSettings, setShowSettings] = useState(false);
  const [dragging, setDragging] = useState(false);
  const desktop = inDesktopApp();

  // Files dropped anywhere on the window go to the plate.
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

  // Keyboard shortcuts, the same keys Orca uses where it has them.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest("input, select, textarea, [contenteditable]");
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === "o") {
        e.preventDefault();
        void actions.openFiles();
        return;
      }
      if (mod && key === "r") {
        e.preventDefault();
        void actions.slice();
        return;
      }
      if (typing || state.view !== "prepare") return;
      const sel = state.selectedId;
      if (mod && key === "d" && sel !== null) {
        e.preventDefault();
        void actions.duplicate(sel);
      } else if (!mod && !e.altKey && TOOL_KEYS[key]) {
        dispatch({ type: "setTool", tool: TOOL_KEYS[key] });
      } else if (!mod && key === "a") {
        actions.arrangeAll();
      } else if ((e.key === "Delete" || e.key === "Backspace") && sel !== null) {
        e.preventDefault();
        actions.remove(sel);
      } else if (e.key === "Escape") {
        dispatch({ type: "select", id: null });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.view, state.selectedId, actions, dispatch]);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-ink">
      <TopBar onSettings={() => setShowSettings(true)} />
      <div className="relative min-h-0 flex-1">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={state.view === "home" ? "home" : "workspace"}
            initial={{ opacity: 0, scale: 0.99 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 1.01 }}
            transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
            className="absolute inset-0"
          >
            {state.view === "home" ? <HomeScreen /> : <Workspace />}
          </motion.div>
        </AnimatePresence>

        <AnimatePresence>
          {dragging && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="pointer-events-none absolute inset-3 z-50 flex items-center justify-center rounded-3xl border-2 border-dashed border-accent bg-accent/12 backdrop-blur-sm"
            >
              <motion.p initial={{ scale: 0.9 }} animate={{ scale: 1 }} className="text-xl font-semibold">
                {t.plate.drop}
              </motion.p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {showSettings && <AppSettingsDialog onClose={() => setShowSettings(false)} />}
    </div>
  );
}
