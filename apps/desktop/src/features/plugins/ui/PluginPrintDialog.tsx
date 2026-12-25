import { RefreshCw, Send, TriangleAlert } from "@/components/icons";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";
import { formatDuration, formatGrams } from "@/lib/format";
import type { SliceResult } from "../../slicer/types";
import { OFF, pluginHost, reason } from "../runtime/host";
import type { Installed } from "../types";
import { usePlugins } from "../usePlugins";
import { Progress } from "./PluginWindows";
import { FREE, phaseText } from "./printerText";

interface Props {
  plugin: Installed;
  result: SliceResult;
  name: string;
  pauses: number[];
  /** Printer profile the plate was sliced for. */
  machine: string;
  stale: boolean;
  onClose: () => void;
  onSent: () => void;
}

/** Last look before a plugin's printer starts: which one, how it is and what it was sliced for. */
export function PluginPrintDialog({ plugin, result, name, pauses, machine, stale, onClose, onSent }: Props) {
  const { id } = plugin.manifest;
  const printer = plugin.manifest.contributes.printer!;
  const view = usePlugins().printers[id] ?? OFF;
  const [options, setOptions] = useState<Record<string, boolean>>(() => Object.fromEntries(printer.printOptions.map((o) => [o.id, o.default])));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void pluginHost.openPrinter(id).catch(() => {});
  }, [id]);

  // One that says nothing about itself may still print: the plugin refuses if it cannot.
  const ready = view.phase === "ready" && (view.status === null || FREE.includes(view.status.state));
  const print = async () => {
    setSending(true);
    setError(null);
    try {
      await pluginHost.print(id, { result, name, pauses, machine, options });
      toast.success(t.plugins.printer.sent(printer.name));
      onSent();
    } catch (e) {
      setError(reason(e));
    }
    setSending(false);
  };
  const trouble = error ?? (view.phase === "failed" ? view.error : null);
  const { printSeconds, gramsPerFilament } = result.summary;

  return (
    <Dialog open onOpenChange={(o) => !o && !sending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t.plugins.printer.printOn(printer.name)}</DialogTitle>
          <DialogDescription aria-live="polite">{phaseText(view)}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-5">
          <div className="rounded-2xl bg-foreground/[0.045] p-4">
            <p className="truncate text-sm font-medium">{name}</p>
            <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
              {formatDuration(printSeconds)} · {formatGrams(gramsPerFilament.reduce((a, b) => a + b, 0))} · {t.plugins.printer.slicedFor(machine)}
            </p>
          </div>
          {stale && (
            <p className="flex gap-2.5 text-sm text-pretty">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
              {t.plugins.printer.stale}
            </p>
          )}
          {printer.printOptions.map((o) => (
            <label key={o.id} className="flex items-center justify-between gap-4 text-sm">
              {o.label}
              <Switch disabled={sending} checked={options[o.id] ?? false} onCheckedChange={(v) => setOptions((old) => ({ ...old, [o.id]: v }))} />
            </label>
          ))}
          <p className="text-sm text-pretty text-muted-foreground">{t.plugins.printer.clearPlate}</p>
          {sending && <Progress label={t.plugins.printer.sending} value={(view.upload ?? 0) * 100} />}
          {trouble && (
            <p role="alert" className="selectable rounded-2xl bg-destructive/10 p-3 text-sm text-pretty">
              {trouble}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" disabled={sending} onClick={onClose}>
            {t.plugins.cancel}
          </Button>
          {view.phase === "failed" ? (
            <Button variant="outline" onClick={() => void pluginHost.openPrinter(id).catch(() => {})}>
              <RefreshCw />
              {t.plugins.retry}
            </Button>
          ) : (
            <Button disabled={sending || !ready} onClick={() => void print()}>
              <Send />
              {t.plugins.printer.print}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
