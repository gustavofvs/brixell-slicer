import { RotateCcw } from "@/components/icons";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Hint } from "@/components/ui/tooltip";
import { settingShort, settingTexts, t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { SettingUse } from "../../settingsLayout";
import type { SettingDef, SettingValue } from "../../types";
import { NumberField } from "../NumberField";
import { hasArt, hasLiveArt, LiveArt, OptionArt } from "./SettingArt";

type Values = Record<string, SettingValue | undefined>;

interface Props {
  def: SettingDef;
  value: SettingValue | undefined;
  modified: boolean;
  onChange: (value: SettingValue) => void;
  onReset: () => void;
  /** Every value in use, for the drawings that follow them. */
  values?: Values;
  /** Whether it does something with the values of now. */
  use?: SettingUse;
  /** The line sits in its group, which already says the rest of the name. */
  inGroup?: boolean;
  /** What the undo arrow goes back to, when it is not the preset. */
  resetLabel?: string;
}

/**
 * One setting as in Bambu Studio: name on the left, undo arrow and control on the right, one
 * line. Resting on the name, or a click on it, opens the explanation with the drawings; a
 * changed setting has its name in the accent color.
 */
export function SettingRow({ def, value, modified, onChange, onReset, values = {}, use, inGroup = false, resetLabel = t.sidebar.reset }: Props) {
  const text = settingTexts[def.id];
  const label = text?.label ?? def.id;
  const dim = use !== undefined && use.state !== "on";
  const row = useRef<HTMLDivElement>(null);
  const hover = useHoverPopover();
  return (
    <div
      ref={row}
      onPointerLeave={hover.leave}
      className={cn("flex min-h-10 items-center justify-between gap-2", dim && "opacity-55 transition-opacity focus-within:opacity-100 hover:opacity-100")}
    >
      <SettingName row={row} hover={hover} id={def.id} def={def} value={value} modified={modified} values={values} use={use} onChange={onChange}>
        {(inGroup && settingShort[def.id]) || label}
      </SettingName>
      <div className="flex shrink-0 items-center gap-1">
        {modified && <ResetButton label={`${resetLabel}: ${label}`} hint={resetLabel} onReset={onReset} />}
        <Control def={def} label={label} value={value} onChange={onChange} options={text?.options} />
      </div>
    </div>
  );
}

export function ResetButton({ label, hint, onReset }: { label: string; hint: string; onReset: () => void }) {
  return (
    <Hint label={hint}>
      <Button variant="ghost" size="icon-xs" className="text-primary dark:text-ring" onClick={onReset} aria-label={label}>
        <RotateCcw className="size-3" />
      </Button>
    </Hint>
  );
}

/** Long enough that moving the pointer over the list opens nothing. */
const HOVER_OPEN_MS = 550;
const HOVER_CLOSE_MS = 220;

/** Opens after a rest on it, as Bambu Studio's tooltips do; a click opens it at once and keeps it. */
function useHoverPopover() {
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const later = (to: boolean, ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(to), ms);
  };
  return {
    open,
    pinned,
    onOpenChange: (next: boolean) => {
      window.clearTimeout(timer.current);
      // A click on the name of one already open by hover keeps it.
      if (!next && open && !pinned.current && document.activeElement?.getAttribute("aria-expanded") === "true") {
        pinned.current = true;
        return;
      }
      pinned.current = next;
      setOpen(next);
    },
    enter: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse") later(true, open ? 0 : HOVER_OPEN_MS);
    },
    // Over the control next to the name: what is open stays, what was about to open does not.
    leaveName: () => {
      if (!open) window.clearTimeout(timer.current);
    },
    leave: () => {
      if (!pinned.current) later(false, HOVER_CLOSE_MS);
    },
  };
}

