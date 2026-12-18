import { Pencil, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n/pt-BR";
import { formatNumber } from "@/lib/format";
import { useSlicer } from "../../SlicerContext";
import { printerPhoto } from "../printerPhoto";
import { useShell } from "../ShellContext";
import { Section } from "./Section";

export function PrinterSection() {
  const { state, printers, actions } = useSlicer();
  const shell = useShell();
  const machine = state.setup?.machine;
  if (!machine) return null;
  const list = printers.length > 0 ? printers : [machine];
  const photo = printerPhoto(machine.model);
  return (
    <Section title={t.sidebar.printer} icon={Printer}>
      <div className="flex items-center gap-2.5">
        {photo && <img src={photo.src} alt={photo.alt} draggable={false} className="size-12 shrink-0 rounded-lg bg-muted object-contain p-1" />}
        <Select value={machine.name} onValueChange={(v) => void actions.choosePrinter(v)}>
          <SelectTrigger aria-label={t.sidebar.printer} className="min-w-0 flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {list.map((p) => (
              <SelectItem key={p.name} value={p.name}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
      <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{t.sidebar.plateType}</span>
        <span className="text-foreground">{t.sidebar.plateTypes.texturedPei}</span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground tabular-nums">
        {t.home.bed(...(machine.bedSize.map((n) => formatNumber(n)) as [string, string]), formatNumber(machine.maxHeight))} ·{" "}
        {t.home.nozzle(formatNumber(machine.nozzleDiameter, 1))}
      </p>
    </Section>
  );
}
