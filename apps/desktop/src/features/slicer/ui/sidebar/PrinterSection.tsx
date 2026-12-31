import { Pencil, Printer } from "@/components/icons";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { groupPrinters, shortModel, vendorOf } from "../../../welcome/printerModels";
import { useSlicer } from "../../SlicerContext";
import { printerPhoto } from "../printerPhoto";
import { useShell } from "../ShellContext";
import { PrinterDialog } from "./PrinterDialog";

export function PrinterSection() {
  const { state, printers, actions } = useSlicer();
  const shell = useShell();
  const [picking, setPicking] = useState(false);
  const machine = state.setup?.machine;
  const nozzles = useMemo(
    () => (machine && !machine.user ? (groupPrinters(printers).find((p) => p.model === machine.model && p.vendor === vendorOf(machine))?.nozzles ?? []) : []),
    [printers, machine],
  );
  if (!machine) return null;
  const photo = printerPhoto(machine.model);
  const choose = (name: string) => void actions.choosePrinter(name);
  const bed = t.home.bed(...(machine.bedSize.map((n) => formatNumber(n)) as [string, string]), formatNumber(machine.maxHeight));
  // The older ones came with plates of all kinds, so only the ones we are sure of say it.
  const plate = machine.cloud || machine.gcode3mf ? t.sidebar.plateTypes.texturedPei : null;
  const facts = [bed, plate, nozzles.length <= 1 && t.home.nozzle(formatNumber(machine.nozzleDiameter, 1))].filter(Boolean).join(" · ");
  return (
    <section aria-label={t.sidebar.printer} className="flex shrink-0 items-center gap-1 px-3 pt-3 pb-2">
      <Hint label={facts}>
        <button
          type="button"
          aria-label={`${t.sidebar.changePrinter}: ${machine.user ? machine.name : machine.model}`}
          onClick={() => setPicking(true)}
          className="group flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1 text-left transition-colors outline-none hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
            {photo ? (
              <img src={photo.src} alt="" draggable={false} className="size-full object-contain p-0.5" />
            ) : (
              <Printer aria-hidden="true" className="size-5 text-muted-foreground" strokeWidth={1.25} />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold tracking-[-0.01em]">{machine.user ? machine.name : shortModel(machine)}</span>
            <span className="block truncate text-xs text-muted-foreground">{t.sidebar.changePrinter}</span>
          </span>
        </button>
      </Hint>
      {nozzles.length > 1 && (
        <Select value={machine.name} onValueChange={choose}>
          <SelectTrigger size="sm" aria-label={t.lesson.picker.nozzle} className="w-[84px] shrink-0 tabular-nums">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {nozzles.map((n) => (
              <SelectItem key={n.name} value={n.name}>
                {t.lesson.picker.nozzleSize(formatNumber(n.nozzleDiameter, 1))}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <Hint label={t.profiles.editPrinter}>
        <Button variant="ghost" size="icon-sm" aria-label={t.profiles.editPrinter} onClick={() => shell.openProfiles({ kind: "machine", name: machine.name })}>
          <Pencil />
        </Button>
      </Hint>
      <PrinterDialog open={picking} onOpenChange={setPicking} printers={printers.length > 0 ? printers : [machine]} machine={machine} onChange={choose} />
    </section>
  );
}
