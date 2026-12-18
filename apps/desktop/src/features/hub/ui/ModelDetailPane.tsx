import {
  AlertTriangle,
  BookmarkCheck,
  Box,
  Check,
  CheckCircle2,
  FolderPlus,
  Heart,
  Layers,
  Loader2,
  NotebookPen,
  RotateCw,
  Scaling,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n/pt-BR";
import { formatDuration, formatGrams, formatMoney, formatNumber } from "@/lib/format";
import { inDesktopApp } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import type { MeshData } from "../../slicer/api";
import { checkFit, footprint, orientMatrix, scaleToFit } from "../../slicer/geometry";
import { effectiveValues } from "../../slicer/state";
import { useSlicer } from "../../slicer/SlicerContext";
import { hubApi } from "../api";
import { isPrintableCatalogFile, useHub } from "../HubContext";
import type { CatalogEstimate, CatalogFile, PrintabilityReport, PrintOutcome } from "../types";
import { HubThumbnail } from "./ModelCard";
import { Preview3DCanvas } from "./Preview3DCanvas";
import { SuggestedSettingsCard } from "./SuggestedSettingsCard";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ModelDetailPane() {
  const { detail, detailLoading } = useHub();

  if (detailLoading) {
    return (
      <aside className="flex h-full items-center justify-center border-l border-border bg-card p-6">
        <Loader2 className="size-5 animate-spin text-primary" />
      </aside>
    );
  }

  if (!detail) {
    return (
      <aside className="flex h-full items-center justify-center border-l border-border bg-card p-6 text-center text-sm text-muted-foreground">
        {t.hub.detail.selectModel}
      </aside>
    );
  }

  return <ModelDetailBody key={detail.detail.summary.id} response={detail} />;
}

function ModelDetailBody({ response }: { response: NonNullable<ReturnType<typeof useHub>["detail"]> }) {
  const {
    closeDetail,
    downloadFile,
    library,
    toggleFavorite,
    toggleQueue,
    setCollectionItem,
    addJournalEntry,
    deleteJournalEntry,
    savePlateVariant,
    deleteVariant,
    reprintFromJournal,
  } = useHub();
  const { state: slicerState, actions: slicerActions } = useSlicer();

  const currentDetail = response.detail;
  const recommendations = response.recommendations;
  const printableFiles = useMemo(() => currentDetail.files.filter(isPrintableCatalogFile), [currentDetail]);

  const [selectedFileIds, setSelectedFileIds] = useState<number[]>(() => printableFiles.map((f) => f.id));
  const [activeFile, setActiveFile] = useState<CatalogFile | null>(() => printableFiles[0] ?? null);
  const [previewMesh, setPreviewMesh] = useState<MeshData | null>(null);
  const [printability, setPrintability] = useState<PrintabilityReport | null>(null);
  const [estimate, setEstimate] = useState<CatalogEstimate | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [autoRepair, setAutoRepair] = useState(true);
  const [previewScale, setPreviewScale] = useState(1);
  const [previewRotation, setPreviewRotation] = useState<[number, number, number]>([0, 0, 0]);
  const [journalOutcome, setJournalOutcome] = useState<PrintOutcome>("success");
  const [journalNotes, setJournalNotes] = useState("");
  const [variantName, setVariantName] = useState("");

  const desktop = inDesktopApp();

  const currentValues = useMemo(() => effectiveValues(slicerState), [slicerState]);
  const activeMachine = slicerState.setup?.machine;
  const activeFilament = slicerState.slots[0]?.filament ?? slicerState.setup?.defaultFilament ?? "";

  useEffect(() => {
    if (!desktop || !activeFile || !activeMachine) return;
    let live = true;
    const inspect = async () => {
      const path = activeFile.cachedPath ?? (await downloadFile(currentDetail.summary.id, activeFile));
      if (!path || !live) return;
      setInspecting(true);
      try {
        const overhangThreshold = Number(currentValues.support_threshold_angle ?? 45);
        const [mesh, report] = await Promise.all([
          hubApi.previewMesh(path),
          hubApi.inspectFile(path, activeMachine.nozzleDiameter, Number.isFinite(overhangThreshold) ? overhangThreshold : 45),
        ]);
        if (!live) return;
        setPreviewMesh(mesh);
        setPrintability(report);

        const est = await hubApi.estimateFile({
          path,
          machine: activeMachine.name,
          process: slicerState.process,
          overrides: slicerState.overrides,
          filament: activeFilament,
          cost: slicerState.cost,
          scale: previewScale,
        });
        if (live) setEstimate(est);
      } catch {
        // Inspection errors are non-blocking; import still provides full errors if file is invalid.
      } finally {
        if (live) setInspecting(false);
      }
    };
    void inspect();
    return () => {
      live = false;
      setPreviewMesh(null);
      setPrintability(null);
      setEstimate(null);
    };
  }, [desktop, activeFile?.id, activeFile?.cachedPath, previewScale, slicerState.process, slicerState.overrides, activeFilament, slicerState.cost]); // eslint-disable-line react-hooks/exhaustive-deps

  const previewFit = useMemo(() => {
    if (!previewMesh || !printability || !activeMachine) return null;
    const placement = { x: activeMachine.bedSize[0] / 2, y: activeMachine.bedSize[1] / 2, rotation: previewRotation, scale: previewScale };
    const fp = footprint(previewMesh.positions, orientMatrix(printability.mesh, placement));
    const problem = checkFit(placement, fp, activeMachine.bedSize, activeMachine.maxHeight);
    const fitScale = scaleToFit(
      footprint(previewMesh.positions, orientMatrix(printability.mesh, { ...placement, scale: 1 })),
      activeMachine.bedSize,
      activeMachine.maxHeight,
    );
    return {
      width: fp.maxX - fp.minX,
      depth: fp.maxY - fp.minY,
      height: fp.height,
      overflows: problem !== null,
      fitScale,
    };
  }, [previewMesh, printability, activeMachine, previewRotation, previewScale]);

  const summary = currentDetail.summary;
  const saved = library.savedThings.find((s) => s.summary.id === summary.id);
  const inQueue = saved?.inPrintQueue ?? false;
  const journalEntries = library.journal.filter((j) => j.thingId === summary.id);
  const variants = library.variants.filter((v) => v.originThingId === summary.id);

  const toggleFilePick = (id: number) => {
    setSelectedFileIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const runImport = async (arrangeMultiPlate: boolean) => {
    const picked = printableFiles.filter((f) => selectedFileIds.includes(f.id));
    if (picked.length === 0) return;
    setImporting(true);
    try {
      const items: { path: string; origin: { provider: "thingiverse"; thingId: number; fileId: number; title: string }; rotation?: [number, number, number]; scale?: number }[] = [];
      for (const file of picked) {
        const path = file.cachedPath ?? (await downloadFile(summary.id, file));
        if (!path) continue;
        await hubApi.pinFile(summary, path);
        const isPreviewed = activeFile?.id === file.id;
        items.push({
          path,
          origin: { provider: "thingiverse", thingId: summary.id, fileId: file.id, title: summary.title },
          rotation: isPreviewed && previewRotation.some((r) => r !== 0) ? previewRotation : undefined,
          scale: isPreviewed && previewScale !== 1 ? previewScale : undefined,
        });
      }
      if (items.length > 0) {
        await slicerActions.importCatalogFiles(items, {
          arrange: true,
          multiPlate: arrangeMultiPlate,
          autoFit: false,
          autoOrient: true,
          repair: autoRepair,
        });
      }
    } finally {
      setImporting(false);
    }
  };

  return (
    <aside className="flex h-full min-h-0 flex-col border-l border-border bg-card">
      <div className="flex items-start justify-between gap-3 border-b border-border p-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="size-12 shrink-0 overflow-hidden rounded-xl border border-border">
            <HubThumbnail thingId={summary.id} url={summary.thumbnailUrl} alt={summary.title} />
          </div>
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold">{summary.title}</h3>
            <p className="truncate text-xs text-muted-foreground">
              {summary.creator} · {summary.license.commercialAllowed ? t.hub.badges.commercial : t.hub.badges.personal}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label={t.hub.detail.favorite} onClick={() => void toggleFavorite(summary)}>
            <Heart className={cn("size-4", summary.isFavorite && "fill-destructive text-destructive")} />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={t.hub.detail.queue} onClick={() => void toggleQueue(summary)}>
            <BookmarkCheck className={cn("size-4", inQueue && "text-primary")} />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={t.appSettings.close} onClick={closeDetail}>
            <X className="size-4" />
          </Button>
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-4 p-4">
          {/* 3D Preview + real-time volume fit */}
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-semibold">{t.hub.detail.previewTitle}</h4>
              {previewFit && (
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {t.hub.detail.dimensions(formatNumber(previewFit.width, 1), formatNumber(previewFit.depth, 1), formatNumber(previewFit.height, 1))}
                </span>
              )}
            </div>
            {previewMesh && printability && activeMachine ? (
              <>
                <Preview3DCanvas
                  mesh={previewMesh}
                  report={printability.mesh}
                  scale={previewScale}
                  rotationDeg={previewRotation}
                  bedSize={activeMachine.bedSize}
                  maxHeight={activeMachine.maxHeight}
                  overflows={previewFit?.overflows ?? false}
                />
                {previewFit?.overflows ? (
                  <div className="flex flex-col gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
                    <span className="flex items-center gap-1.5 font-medium text-warning">
                      <AlertTriangle className="size-3.5 shrink-0" />
                      {t.hub.detail.overflowsBed}
                    </span>
                    <Button size="xs" variant="outline" className="w-full" onClick={() => setPreviewScale(previewFit.fitScale)}>
                      <Scaling className="size-3.5" />
                      <span className="truncate">{t.hub.detail.scaleToFit}</span>
                    </Button>
                  </div>
                ) : (
                  <p className="flex items-center gap-1.5 text-xs text-success">
                    <CheckCircle2 className="size-3.5" />
                    {t.hub.detail.fitsBed}
                  </p>
                )}
              </>
            ) : (
              <div className="flex h-36 items-center justify-center rounded-xl border border-dashed border-border-strong p-4 text-center text-xs text-muted-foreground">
                {inspecting ? <Loader2 className="size-4 animate-spin text-primary" /> : t.hub.detail.previewHint}
              </div>
            )}
          </section>

          {/* Individual STL / 3MF / OBJ selector + Import actions */}
          <section className="rounded-2xl border border-border bg-muted/30 p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <h4 className="text-sm font-semibold">{t.hub.detail.filesTitle}</h4>
              <span className="text-xs text-muted-foreground tabular-nums">{printableFiles.length}</span>
            </div>
            {printableFiles.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t.hub.detail.noPrintableFiles}</p>
            ) : (
              <>
                <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto pr-1">
                  {printableFiles.map((file) => {
                    const checked = selectedFileIds.includes(file.id);
                    const focused = activeFile?.id === file.id;
                    return (
                      <li
                        key={file.id}
                        className={cn(
                          "flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors",
                          focused ? "border-primary bg-card" : "border-border bg-card/60 hover:bg-card",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => toggleFilePick(file.id)}
                          aria-pressed={checked}
                          aria-label={file.name}
                          className={cn(
                            "flex size-4 shrink-0 items-center justify-center rounded border",
                            checked ? "border-primary bg-primary text-primary-foreground" : "border-border-strong bg-background",
                          )}
                        >
                          {checked && <Check className="size-3" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveFile(file)}
                          className="min-w-0 flex-1 truncate text-left font-medium"
                        >
                          {file.name}
                        </button>
                        <span className="shrink-0 font-mono text-2xs text-muted-foreground uppercase">{file.format}</span>
                        <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">{formatFileSize(file.sizeBytes)}</span>
                      </li>
                    );
                  })}
                </ul>

                <label className="mt-3 flex items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">{t.hub.detail.autoRepairOnImport}</span>
                  <Switch checked={autoRepair} onCheckedChange={setAutoRepair} />
                </label>

                <div className="mt-3 flex flex-col gap-2">
                  <Button size="sm" className="w-full" disabled={importing || selectedFileIds.length === 0} onClick={() => void runImport(false)}>
                    <Box className="size-4" />
                    <span className="truncate">{importing ? t.hub.detail.importing : t.hub.detail.addToPlate}</span>
                  </Button>
                  <Button variant="outline" size="sm" className="w-full" disabled={importing || selectedFileIds.length === 0} onClick={() => void runImport(true)}>
                    <Layers className="size-4" />
                    <span className="truncate">{t.hub.detail.importAllArrange}</span>
                  </Button>
                </div>
              </>
            )}
          </section>

          {/* Real print estimate with user's active profile & CostInputs */}
          {estimate && (
            <section className="rounded-2xl border border-border bg-card p-3.5 shadow-card">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold">{t.hub.detail.estimateTitle}</h4>
                <span className="rounded-md bg-muted px-2 py-0.5 text-2xs text-muted-foreground">
                  {estimate.mode === "sliced" ? t.hub.detail.estimateSliced : t.hub.detail.estimateFast}
                </span>
              </div>
              <dl className="mt-2.5 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-muted/50 p-2">
                  <dt className="text-2xs text-muted-foreground">{t.hub.detail.estimateDuration}</dt>
                  <dd className="mt-0.5 text-sm font-semibold tabular-nums">{formatDuration(estimate.printSeconds)}</dd>
                </div>
                <div className="rounded-xl bg-muted/50 p-2">
                  <dt className="text-2xs text-muted-foreground">{t.hub.detail.estimateFilament}</dt>
                  <dd className="mt-0.5 text-sm font-semibold tabular-nums">{formatGrams(estimate.gramsTotal)}</dd>
                </div>
                <div className="rounded-xl bg-muted/50 p-2">
                  <dt className="text-2xs text-muted-foreground">{t.hub.detail.estimateCost}</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-primary tabular-nums">{formatMoney(estimate.cost.total)}</dd>
                </div>
              </dl>
            </section>
          )}

          {/* Printability analysis */}
          {printability && (
            <section className="rounded-2xl border border-border bg-card p-3.5 shadow-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="flex items-center gap-1.5 text-sm font-semibold">
                  <Wrench className="size-4 text-primary" />
                  {t.hub.detail.printabilityTitle}
                </h4>
              </div>
              {printability.overhangReductionPercent > 10 && (
                <Button
                  size="xs"
                  variant="outline"
                  className="mt-2 w-full"
                  onClick={() => setPreviewRotation(printability.suggestedRotationDeg)}
                >
                  <RotateCw className="size-3.5" />
                  <span className="truncate">{t.hub.detail.applyOrientation}</span>
                </Button>
              )}
              <ul className="mt-2.5 flex flex-col gap-1.5 text-xs">
                <li className={cn("flex items-center gap-2", printability.needsRepair ? "text-warning" : "text-success")}>
                  {printability.needsRepair ? <AlertTriangle className="size-3.5 shrink-0" /> : <CheckCircle2 className="size-3.5 shrink-0" />}
                  {printability.needsRepair
                    ? t.hub.detail.meshNeedsRepair(printability.mesh.openEdges, printability.mesh.nonManifoldEdges)
                    : t.hub.detail.watertightOk}
                </li>
                <li className={cn("flex items-center gap-2", printability.overhangLevel === "ok" ? "text-success" : "text-warning")}>
                  {printability.overhangLevel === "ok" ? <CheckCircle2 className="size-3.5 shrink-0" /> : <AlertTriangle className="size-3.5 shrink-0" />}
                  {printability.overhangLevel === "ok"
                    ? t.hub.detail.overhangOk
                    : t.hub.detail.overhangWarn(formatNumber(printability.overhangPercent, 1))}
                </li>
                <li className={cn("flex items-center gap-2", printability.thinWallLevel === "ok" ? "text-success" : "text-warning")}>
                  {printability.thinWallLevel === "ok" ? <CheckCircle2 className="size-3.5 shrink-0" /> : <AlertTriangle className="size-3.5 shrink-0" />}
                  {printability.thinWallLevel === "ok" || printability.minWallMm === null
                    ? t.hub.detail.thinWallsOk
                    : t.hub.detail.thinWallsWarn(formatNumber(printability.minWallMm, 2))}
                </li>
              </ul>
            </section>
          )}

          {/* Suggested settings diff */}
          {recommendations && (
            <SuggestedSettingsCard
              recommendations={recommendations}
              currentValues={currentValues}
              onApply={(values) => slicerActions.applySuggestedProfile(values, t.hub.detail.settingsApplied)}
            />
          )}

          {/* Collections quick assign */}
          {library.collections.length > 0 && (
            <section className="rounded-2xl border border-border bg-card p-3.5 shadow-card">
              <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                <FolderPlus className="size-4 text-primary" />
                {t.hub.collections.addTo}
              </h4>
              <div className="flex flex-wrap gap-1.5">
                {library.collections.map((col) => {
                  const inside = col.thingIds.includes(summary.id);
                  return (
                    <Button
                      key={col.id}
                      size="xs"
                      variant={inside ? "default" : "outline"}
                      onClick={() => void setCollectionItem(col.id, summary, !inside)}
                    >
                      {inside && <Check className="size-3" />}
                      {col.name}
                    </Button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Print Journal */}
          <section className="rounded-2xl border border-border bg-card p-3.5 shadow-card">
            <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
              <NotebookPen className="size-4 text-primary" />
              {t.hub.detail.journalTitle}
            </h4>
            <div className="flex flex-wrap gap-2">
              <Select value={journalOutcome} onValueChange={(v) => setJournalOutcome(v as PrintOutcome)}>
                <SelectTrigger className="w-32 shrink-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="success">{t.hub.detail.journalOutcomes.success}</SelectItem>
                  <SelectItem value="tweaked">{t.hub.detail.journalOutcomes.tweaked}</SelectItem>
                  <SelectItem value="failed">{t.hub.detail.journalOutcomes.failed}</SelectItem>
                </SelectContent>
              </Select>
              <Input
                value={journalNotes}
                onChange={(e) => setJournalNotes(e.target.value)}
                placeholder={t.hub.detail.journalPlaceholder}
                className="min-w-0 flex-1"
              />
            </div>
            <Button
              size="xs"
              className="mt-2 w-full"
              onClick={() => {
                void addJournalEntry(summary, journalOutcome, journalNotes);
                setJournalNotes("");
              }}
            >
              <span className="truncate">{t.hub.detail.journalSave}</span>
            </Button>

            {journalEntries.length > 0 && (
              <ul className="mt-3 flex flex-col gap-2">
                {journalEntries.map((entry) => (
                  <li key={entry.id} className="rounded-xl border border-border bg-muted/30 p-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 flex-1 truncate font-semibold">
                        {t.hub.detail.journalOutcomes[entry.outcome]} · {entry.printerName || "—"}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button size="xs" variant="outline" onClick={() => void reprintFromJournal(entry)}>
                          <span className="truncate">{t.hub.detail.journalReprint}</span>
                        </Button>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          aria-label={t.toolbar.remove}
                          onClick={() => void deleteJournalEntry(entry.id)}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </div>
                    {entry.notes && <p className="mt-1 text-muted-foreground">{entry.notes}</p>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Local Variants */}
          <section className="rounded-2xl border border-border bg-card p-3.5 shadow-card">
            <h4 className="mb-2 text-sm font-semibold">{t.hub.detail.variantsTitle}</h4>
            <div className="flex flex-col gap-2">
              <Input
                value={variantName}
                onChange={(e) => setVariantName(e.target.value)}
                placeholder={t.hub.detail.variantNamePlaceholder}
              />
              <Button
                size="sm"
                variant="outline"
                className="w-full"
                disabled={!variantName.trim() || slicerState.objects.length === 0}
                onClick={() => {
                  void savePlateVariant(summary, variantName, "").then(() => {
                    setVariantName("");
                    toast.success(t.hub.detail.variantsTitle);
                  });
                }}
              >
                <span className="truncate">{t.hub.detail.variantSavePlate}</span>
              </Button>
            </div>
            {variants.length > 0 && (
              <ul className="mt-2.5 flex flex-col gap-1.5">
                {variants.map((v) => (
                  <li key={v.id} className="flex items-center justify-between rounded-lg border border-border px-2.5 py-1.5 text-xs">
                    <span className="font-medium">
                      {v.name} · {Math.round(v.scale * 100)}%
                    </span>
                    <Button size="icon-xs" variant="ghost" aria-label={t.toolbar.remove} onClick={() => void deleteVariant(v.id)}>
                      <Trash2 />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </ScrollArea>
    </aside>
  );
}
