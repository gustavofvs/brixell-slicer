import { t } from "../../../../i18n/pt-BR";
import { settingTexts } from "../../../../i18n/settings.pt-BR";
import type { SettingDef, SettingValue } from "../../types";
import { ResetIcon } from "../icons";
import { NumberField } from "../NumberField";

interface Props {
  def: SettingDef;
  value: SettingValue | undefined;
  modified: boolean;
  onChange: (value: SettingValue) => void;
  onReset: () => void;
}

/** One setting with its control and a plain explanation of what it does. */
export function SettingRow({ def, value, modified, onChange, onReset }: Props) {
  const text = settingTexts[def.id];
  const label = text?.label ?? def.id;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[13px] font-medium">
            {label}
            {modified && (
              <span className="rounded-full bg-accent/20 px-1.5 text-[10px] font-semibold text-accent">{t.sidebar.modified}</span>
            )}
          </p>
          {text && <p className="text-xs text-pretty text-muted">{text.what}</p>}
        </div>
        {modified && (
          <button
            type="button"
            onClick={onReset}
            aria-label={`${t.sidebar.reset}: ${label}`}
            title={t.sidebar.reset}
            className="shrink-0 rounded-md p-1 text-faint hover:bg-white/6 hover:text-fg"
          >
            <ResetIcon size={14} />
          </button>
        )}
      </div>
      <Control def={def} label={label} value={value} onChange={onChange} options={text?.options} />
      {text && (
        <details className="group text-xs text-muted">
          <summary className="w-fit list-none text-faint hover:text-fg [&::-webkit-details-marker]:hidden">
            {t.sidebar.more} <span className="inline-block transition-transform group-open:rotate-90">›</span>
          </summary>
          <p className="mt-1">
            <strong className="font-medium text-fg">{t.sidebar.when}: </strong>
            {text.when}
          </p>
          <p className="mt-1">
            <strong className="font-medium text-fg">{t.sidebar.effect}: </strong>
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
        <button
          type="button"
          role="switch"
          aria-checked={value === true}
          aria-label={label}
          onClick={() => onChange(value !== true)}
          className="flex w-fit items-center gap-2 text-[13px]"
        >
          <span className={`relative h-5 w-9 rounded-full transition-colors ${value === true ? "bg-accent" : "bg-white/12"}`}>
            <span
              className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition-transform duration-200 ${value === true ? "translate-x-4.5" : "translate-x-0.5"}`}
            />
          </span>
          {value === true ? t.sidebar.on : t.sidebar.off}
        </button>
      );
    case "choice":
      return (
        <select aria-label={label} className="field" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)}>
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
