import { Printer } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n/pt-BR";
import { formatNumber } from "@/lib/format";
import { useSlicer } from "../../SlicerContext";
import { Section } from "./Section";

export function PrinterSection() {
  const { state, printers, actions } = useSlicer();
  const machine = state.setup?.machine;
  if (!machine) return null;
  const list = printers.length > 0 ? printers : [machine];
  return (
    <Section title={t.sidebar.printer} icon={Printer}>
      <Select value={machine.name} onValueChange={(v) => void actions.choosePrinter(v)}>
        <SelectTrigger aria-label={t.sidebar.printer}>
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
