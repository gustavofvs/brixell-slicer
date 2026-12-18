import { t } from "../../../i18n/pt-BR";
import { groupLabels, settingTexts, strengthLabels } from "../../../i18n/settings.pt-BR";
import { formatNumber } from "../../../lib/format";
import { useSlicer } from "../SlicerContext";
import { currentStrength, effectiveValues } from "../state";
import type { SettingDef, SettingGroup, SettingValue } from "../types";
import { NumberField } from "./NumberField";

const GROUPS = Object.keys(groupLabels) as SettingGroup[];

/** Print settings: quality and strength up front, every other option explained below. */
export function SettingsPanel() {
  const { state, dispatch } = useSlicer();
  const setup = state.setup;
  if (!setup) return null;

  const values = effectiveValues(state);
  const preset = setup.processes.find((p) => p.name === state.process);
  const processes = [...setup.processes].sort((a, b) => a.layerHeight - b.layerHeight);
  const strength = currentStrength(values, setup.strengths);
  const visible = setup.settings.filter((s) => state.level === "advanced" || s.level === "simple");

  return (
    <section aria-labelledby="settings-title" className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-2">
        <h2 id="settings-title" className="text-xs font-semibold tracking-wide text-muted uppercase">
          {t.settings.title}
        </h2>
        <div role="group" aria-label={t.settings.title} className="flex rounded-md border border-border p-0.5 text-xs">
          {(["simple", "advanced"] as const).map((level) => (
            <button
              key={level}
              type="button"
              aria-pressed={state.level === level}
              onClick={() => dispatch({ type: "setLevel", level })}
              className="rounded px-2 py-1 aria-pressed:bg-surface-sunken aria-pressed:font-medium"
            >
              {t.settings[level]}
            </button>
          ))}
        </div>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t.settings.quality}</legend>
        <p className="text-xs text-muted">{t.settings.qualityHint}</p>
        <select
          aria-label={t.settings.quality}
          className="h-8 rounded-md border border-border bg-surface px-2 text-sm"
          value={state.process}
          onChange={(e) => dispatch({ type: "setProcess", process: e.target.value })}
        >
          {processes.map((p) => (
            <option key={p.name} value={p.name} title={p.name}>
              {t.settings.presetLabel(formatNumber(p.layerHeight, 2), /high quality/i.test(p.name))}
            </option>
          ))}
        </select>
      </fieldset>

      {setup.strengths.length > 0 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t.settings.strength}</legend>
          <div className="grid grid-cols-2 gap-1.5">
            {setup.strengths.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={strength === s.id}
                onClick={() => dispatch({ type: "setOverrides", values: s.values })}
                className="rounded-md border border-border px-2 py-1.5 text-left hover:bg-surface-sunken aria-pressed:border-accent aria-pressed:bg-accent/10"
              >
                <span className="block text-sm font-medium">{strengthLabels[s.id].label}</span>
                <span className="block text-xs text-muted">{strengthLabels[s.id].detail}</span>
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {GROUPS.map((group) => {
        const defs = visible.filter((s) => s.group === group && s.id !== "layer_height");
        if (defs.length === 0) return null;
        return (
          <fieldset key={group} className="flex flex-col gap-3">
            <legend className="mb-1 text-sm font-medium">{groupLabels[group]}</legend>
            {defs.map((def) => (
              <SettingRow
                key={def.id}
                def={def}
                value={values[def.id]}
                modified={def.id in state.overrides && preset?.values[def.id] !== state.overrides[def.id]}
                onChange={(value) => dispatch({ type: "setOverride", id: def.id, value })}
                onReset={() => dispatch({ type: "clearOverride", id: def.id })}
              />
            ))}
          </fieldset>
        );
      })}
    </section>
  );
}

interface RowProps {
  def: SettingDef;
  value: SettingValue | undefined;
  modified: boolean;
  onChange: (value: SettingValue) => void;
  onReset: () => void;
}

export function SettingRow({ def, value, modified, onChange, onReset }: RowProps) {
  const text = settingTexts[def.id];
  const label = text?.label ?? def.id;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm">
            {label}
            {modified && (
              <span className="rounded bg-accent/15 px-1 text-[0.6875rem] font-medium text-accent">
                {t.settings.modified}
              </span>
            )}
          </p>
          {text && <p className="text-xs text-pretty text-muted">{text.what}</p>}
        </div>
        {modified && (
          <button
            type="button"
            onClick={onReset}
            aria-label={`${t.settings.reset}: ${label}`}
            title={t.settings.reset}
            className="shrink-0 rounded px-1 text-sm text-muted hover:bg-surface-sunken hover:text-fg"
          >
            ↺
          </button>
        )}
      </div>
      <Control def={def} label={label} value={value} onChange={onChange} options={text?.options} />
      {text && (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer select-none hover:text-fg">{t.settings.more}</summary>
          <p className="mt-1">
            <strong className="font-medium text-fg">{t.settings.when}: </strong>
            {text.when}
          </p>
          <p className="mt-1">
            <strong className="font-medium text-fg">{t.settings.effect}: </strong>
            {text.effect}
          </p>
        </details>
      )}
    </div>
  );
}

function Control({
  def,
  label,
  value,
  onChange,
  options,
}: {
  def: SettingDef;
  label: string;
  value: SettingValue | undefined;
  onChange: (value: SettingValue) => void;
  options?: Record<string, string>;
}) {
  const kind = def.kind;
  switch (kind.type) {
    case "toggle":
      return (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            role="switch"
            className="size-4 accent-(--color-accent)"
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
          />
          {value === true ? t.settings.on : t.settings.off}
        </label>
      );
    case "choice":
      return (
        <select
          aria-label={label}
          className="h-8 rounded-md border border-border bg-surface px-2 text-sm"
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
        >
          {kind.options.map((opt) => (
            <option key={opt} value={opt}>
              {options?.[opt] ?? opt}
            </option>
          ))}
        </select>
      );
    case "integer":
      return (
        <NumberField
          label={label}
          hideLabel
          value={typeof value === "number" ? value : kind.min}
          min={kind.min}
          max={kind.max}
          step={1}
          digits={0}
          onCommit={(v) => onChange(Math.round(v))}
        />
      );
    case "number":
      return (
        <NumberField
          label={label}
          hideLabel
          value={typeof value === "number" ? value : kind.min}
          min={kind.min}
          max={kind.max}
          step={kind.step}
          unit={kind.percent ? "%" : kind.unit}
          digits={2}
          onCommit={onChange}
        />
      );
  }
}
