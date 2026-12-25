import {
  AlertTriangle,
  Compass,
  CopyPlus,
  Eraser,
  FolderPlus,
  Layers2,
  LayoutGrid,
  Maximize2,
  RotateCw,
  Send,
  ShieldCheck,
  Sparkles,
  Wand2,
  Wrench,
  X,
} from "@/components/icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { t } from "@/i18n";
import { BRIXELL_EASE, panelUnveil } from "@/lib/motion";
import { useHelp } from "@/lib/helpPrefs";
import { cn } from "@/lib/utils";
import { setWorkbenchTab } from "../../printer/workbench/workbenchNav";
import type { BrixMood } from "../brixMotion";
import { signalBrix } from "../brixSignals";
import { useGuideRequest } from "../guide/ask";
import { meshCache } from "../meshCache";
import { formatPreparePerfectSummary } from "../preparePerfect";
import { effectiveValues } from "../state";
import { knownFalls, supportAngle, useSupportNeed } from "../supportNeed";
import { usePlugins } from "../../plugins/usePlugins";
import { answerSlicerQuestion, diagnosePlate, type SlicerBrixActionId, type SlicerBrixReply } from "../slicerBrixAdvisor";
import { useSlicer } from "../SlicerContext";
import { BrixFace } from "./Brix";

const DOT_COLOR = {
  ok: "bg-emerald-500",
  warn: "bg-amber-500",
  busy: "bg-primary",
  error: "bg-destructive",
} as const;

const BADGE_STYLE = {
  ok: "border-emerald-500/25 bg-emerald-500/12 text-emerald-600 dark:text-emerald-300",
  warn: "border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-300",
  busy: "border-primary/25 bg-primary/12 text-primary",
  error: "border-destructive/30 bg-destructive/12 text-destructive",
} as const;

