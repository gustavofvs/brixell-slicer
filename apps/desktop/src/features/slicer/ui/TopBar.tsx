import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { t } from "../../../i18n/pt-BR";
import { isMac, modKeyLabel } from "../../../lib/platform";
import { useSlicer } from "../SlicerContext";
import type { View } from "../state";
import { CheckIcon, DownloadIcon, GearIcon, HomeIcon, LayersIcon, CubeIcon, SliceIcon } from "./icons";

const TABS: { view: View; icon: React.ReactNode }[] = [
  { view: "home", icon: <HomeIcon size={15} /> },
  { view: "prepare", icon: <CubeIcon size={15} /> },
  { view: "preview", icon: <LayersIcon size={15} /> },
];

/** Window title bar: the app draws it so it matches the rest (macOS keeps its traffic lights). */
export function TopBar({ onSettings }: { onSettings: () => void }) {
  const { state, dispatch, actions } = useSlicer();
  const sliced = state.slice.status === "done";
  const [saved, setSaved] = useState(false);
  const mac = isMac();

  return (
    <header
      data-tauri-drag-region
      className={`relative z-30 flex h-12 shrink-0 items-center gap-3 border-b border-white/6 bg-surface-sunken/80 pr-3 backdrop-blur-xl ${mac ? "pl-20" : "pl-3"}`}
    >
      <div data-tauri-drag-region className="flex items-center gap-2">
        <Logo />
        <span data-tauri-drag-region className="text-[13px] font-semibold tracking-tight">
          Brixell
        </span>
      </div>

      <nav role="tablist" aria-label="Telas" className="ml-3 flex items-center gap-0.5 rounded-xl bg-white/4 p-0.5">
        {TABS.map(({ view, icon }) => {
          const disabled = view === "preview" && !sliced;
          const active = state.view === view;
          return (
            <button
              key={view}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={disabled}
              title={disabled ? t.nav.sliceFirst : undefined}
              onClick={() => dispatch({ type: "setView", view })}
              className="relative flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium text-muted transition-colors hover:text-fg disabled:opacity-40 aria-selected:text-fg"
            >
              {active && (
                <motion.span
                  layoutId="top-tab"
                  className="absolute inset-0 rounded-lg bg-surface-raised shadow-sm ring-1 ring-white/8"
                  transition={{ type: "spring", stiffness: 520, damping: 40 }}
                />
              )}
              <span className="relative">{icon}</span>
              <span className="relative">{t.nav[view]}</span>
            </button>
          );
        })}
      </nav>

      <div data-tauri-drag-region className="flex-1" />

      <AnimatePresence mode="popLayout" initial={false}>
        {state.view !== "home" && (
          <motion.div
            key={state.slice.status === "slicing" ? "slicing" : state.view === "preview" && sliced ? "export" : "slice"}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.18 }}
            className="flex items-center gap-2"
          >
            {state.slice.status === "slicing" ? (
              <>
                <span className="flex items-center gap-2 text-[13px] text-muted" role="status">
                  <span className="relative size-4">
                    <span className="absolute inset-0 animate-spin rounded-full border-2 border-accent border-t-transparent motion-reduce:animate-none" />
                  </span>
                  {t.slice.slicing}
                </span>
                <button type="button" className="btn" onClick={actions.cancelSlice}>
                  {t.slice.cancel}
                </button>
              </>
            ) : state.view === "preview" && sliced ? (
              <>
                {state.slice.status === "done" && state.slice.stale && (
                  <button type="button" className="btn" onClick={() => void actions.slice()}>
                    <SliceIcon size={15} />
                    {t.slice.again}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    void actions.saveGcode().then((ok) => {
                      if (!ok) return;
                      setSaved(true);
                      window.setTimeout(() => setSaved(false), 2200);
                    })
                  }
                >
                  {saved ? <CheckIcon size={15} /> : <DownloadIcon size={15} />}
                  {saved ? t.slice.exported : t.slice.export}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-primary h-9 px-4"
                disabled={!state.setup || state.objects.length === 0}
                title={`${t.slice.button} (${modKeyLabel()}R)`}
                onClick={() => void actions.slice()}
              >
                <SliceIcon size={15} />
                {t.slice.button}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <button type="button" className="btn btn-ghost size-8 px-0" aria-label={t.nav.settings} title={t.nav.settings} onClick={onSettings}>
        <GearIcon size={17} />
      </button>
    </header>
  );
}

function Logo() {
  return (
    <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="logo-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#c2adff" />
          <stop offset="1" stopColor="#6a45f0" />
        </linearGradient>
      </defs>
      <rect x="3" y="3" width="26" height="26" rx="8" fill="url(#logo-g)" />
      <path d="M9 11h14M9 16h14M9 21h9" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="23" cy="21" r="2" fill="#7cf5d0" />
    </svg>
  );
}
