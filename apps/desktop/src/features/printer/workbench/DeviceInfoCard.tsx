import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { formatDuration, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CloudPrinter, DeviceInfo } from "../cloudApi";
import { parsePrintHours } from "./lubrication";
import { panel, primaryBtn } from "./pillStyles";

interface DeviceInfoCardProps {
  printer: CloudPrinter;
  device: DeviceInfo;
  /** Build volume of this model's own profile. The cloud sends one figure for several models. */
  volume?: [number, number, number];
  /** The printer picture, on the stage beside the facts. */
  figure: React.ReactNode;
  onOpenUpdate: () => void;
  /** Care of the printer, under its lifetime numbers. */
  children?: React.ReactNode;
}

export function DeviceInfoCard({ printer, device, volume, figure, onOpenUpdate, children }: DeviceInfoCardProps) {
  const tx = t.printer.workbench.device;
  const printedHours = parsePrintHours(device.totalPrintTime);
  const room = volume ?? device.buildVolume;
  const updatable = device.firmwareUpdateAvailable && device.latestFirmware;

  return (
    <div className="flex flex-col gap-5">
      {updatable && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-primary/10 py-3 pr-3 pl-5">
          <p className="text-sm font-medium">{tx.updateAvailable(device.latestFirmware!)}</p>
          <Button size="sm" className={primaryBtn} onClick={onOpenUpdate}>
            {tx.seeUpdate}
          </Button>
        </div>
      )}

      <section className={cn(panel, "grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] overflow-hidden max-[720px]:grid-cols-1")}>
        <div className="stage flex min-h-64 items-center justify-center p-6">{figure}</div>
        <dl className="divide-y divide-border px-6 py-2 text-sm">
          <Row label={tx.model} value={printer.model || tx.none} />
          <Row
            label={tx.volume}
            value={
              room ? `${formatNumber(room[0])} × ${formatNumber(room[1])} × ${formatNumber(room[2])} mm` : tx.none
            }
          />
          <Row label={tx.nozzle} value={device.nozzleDiameter ? `${formatNumber(device.nozzleDiameter, 1)} mm` : tx.none} />
          <Row label={tx.firmware} value={device.firmware ?? tx.none} />
          {device.aceFirmware.map((fw) => (
            <Row
              key={fw.boxId}
              label={`${tx.firmware} ${fw.name}`}
              value={`${fw.version || tx.none}${fw.updateAvailable && fw.latestVersion ? ` (${tx.updateAvailable(fw.latestVersion)})` : ""}`}
            />
          ))}
          {device.serial && <Row label={tx.serial} value={device.serial} code />}
          {device.mac && <Row label={tx.mac} value={device.mac} code />}
        </dl>
      </section>

      {/* A Bambu Lab keeps these to itself. */}
      {(device.printCount !== null || device.totalPrintTime !== null || device.materialUsed !== null) && (
        <dl className="grid grid-cols-3 gap-4 px-1 pt-1">
          <Total label={tx.prints} value={device.printCount !== null ? formatNumber(device.printCount) : tx.none} />
          <Total label={tx.totalTime} value={printedHours !== null ? formatDuration(printedHours * 3600) : (device.totalPrintTime ?? tx.none)} />
          <Total label={tx.totalFilament} value={weightText(device.materialUsed) ?? tx.none} />
        </dl>
      )}

      {children}
    </div>
  );
}

/** The cloud writes "3.68kg"; here it is "3,68 kg". */
function weightText(raw: string | null | undefined): string | null {
  const m = /^\s*(\d+)(?:\.(\d+))?\s*(k?g)\s*$/i.exec(raw ?? "");
  return m ? `${formatNumber(Number(`${m[1]}.${m[2] ?? 0}`), m[2]?.length ?? 0)} ${m[3]!.toLowerCase()}` : (raw ?? null);
}

function Row({ label, value, code = false }: { label: string; value: string; code?: boolean }) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-4 py-2">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 text-right break-words tabular-nums", code && "font-mono text-xs select-text")}>{value}</dd>
    </div>
  );
}

function Total({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dd className="truncate font-num text-3xl tracking-tight" title={value}>
        {value}
      </dd>
      <dt className="mt-0.5 text-sm text-muted-foreground">{label}</dt>
    </div>
  );
}