/** `quiet` keeps the tip away while a tool panel needs its room. */
export function Assistant({ className = "bottom-4 left-4", quiet = false }: { className?: string; quiet?: boolean }) {
  const { state, dispatch, actions, activeProjectTabId } = useSlicer();
  const reduced = Boolean(useReducedMotion());
  const [open, setOpen] = useState(false);
  const [dismissedTip, setDismissedTip] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [reply, setReply] = useState<SlicerBrixReply | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const mascot = useHelp("mascot");
  // A print mode switched on or off changes the advice too.
  const plugins = usePlugins().plugins;
  const angle = supportAngle(effectiveValues(state));
  const answered = useSupportNeed(state.objects, angle, mascot);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const diagnosis = useMemo(() => diagnosePlate(state, meshCache.getLight, knownFalls(angle, false)), [state, plugins, angle, answered]);
  const busy = actionBusy || state.slice.status === "slicing";
  const mood: BrixMood = busy
    ? "busy"
    : diagnosis.tone === "error"
      ? "error"
      : diagnosis.tone === "warn" && !diagnosis.stale
        ? "warn"
        : state.slice.status === "done" && !state.slice.stale
          ? "proud"
          : "idle";
  // Finishing a slice deserves a cheer even when the plate has a warning, and a
  // new part gets a hop. Changing plate or project is neither.
  const place = `${activeProjectTabId}:${state.plate}`;
  const seen = useRef({ place, slicing: state.slice.status === "slicing", parts: state.objects.length });
  useEffect(() => {
    const before = seen.current;
    seen.current = { place, slicing: state.slice.status === "slicing", parts: state.objects.length };
    if (before.place !== place) return;
    if (before.slicing && state.slice.status === "done") signalBrix("cheer");
    else if (state.objects.length > before.parts) signalBrix("hop");
  }, [place, state.slice.status, state.objects.length]);
  const onPlate = state.slice.status === "slicing" && state.objects.length > 0 && !reduced;
  const tips = useHelp("tips");
  const asking = useGuideRequest() !== null;
  const showWhisper = tips && !quiet && !asking && !open && dismissedTip !== diagnosis.headline;
  const hasParts = state.objects.length > 0;
  const hasIssues =
    diagnosis.outOfBoundsIds.length > 0 ||
    diagnosis.openMeshIds.length > 0 ||
    diagnosis.reducibleSupportIds.length > 0 ||
    (diagnosis.needsSupportIds.length > 0 && !diagnosis.supportsEnabled) ||
    diagnosis.lowAdhesionIds.length > 0;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const runAction = async (id: SlicerBrixActionId) => {
    if (id === "addFile") {
      await actions.openFiles();
      return;
    }
    if (id === "openHub") {
      setOpen(false);
      dispatch({ type: "setView", view: "hub" });
      return;
    }
    if (id === "openPrinter") {
      setOpen(false);
      setWorkbenchTab("brix");
      dispatch({ type: "setView", view: "printer" });
      return;
    }
    if (id === "clear") {
      setOpen(false);
      actions.clearPlate();
      return;
    }
    if (id === "arrange") {
      actions.arrangeAll();
      return;
    }
    if (id === "orient") {
      const changed = actions.autoOrient();
      toast.success(t.assistant.toasts.oriented(changed));
      return;
    }
    if (id === "enableSupports") {
      dispatch({ type: "setOverride", id: "enable_support", value: true });
      toast.success(t.assistant.toasts.supportsEnabled);
      return;
    }
    if (id === "fillCopies") {
      const targetId = state.selectedId ?? state.objects[0]?.id;
      if (targetId === undefined) return;
      setActionBusy(true);
      try {
        const added = await actions.fillPlate(targetId);
        toast(t.partMenu.filled(added));
      } finally {
        setActionBusy(false);
      }
      return;
    }
    if (id === "slice") {
      setOpen(false);
      await actions.slice();
      return;
    }
    if (id === "fitOutOfBounds") {
      const targetIds = diagnosis.outOfBoundsIds;
      for (const oid of targetIds) {
        actions.scaleObjectToFit(oid);
      }
      if (targetIds.length === 1) {
        const obj = state.objects.find((o) => o.id === targetIds[0]);
        if (obj) toast.success(t.assistant.toasts.fitDone(obj.name));
      }
      return;
    }
    if (id === "repairOpenMeshes") {
      setActionBusy(true);
      try {
        for (const oid of diagnosis.openMeshIds) {
          const obj = state.objects.find((o) => o.id === oid);
          const rep = await actions.repairModel(oid);
          if (!rep || !obj) continue;
          if (rep.watertightAfter) toast.success(t.assistant.toasts.repaired(obj.name));
          else toast.warning(t.assistant.toasts.notRepaired(obj.name));
        }
      } finally {
        setActionBusy(false);
      }
      return;
    }
    if (id === "smartPrep") {
      if (state.objects.length === 0) return;
      setActionBusy(true);
      try {
        const report = await actions.preparePerfect();
        if (report) toast.success(formatPreparePerfectSummary(report));
      } finally {
        setActionBusy(false);
      }
    }
  };

  const ask = (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed) return;
    setReply(answerSlicerQuestion(trimmed, state, meshCache.getLight, knownFalls(angle)));
    setQuestion("");
  };

  const primaryWhisperAction: { id: SlicerBrixActionId; label: string } | null =
    diagnosis.outOfBoundsIds.length > 0
      ? { id: "fitOutOfBounds", label: t.assistant.actions.fit }
      : diagnosis.openMeshIds.length > 0
        ? { id: "repairOpenMeshes", label: t.assistant.actions.repair }
        : diagnosis.reducibleSupportIds.length > 0
          ? { id: "orient", label: t.assistant.actions.optimizeOrient }
          : diagnosis.needsSupportIds.length > 0 && !diagnosis.supportsEnabled
            ? { id: "enableSupports", label: t.assistant.actions.enableSupports }
            : diagnosis.lowAdhesionIds.length > 0
              ? { id: "orient", label: t.assistant.actions.optimizeOrient }
              : null;

  if (!mascot) return null;
  return (
    <div className={cn("pointer-events-none absolute z-20 flex flex-col items-start gap-2.5", className)}>
      <AnimatePresence>
        {open && (
          <motion.section
            key="brix-panel"
            aria-label={`${t.assistant.name} · ${t.assistant.subtitle}`}
            {...panelUnveil}
            className="glass pointer-events-auto relative flex w-[min(360px,calc(100vw-2rem))] origin-bottom-left flex-col overflow-hidden rounded-3xl shadow-pop"
          >
            {/* Header */}
            <header className="flex items-center justify-between gap-2.5 border-b border-border/70 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <BrixFace size={34} mood={mood} live />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold tracking-tight text-foreground">{t.assistant.name}</span>
                    <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold", BADGE_STYLE[diagnosis.tone])}>
                      {diagnosis.badge}
                    </span>
                  </div>
                  <p className="truncate text-2xs text-muted-foreground">{t.assistant.subtitle}</p>
                </div>
              </div>
              <button
                type="button"
                aria-label={t.assistant.hide}
                onClick={() => setOpen(false)}
                className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <X className="size-3.5" />
              </button>
            </header>

            {/* Live plate diagnosis */}
            <div className="flex flex-col gap-2 px-3.5 pt-3">
              <div
                className={cn(
                  "flex items-start gap-2.5 rounded-2xl border px-3 py-2.5 text-xs",
                  hasIssues || diagnosis.tone === "error"
                    ? "border-amber-500/25 bg-amber-500/10 text-foreground"
                    : "border-border/70 bg-muted/45 text-foreground/95",
                )}
              >
                {hasIssues || diagnosis.tone === "error" ? (
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                ) : (
                  <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT_COLOR[diagnosis.tone])} aria-hidden="true" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="leading-snug font-medium">{diagnosis.headline}</p>
                  <p className="mt-0.5 text-2xs text-muted-foreground">{diagnosis.summary}</p>
                </div>
              </div>

              {(hasIssues || diagnosis.stale) && (
                <div className="flex flex-wrap gap-1.5">
                  {diagnosis.outOfBoundsIds.length > 0 && (
                    <QuickFixPill icon={<Maximize2 className="size-3" />} label={t.assistant.actions.fit} onClick={() => void runAction("fitOutOfBounds")} />
                  )}
                  {diagnosis.openMeshIds.length > 0 && (
                    <QuickFixPill icon={<Wrench className="size-3" />} label={t.assistant.actions.repair} onClick={() => void runAction("repairOpenMeshes")} />
                  )}
                  {(diagnosis.reducibleSupportIds.length > 0 || diagnosis.lowAdhesionIds.length > 0) && (
                    <QuickFixPill icon={<RotateCw className="size-3" />} label={t.assistant.actions.optimizeOrient} onClick={() => void runAction("orient")} />
                  )}
                  {diagnosis.needsSupportIds.length > 0 && !diagnosis.supportsEnabled && (
                    <QuickFixPill icon={<ShieldCheck className="size-3" />} label={t.assistant.actions.enableSupports} onClick={() => void runAction("enableSupports")} />
                  )}
                  {diagnosis.stale && (
                    <QuickFixPill icon={<Layers2 className="size-3" />} label={t.assistant.actions.sliceAgain} onClick={() => void runAction("slice")} />
                  )}
                </div>
              )}
            </div>

            {/* 1-click slicer actions grid */}
            <div className="grid grid-cols-2 gap-1.5 px-3.5 pt-3">
              <ActionTile
                primary={hasParts}
                disabled={!hasParts || busy}
                icon={<Wand2 className="size-3.5" />}
                label={t.assistant.actions.smartPrep}
                onClick={() => void runAction("smartPrep")}
              />
              <ActionTile
                disabled={!hasParts || busy}
                icon={<Layers2 className="size-3.5" />}
                label={diagnosis.stale ? t.assistant.actions.sliceAgain : t.assistant.actions.slice}
                onClick={() => void runAction("slice")}
              />
              <ActionTile
                disabled={!hasParts}
                icon={<LayoutGrid className="size-3.5" />}
                label={t.assistant.actions.arrange}
                onClick={() => void runAction("arrange")}
              />
              <ActionTile
                disabled={!hasParts}
                icon={<RotateCw className="size-3.5" />}
                label={t.assistant.actions.optimizeOrient}
                onClick={() => void runAction("orient")}
              />
              <ActionTile
                disabled={!hasParts || busy}
                icon={<CopyPlus className="size-3.5" />}
                label={t.assistant.actions.fillCopies}
                onClick={() => void runAction("fillCopies")}
              />
              <ActionTile
                icon={<Sparkles className="size-3.5" />}
                label={t.assistant.actions.openPrinter}
                onClick={() => void runAction("openPrinter")}
              />
            </div>

            {/* Secondary links */}
            <div className="flex items-center justify-between gap-2 px-3.5 pt-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void runAction("addFile")}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent/55 hover:text-foreground"
                >
                  <FolderPlus className="size-3" />
                  {t.assistant.actions.addFile}
                </button>
                <button
                  type="button"
                  onClick={() => void runAction("openHub")}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent/55 hover:text-foreground"
                >
                  <Compass className="size-3" />
                  {t.assistant.actions.openHub}
                </button>
              </div>
              {hasParts && (
                <button
                  type="button"
                  onClick={() => void runAction("clear")}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-2xs font-medium text-muted-foreground transition-colors hover:bg-destructive/12 hover:text-destructive"
                >
                  <Eraser className="size-3" />
                  {t.assistant.actions.clear}
                </button>
              )}
            </div>

            {/* Quick Q&A footer */}
            <div className="mt-2.5 flex flex-col gap-2 border-t border-border/70 bg-muted/25 px-3.5 py-3">
              <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
                {t.assistant.quickPrompts.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => ask(chip)}
                    className="shrink-0 rounded-full border border-border-strong/70 bg-background/45 px-2.5 py-1 text-2xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-foreground"
                  >
                    {chip}
                  </button>
                ))}
              </div>

              <AnimatePresence mode="popLayout">
                {reply && (
                  <motion.div
                    key={reply.text}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4, transition: { duration: 0.1 } }}
                    transition={{ duration: 0.2, ease: BRIXELL_EASE }}
                    className="flex flex-col gap-2 rounded-2xl border border-primary/20 bg-primary/8 px-3 py-2 text-xs leading-snug text-foreground"
                  >
                    <p>{reply.text}</p>
                    {reply.action && (
                      <button
                        type="button"
                        onClick={() => void runAction(reply.action!.id)}
                        className="inline-flex w-fit items-center gap-1 rounded-full border border-primary/35 bg-primary/15 px-2.5 py-1 text-2xs font-semibold text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
                      >
                        {reply.action.label}
                      </button>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              <form
                className="flex items-center gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  ask(question);
                }}
              >
                <input
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder={t.assistant.inputPlaceholder}
                  aria-label={t.assistant.inputPlaceholder}
                  className="h-8 min-w-0 flex-1 rounded-full border border-border-strong/70 bg-background/60 px-3 text-xs text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-primary/60 focus-visible:outline-2 focus-visible:outline-ring"
                />
                <button
                  type="submit"
                  aria-label={t.assistant.send}
                  disabled={!question.trim()}
                  className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-40"
                >
                  <Send className="size-3.5" />
                </button>
              </form>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Bottom mascot trigger + sleek collapsed whisper pill */}
      <div className="flex items-end gap-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label={open ? t.assistant.hide : t.assistant.show}
          aria-expanded={open}
          className="pointer-events-auto relative shrink-0 rounded-2xl focus-visible:outline-2 focus-visible:outline-ring"
        >
          {/* While the plate prints he is up there laying the filament (PrintingBrix). */}
          <motion.span
            data-brix-home=""
            data-lesson="brix"
            className="inline-flex"
            initial={false}
            animate={onPlate ? { opacity: 0, scale: 0.4, x: 30, y: -40 } : { opacity: 1, scale: 1, x: 0, y: 0 }}
            transition={onPlate ? { duration: 0.22, ease: BRIXELL_EASE } : { type: "spring", stiffness: 380, damping: 22 }}
          >
            <BrixFace size={76} mood={mood} live interactive />
          </motion.span>
          {!open && (diagnosis.tone === "warn" || diagnosis.tone === "error") && (
            <span
              aria-hidden="true"
              className={cn(
                "absolute top-1.5 right-1 size-2.5 rounded-full ring-2 ring-background",
                DOT_COLOR[diagnosis.tone],
              )}
            />
          )}
        </button>

        <AnimatePresence mode="popLayout">
          {showWhisper && (
            <motion.div
              key={diagnosis.headline}
              role="status"
              initial={{ opacity: 0, x: -6, scale: 0.96 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: -4, scale: 0.97, transition: { duration: 0.12 } }}
              transition={{ duration: 0.24, ease: BRIXELL_EASE }}
              className="glass group pointer-events-auto mb-12 flex max-w-[min(460px,calc(100vw-38rem))] min-w-0 items-center gap-1.5 rounded-full border border-white/12 py-1.5 pr-1.5 pl-3 shadow-pop"
            >
              <button
                type="button"
                onClick={() => setOpen(true)}
                className="flex min-w-0 items-center gap-2 text-left outline-none focus-visible:rounded-full focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className={cn("size-2 shrink-0 rounded-full", DOT_COLOR[diagnosis.tone])} aria-hidden="true" />
                <span className="line-clamp-3 text-xs leading-snug font-medium text-foreground/95">{diagnosis.headline}</span>
              </button>

              {primaryWhisperAction ? (
                <button
                  type="button"
                  onClick={() => void runAction(primaryWhisperAction.id)}
                  className="inline-flex shrink-0 items-center rounded-full border border-amber-500/35 bg-amber-500/15 px-2.5 py-0.5 text-2xs font-semibold text-amber-700 transition-colors hover:bg-amber-500/25 dark:text-amber-300"
                >
                  {primaryWhisperAction.label}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setOpen(true)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/25 bg-primary/12 px-2.5 py-0.5 text-2xs font-semibold text-primary transition-colors hover:bg-primary/20"
                >
                  <Sparkles className="size-2.5" />
                  {t.assistant.openHint}
                </button>
              )}

              <button
                type="button"
                aria-label={t.assistant.dismissTip}
                onClick={() => setDismissedTip(diagnosis.headline)}
                className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground opacity-60 transition-[opacity,background-color,color] hover:bg-accent hover:text-foreground hover:opacity-100"
              >
                <X className="size-3" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function ActionTile({
  icon,
  label,
  onClick,
  disabled = false,
  primary = false,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex h-9 items-center gap-2 rounded-2xl border px-3 text-left text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40",
        primary
          ? "border-primary/35 bg-primary/14 text-primary hover:bg-primary/22"
          : "border-border-strong/70 bg-background/35 text-foreground/90 hover:border-border-strong hover:bg-accent/65",
      )}
    >
      <span className="shrink-0">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}

function QuickFixPill({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/12 px-2.5 py-1 text-2xs font-semibold text-amber-700 transition-colors hover:bg-amber-500/22 dark:text-amber-300"
    >
      {icon}
      {label}
    </button>
  );
}
