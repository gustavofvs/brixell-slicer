import { CircleHelp, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { settingTexts } from "@/i18n/settings.pt-BR";
import type { SettingDef, SettingValue } from "../../types";
import { NumberField } from "../NumberField";

interface Props {
  def: SettingDef;
  value: SettingValue | undefined;
  modified: boolean;
  onChange: (value: SettingValue) => void;
  onReset: () => void;
}

/** One setting: name and plain explanation on the left, its control on the right (Orca/Anycubic row layout). */
export function SettingRow({ def, value, modified, onChange, onReset }: Props) {
  const text = settingTexts[def.id];
  const label = text?.label ?? def.id;
  return (
    <div className="flex flex-col gap-2 py-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            {label}
            {modified && <span className="rounded-full bg-primary/12 px-1.5 text-2xs font-semibold text-primary">{t.sidebar.modified}</span>}
          </p>
          {text && <p className="mt-0.5 text-xs text-pretty text-muted-foreground">{text.what}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {modified && (
            <Hint label={t.sidebar.reset}>
              <Button variant="ghost" size="icon-xs" onClick={onReset} aria-label={`${t.sidebar.reset}: ${label}`}>
                <RotateCcw />
              </Button>
            </Hint>
          )}
          {text && (
            <Popover>
              <Hint label={t.sidebar.more}>
                <PopoverTrigger asChild>
                  <Button variant="ghost" size="icon-xs" aria-label={t.sidebar.whatIs(label)}>
                    <CircleHelp />
                  </Button>
                </PopoverTrigger>
              </Hint>
              <PopoverContent side="right" align="start" className="flex flex-col gap-2 text-sm">
                <p className="font-semibold">{label}</p>
                <p className="text-muted-foreground">{text.what}</p>
                <p>
                  <span className="font-medium">{t.sidebar.when}: </span>
                  <span className="text-muted-foreground">{text.when}</span>
                </p>
                <p>
                  <span className="font-medium">{t.sidebar.effect}: </span>
                  <span className="text-muted-foreground">{text.effect}</span>
                </p>
              </PopoverContent>
            </Popover>
          )}
        </div>
      </div>
      <Control def={def} label={label} value={value} onChange={onChange} options={text?.options} />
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
        <label className="flex w-fit items-center gap-2 text-sm">
          <Switch aria-label={label} checked={value === true} onCheckedChange={(on) => onChange(on)} />
          {value === true ? t.sidebar.on : t.sidebar.off}
        </label>
      );
    case "choice":
      return (
        <Select value={String(value ?? "")} onValueChange={onChange}>
          <SelectTrigger aria-label={label}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {kind.options.map((opt) => (
              <SelectItem key={opt} value={opt}>
                {options?.[opt] ?? opt}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
