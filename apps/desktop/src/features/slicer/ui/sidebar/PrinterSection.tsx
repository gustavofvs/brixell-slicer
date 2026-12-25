import { ChevronsUpDown, Info, Pencil, Printer } from "@/components/icons";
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
import { Section } from "./Section";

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
  return (
    <Section title={t.sidebar.printer} icon="printer">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label={`${t.sidebar.changePrinter}: ${machine.user ? machine.name : machine.model}`}
          onClick={() => setPicking(true)}
          className="group flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors outline-none hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
            {photo ? (
              <img
                src={photo.src}
                alt=""
                draggable={false}
                className="size-full object-contain p-1 transition-transform duration-200 ease-out group-hover:scale-105"
              />
            ) : (
              <Printer aria-hidden="true" className="size-6 text-muted-foreground" strokeWidth={1.25} />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold tracking-[-0.01em]">{machine.user ? machine.name : shortModel(machine)}</span>
            <span className="block truncate text-xs text-muted-foreground">{machine.user ? machine.model : vendorOf(machine)}</span>
          </span>
          <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </button>
        <Hint label={t.profiles.editPrinter}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t.profiles.editPrinter}
            onClick={() => shell.openProfiles({ kind: "machine", name: machine.name })}
          >
            <Pencil />
          </Button>
        </Hint>
      </div>
      {nozzles.length > 1 && (
        <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{t.lesson.picker.nozzle}</span>
          <Select value={machine.name} onValueChange={choose}>
            <SelectTrigger size="sm" aria-label={t.lesson.picker.nozzle} className="w-28 text-foreground tabular-nums">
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
        </div>
      )}
      {/* The older ones came with plates of all kinds, so only the ones we are sure of say it. */}
      {(machine.cloud || machine.gcode3mf) && (
        <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{t.sidebar.plateType}</span>
          <span className="text-foreground">{t.sidebar.plateTypes.texturedPei}</span>
        </div>
      )}
      <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">
        {t.home.bed(...(machine.bedSize.map((n) => formatNumber(n)) as [string, string]), formatNumber(machine.maxHeight))}
        {nozzles.length <= 1 && ` · ${t.home.nozzle(formatNumber(machine.nozzleDiameter, 1))}`}
      </p>
      {(machine.nozzles ?? 1) > 1 && (
        <p className="mt-1.5 flex items-start gap-1.5 text-xs text-pretty text-muted-foreground">
          <Info aria-hidden="true" className="mt-px size-3.5 shrink-0" />
          {t.sidebar.mainNozzle}
        </p>
      )}
      <PrinterDialog open={picking} onOpenChange={setPicking} printers={printers.length > 0 ? printers : [machine]} machine={machine} onChange={choose} />
    </Section>
  );
}
