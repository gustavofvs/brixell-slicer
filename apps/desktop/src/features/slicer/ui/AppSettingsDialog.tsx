import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { t } from "../../../i18n/pt-BR";
import { inDesktopApp } from "../../../lib/tauri";
import { AboutCard } from "../../about/AboutCard";
import { UpdatesCard } from "../../updates/UpdatesCard";
import { api } from "../api";
import { getSlicerPath, setSlicerPath, useSlicer } from "../SlicerContext";
import { ACE_SLOTS } from "../state";
import type { CostInputs, SlicerInstall } from "../types";
import { NumberField } from "./NumberField";

/** Workshop costs, which slicer program to use, version and updates. */
export function AppSettingsDialog({ onClose }: { onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6" onClick={onClose}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-settings-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-xl outline-none"
      >
        <header className="flex items-center justify-between border-b border-border px-5 py-3">
          <h2 id="app-settings-title" className="text-base font-semibold">
            {t.appSettings.title}
          </h2>
          <button type="button" className="btn" onClick={onClose}>
            {t.appSettings.close}
          </button>
        </header>
        <div className="flex flex-col gap-6 overflow-auto p-5">
          <CostSection />
          <SlicerSection />
          <div className="grid gap-4 sm:grid-cols-2">
            <AboutCard />
            <UpdatesCard />
          </div>
        </div>
      </div>
    </div>
  );
}

function CostSection() {
  const { state, actions } = useSlicer();
  const cost = state.cost;
  const set = (patch: Partial<CostInputs>) => actions.setCost({ ...cost, ...patch });
  return (
    <section aria-labelledby="cost-title" className="flex flex-col gap-3">
      <div>
        <h3 id="cost-title" className="font-medium">
          {t.appSettings.costTitle}
        </h3>
        <p className="text-sm text-muted">{t.appSettings.costHint}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {Array.from({ length: ACE_SLOTS }, (_, i) => (
          <NumberField
            key={i}
            label={t.appSettings.pricePerKg(i + 1)}
            unit="R$"
            min={0}
            value={cost.pricePerKg[i] ?? cost.pricePerKg[0] ?? 0}
            onCommit={(v) => {
              const pricePerKg = Array.from({ length: ACE_SLOTS }, (_, j) => cost.pricePerKg[j] ?? 0);
              pricePerKg[i] = v;
              set({ pricePerKg });
            }}
          />
        ))}
        <NumberField label={t.appSettings.printerWatts} unit="W" min={0} value={cost.printerWatts} onCommit={(v) => set({ printerWatts: v })} />
        <NumberField label={t.appSettings.energyPrice} unit="R$" min={0} value={cost.energyPriceKwh} onCommit={(v) => set({ energyPriceKwh: v })} />
        <NumberField label={t.appSettings.printerPrice} unit="R$" min={0} value={cost.printerPrice} onCommit={(v) => set({ printerPrice: v })} />
        <NumberField label={t.appSettings.lifetime} unit="h" min={1} value={cost.printerLifetimeHours} onCommit={(v) => set({ printerLifetimeHours: v })} />
        <NumberField
          label={t.appSettings.failureRate}
          unit="%"
          min={0}
          max={90}
          digits={1}
          value={cost.failureRate * 100}
          onCommit={(v) => set({ failureRate: v / 100 })}
        />
      </div>
    </section>
  );
}

function SlicerSection() {
  const [custom, setCustom] = useState(getSlicerPath);
  const [found, setFound] = useState<SlicerInstall[] | null>(null);

  useEffect(() => {
    if (!inDesktopApp()) return;
    let live = true;
    api
      .findSlicers(custom)
      .then((list) => live && setFound(list))
      .catch(() => live && setFound([]));
    return () => {
      live = false;
    };
  }, [custom]);

  const choose = async () => {
    const picked = await open({ multiple: false, directory: false });
    if (typeof picked === "string") {
      setSlicerPath(picked);
      setCustom(picked);
    }
  };

  const active = found?.[0];
  return (
    <section aria-labelledby="slicer-title" className="flex flex-col gap-2">
      <h3 id="slicer-title" className="font-medium">
        {t.appSettings.slicerTitle}
      </h3>
      <p className="text-sm text-muted">{t.appSettings.slicerHint}</p>
      {found !== null && (
        <p className="text-sm" role="status">
          {active ? t.appSettings.slicerFound(active.name, active.version) : t.appSettings.slicerMissing}
          {active && <span className="block font-mono text-xs break-all text-muted">{active.path}</span>}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" className="btn" onClick={() => void choose()} disabled={!inDesktopApp()}>
          {t.appSettings.choose}
        </button>
        {custom && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              setSlicerPath(null);
              setCustom(null);
            }}
          >
            {t.appSettings.useDefault}
          </button>
        )}
      </div>
    </section>
  );
}
