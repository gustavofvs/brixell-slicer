import { Info } from "@/components/icons";
import { useId, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";

/** A switch on one line. What it does opens from the "i", so a list of them stays short. */
export function OptionRow({
  label,
  hint,
  checked,
  onCheckedChange,
  more,
  children,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onCheckedChange: (on: boolean) => void;
  /** Under the explanation, a way to learn more. */
  more?: ReactNode;
  /** Under the line, what it did. */
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="px-3">
      <div className="flex min-h-11 items-center gap-1">
        <label htmlFor={id} className="min-w-0 text-[13px] leading-snug font-medium">
          {label}
        </label>
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon-xs" className="shrink-0 text-muted-foreground" aria-label={t.sidebar.whatIs(label)}>
              <Info />
            </Button>
          </PopoverTrigger>
          <PopoverContent side="right" align="start" className="w-72 p-4">
            <p className="text-sm font-semibold">{label}</p>
            <p className="mt-1 text-[13px] leading-relaxed text-pretty text-muted-foreground">{hint}</p>
            {more}
          </PopoverContent>
        </Popover>
        <span id={`${id}-hint`} className="sr-only">
          {hint}
        </span>
        <Switch id={id} aria-describedby={`${id}-hint`} className="ml-auto" checked={checked} onCheckedChange={onCheckedChange} />
      </div>
      {children}
    </div>
  );
}
