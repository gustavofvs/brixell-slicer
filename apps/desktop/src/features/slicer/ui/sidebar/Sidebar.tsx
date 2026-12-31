import { memo, useState } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { t } from "@/i18n";
import { PrintModesButton } from "../../../plugins/ui/PrintModes";
import { useLessonPhase, useTourIndex } from "../../../welcome/lesson";
import { TOUR } from "../../../welcome/tourSteps";
import { bedOf, checkFit } from "../../geometry";
import { useSlicer } from "../../SlicerContext";
import type { ExtrasTarget } from "../ObjectExtras";
import { FilamentSection, useOtherSpools } from "./FilamentSection";
import { ObjectsSection } from "./ObjectsSection";
import { PrinterSection } from "./PrinterSection";
import { ProcessSection } from "./ProcessSection";

type SidebarTab = "process" | "filaments" | "objects";

/**
 * The settings of the plate: the printer stays on top, the ways of printing stay at
 * the foot, and everything else is one click away in its tab instead of down a long scroll.
 */
export const Sidebar = memo(function Sidebar({ onExtras, onMenu }: { onExtras: (target: ExtrasTarget) => void; onMenu: (id: number, x: number, y: number) => void }) {
  const { state } = useSlicer();
  const [tab, setTab] = useState<SidebarTab>("process");
  const touring = useLessonPhase() === "tour";
  const step = TOUR[useTourIndex()]?.id;
  const lesson: SidebarTab | null = touring && (step === "filaments" || step === "process") ? step : null;
  // The welcome lesson opens the tab it talks about.
  const [taught, setTaught] = useState<SidebarTab | null>(null);
  if (lesson !== taught) {
    setTaught(lesson);
    if (lesson) setTab(lesson);
  }

  const otherSpools = useOtherSpools() !== null;
  const machine = state.setup?.machine;
  const misfit = machine ? state.objects.map((o) => checkFit(o.placement, o.footprint, bedOf(machine), machine.maxHeight)).find(Boolean) : null;
  const problem = misfit === "tooTall" ? t.object.tooTall : misfit ? t.object.outsideBed : state.objects.some((o) => !o.report.isWatertight) ? t.object.meshProblems : null;

  return (
    <Tabs value={tab} onValueChange={(v) => setTab(v as SidebarTab)} className="flex h-full min-h-0 flex-col">
      <PrinterSection />
      <div className="shrink-0 border-b border-border px-3 pb-3">
        <TabsList aria-label={t.sidebar.region} className="flex w-full *:flex-auto">
          <TabsTrigger value="process" className="px-2">
            {t.sidebar.process}
          </TabsTrigger>
          <TabsTrigger value="filaments" className="px-2">
            {t.sidebar.filaments}
            {otherSpools && <Dot label={t.filamentPanel.otherSpools} className="bg-primary dark:bg-ring" />}
          </TabsTrigger>
          <TabsTrigger value="objects" className="px-2">
            {t.sidebar.objects}
            {problem ? (
              <Dot label={problem} className="bg-warning" />
            ) : (
              state.objects.length > 0 && <span className="text-2xs text-muted-foreground tabular-nums">{state.objects.length}</span>
            )}
          </TabsTrigger>
        </TabsList>
      </div>
      {/* All three stay mounted: a sync goes on, and each keeps its place, behind the others. */}
      <Panel value="process">
        <ProcessSection />
      </Panel>
      <Panel value="filaments">
        <FilamentSection />
      </Panel>
      <Panel value="objects">
        <ObjectsSection onExtras={onExtras} onMenu={onMenu} />
      </Panel>
      <PrintModesButton />
    </Tabs>
  );
});

function Panel({ value, children }: { value: SidebarTab; children: React.ReactNode }) {
  return (
    <TabsContent value={value} forceMount className="min-h-0 flex-1 outline-none data-[state=inactive]:hidden">
      <ScrollArea className="h-full">{children}</ScrollArea>
    </TabsContent>
  );
}

function Dot({ label, className }: { label: string; className: string }) {
  return <span role="img" aria-label={label} className={`size-1.5 shrink-0 rounded-full ${className}`} />;
}
