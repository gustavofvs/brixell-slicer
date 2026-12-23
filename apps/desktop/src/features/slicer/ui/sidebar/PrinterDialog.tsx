import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RadioCard, RadioGroup } from "@/components/ui/radio-group";
import { t } from "@/i18n/pt-BR";
import { PrinterPicker } from "../../../welcome/PrinterPicker";
import type { MachineInfo } from "../../types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  printers: readonly MachineInfo[];
  machine: MachineInfo;
  onChange: (name: string) => void;
}

/** Every printer with its photo; the ones the user saved come first. */
export function PrinterDialog({ open, onOpenChange, printers, machine, onChange }: Props) {
  const mine = printers.filter((p) => p.user);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="h-[min(46rem,calc(100dvh-4rem))] max-w-4xl" closeLabel={t.printer.close}>
        <DialogHeader>
          <DialogTitle>{t.sidebar.printers}</DialogTitle>
          <DialogDescription>{t.sidebar.printersHint}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
          {mine.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <span id="my-printers" className="text-sm font-medium">
                {t.sidebar.myPrinters}
              </span>
              <RadioGroup aria-labelledby="my-printers" value={machine.name} onValueChange={onChange} className="flex flex-wrap gap-1.5">
                {mine.map((p) => (
                  <RadioCard key={p.name} value={p.name} className="rounded-full px-3.5 py-1.5 text-sm">
                    {p.name}
                  </RadioCard>
                ))}
              </RadioGroup>
            </div>
          )}
          <PrinterPicker printers={printers} value={machine.name} onChange={onChange} className="flex-1" />
          {(machine.nozzles ?? 1) > 1 && (
            <p className="flex items-start gap-2 text-sm text-pretty text-muted-foreground">
              <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {t.sidebar.mainNozzle}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>{t.sidebar.done}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
