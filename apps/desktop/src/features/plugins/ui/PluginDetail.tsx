import { Play, TriangleAlert } from "@/components/icons";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { perLocale } from "@/lib/locale";
import { useSlicer } from "../../slicer/SlicerContext";
import { pluginApi } from "../api";
import { pluginHost, type LogLine } from "../runtime/host";
import type { Installed } from "../types";
import { usePlugins } from "../usePlugins";
import { attempt } from "./attempt";
import { Badges } from "./Badges";
import { emptySettings, notPrintedYet } from "./describe";
import { PluginSettings } from "./Fields";
import { Grants } from "./Grants";
import { HowItIsMade } from "./HowItIsMade";
import { sourceText } from "./InstallDialog";
import { PluginIcon } from "./PluginIcon";
import { PrintModeRow } from "./PrintModes";

const NO_LINES: LogLine[] = [];

/** Everything about one installed plugin: what it adds, its settings, what it may do and what it said. */
export function PluginDetail({ plugin, onClose, onMade }: { plugin: Installed; onClose: () => void; onMade?: (folder: string) => void }) {
  const { state, dispatch } = useSlicer();
  const { logs } = usePlugins();
  const { manifest: m, official, enabled } = plugin;
  const { contributes: c } = m;
  const lines = logs[m.id] ?? NO_LINES;
  const author = plugin.source.type === "folder";
  const hasSecrets = m.settings.some((s) => s.type === "secret");
  const [secrets, setSecrets] = useState<string[] | undefined>(undefined);
  const readSecrets = useCallback(() => {
    if (hasSecrets) void attempt(async () => setSecrets(await pluginApi.secrets(m.id)));
  }, [hasSecrets, m.id]);
  useEffect(readSecrets, [readSecrets]);

  const empty = emptySettings(plugin, secrets);
  const own = m.settings.some((s) => s.mode === undefined);
  const usesOwnCertificate = plugin.grants.includes("net:device");

  const remove = async () => {
    const choice = await confirm({
      title: t.plugins.removeTitle(m.name),
      description: t.plugins.removeText,
      choices: [
        { id: "keep", label: t.plugins.cancel, variant: "ghost" },
        { id: "remove", label: t.plugins.remove, variant: "destructive" },
      ],
    });
    if (choice === "remove" && (await attempt(() => pluginHost.remove(m.id)))) onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[min(760px,calc(100dvh-3rem))] max-w-xl">
        <DialogHeader className="flex-row items-center gap-4">
          <PluginIcon plugin={plugin} name={m.name} className="size-13" />
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate">{m.name}</DialogTitle>
            <DialogDescription>
              {t.plugins.by(m.author.name)} · {m.version}
            </DialogDescription>
            {(official || m.beta) && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Badges official={official} example={plugin.example} beta={m.beta} />
              </div>
            )}
          </div>
          <Switch
            aria-label={t.plugins.turnOn(m.name)}
            checked={enabled}
            disabled={!enabled && (!plugin.compatible || plugin.missing.length > 0)}
            onCheckedChange={(on) => void attempt(() => pluginHost.setEnabled(m.id, on))}
          />
        </DialogHeader>

        <DialogBody className={cn("flex flex-col gap-7", official && "pb-6")}>
          <p className="text-sm text-pretty">{m.description}</p>

          {(m.beta || m.caution) && (
            <Warning>
              <span>
                <strong className="font-medium">{t.plugins.careful}</strong> {m.caution ?? t.plugins.betaText}
              </span>
            </Warning>
          )}
          {notPrintedYet(plugin) && <p className="rounded-2xl bg-foreground/[0.045] p-3 text-sm text-pretty text-muted-foreground">{t.plugins.examples.notPrinted}</p>}
          {!plugin.compatible && <Warning>{t.plugins.needsNewerAppLong}</Warning>}
          {plugin.problem && <Warning>{t.plugins.stopped(plugin.problem)}</Warning>}
          {plugin.missing.length > 0 && (
            <Warning
              action={
                <Button size="sm" onClick={() => void attempt(() => pluginHost.accept(m.id, plugin.grants))}>
                  {t.plugins.acceptMore}
                </Button>
              }
            >
              {t.plugins.asksMoreLong}
            </Warning>
          )}
          {enabled && empty.length > 0 && <Warning>{t.plugins.fillIn(empty.join(", "))}</Warning>}

          {c.printModes.length > 0 && (
            <Block title={t.plugins.modes}>
              {c.printModes.map((mode) => (
                <PrintModeRow key={mode.id} plugin={plugin} mode={mode} />
              ))}
            </Block>
          )}

          {(c.commands.length > 0 || c.panels.length > 0) && (
            <Block title={t.plugins.tools}>
              <div className="flex flex-wrap gap-2">
                {c.commands.map((x) => (
                  <Button
                    key={x.id}
                    size="sm"
                    variant="outline"
                    disabled={!enabled}
                    onClick={() => {
                      onClose();
                      if (state.objects.length > 0) dispatch({ type: "setView", view: "prepare" });
                      void pluginHost.runCommand(m.id, x.id, state.selectedId ?? undefined);
                    }}
                  >
                    <Play />
                    {x.title}
                  </Button>
                ))}
                {c.panels.map((x) => (
                  <Button
                    key={x.id}
                    size="sm"
                    variant="outline"
                    disabled={!enabled}
                    onClick={() => {
                      onClose();
                      void pluginHost.openPanel(m.id, x.id);
                    }}
                  >
                    {x.title}
                  </Button>
                ))}
              </div>
            </Block>
          )}

          {c.importers.length > 0 && (
            <Block title={t.plugins.files}>
              <p className="text-sm text-muted-foreground">{t.plugins.opensFiles(c.importers.flatMap((i) => i.extensions.map((e) => `.${e}`)).join(", "))}</p>
            </Block>
          )}

          {own && (
            <Block title={t.plugins.settings}>
              <PluginSettings plugin={plugin} secrets={secrets} onSecret={readSecrets} />
            </Block>
          )}

          {c.printer && (
            <Block title={t.plugins.printer.title}>
              <p className="text-sm text-pretty text-muted-foreground">{t.plugins.printer.where(c.printer.name)}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={!enabled || empty.length > 0} onClick={() => dispatch({ type: "setView", view: "printer" })}>
                  {t.plugins.printer.open}
                </Button>
                {usesOwnCertificate && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void attempt(() => pluginApi.forgetCertificates(m.id)).then((ok) => ok && toast.success(t.plugins.printer.forgotten))}
                  >
                    {t.plugins.printer.forget}
                  </Button>
                )}
              </div>
            </Block>
          )}

          {plugin.example && onMade && (
            <Block title={t.plugins.examples.inside}>
              <p className="text-sm text-pretty text-muted-foreground">{(t.plugins.examples.teaches as Record<string, string | undefined>)[m.id]}</p>
              <HowItIsMade plugin={plugin} onMade={onMade} />
            </Block>
          )}

          <Block title={t.plugins.mayDo}>
            <Grants grants={plugin.grants} added={plugin.missing} />
          </Block>

          <Block title={t.plugins.about}>
            <p className="selectable text-sm break-all text-muted-foreground">
              {sourceText(plugin.source)} · {t.plugins.license(m.license)}
            </p>
          </Block>

          {(lines.length > 0 || author) && (
            <Block
              title={t.plugins.log.title}
              aside={
                lines.length > 0 && (
                  <Button size="xs" variant="ghost" onClick={() => pluginHost.clearLog(m.id)}>
                    {t.plugins.log.clear}
                  </Button>
                )
              }
            >
              <Log lines={lines} />
            </Block>
          )}
        </DialogBody>

        {!official && (
          <DialogFooter className="justify-between">
            <Button variant="destructive" onClick={() => void remove()}>
              {t.plugins.remove}
            </Button>
            {author && (
              <Button variant="outline" onClick={() => void attempt(() => pluginHost.refresh(m.id))}>
                {t.plugins.reload}
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Block({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Warning({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-2xl bg-warning/12 p-3 text-sm">
      <p className="flex gap-2.5 text-pretty">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
        {children}
      </p>
      {action}
    </div>
  );
}

const time = perLocale("log time", (l) => new Intl.DateTimeFormat(l, { hour: "2-digit", minute: "2-digit", second: "2-digit" }));

function Log({ lines }: { lines: LogLine[] }) {
  if (lines.length === 0) return <p className="text-sm text-muted-foreground">{t.plugins.log.empty}</p>;
  return (
    <ol className="selectable max-h-56 overflow-auto rounded-xl bg-foreground/[0.045] p-3 font-mono text-xs">
      {lines.map((l) => (
        <li key={l.n} className={cn("break-words whitespace-pre-wrap", l.level === "error" && "text-destructive", l.level === "warn" && "text-warning")}>
          <span className="text-muted-foreground">{time().format(l.at)}</span> {l.text}
        </li>
      ))}
    </ol>
  );
}
