import { X } from "lucide-react";
import { AnimatePresence, motion, useDragControls } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { t } from "@/i18n/pt-BR";
import { panelUnveil } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { SettingValue } from "../../slicer/types";
import { pluginHost } from "../runtime/host";
import type { Installed, PanelNode, Question } from "../types";
import { usePlugins } from "../usePlugins";
import { PluginField } from "./Fields";

/** The windows plugins open: a question, and a panel that stays beside the work. */
export function PluginWindows() {
  const { asking, panel, nodes } = usePlugins();
  useEffect(() => pluginHost.connect(), []);
  const owner = panel ? pluginHost.get(panel.plugin) : undefined;
  const title = owner?.manifest.contributes.panels.find((p) => p.id === panel?.id)?.title;
  return (
    <>
      {asking && <QuestionDialog key={asking.question.title} plugin={asking.plugin} question={asking.question} />}
      <AnimatePresence>
        {panel && owner && <PanelWindow key={`${panel.plugin}:${panel.id}`} title={title ?? owner.manifest.name} plugin={owner.manifest.name} nodes={nodes} />}
      </AnimatePresence>
    </>
  );
}

/** Stays over the work without stopping it; dragged by its header out of the way. */
function PanelWindow({ title, plugin, nodes }: { title: string; plugin: string; nodes: PanelNode[] | null }) {
  const area = useRef<HTMLDivElement>(null);
  const drag = useDragControls();
  return (
    <div ref={area} className="pointer-events-none fixed inset-5 top-16 z-40 flex items-end justify-end">
      <motion.section
        {...panelUnveil}
        exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.12 } }}
        drag
        dragControls={drag}
        dragListener={false}
        dragMomentum={false}
        dragElastic={0}
        dragConstraints={area}
        aria-label={title}
        className="glass-dense pointer-events-auto flex max-h-[min(70dvh,560px)] w-80 flex-col overflow-hidden rounded-3xl"
      >
        <header onPointerDown={(e) => drag.start(e)} className="flex cursor-grab touch-none items-start gap-2 pt-4 pr-3 pb-2 pl-5 active:cursor-grabbing">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-semibold tracking-tight">{title}</h2>
            <p className="truncate text-xs text-muted-foreground">{plugin}</p>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t.plugins.closePanel}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => pluginHost.closePanel()}
          >
            <X />
          </Button>
        </header>
        <div className="scroll-fade min-h-0 flex-1 overflow-y-auto px-5 pt-1 pb-5">
          {nodes ? <Nodes nodes={nodes} /> : <InlineLoader size="sm" label={t.plugins.opening} />}
        </div>
      </motion.section>
    </div>
  );
}

const TONES = { normal: "", muted: "text-muted-foreground", good: "text-success", warning: "text-warning", bad: "text-destructive" };

function Nodes({ nodes }: { nodes: PanelNode[] }) {
  return (
    <div className="flex flex-col gap-3">
      {nodes.map((n, i) => (
        <Node key={"id" in n ? `${n.type}:${n.id}` : i} node={n} />
      ))}
    </div>
  );
}

function Node({ node: n }: { node: PanelNode }) {
  switch (n.type) {
    case "text":
      return <p className={cn("selectable text-sm text-pretty whitespace-pre-line", TONES[n.tone ?? "normal"])}>{n.text}</p>;
    case "heading":
      return <h3 className="text-sm font-semibold">{n.text}</h3>;
    case "separator":
      return <hr className="border-border" />;
    case "value":
      return (
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="text-muted-foreground">{n.label}</span>
          <span className="selectable font-medium tabular-nums">{n.value}</span>
        </div>
      );
    case "progress":
      return <Progress label={n.label} value={n.value} />;
    case "button":
      return (
        <Button size="sm" variant={n.primary ? "default" : "outline"} disabled={n.disabled} onClick={() => void pluginHost.panelEvent({ id: n.id })}>
          {n.label}
        </Button>
      );
    case "field":
      return <PluginField field={n.field} value={n.value} onChange={(value) => void pluginHost.panelEvent({ id: n.id, value })} />;
    case "row":
      return (
        <div className="flex flex-wrap items-center gap-2">
          {n.children.map((c, i) => (
            <Node key={"id" in c ? `${c.type}:${c.id}` : i} node={c} />
          ))}
        </div>
      );
  }
}

export function Progress({ label, value }: { label?: string; value: number }) {
  const shown = Math.round(value);
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <div className="flex justify-between gap-3 text-xs text-muted-foreground">
          <span className="truncate">{label}</span>
          <span className="tabular-nums">{shown}%</span>
        </div>
      )}
      <div
        role="progressbar"
        aria-label={label ?? t.plugins.progress}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={shown}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full origin-left rounded-full bg-primary transition-transform duration-300" style={{ transform: `scaleX(${value / 100})` }} />
      </div>
    </div>
  );
}

function QuestionDialog({ plugin, question: q }: { plugin: Installed; question: Question }) {
  const [values, setValues] = useState<Record<string, SettingValue>>(() => Object.fromEntries(q.fields.map((f) => [f.key, f.default ?? ""])));
  const latest = useRef(values);
  const change = (key: string, value: SettingValue) => {
    latest.current = { ...latest.current, [key]: value };
    setValues(latest.current);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && pluginHost.reply(null)}>
      <DialogContent className="max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            // A number still being typed is saved when its box loses the focus.
            (document.activeElement as HTMLElement | null)?.blur();
            pluginHost.reply(latest.current);
          }}
        >
          <DialogHeader>
            <DialogTitle>{q.title || plugin.manifest.name}</DialogTitle>
            {/* Always says who asks, so a plugin cannot pass for the app. */}
            <DialogDescription>{t.plugins.asks(plugin.manifest.name)}</DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4">
            {q.text && <p className="text-sm text-pretty whitespace-pre-line">{q.text}</p>}
            {q.fields.map((f) => (
              <PluginField key={f.key} live field={f} value={values[f.key] ?? ""} onChange={(v) => change(f.key, v)} />
            ))}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => pluginHost.reply(null)}>
              {t.plugins.cancel}
            </Button>
            <Button type="submit">{q.button ?? t.plugins.ok}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
