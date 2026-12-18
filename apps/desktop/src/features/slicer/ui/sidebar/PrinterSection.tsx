import { t } from "../../../../i18n/pt-BR";
import { formatNumber } from "../../../../lib/format";
import { useSlicer } from "../../SlicerContext";
import { PrinterIcon } from "../icons";
import { Section } from "./Section";

export function PrinterSection() {
  const { state, printers, actions } = useSlicer();
  const machine = state.setup?.machine;
  if (!machine) return null;
  const list = printers.length > 0 ? printers : [machine];
  return (
    <Section title={t.sidebar.printer} icon={<PrinterIcon size={16} />}>
      <select
        aria-label={t.sidebar.printer}
        className="field w-full"
        value={machine.name}
        onChange={(e) => void actions.choosePrinter(e.target.value)}
      >
        {list.map((p) => (
          <option key={p.name} value={p.name}>
            {p.name}
          </option>
        ))}
      </select>
      <p className="mt-2 text-xs text-muted">
        {t.home.bed(...(machine.bedSize.map((n) => formatNumber(n)) as [string, string]), formatNumber(machine.maxHeight))} ·{" "}
        {t.home.nozzle(formatNumber(machine.nozzleDiameter, 1))}
      </p>
    </Section>
  );
}
