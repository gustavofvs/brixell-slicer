import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { settingTexts } from "@/i18n/settings.pt-BR";
import { cn } from "@/lib/utils";
import type { SettingDef, SettingValue } from "../../types";
import { NumberField } from "../NumberField";

interface Props {
  def: SettingDef;
  value: SettingValue | undefined;
  modified: boolean;
  onChange: (value: SettingValue) => void;
  onReset: () => void;
}

/**
 * One setting as in OrcaSlicer: name on the left, undo arrow and control on the right, one
 * line. The name opens the explanation; a changed setting has its name in the accent color.
 */
export function SettingRow({ def, value, modified, onChange, onReset }: Props) {
  const text = settingTexts[def.id];
  const label = text?.label ?? def.id;
  return (
    <div className="flex min-h-10 items-center justify-between gap-2">
      {text ? (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              title={text.what}
              aria-label={t.sidebar.whatIs(label)}
              className={cn(
                "min-w-0 flex-1 rounded-md py-1 text-left text-[13px] leading-snug text-pretty transition-colors duration-150 hover:text-foreground",
                modified ? "font-medium text-primary dark:text-ring" : "text-foreground/80",
              )}
            >
              {label}
              {modified && <span className="sr-only">{t.sidebar.modified}</span>}
            </button>
          </PopoverTrigger>
          <PopoverContent side="right" align="start" sideOffset={14} className="flex w-80 flex-col gap-2.5 p-4 text-sm">
            <p className="text-base font-semibold tracking-tight">{label}</p>
            <p className="text-pretty text-muted-foreground">{text.what}</p>
            <p className="text-pretty">
              <span className="font-medium">{t.sidebar.when}: </span>
              <span className="text-muted-foreground">{text.when}</span>
            </p>
            <p className="text-pretty">
              <span className="font-medium">{t.sidebar.effect}: </span>
              <span className="text-muted-foreground">{text.effect}</span>
            </p>
            <p className="selectable font-mono text-2xs text-muted-foreground">{def.id}</p>
          </PopoverContent>
        </Popover>
      ) : (
        <span className="min-w-0 flex-1 text-[13px]">{label}</span>
      )}
      <div className="flex shrink-0 items-center gap-1">
        {modified && (
          <Hint label={t.sidebar.reset}>
            <Button variant="ghost" size="icon-xs" className="text-primary dark:text-ring" onClick={onReset} aria-label={`${t.sidebar.reset}: ${label}`}>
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
          <SelectTrigger aria-label={label} className="h-7 w-30 rounded-lg px-2 text-xs">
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
          digits={3}
          onCommit={onChange}
        />
      );
  }
}
