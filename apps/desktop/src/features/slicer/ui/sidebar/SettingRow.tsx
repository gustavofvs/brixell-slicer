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

/** One setting in an OrcaSlicer-inspired horizontal row: label/hint on left, compact control on right. */
export function SettingRow({ def, value, modified, onChange, onReset }: Props) {
  const text = settingTexts[def.id];
  const label = text?.label ?? def.id;
  return (
    <div className="flex items-center justify-between gap-2.5 px-3 py-2 transition-colors hover:bg-muted/25">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-xs font-medium text-foreground">{label}</span>
          {modified && (
            <span className="rounded-full bg-primary/14 px-1.5 py-px text-[10px] leading-none font-semibold text-primary">
              {t.sidebar.modified}
            </span>
          )}
          {text && (
            <Popover>
              <Hint label={t.sidebar.more}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label={t.sidebar.whatIs(label)}
                    className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <CircleHelp className="size-3" />
                  </button>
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
        {text && <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">{text.what}</p>}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {modified && (
          <Hint label={t.sidebar.reset}>
            <Button
              variant="ghost"
              size="icon-xs"
              className="size-6 text-primary hover:bg-primary/12 hover:text-primary"
              onClick={onReset}
              aria-label={`${t.sidebar.reset}: ${label}`}
            >
              <RotateCcw className="size-3" />
            </Button>
          </Hint>
        )}
        <Control def={def} label={label} value={value} onChange={onChange} options={text?.options} />
      </div>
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
        <Switch aria-label={label} checked={value === true} onCheckedChange={(on) => onChange(on)} />
      );
    case "choice":
      return (
        <Select value={String(value ?? "")} onValueChange={onChange}>
          <SelectTrigger aria-label={label} className="h-7 w-28 rounded-md px-2 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {kind.options.map((opt) => (
              <SelectItem key={opt} value={opt} className="text-xs">
                {options?.[opt] ?? opt}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    case "integer":
      return (
        <NumberField
          compact
          className="w-24"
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
          compact
          className="w-24"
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
