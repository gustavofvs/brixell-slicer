import { ChevronDown, Cpu } from "lucide-react";
import { useState } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { t } from "@/i18n/pt-BR";
import { formatNumber } from "@/lib/format";
import type { CloudPrinter, DeviceInfo } from "../cloudApi";

interface DeviceInfoCardProps {
  printer: CloudPrinter;
  device: DeviceInfo;
}

export function DeviceInfoCard({ printer, device }: DeviceInfoCardProps) {
  const [techOpen, setTechOpen] = useState(false);

  const volume = device.buildVolume
    ? `${formatNumber(device.buildVolume[0])} × ${formatNumber(device.buildVolume[1])} × ${formatNumber(device.buildVolume[2])} mm`
    : t.printer.workbench.device.none;

  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5 shadow-card">
      <div className="flex items-center gap-2">
        <Cpu className="size-4 text-muted-foreground" />
        <h2 className="text-base font-semibold">{t.printer.workbench.device.title}</h2>
      </div>

      <dl className="flex flex-col text-sm">
        <Row label={t.printer.workbench.device.model} value={printer.model || t.printer.workbench.device.none} />
        <Row
          label={t.printer.workbench.device.firmware}
          value={
            <span className="flex flex-col items-end">
              <span className="tabular-nums">{device.firmware ?? t.printer.workbench.device.none}</span>
              {device.firmwareUpdateAvailable && device.latestFirmware && (
                <span className="text-2xs font-medium text-primary">
                  {t.printer.workbench.device.updateAvailable(device.latestFirmware)}
                </span>
              )}
            </span>
          }
        />
        <Row label={t.printer.workbench.device.volume} value={volume} tabular />
        <Row
          label={t.printer.workbench.device.nozzle}
          value={device.nozzleDiameter ? `${formatNumber(device.nozzleDiameter, 1)} mm` : t.printer.workbench.device.none}
          tabular
        />
        <Row
          label={t.printer.workbench.device.prints}
          value={device.printCount !== null ? String(device.printCount) : t.printer.workbench.device.none}
          tabular
        />
        <Row label={t.printer.workbench.device.totalTime} value={device.totalPrintTime ?? t.printer.workbench.device.none} tabular />
        <Row label={t.printer.workbench.device.totalFilament} value={device.materialUsed ?? t.printer.workbench.device.none} tabular />
      </dl>

      {device.aceFirmware.length > 0 && (
        <div className="flex flex-col gap-1 border-t border-border pt-2.5">
          <p className="text-xs text-muted-foreground">{t.printer.workbench.device.aceFirmware}</p>
          {device.aceFirmware.map((fw) => (
            <div key={fw.boxId} className="flex items-center justify-between text-xs">
              <span>{fw.name}</span>
              <span className="text-muted-foreground tabular-nums">
                {fw.version || t.printer.workbench.device.none}
                {fw.updateAvailable && fw.latestVersion ? ` → ${fw.latestVersion}` : ""}
              </span>
            </div>
          ))}
        </div>
      )}

      {(device.mac || device.serial) && (
        <Collapsible open={techOpen} onOpenChange={setTechOpen} className="border-t border-border pt-2">
          <CollapsibleTrigger className="flex w-full items-center justify-between py-1 text-xs text-muted-foreground transition-colors hover:text-foreground">
            {t.printer.workbench.device.details}
            <ChevronDown className={`size-3.5 transition-transform duration-150 ${techOpen ? "rotate-180" : ""}`} />
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-1 flex flex-col text-xs">
            {device.mac && <Row label={t.printer.workbench.device.mac} value={device.mac} mono />}
            {device.serial && <Row label={t.printer.workbench.device.serial} value={device.serial} mono />}
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  );
}

function Row({ label, value, mono = false, tabular = false }: { label: string; value: React.ReactNode; mono?: boolean; tabular?: boolean }) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-3 border-b border-border py-1 last:border-b-0">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={`min-w-0 truncate text-right ${mono ? "font-mono tabular-nums" : tabular ? "tabular-nums" : ""}`}>{value}</dd>
    </div>
  );
}
