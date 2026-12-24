import { Check, CircleAlert, Eye } from "lucide-react";
import { t } from "@/i18n";

const tx = () => t.printer.guided;

/** Whether the spools have enough: "unknown" when nobody weighed them, "slots" when none is chosen yet. */
export type FilamentCheck = "ok" | "low" | "unknown" | "slots" | "off";

type Mark = "ok" | "look" | "stop";

const MARKS = {
  ok: { Icon: Check, tone: "text-success" },
  look: { Icon: Eye, tone: "text-muted-foreground" },
  stop: { Icon: CircleAlert, tone: "text-warning" },
} as const;

interface Props {
  printer: string;
  printerReady: boolean;
  filament: FilamentCheck;
  /** Weight of the print, with its unit. */
  needed: string;
  byCamera: boolean;
}

/** What is checked before a guided print, and what is left for the person to look at. */
export function PrintChecks({ printer, printerReady, filament, needed, byCamera }: Props) {
  const filamentRow: Record<FilamentCheck, [Mark, string]> = {
    ok: ["ok", tx().filamentOk(needed)],
    low: ["stop", tx().filamentLow],
    unknown: ["look", tx().filamentUnknown(needed)],
    slots: ["stop", tx().filamentSlots],
    off: ["look", tx().filamentOff],
  };
  const rows: [string, Mark, string][] = [
    [tx().printer, printerReady ? "ok" : "stop", printerReady ? tx().printerReady(printer) : tx().printerBlocked(printer)],
    [tx().filament, ...filamentRow[filament]],
    [tx().bed, byCamera ? "ok" : "look", byCamera ? tx().bedCamera : tx().bedPerson],
  ];
  return (
    <ul aria-label={tx().checks} className="flex flex-col divide-y divide-border rounded-3xl bg-foreground/[0.04] px-4">
      {rows.map(([name, mark, text]) => {
        const { Icon, tone } = MARKS[mark];
        return (
          <li key={name} className="flex items-center gap-3 py-2.5 text-sm">
            <Icon className={`size-4 shrink-0 ${tone}`} aria-hidden="true" />
            <span className="w-20 shrink-0 font-medium">{name}</span>
            <span className="min-w-0 text-pretty text-muted-foreground">{text}</span>
          </li>
        );
      })}
    </ul>
  );
}
