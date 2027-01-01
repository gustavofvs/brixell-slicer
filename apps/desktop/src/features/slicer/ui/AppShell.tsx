import { BrickIcon } from "@/components/brand/BrickIcon";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { exit } from "@tauri-apps/plugin-process";
import { AnimatePresence, motion } from "motion/react";
import { lazy, startTransition, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { saveWithToast } from "./saveWithToast";
import { BrixellLogoLoader } from "@/components/brand/BrixellLogoLoader";
import { ConfirmHost, confirm } from "@/components/ui/confirm";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { onLocaleChange } from "@/i18n/language";
import { BRIXELL_EASE, panelUnveil, screenTransition } from "@/lib/motion";
import { inDesktopApp } from "@/lib/tauri";
import { trustedSites, trustSite } from "@/lib/linkSites";
import { api, asAppError } from "../api";
import { errorMessage } from "../errors";
import { useSlicer } from "../SlicerContext";
import { allSlices, type PlateObject, type Tool, type View } from "../state";
import type { ViewKind, ViewRequest } from "../viewport/CameraRig";
import { MakerHost } from "../../maker/MakerHost";
import { QuoteHost } from "../../quote/QuoteHost";
import { DoctorHost } from "../../doctor/DoctorHost";
import { CalibrationHost } from "./calibration/CalibrationDialog";
import { HowItWent } from "../../learn/HowItWent";
import { ErpHost } from "../../erp/ErpHost";
import { HubProvider } from "../../hub/HubContext";
import { pluginHost } from "../../plugins/runtime/host";
import { PluginWindows } from "../../plugins/ui/PluginWindows";
import { LessonHost } from "../../welcome/LessonHost";
import { BrixCelebrateOverlay } from "./BrixCelebrateOverlay";
import { whenPlateWarm } from "../plateWarm";
import { preloadBrix } from "./BrixModel";
import { ColorSlotsDialog } from "./ColorSlotsDialog";
import type { ProfileTarget } from "./ProfileEditor";
import { HomeScreen } from "./HomeScreen";
import { ShellContext, type PrintWindow, type SettingsSection, type Shell } from "./ShellContext";
import { TopBar } from "./TopBar";
import { Workspace } from "./Workspace";

const loadHubScreen = () => import("../../hub/ui/HubScreen").then((m) => ({ default: m.HubScreen }));
const loadCommunityScreen = () => import("../../community/CommunityScreen").then((m) => ({ default: m.CommunityScreen }));
const loadPluginsScreen = () => import("../../plugins/ui/PluginsScreen").then((m) => ({ default: m.PluginsScreen }));
const loadPrinterScreens = () => import("../../plugins/ui/PrinterScreens").then((m) => ({ default: m.PrinterScreens }));
const loadJobsScreen = () => import("../../erp/JobsScreen").then((m) => ({ default: m.JobsScreen }));
const loadViewport = () => import("../viewport/Viewport");
const HubScreen = lazy(loadHubScreen);
const CommunityScreen = lazy(loadCommunityScreen);
const PluginsScreen = lazy(loadPluginsScreen);
const PrinterScreens = lazy(loadPrinterScreens);
const JobsScreen = lazy(loadJobsScreen);
const ProfileEditor = lazy(() => import("./ProfileEditor").then((m) => ({ default: m.ProfileEditor })));
const AppSettingsDialog = lazy(() => import("./AppSettingsDialog").then((m) => ({ default: m.AppSettingsDialog })));
const PlateTotalsDialog = lazy(() => import("./PlateTotalsDialog").then((m) => ({ default: m.PlateTotalsDialog })));
const Launcher = lazy(() => import("./Launcher").then((m) => ({ default: m.Launcher })));

/** After the first screen has settled. */
const PLATE_AFTER_MS = 1500;

const prefetchedViews = new Set<View>();
function prefetchViewChunk(view: View): void {
  if (prefetchedViews.has(view)) return;
  prefetchedViews.add(view);
  if (view === "hub") void loadHubScreen();
  else if (view === "community") void loadCommunityScreen();
  else if (view === "plugins") void loadPluginsScreen();
  else if (view === "printer") void loadPrinterScreens();
  else if (view === "jobs") void loadJobsScreen();
  else if (view === "prepare" || view === "preview") void loadViewport();
  // Both can end in the celebration, which starts too fast to load the model then.
  if (view === "hub" || view === "prepare") void preloadBrix();
}

const MODEL_EXT = /\.(stl|3mf|obj|amf|svg|step|stp)$/i;
const TOOL_KEYS: Record<string, Tool> = {
  v: "select",
  m: "move",
  r: "rotate",
  s: "scale",
  f: "layFace",
  c: "cut",
  u: "measure",
  y: "assemble",
  p: "paint",
  e: "brimEars",
};

/** The settings page to show again when a new language draws the screens from the start. */
let openSection: SettingsSection | null = null;

export function AppShell() {
  const { state, dispatch, actions, loadingModel, openErrors, dismissOpenErrors, projectTabs, activeProjectTabId } = useSlicer();
  const [settings, setSettings] = useState<SettingsSection | null>(openSection);
  useEffect(() => {
    openSection = null;
    return onLocaleChange(() => {
      openSection = settings;
    });
  }, [settings]);
  const [profiles, setProfiles] = useState<ProfileTarget | null>(null);
  const [launcher, setLauncher] = useState(false);
  const [printing, setPrinting] = useState<PrintWindow | null>(null);
  const [connectGuide, setConnectGuide] = useState(false);
  const [view, setView] = useState<ViewRequest>({ kind: "iso", n: 0 });
  const [dragging, setDragging] = useState(false);
  const [homeCovered, setHomeCovered] = useState(false);
  const isWorkspace = state.view === "prepare" || state.view === "preview";
  const [workspaceAlive, setWorkspaceAlive] = useState(isWorkspace);
  const [hiddenAfterExit, setHiddenAfterExit] = useState(false);
  const [workspaceAnimating, setWorkspaceAnimating] = useState(false);
  const [screenAnimating, setScreenAnimating] = useState(false);
  if (isWorkspace && !workspaceAlive) setWorkspaceAlive(true);
  const hideWorkspace = !isWorkspace && hiddenAfterExit;
  const desktop = inDesktopApp();

  // The plate gets ready behind the first screen, so opening it later does not make anyone wait.
  useEffect(() => {
    if (!desktop || workspaceAlive) return;
    const timer = window.setTimeout(() => startTransition(() => setWorkspaceAlive(true)), PLATE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [desktop, workspaceAlive]);
  useEffect(() => {
    if (!workspaceAlive || isWorkspace) return;
    return whenPlateWarm(() => setHiddenAfterExit(true));
  }, [workspaceAlive, isWorkspace]);

  const [totals, setTotals] = useState(false);
  const inWorkspace = useRef(isWorkspace);
  useEffect(() => {
    inWorkspace.current = isWorkspace;
  }, [isWorkspace]);
  const sliceAll = useCallback(async () => {
    const end = await actions.sliceAll();
    if (!end) return;
    if (inWorkspace.current) {
      setTotals(true);
      return;
    }
    // The person went to another screen meanwhile: the sum waits behind a button instead of covering it.
    const action = { label: t.plates.total.see, onClick: () => setTotals(true) };
    if (end.done === end.total) toast.success(t.plates.sliced(end.done), { action });
    else toast.error(t.plates.slicedSome(end.done, end.total), { action });
  }, [actions]);

  const requestView = useCallback((kind: ViewKind) => setView((v) => ({ kind, n: v.n + 1 })), []);
  const shell = useMemo<Shell>(
    () => ({
      openLauncher: () => setLauncher(true),
      openSettings: (section = "appearance") => setSettings(section),
      openProfiles: setProfiles,
      prefetchView: prefetchViewChunk,
      printing,
      setPrinting,
      connectGuide,
      setConnectGuide,
      sliceAll: () => void sliceAll(),
      totals,
      setTotals,
      view,
      requestView,
    }),
    [printing, connectGuide, sliceAll, totals, view, requestView],
  );

  // Closing the window or quitting (Cmd+Q, the Dock) asks first when work would be lost.
  const slicing = allSlices(state).some((sl) => sl.status === "slicing");
  const slicingRef = useRef(slicing);
  useEffect(() => {
    slicingRef.current = slicing;
  }, [slicing]);
  useEffect(() => {
    if (!desktop) return;
    let asking = false;
    const mayLeave = async () => {
      if (asking) return false;
      asking = true;
      try {
        if (slicingRef.current) {
          const choice = await confirm({
            title: t.warnings.slicingTitle,
            description: t.warnings.slicingText,
            choices: [
              { id: "quit", label: t.warnings.quitAnyway, variant: "destructive" },
              { id: "stay", label: t.warnings.keepWorking, variant: "default" },
            ],
          });
          if (choice !== "quit") return false;
        }
        if (!(await actions.confirmDiscard())) return false;
        await invoke("set_unsaved_changes", { unsaved: false });
        return true;
      } finally {
        asking = false;
      }
    };
    const stopClose = getCurrentWindow().onCloseRequested(async (e) => {
      if (!(await mayLeave())) e.preventDefault();
    });
    const stopQuit = listen("brixell://quit-requested", async () => {
      if (await mayLeave()) await exit(0);
    });
    return () => {
      void stopClose.then((stop) => stop());
      void stopQuit.then((stop) => stop());
    };
  }, [desktop, actions]);

  // Files that failed to open become one toast, so they never cover the plate.
  useEffect(() => {
    if (openErrors.length === 0) return;
    toast.error(t.plate.openErrors, {
      description: openErrors.map((e) => `${e.path.split(/[\\/]/).pop()}: ${errorMessage(e.error)}`).join("\n"),
      duration: 8000,
    });
    dismissOpenErrors();
  }, [openErrors, dismissOpenErrors]);

  // Files opened with a double click in Explorer or Finder, before or after the app started.
  const openFilesRef = useRef(actions.openFiles);
  useEffect(() => {
    openFilesRef.current = actions.openFiles;
  }, [actions.openFiles]);
  useEffect(() => {
    if (!desktop) return;
    const take = async () => {
      const files = await invoke<string[]>("take_open_files");
      if (files.length === 0) return;
      dispatch({ type: "setView", view: "prepare" });
      await openFilesRef.current(files);
    };
    const stop = listen("brixell://open-files", () => void take());
    void stop.then(take);
    return () => void stop.then((end) => end());
  }, [desktop, dispatch]);

  // Links of sites (brixell://open?url=…): the site is named before anything is fetched.
  const openLinkRef = useRef(actions.openLink);
  useEffect(() => {
    openLinkRef.current = actions.openLink;
  }, [actions.openLink]);
  useEffect(() => {
    if (!desktop) return;
    const take = async () => {
      for (const { url, host } of await api.takeOpenLinks()) {
        if (!host) {
          toast.error(t.links.broken);
          continue;
        }
        if (!trustedSites().includes(host)) {
          const answer = await confirm({
            title: t.links.title(host),
            description: t.links.description,
            choices: [
              { id: "no", label: t.links.no, variant: "ghost" },
              { id: "always", label: t.links.always, variant: "outline" },
              { id: "yes", label: t.links.yes },
            ],
          });
          if (answer !== "yes" && answer !== "always") continue;
          if (answer === "always") trustSite(host);
        }
        dispatch({ type: "setView", view: "prepare" });
        try {
          await openLinkRef.current(url);
        } catch (err) {
          toast.error(t.links.failed(host), { description: errorMessage(asAppError(err)), duration: 8000 });
        }
      }
    };
    const stop = listen("brixell://open-links", () => void take());
    void stop.then(take);
    return () => void stop.then((end) => end());
  }, [desktop, dispatch]);

  // Files dropped anywhere on the window go to the plate.
  useEffect(() => {
    if (!desktop) return;
    const unlisten = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "enter" || payload.type === "over") setDragging(true);
      else if (payload.type === "leave") setDragging(false);
      else if (payload.type === "drop") {
        setDragging(false);
        const files = payload.paths.filter((p) => MODEL_EXT.test(p) || pluginHost.opens(p));
        if (files.length > 0) {
          void actions.openFiles(files);
          if (state.view === "home") dispatch({ type: "setView", view: "prepare" });
        }
      }
    });
    return () => void unlisten.then((stop) => stop());
  }, [desktop, actions, dispatch, state.view]);

  // Parts copied with Cmd/Ctrl+C; paste adds copies of them.
  const copied = useRef<PlateObject[]>([]);

  // Keyboard shortcuts, the same keys Orca uses where it has them.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest("input, textarea, [contenteditable], [role=dialog], [role=alertdialog], [role=menu], [role=listbox]");
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === "k") {
        e.preventDefault();
        setLauncher((o) => !o);
        return;
      }
      if (mod && key === ",") {
        e.preventDefault();
        setSettings("appearance");
        return;
      }
      // The search loads on demand: until its field has the focus, letters are still for it.
      if (typing || launcher || settings !== null) {
        // In a number box: what was typed counts, then the shortcut runs.
        const box = !launcher && settings === null && mod && "sonr".includes(key) && typing instanceof HTMLInputElement;
        if (!box || typing.closest("[role=dialog], [role=alertdialog]")) return;
        e.preventDefault();
        typing.blur();
        window.setTimeout(() => document.body.dispatchEvent(new KeyboardEvent("keydown", e)));
        return;
      }
      if (mod && key === "n") {
        e.preventDefault();
        actions.newProjectTab();
        return;
      }
      if (mod && key === "w" && isWorkspace && projectTabs.length > 1) {
        e.preventDefault();
        void actions.closeProjectTab(activeProjectTabId);
        return;
      }
      if (mod && key === "s") {
        e.preventDefault();
        if (state.objects.length > 0) void saveWithToast(() => actions.saveProject(e.shiftKey));
        return;
      }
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
      if (state.view !== "prepare") return;
      const any = state.selection.length > 0;
      if (mod && key === "z") {
        e.preventDefault();
        if (e.shiftKey) actions.redo();
        else actions.undo();
      } else if (mod && key === "y") {
        e.preventDefault();
        actions.redo();
      } else if (mod && key === "a") {
        e.preventDefault();
        dispatch({ type: "selectAll" });
      } else if (mod && key === "c" && any) {
        copied.current = state.objects.filter((o) => state.selection.includes(o.id));
      } else if (mod && key === "v" && copied.current.length > 0) {
        e.preventDefault();
        void actions.duplicateMany(copied.current);
      } else if (mod && key === "d" && any) {
        e.preventDefault();
        void actions.duplicateMany();
      } else if (!mod && (e.key === "+" || e.key === "=") && any) {
        // Orca's instance keys: + adds a copy, − takes the newest away.
        void actions.duplicateMany();
      } else if (!mod && e.key === "-" && any) {
        actions.removeInstance();
      } else if (!mod && !e.altKey && TOOL_KEYS[key]) {
        dispatch({ type: "setTool", tool: TOOL_KEYS[key] });
      } else if (!mod && key === "a") {
        actions.arrangeAll();
      } else if ((e.key === "Delete" || e.key === "Backspace") && any) {
        e.preventDefault();
        actions.removeSelected();
      } else if (e.key === "Escape") {
        // First out of the tool, then out of the selection.
        if (state.tool === "select" || state.tool === "move") dispatch({ type: "select", id: null });
        else dispatch({ type: "setTool", tool: "move" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.view, state.selection, state.objects, state.tool, actions, dispatch, isWorkspace, projectTabs.length, activeProjectTabId, launcher, settings]);

  return (
    <HubProvider>
      <ShellContext.Provider value={shell}>
        <TooltipProvider>
          <div className="flex h-dvh flex-col overflow-hidden bg-background">
            {/* The landscape of the start screen goes on behind the bar. */}
            <TopBar clear={state.view === "home" && !homeCovered} />
            <div className="relative min-h-0 flex-1">
              {/* Keep the 3D workspace alive after its first visit so returning to Prepare/Preview is instant. */}
              {(workspaceAlive || isWorkspace) && (
                <motion.div
                  // Not aria-hidden: windows open over the app set and clear that one, and two in a row left it on.
                  inert={!isWorkspace}
                  initial={false}
                  animate={{
                    opacity: isWorkspace ? 1 : 0,
                    y: isWorkspace ? 0 : 8,
                  }}
                  transition={{ duration: 0.22, ease: BRIXELL_EASE }}
                  onAnimationStart={() => {
                    setWorkspaceAnimating(true);
                    if (isWorkspace) setHiddenAfterExit(false);
                  }}
                  onAnimationComplete={() => {
                    setWorkspaceAnimating(false);
                    if (!isWorkspace) {
                      setHiddenAfterExit(true);
                    }
                  }}
                  style={{
                    pointerEvents: isWorkspace ? "auto" : "none",
                    display: hideWorkspace ? "none" : undefined,
                    willChange: workspaceAnimating ? "transform, opacity" : "auto",
                  }}
                  className={`absolute inset-0 ${isWorkspace ? "z-10" : "z-0"}`}
                >
                  <Workspace />
                </motion.div>
              )}

              {/* No mode="wait": the next screen must mount even when the window is in the
                  background and animation frames are paused (macOS stops them). */}
              <AnimatePresence initial={false}>
                {!isWorkspace && (
                  <motion.div
                    key={state.view}
                    {...screenTransition}
                    onAnimationStart={() => setScreenAnimating(true)}
                    onAnimationComplete={() => setScreenAnimating(false)}
                    style={{ willChange: screenAnimating ? "transform, opacity" : "auto" }}
                    className={`absolute inset-0 ${isWorkspace ? "z-0 pointer-events-none" : "z-10"}`}
                  >
                    {state.view === "home" ? (
                      <div className="absolute inset-x-0 -top-14 bottom-0">
                        <HomeScreen onCovered={setHomeCovered} />
                      </div>
                    ) : (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <BrixellLogoLoader size={48} />
                          </div>
                        }
                      >
                        {state.view === "hub" ? (
                          <HubScreen />
                        ) : state.view === "community" ? (
                          <CommunityScreen />
                        ) : state.view === "plugins" ? (
                          <PluginsScreen />
                        ) : state.view === "jobs" ? (
                          <JobsScreen />
                        ) : (
                          <PrinterScreens />
                        )}
                      </Suspense>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence>
                {loadingModel && (
                  <motion.div
                    key="loading-model"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, transition: { duration: 0.14, ease: BRIXELL_EASE } }}
                    transition={{ duration: 0.2, ease: BRIXELL_EASE }}
                    className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center"
                  >
                    <motion.div
                      {...panelUnveil}
                      className="glass relative flex max-w-xs flex-col items-center gap-1.5 overflow-hidden rounded-2xl px-6 py-4 text-center"
                    >
                      <InlineLoader size="md" label={loadingModel.label} />
                      {loadingModel.detail && (
                        <span className="max-w-[230px] truncate text-xs text-muted-foreground">{loadingModel.detail}</span>
                      )}
                    </motion.div>
                  </motion.div>
                )}
              </AnimatePresence>

              <HowItWent belowTools={state.view === "prepare"} />

              <BrixCelebrateOverlay />

              <AnimatePresence>
                {dragging && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, transition: { duration: 0.12 } }}
                    transition={{ duration: 0.16 }}
                    className="pointer-events-none absolute inset-3 z-50 flex items-center justify-center rounded-3xl border-2 border-dashed border-primary bg-primary/10"
                  >
                    <motion.p
                      initial={{ scale: 0.96 }}
                      animate={{ scale: 1 }}
                      className="glass flex items-center gap-2 rounded-2xl px-5 py-3 text-lg font-semibold"
                    >
                      <BrickIcon name="plate" build className="size-9!" />
                      {t.plate.drop}
                    </motion.p>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
          {launcher && (
            <Suspense fallback={null}>
              <Launcher open={launcher} onOpenChange={setLauncher} />
            </Suspense>
          )}
          {settings !== null && (
            <Suspense fallback={null}>
              <AppSettingsDialog section={settings} onSectionChange={setSettings} />
            </Suspense>
          )}
          {profiles && (
            <Suspense fallback={null}>
              <ProfileEditor target={profiles} onTargetChange={setProfiles} />
            </Suspense>
          )}
          <CalibrationHost />
          <MakerHost />
          <QuoteHost />
          <DoctorHost />
          <LessonHost />
          <PluginWindows />
          {totals && (
            <Suspense fallback={null}>
              <PlateTotalsDialog onClose={() => setTotals(false)} />
            </Suspense>
          )}
          <ErpHost />
          <Toaster />
          <ColorSlotsDialog />
          <ConfirmHost />
        </TooltipProvider>
      </ShellContext.Provider>
    </HubProvider>
  );
}
