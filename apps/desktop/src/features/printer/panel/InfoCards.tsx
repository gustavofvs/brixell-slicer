import { Activity, Copy, Cpu, Flame, History, Layers, Plug, Radio, Sparkles, Wind } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n/pt-BR";
import { printerPhoto } from "../../slicer/ui/printerPhoto";
import type { CloudJob, LiveStatus } from "../cloudApi";
import { Card, Stat } from "./Card";
import { duration, type EventKind, type PrinterEvent } from "./live";

const EVENT_ICON: Record<EventKind, typeof Activity> = {
  stage: Radio,
  layer: Layers,
  temp: Flame,
  ace: Sparkles,
  drying: Wind,
  online: Plug,
  message: Activity,
  firmware: Cpu,
};

export function DeviceCard({ status }: { status: LiveStatus }) {
  const { printer, device } = status;
  const photo = printerPhoto(printer.model);
  const copy = (text: string) =>
    void navigator.clipboard?.writeText(text).then(
      () => toast.success(t.panel.copied),
      () => undefined,
    );
  return (
    <Card title={t.panel.device} icon={Cpu} className="xl:col-span-4">
      <div className="flex items-center gap-3">
        {photo && <img src={photo.src} alt={photo.alt} className="size-20 shrink-0 object-contain" draggable={false} />}
        <div className="min-w-0">
          <p className="truncate font-semibold">{printer.name}</p>
          <p className="truncate text-sm text-muted-foreground">{printer.model}</p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Stat label={t.panel.firmware} value={device.firmware ?? "—"} />
        {device.serial ? (
          <div className="min-w-0">
            <p className="truncate text-xs text-muted-foreground">{t.panel.serial}</p>
            <p className="flex items-center gap-1 text-sm font-medium">
              <span className="truncate font-mono text-xs">{device.serial}</span>
              <Button variant="ghost" size="icon-xs" aria-label={t.panel.copy} onClick={() => copy(device.serial ?? "")}>
                <Copy />
              </Button>
            </p>
          </div>
        ) : (
          <Stat label={t.panel.serial} value="—" />
        )}
        {device.printCount !== null && <Stat label={t.panel.prints} value={device.printCount} />}
        {device.printTimeTotal && <Stat label={t.panel.totalTime} value={device.printTimeTotal} />}
        {device.materialUsed && <Stat label={t.panel.material} value={device.materialUsed} />}
        {device.buildVolume && <Stat label={t.panel.volume} value={`${device.buildVolume.map((n) => Math.round(n)).join(" × ")} mm`} />}
        {device.aceFirmware && <Stat label={t.panel.aceFirmware} value={device.aceFirmware} />}
      </div>
      {device.firmwareUpdate && <p className="rounded-xl bg-primary/10 px-3 py-2 text-xs text-primary">{t.panel.firmwareUpdate(device.firmwareUpdate)}</p>}
    </Card>
  );
}

export function ActivityCard({ events }: { events: PrinterEvent[] }) {
  return (
    <Card title={t.panel.activity} icon={Activity} className="xl:col-span-4">
      {events.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.panel.activityEmpty}</p>
      ) : (
        <ol className="flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
          <AnimatePresence initial={false}>
            {events.map((e) => {
              const Icon = EVENT_ICON[e.kind];
              return (
                <motion.li
                  key={e.id}
                  layout
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25 }}
                  className="flex items-start gap-2.5 text-sm"
                >
                  <span className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full ${e.important ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}`}>
                    <Icon className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">{e.text}</span>
                  <time className="shrink-0 text-xs text-muted-foreground tabular-nums">{new Date(e.at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</time>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ol>
      )}
    </Card>
  );
}

export function HistoryCard({ recent }: { recent: CloudJob[] }) {
  return (
    <Card title={t.panel.history} icon={History} className="xl:col-span-4">
      {recent.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.panel.historyEmpty}</p>
      ) : (
        <ul className="flex max-h-72 flex-col divide-y divide-border overflow-y-auto pr-1">
          {recent.map((j) => (
            <li key={j.projectId} className="flex items-center gap-2 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{j.name || "—"}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{duration(j.elapsedMinutes)}</span>
              <span className="w-20 shrink-0 text-right text-xs text-muted-foreground">{t.printer.jobState[j.state]}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