function SettingName({
  row,
  hover,
  id,
  def,
  value,
  modified,
  values,
  use,
  onChange,
  children,
}: {
  row: React.RefObject<HTMLDivElement | null>;
  hover: ReturnType<typeof useHoverPopover>;
  id: string;
  def: SettingDef;
  value: SettingValue | undefined;
  modified: boolean;
  values: Values;
  use?: SettingUse;
  onChange: (value: SettingValue) => void;
  children: string;
}) {
  const text = settingTexts[id];
  if (!text) return <span className="min-w-0 flex-1 text-[13px]">{children}</span>;
  const drawn = def.kind.type === "choice" && hasArt(id);
  const live = hasLiveArt(id);
  return (
    <Popover open={hover.open} onOpenChange={hover.onOpenChange}>
      {/* Beside the panel, not over the values it talks about. */}
      <PopoverAnchor virtualRef={row as React.RefObject<HTMLDivElement>} />
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t.sidebar.whatIs(text.label)}
          onPointerEnter={hover.enter}
          onPointerLeave={hover.leaveName}
          className={cn(
            "min-w-0 flex-1 rounded-md py-1 text-left text-[13px] leading-snug text-pretty transition-colors duration-150 hover:text-foreground",
            modified ? "font-medium text-primary dark:text-ring" : "text-foreground/80",
          )}
        >
          {children}
          {modified && <span className="sr-only">{t.sidebar.modified}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={30}
        collisionPadding={12}
        onOpenAutoFocus={(e) => !hover.pinned.current && e.preventDefault()}
        onCloseAutoFocus={(e) => !hover.pinned.current && e.preventDefault()}
        onPointerEnter={hover.enter}
        onPointerLeave={hover.leave}
        className={cn("flex max-h-(--radix-popover-content-available-height) flex-col gap-2.5 overflow-y-auto p-4 text-sm", drawn ? "w-88" : "w-80")}
      >
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <p className="text-base leading-snug font-semibold tracking-tight">{text.label}</p>
            <p className="text-pretty text-muted-foreground">{text.what}</p>
          </div>
          {live && <LiveArt id={id} values={{ ...values, [id]: value }} className="size-20 rounded-2xl bg-foreground/[0.05] p-1.5" />}
        </div>
        {drawn && def.kind.type === "choice" && <OptionGrid id={id} options={def.kind.options} value={String(value ?? "")} names={text.options} label={text.label} onPick={onChange} />}
        {use?.needs && <p className="rounded-xl bg-foreground/[0.06] px-3 py-2 text-xs text-pretty">{t.sidebar.needs(settingTexts[use.needs]?.label ?? use.needs)}</p>}
        <p className="text-pretty">
          <span className="font-medium">{t.sidebar.when}: </span>
          <span className="text-muted-foreground">{text.when}</span>
        </p>
        <p className="text-pretty">
          <span className="font-medium">{t.sidebar.effect}: </span>
          <span className="text-muted-foreground">{text.effect}</span>
        </p>
        <p className="selectable font-mono text-2xs text-muted-foreground">{id}</p>
      </PopoverContent>
    </Popover>
  );
}

/** "Grade (rápida, serve para tudo)" → "Grade": the part before the explanation, where little fits. */
const shortOption = (name: string) => name.split(/\s*[(（]/)[0] || name;

/** Every option by its drawing; a click picks it. */
function OptionGrid({
  id,
  options,
  value,
  names,
  label,
  onPick,
}: {
  id: string;
  options: readonly string[];
  value: string;
  names?: Record<string, string>;
  label: string;
  onPick: (value: string) => void;
}) {
  return (
    <div role="group" aria-label={label} className={cn("grid gap-1", options.length > 3 ? "grid-cols-4" : options.length === 3 ? "grid-cols-3" : "grid-cols-2")}>
      {options.map((option) => {
        const name = names?.[option] ?? option;
        const active = option === value;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={active}
            aria-label={name}
            title={name}
            onClick={() => onPick(option)}
            className={cn(
              "flex min-w-0 flex-col items-center gap-1 rounded-xl px-1 py-2 text-muted-foreground transition-colors duration-150 hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
              active && "bg-foreground/[0.1] text-foreground hover:bg-foreground/[0.1]",
            )}
          >
            <OptionArt id={id} option={option} className="size-12" />
            <span className="line-clamp-2 w-full text-center text-[10.5px] leading-tight break-words hyphens-auto">{shortOption(name)}</span>
          </button>
        );
      })}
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
    case "choice": {
      const picked = String(value ?? "");
      const drawn = hasArt(def.id);
      return (
        <Select value={picked} onValueChange={onChange}>
          <SelectTrigger aria-label={label} title={options?.[picked]} className={cn("w-32 rounded-lg px-2 text-xs", drawn ? "h-8 pl-1" : "h-7")}>
            <SelectValue>
              <span className="flex min-w-0 items-center gap-1.5">
                {drawn && <OptionArt id={def.id} option={picked} className="size-6" />}
                <span className="truncate">{shortOption(options?.[picked] ?? picked)}</span>
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {kind.options.map((opt) => (
              <SelectItem key={opt} value={opt} className={cn("text-xs", drawn && "h-10")}>
                <span className="flex items-center gap-2.5">
                  {drawn && <OptionArt id={def.id} option={opt} className="size-8! text-foreground/80!" />}
                  {options?.[opt] ?? opt}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    }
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
