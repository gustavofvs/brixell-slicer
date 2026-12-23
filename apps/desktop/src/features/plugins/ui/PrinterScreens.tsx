import { Lightbulb, Pause, Play, RefreshCw, Settings2, Square } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { t } from "@/i18n/pt-BR";
import { formatDuration } from "@/lib/format";
import { NumberField } from "../../slicer/ui/NumberField";
import { OFF, pluginHost } from "../runtime/host";
import { sendTo } from "../sendTo";
import type { Heat, Installed, PrinterFeature } from "../types";
import { usePlugins } from "../usePlugins";
import { PluginDetail } from "./PluginDetail";
import { Progress } from "./PluginWindows";
import { heatText, phaseText } from "./printerText";

const PrinterWorkbench = lazy(() => import("../../printer/PrinterWorkbench").then((m) => ({ default: m.PrinterWorkbench })));

const OWN = "";

/** The app's own printer screen, with one tab more for each printer a plugin brings. */
export function PrinterScreens() {
  const printers = (usePlugins().plugins ?? []).filter((p) => p.enabled && p.manifest.contributes.printer);
  const [tab, setTab] = useState(() => sendTo() ?? OWN);
  const plugin = printers.find((p) => p.manifest.id === tab);
  const own = (
    <Suspense fallback={null}>
      <PrinterWorkbench />
    </Suspense>
  );
  if (printers.length === 0) return own;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-8 pt-4">
        <Tabs value={plugin ? tab : OWN} onValueChange={setTab}>
          <TabsList aria-label={t.plugins.printer.which}>
            <TabsTrigger value={OWN} aria-controls={undefined}>
              {t.plugins.printer.own}
            </TabsTrigger>
            {printers.map((p) => (
              <TabsTrigger key={p.manifest.id} value={p.manifest.id} aria-controls={undefined}>
                {p.manifest.contributes.printer!.name}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      <div className="min-h-0 flex-1">{plugin ? <PluginPrinter key={plugin.manifest.id} plugin={plugin} /> : own}</div>
    </div>
  );
}

function PluginPrinter({ plugin }: { plugin: Installed }) {
  const { id, name } = plugin.manifest;
  const printer = plugin.manifest.contributes.printer!;
  const view = usePlugins().printers[id] ?? OFF;
  const [configuring, setConfiguring] = useState(false);
  const { phase, status } = view;

  useEffect(() => {
    // What went wrong is on the screen; the person decides when to try again.
    if (phase === "off") void pluginHost.openPrinter(id).catch(() => {});
  }, [id, phase]);

  const can = (f: PrinterFeature) => printer.features.includes(f);
  const busy = status?.state === "printing" || status?.state === "preparing";
  const paused = status?.state === "paused";
  const send = (command: string, value?: unknown) => void pluginHost.commandPrinter(id, command, value);
  const stop = async () => {
    const choice = await confirm({
      title: t.plugins.printer.stopTitle,
      description: t.plugins.printer.stopText,
      tone: "danger",
      choices: [
        { id: "keep", label: t.plugins.printer.keepPrinting, variant: "ghost" },
        { id: "stop", label: t.plugins.printer.stop, variant: "destructive" },
      ],
    });
    if (choice === "stop") send("stop");
  };

  return (
    <ScrollArea className="h-full">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-8 pt-8 pb-16">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="truncate text-3xl font-medium tracking-[-0.04em]">{printer.name}</h1>
            <p aria-live="polite" className="mt-1.5 text-sm text-muted-foreground">
              {phaseText(view)} · {t.plugins.printer.by(name)}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setConfiguring(true)}>
            <Settings2 />
            {t.plugins.settings}
          </Button>
        </header>

        {phase === "failed" && (
          <div role="alert" className="flex flex-col items-start gap-3 rounded-2xl bg-destructive/10 p-4 text-sm">
            <p className="selectable text-pretty">{view.error}</p>
            <Button size="sm" variant="outline" onClick={() => void pluginHost.openPrinter(id).catch(() => {})}>
              <RefreshCw />
              {t.plugins.retry}
            </Button>
          </div>
        )}
        {phase === "connecting" && <InlineLoader size="sm" label={t.plugins.printer.phases.connecting} />}
        {view.upload !== null && <Progress label={t.plugins.printer.sending} value={view.upload * 100} />}

        {status && (
          <>
            {(busy || paused) && (
              <section className="flex flex-col gap-4 rounded-3xl border border-border bg-card p-5 shadow-card">
                <div className="flex items-baseline justify-between gap-4">
                  <h2 className="truncate text-base font-medium">{status.job ?? t.plugins.printer.job}</h2>
                  <p className="shrink-0 text-sm text-muted-foreground tabular-nums">
                    {[
                      status.layer !== undefined && status.layers ? t.plugins.printer.layer(status.layer, status.layers) : null,
                      status.remainingSeconds ? t.plugins.printer.left(formatDuration(status.remainingSeconds)) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                {status.progress !== undefined && <Progress label={t.plugins.progress} value={status.progress} />}
                <div className="flex flex-wrap gap-2">
                  {busy && can("pause") && (
                    <Button variant="outline" size="sm" onClick={() => send("pause")}>
                      <Pause />
                      {t.plugins.printer.pause}
                    </Button>
                  )}
                  {paused && can("resume") && (
                    <Button size="sm" onClick={() => send("resume")}>
                      <Play />
                      {t.plugins.printer.resume}
                    </Button>
                  )}
                  {can("stop") && (
                    <Button variant="destructive" size="sm" onClick={() => void stop()}>
                      <Square />
                      {t.plugins.printer.stop}
                    </Button>
                  )}
                </div>
              </section>
            )}
            {status.message && (
              <p role="status" className="selectable rounded-2xl bg-foreground/[0.045] p-4 text-sm text-pretty">
                {status.message}
              </p>
            )}
            <section className="flex flex-col gap-1">
              {(["nozzle", "bed", "chamber"] as const).map(
                (part) =>
                  status[part] && (
                    <HeatRow
                      key={part}
                      label={t.plugins.printer.heat[part]}
                      heat={status[part]}
                      onSet={can("setTemperature") && part !== "chamber" ? (celsius) => send("setTemperature", { part, celsius }) : undefined}
                      max={part === "bed" ? 120 : 300}
                    />
                  ),
              )}
              {can("setLight") && status.light !== undefined && (
                <div className="flex min-h-11 items-center justify-between gap-4 border-b border-border py-2 last:border-0">
                  <span className="flex items-center gap-2 text-sm">
                    <Lightbulb className="size-4 text-muted-foreground" />
                    {t.plugins.printer.light}
                  </span>
                  <Switch aria-label={t.plugins.printer.light} checked={status.light} onCheckedChange={(on) => send("setLight", on)} />
                </div>
              )}
            </section>
          </>
        )}
      </div>
      {configuring && <PluginDetail plugin={plugin} onClose={() => setConfiguring(false)} />}
    </ScrollArea>
  );
}

function HeatRow({ label, heat, onSet, max }: { label: string; heat: Heat; onSet?: (celsius: number) => void; max: number }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-4 border-b border-border py-2 last:border-0">
      <span className="text-sm">{label}</span>
      <div className="flex items-center gap-3">
        <span className="text-sm font-medium tabular-nums">{heatText(heat)}</span>
        {onSet && (
          <NumberField
            label={t.plugins.printer.target(label)}
            hideLabel
            value={heat.target ?? 0}
            onCommit={onSet}
            min={0}
            max={max}
            step={5}
            unit="°C"
            digits={0}
            className="w-24"
          />
        )}
      </div>
    </div>
  );
}
