import {
  AlertTriangle,
  BookmarkCheck,
  Box,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Heart,
  Loader2,
  Minus,
  RotateCw,
  Scaling,
  Trash2,
  X,
} from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n/pt-BR";
import { formatDuration, formatGrams, formatMoney, formatNumber } from "@/lib/format";
import { inDesktopApp } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { panel, pillBtn, primaryBtn } from "../../printer/workbench/pillStyles";
import type { MeshData } from "../../slicer/api";
import { checkFit, footprint, orientMatrix, scaleToFit } from "../../slicer/geometry";
import { effectiveValues } from "../../slicer/state";
import { useSlicer } from "../../slicer/SlicerContext";
import { bedModelFor } from "../../slicer/viewport/bedModels";
import { triggerBrixCelebration } from "../../slicer/brixCelebration";
import { hubApi } from "../api";
import { isPrintableCatalogFile, useHub } from "../HubContext";
import type { CatalogEstimate, CatalogFile, PrintabilityReport, PrintOutcome } from "../types";
import { parseDetailContent } from "./detailParts";
import { HubThumbnail, overPhoto } from "./ModelCard";
import { RichDescription } from "./RichDescription";
import { SuggestedSettingsCard } from "./SuggestedSettingsCard";

const Preview3DCanvas = lazy(() => import("./Preview3DCanvas").then((m) => ({ default: m.Preview3DCanvas })));

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${formatNumber(bytes / (1024 * 1024), 1)} MB`;
}

const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

function formatPublishedDate(raw?: string): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("pt-BR");
}

function safeExternalUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  return null;
}

/** Spacious MakerWorld / Makeronline-inspired modal for inspecting and importing a Hub model. */
export function ModelDetailPane() {
  const { detail, detailLoading, closeDetail } = useHub();
  const open = detailLoading || detail !== null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeDetail();
      }}
    >
      <DialogContent showClose={false} aria-describedby={undefined} className="h-[min(88dvh,860px)] w-[min(1180px,calc(100vw-3rem))] max-w-none p-0">
        {detailLoading || !detail ? (
          <div className="relative flex h-full items-center justify-center p-8">
            <DialogTitle className="sr-only">{t.hub.detail.modalTitle}</DialogTitle>
            <InlineLoader vertical size="lg" label={t.hub.loading} />
            <DialogClose
              aria-label={t.appSettings.close}
              className="absolute top-3.5 right-3.5 flex size-9 items-center justify-center rounded-full border border-border-strong/75 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <X className="size-4" />
            </DialogClose>
          </div>
        ) : (
          <ModelDetailBody key={detail.detail.summary.id} response={detail} />
        )}
      </DialogContent>
    </Dialog>
  );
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
    setTerm,
    setTab,
    runSearch,
  } = useHub();
  const { state: slicerState, actions: slicerActions } = useSlicer();

  const currentDetail = response.detail;
  const recommendations = response.recommendations;
  const summary = currentDetail.summary;
  const printableFiles = useMemo(() => currentDetail.files.filter(isPrintableCatalogFile), [currentDetail]);

  const galleryPhotos = useMemo(() => {
    const out: string[] = [];
    const push = (url?: string | null) => {
      const trimmed = url?.trim();
      if (trimmed && !out.includes(trimmed)) out.push(trimmed);
    };
    for (const url of currentDetail.galleryImages ?? []) push(url);
    push(currentDetail.previewImage);
    push(summary.thumbnailUrl);
    return out;
  }, [currentDetail.galleryImages, currentDetail.previewImage, summary.thumbnailUrl]);

  const [selectedFileIds, setSelectedFileIds] = useState<number[]>(() => (printableFiles.length === 1 ? [printableFiles[0]!.id] : []));
  const [activeFile, setActiveFile] = useState<CatalogFile | null>(() => printableFiles[0] ?? null);
  const [mediaMode, setMediaMode] = useState<"gallery" | "3d">(() => (galleryPhotos.length > 0 ? "gallery" : "3d"));
  const previewRef = useRef<HTMLElement | null>(null);
  const [photoIndex, setPhotoIndex] = useState(0);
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
      const path = activeFile.cachedPath ?? (await downloadFile(summary.id, activeFile));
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

  const saved = library.savedThings.find((s) => s.summary.id === summary.id);
  const inQueue = saved?.inPrintQueue ?? false;
  const journalEntries = library.journal.filter((j) => j.thingId === summary.id);
  const variants = library.variants.filter((v) => v.originThingId === summary.id);
  const sourceUrl = safeExternalUrl(currentDetail.publicUrl);
  const publishedDate = formatPublishedDate(currentDetail.addedAt);
  const allSelected = printableFiles.length > 0 && selectedFileIds.length === printableFiles.length;
  const someSelected = selectedFileIds.length > 0 && !allSelected;
  const safePhotoIndex = galleryPhotos.length > 0 ? photoIndex % galleryPhotos.length : 0;
  const activePhotoUrl = galleryPhotos[safePhotoIndex] ?? "";

  const parsedContent = useMemo(() => parseDetailContent(currentDetail), [currentDetail]);
  const tags = currentDetail.tags.length > 0 ? currentDetail.tags : summary.tags;

  const stats: { label: string; value: number }[] = [
    { label: t.hub.detail.stats.likes, value: summary.likeCount },
    { label: t.hub.detail.stats.makes, value: summary.makeCount },
    ...(currentDetail.downloadCount && currentDetail.downloadCount > 0
      ? [{ label: t.hub.detail.stats.downloads, value: currentDetail.downloadCount }]
      : currentDetail.viewCount && currentDetail.viewCount > 0
        ? [{ label: t.hub.detail.stats.views, value: currentDetail.viewCount }]
        : []),
    { label: t.hub.detail.stats.files, value: printableFiles.length || summary.fileCount },
  ];

  const toggleFilePick = (id: number) => {
    setSelectedFileIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleAllFiles = () => {
    setSelectedFileIds(allSelected ? [] : printableFiles.map((f) => f.id));
  };

  const searchByTag = (tag: string) => {
    setTerm(tag);
    setTab("explore");
    closeDetail();
    void runSearch(1, undefined, tag);
  };

  const runImport = async (arrangeMultiPlate: boolean) => {
    const picked = arrangeMultiPlate
      ? selectedFileIds.length > 0
        ? printableFiles.filter((f) => selectedFileIds.includes(f.id))
        : printableFiles
      : printableFiles.filter((f) => selectedFileIds.includes(f.id));
    if (picked.length === 0) return;
    const targetOk = await slicerActions.pickImportTarget(picked.length, summary.title);
    if (!targetOk) return;
    setImporting(true);
    try {
      const items: {
        path: string;
        origin: { provider: "thingiverse"; thingId: number; fileId: number; title: string };
        rotation?: [number, number, number];
        scale?: number;
      }[] = [];
      const MAX_PARALLEL = 4;
      let cursor = 0;
      const results = new Array<{ file: CatalogFile; path: string } | null>(picked.length).fill(null);
      const worker = async () => {
        while (cursor < picked.length) {
          const idx = cursor++;
          const file = picked[idx]!;
          const path = file.cachedPath ?? (await downloadFile(summary.id, file));
          if (path) results[idx] = { file, path };
        }
      };
      await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, picked.length) }, () => worker()));

      const downloadedPaths: string[] = [];
      for (const entry of results) {
        if (!entry) continue;
        const { file, path } = entry;
        downloadedPaths.push(path);
        const isPreviewed = activeFile?.id === file.id;
        items.push({
          path,
          origin: { provider: "thingiverse", thingId: summary.id, fileId: file.id, title: summary.title },
          rotation: isPreviewed && previewRotation.some((r) => r !== 0) ? previewRotation : undefined,
          scale: isPreviewed && previewScale !== 1 ? previewScale : undefined,
        });
      }

      if (items.length > 0) {
        const imported = await slicerActions.importCatalogFiles(items, {
          arrange: true,
          multiPlate: arrangeMultiPlate,
          autoFit: false,
          autoOrient: true,
          repair: autoRepair,
          targetResolved: true,
        });
        // Pin downloaded files asynchronously so library writes never stall the import.
        void Promise.allSettled(downloadedPaths.map((p) => hubApi.pinFile(summary, p)));
        if (imported) {
          closeDetail();
          triggerBrixCelebration(summary.title);
        }
      }
    } finally {
      setImporting(false);
    }
  };

  const openOnBed = (file?: CatalogFile) => {
    if (file) setActiveFile(file);
    else if (!activeFile && printableFiles[0]) setActiveFile(printableFiles[0]);
    setMediaMode("3d");
    previewRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const stepPhoto = (delta: number) => {
    if (galleryPhotos.length <= 1) return;
    setMediaMode("gallery");
    setPhotoIndex((prev) => (prev + delta + galleryPhotos.length) % galleryPhotos.length);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Sticky modal header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {currentDetail.creatorAvatar ? (
            <div className="size-10 shrink-0 overflow-hidden rounded-full border border-border bg-muted">
              <HubThumbnail thingId={summary.id} url={currentDetail.creatorAvatar} alt={summary.creator} />
            </div>
          ) : (
            <div className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-sm font-semibold text-muted-foreground uppercase">
              {(summary.creator || summary.title || "?").charAt(0)}
            </div>
          )}
          <div className="min-w-0">
            <DialogTitle className="truncate text-lg font-semibold tracking-tight">{summary.title}</DialogTitle>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
              <span className="font-medium text-foreground/85">{summary.creator || "—"}</span>
              {publishedDate && <span>{t.hub.detail.publishedAt(publishedDate)}</span>}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            aria-label={t.hub.detail.favorite}
            aria-pressed={summary.isFavorite}
            className={pillBtn(summary.isFavorite ? "active" : "default")}
            onClick={() => void toggleFavorite(summary)}
          >
            <Heart className={cn("size-4", summary.isFavorite && "fill-destructive text-destructive")} />
            <span className="max-[680px]:hidden">{t.hub.detail.favorite}</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={t.hub.detail.queue}
            aria-pressed={inQueue}
            className={pillBtn(inQueue ? "active" : "default")}
            onClick={() => void toggleQueue(summary)}
          >
            <BookmarkCheck className="size-4" />
            <span className="max-[680px]:hidden">{t.hub.detail.queue}</span>
          </Button>
          {sourceUrl && (
            <Button asChild size="sm" variant="ghost" className={pillBtn()}>
              <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-4" />
                <span className="max-[680px]:hidden">{t.hub.detail.openSourcePage}</span>
              </a>
            </Button>
          )}
          <DialogClose
            aria-label={t.appSettings.close}
            className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <X className="size-4" />
          </DialogClose>
        </div>
      </header>

      {/* Scrollable two-column MakerWorld / Makeronline layout */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="grid grid-cols-[minmax(0,1.32fr)_minmax(340px,0.88fr)] items-start gap-6 p-6 max-[920px]:grid-cols-1">
          {/* Left column: Hero gallery/3D, thumbnails, description, settings diff, journal, variants */}
          <div className="flex min-w-0 flex-col gap-5">
            <section ref={previewRef} aria-label={t.hub.detail.previewTitle} className="flex flex-col gap-3">
              <div className="stage relative aspect-[4/3] w-full overflow-hidden rounded-2xl">
                {mediaMode === "gallery" && activePhotoUrl ? (
                  <>
                    <HubThumbnail key={activePhotoUrl} thingId={summary.id} url={activePhotoUrl} alt={summary.title} className="object-contain" />
                    {galleryPhotos.length > 1 && (
                      <>
                        <button
                          type="button"
                          aria-label={t.hub.detail.prevImage}
                          onClick={() => stepPhoto(-1)}
                          className={cn(overPhoto, "absolute top-1/2 left-3 size-9 -translate-y-1/2 active:scale-100")}
                        >
                          <ChevronLeft className="size-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={t.hub.detail.nextImage}
                          onClick={() => stepPhoto(1)}
                          className={cn(overPhoto, "absolute top-1/2 right-3 size-9 -translate-y-1/2 active:scale-100")}
                        >
                          <ChevronRight className="size-4" />
                        </button>
                      </>
                    )}
                  </>
                ) : previewMesh && printability && activeMachine ? (
                  <Suspense
                    fallback={
                      <div className="flex h-full items-center justify-center">
                        <InlineLoader vertical size="md" label={t.hub.detail.importing} />
                      </div>
                    }
                  >
                    <Preview3DCanvas
                      mesh={previewMesh}
                      report={printability.mesh}
                      scale={previewScale}
                      rotationDeg={previewRotation}
                      bedSize={activeMachine.bedSize}
                      maxHeight={activeMachine.maxHeight}
                      overflows={previewFit?.overflows ?? false}
                      bedModel={bedModelFor(activeMachine.name)}
                      plateText={activeMachine.model}
                      className="h-full rounded-none border-0"
                    />
                  </Suspense>
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
                    {inspecting ? (
                      <InlineLoader vertical size="md" label={t.hub.detail.importing} />
                    ) : (
                      <>
                        <Box className="size-8 opacity-40" />
                        <span className="max-w-sm text-xs">{t.hub.detail.previewHint}</span>
                      </>
                    )}
                  </div>
                )}

                {/* Top-right dimension readout in 3D mode */}
                {mediaMode === "3d" && previewFit && (
                  <span className="font-num absolute top-3 right-3 glass rounded-lg px-3 py-1.5 text-xs text-foreground">
                    {t.hub.detail.dimensions(formatNumber(previewFit.width, 1), formatNumber(previewFit.depth, 1), formatNumber(previewFit.height, 1))}
                  </span>
                )}

                {/* Bottom-right bed-fit badge */}
                {previewFit && (
                  <div className="absolute right-3 bottom-3 flex items-center gap-1.5">
                    {previewFit.overflows ? (
                      <>
                        <span className="inline-flex items-center gap-1.5 glass rounded-lg px-3 py-1.5 text-xs font-medium text-warning">
                          <AlertTriangle className="size-3.5 shrink-0" />
                          {t.hub.detail.overflowsBed}
                        </span>
                        <Button size="sm" variant="ghost" className="glass text-foreground" onClick={() => setPreviewScale(previewFit.fitScale)}>
                          <Scaling className="size-3.5" />
                          {t.hub.detail.scaleToFit}
                        </Button>
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 glass rounded-lg px-3 py-1.5 text-xs font-medium text-success">
                        <CheckCircle2 className="size-3.5" />
                        {t.hub.detail.fitsBed}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Thumbnail strip */}
              {galleryPhotos.length > 0 && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {galleryPhotos.map((url, idx) => {
                    const active = mediaMode === "gallery" && idx === safePhotoIndex;
                    return (
                      <button
                        key={url}
                        type="button"
                        aria-current={active}
                        onClick={() => {
                          setPhotoIndex(idx);
                          setMediaMode("gallery");
                        }}
                        className={cn(
                          "h-14 w-[4.7rem] shrink-0 overflow-hidden rounded-lg border-2 bg-muted transition-[border-color,opacity] outline-none focus-visible:outline-2 focus-visible:outline-ring",
                          active ? "border-primary" : "border-transparent opacity-75 hover:opacity-100",
                        )}
                      >
                        <HubThumbnail thingId={summary.id} url={url} alt={`${summary.title} ${idx + 1}`} />
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setMediaMode("3d")}
                    className={cn(
                      "flex h-14 shrink-0 items-center justify-center gap-2 rounded-lg border-2 bg-muted px-4 text-sm font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ring",
                      mediaMode === "3d" ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {inspecting ? <Loader2 className="size-4 animate-spin" /> : <Box className="size-4" />}
                    {t.hub.detail.view3dTab}
                  </button>
                </div>
              )}
            </section>

            {/* Structured Author Print Settings Card */}
            {parsedContent.printSettings && (
              <section>
                <h4 className="text-base font-semibold">{t.hub.detail.authorSettingsTitle}</h4>
                {parsedContent.printSettings.specs.length > 0 && (
                  <dl className="mt-2 grid grid-cols-2 gap-x-8 text-sm max-[560px]:grid-cols-1">
                    {parsedContent.printSettings.specs.map((spec) => (
                      <div key={spec.key} className="flex min-w-0 items-baseline justify-between gap-4 border-b border-border py-2">
                        <dt className="shrink-0 text-muted-foreground">{spec.label}</dt>
                        <dd className="flex min-w-0 items-baseline gap-2 text-right font-medium break-words">
                          {spec.tone && spec.tone !== "neutral" && (
                            <span className={cn("size-2 shrink-0 rounded-full", spec.tone === "good" ? "bg-success" : "bg-warning")} aria-hidden="true" />
                          )}
                          <span className="min-w-0">{spec.value}</span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}

                {parsedContent.printSettings.notes && (
                  <div className={cn(parsedContent.printSettings.specs.length > 0 ? "mt-4" : "mt-2")}>
                    <RichDescription text={parsedContent.printSettings.notes} thingId={summary.id} />
                  </div>
                )}
              </section>
            )}

            {/* Full Description, Print Instructions, Cleaned Sections & Tags */}
            <section className="flex flex-col gap-6 border-t border-border pt-6">
              <div className="flex flex-col gap-3">
                <h4 className="text-base font-semibold">{t.hub.detail.descriptionTitle}</h4>
                {parsedContent.description ? (
                  <RichDescription text={parsedContent.description} thingId={summary.id} />
                ) : !parsedContent.instructions && parsedContent.sections.length === 0 && !parsedContent.printSettings ? (
                  <p className="text-sm text-muted-foreground">{t.hub.detail.noDescription}</p>
                ) : null}
              </div>

              {parsedContent.instructions && (
                <div className="flex flex-col gap-2.5">
                  <h4 className="text-sm font-semibold tracking-tight">{t.hub.detail.instructionsTitle}</h4>
                  <RichDescription text={parsedContent.instructions} thingId={summary.id} />
                </div>
              )}

              {parsedContent.sections.map((section, idx) => (
                <div key={`${section.title}-${idx}`} className="flex flex-col gap-2.5">
                  {section.title && <h4 className="text-sm font-semibold tracking-tight">{section.title}</h4>}
                  {section.body && <RichDescription text={section.body} thingId={summary.id} />}
                  {section.videos.length > 0 && <RichDescription text={section.videos.join("\n")} thingId={summary.id} />}
                </div>
              ))}

              {tags.length > 0 && (
                <div className="flex flex-col gap-2.5">
                  <h4 className="text-sm font-semibold tracking-tight">{t.hub.detail.tagsTitle}</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {tags.slice(0, 24).map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => searchByTag(tag)}
                        className="rounded-lg bg-muted px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* Suggested settings diff */}
            {recommendations && (
              <SuggestedSettingsCard
                recommendations={recommendations}
                currentValues={currentValues}
                onApply={(values) => slicerActions.applySuggestedProfile(values, t.hub.detail.settingsApplied)}
              />
            )}

            {/* Print Journal */}
            <section className="border-t border-border pt-6">
              <h4 className="mb-3 text-base font-semibold">{t.hub.detail.journalTitle}</h4>
              <div className="flex flex-wrap gap-2">
                <Select value={journalOutcome} onValueChange={(v) => setJournalOutcome(v as PrintOutcome)}>
                  <SelectTrigger className="w-36 shrink-0" aria-label={t.hub.detail.journalOutcomeLabel}>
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
                <Button
                  size="sm"
                  onClick={() => {
                    void addJournalEntry(summary, journalOutcome, journalNotes).then((ok) => ok && setJournalNotes(""));
                  }}
                >
                  {t.hub.detail.journalSave}
                </Button>
              </div>

              {journalEntries.length > 0 && (
                <ul className="mt-3 flex flex-col">
                  {journalEntries.map((entry) => (
                    <li key={entry.id} className="border-t border-border py-2.5 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 flex-1 truncate font-semibold">
                          {t.hub.detail.journalOutcomes[entry.outcome]} · {entry.printerName || "—"}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button size="xs" variant="outline" onClick={() => void reprintFromJournal(entry)}>
                            {t.hub.detail.journalReprint}
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={t.toolbar.remove}
                            onClick={() => {
                              void (async () => {
                                const choice = await confirm({
                                  tone: "danger",
                                  title: t.warnings.deleteJournalTitle,
                                  description: t.warnings.deleteJournalDesc,
                                  choices: [
                                    { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
                                    { id: "delete", label: t.warnings.deleteJournalConfirm, variant: "destructive" },
                                  ],
                                });
                                if (choice !== "delete") return;
                                await deleteJournalEntry(entry.id);
                              })();
                            }}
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
            <section className="border-t border-border pt-6">
              <h4 className="mb-3 text-base font-semibold">{t.hub.detail.variantsTitle}</h4>
              <div className="flex flex-wrap gap-2">
                <Input
                  value={variantName}
                  onChange={(e) => setVariantName(e.target.value)}
                  placeholder={t.hub.detail.variantNamePlaceholder}
                  className="min-w-0 flex-1"
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!variantName.trim() || slicerState.objects.length === 0}
                  onClick={() => {
                    void savePlateVariant(summary, variantName, "").then((ok) => {
                      if (!ok) return;
                      setVariantName("");
                      toast.success(t.hub.detail.variantsTitle);
                    });
                  }}
                >
                  {t.hub.detail.variantSavePlate}
                </Button>
              </div>
              {variants.length > 0 && (
                <ul className="mt-3 flex flex-col">
                  {variants.map((v) => (
                    <li key={v.id} className="flex items-center justify-between border-t border-border py-1.5 text-sm">
                      <span className="font-medium">
                        {v.name} · <span className="font-num">{Math.round(v.scale * 100)}%</span>
                      </span>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={t.toolbar.remove}
                        onClick={() => {
                          void (async () => {
                            const choice = await confirm({
                              tone: "danger",
                              title: t.warnings.deleteVariantTitle(v.name),
                              description: t.warnings.deleteVariantDesc,
                              choices: [
                                { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
                                { id: "delete", label: t.warnings.deleteVariantConfirm, variant: "destructive" },
                              ],
                            });
                            if (choice !== "delete") return;
                            await deleteVariant(v.id);
                          })();
                        }}
                      >
                        <Trash2 />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* Right column: Printable files & CTA, stats, estimate, printability, collections, license */}
          <div className={cn(panel, "min-w-0 divide-y divide-border overflow-hidden")}>
            {/* Printable Files + primary actions */}
            <section className="p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h4 className="text-base font-semibold">{t.hub.detail.filesTitle}</h4>
                  <span className="font-num text-sm text-muted-foreground">{printableFiles.length}</span>
                </div>
                {printableFiles.length > 1 && (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={allSelected ? true : someSelected ? "mixed" : false}
                    onClick={toggleAllFiles}
                    className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors outline-none hover:bg-accent/55 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center rounded border transition-colors",
                        allSelected || someSelected ? "border-primary bg-primary text-primary-foreground" : "border-border-strong bg-background",
                      )}
                    >
                      {allSelected ? <Check className="size-3" /> : someSelected ? <Minus className="size-3" /> : null}
                    </span>
                    <span>{t.hub.detail.selectAllFiles}</span>
                  </button>
                )}
              </div>

              {printableFiles.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t.hub.detail.noPrintableFiles}</p>
              ) : (
                <>
                  <ul className="-mx-2 flex max-h-64 flex-col gap-0.5 overflow-y-auto">
                    {printableFiles.map((file) => {
                      const checked = selectedFileIds.includes(file.id);
                      const focused = activeFile?.id === file.id;
                      return (
                        <li
                          key={file.id}
                          className={cn(
                            "flex items-center gap-2.5 rounded-lg px-2 py-2 text-sm transition-colors",
                            checked ? "bg-primary/12" : focused ? "bg-muted/70" : "hover:bg-muted/60",
                          )}
                        >
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            onClick={() => {
                              toggleFilePick(file.id);
                              setActiveFile(file);
                            }}
                            aria-label={file.name}
                            className={cn(
                              "flex size-4 shrink-0 items-center justify-center rounded border transition-colors",
                              checked ? "border-primary bg-primary text-primary-foreground" : "border-border-strong bg-background",
                            )}
                          >
                            {checked && <Check className="size-3" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              toggleFilePick(file.id);
                              setActiveFile(file);
                            }}
                            className="min-w-0 flex-1 truncate text-left font-medium"
                          >
                            {file.name}
                          </button>
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatFileSize(file.sizeBytes)}</span>
                          <button
                            type="button"
                            aria-label={t.hub.detail.inspect3d}
                            title={t.hub.detail.inspect3d}
                            onClick={() => openOnBed(file)}
                            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            <Box className="size-4" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>

                  <label className="mt-3.5 flex items-center justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">{t.hub.detail.autoRepairOnImport}</span>
                    <Switch checked={autoRepair} onCheckedChange={setAutoRepair} />
                  </label>

                  <div className="mt-3.5 flex flex-col gap-2">
                    {/* Nothing picked means the whole model: there is always one obvious button. */}
                    <Button
                      className={cn("h-11 w-full rounded-xl text-base", primaryBtn)}
                      disabled={importing}
                      onClick={() => void runImport(selectedFileIds.length === 0)}
                    >
                      {importing && <Loader2 className="size-4 animate-spin" />}
                      <span className="truncate">
                        {importing
                          ? t.hub.detail.importing
                          : selectedFileIds.length > 0
                            ? t.hub.detail.addToPlateCount(selectedFileIds.length)
                            : t.hub.detail.importAllArrange(printableFiles.length)}
                      </span>
                    </Button>
                    {selectedFileIds.length > 1 && (
                      <Button variant="outline" className="h-10 w-full rounded-xl" disabled={importing} onClick={() => void runImport(true)}>
                        <span className="truncate">{t.hub.detail.importPickedArrange}</span>
                      </Button>
                    )}
                  </div>
                </>
              )}
            </section>

            {/* Model stats grid */}
            <section className="p-5">
              <dl className="grid grid-cols-4 gap-2">
                {stats.map(({ label, value }) => (
                  <div key={label} className="flex min-w-0 flex-col-reverse">
                    <dt className="truncate text-xs text-muted-foreground">{label}</dt>
                    <dd className="font-num text-lg leading-tight">{compact.format(value)}</dd>
                  </div>
                ))}
              </dl>
            </section>

            {/* Real print estimate with user's active profile & CostInputs */}
            {estimate && (
              <section className="p-5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold">{t.hub.detail.estimateTitle}</h4>
                  <span className="text-xs text-muted-foreground">{estimate.mode === "sliced" ? t.hub.detail.estimateSliced : t.hub.detail.estimateFast}</span>
                </div>
                <dl className="mt-3 grid grid-cols-3 gap-3">
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{t.hub.detail.estimateDuration}</dt>
                    <dd className="font-num mt-0.5 text-lg leading-tight">{formatDuration(estimate.printSeconds)}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{t.hub.detail.estimateFilament}</dt>
                    <dd className="font-num mt-0.5 text-lg leading-tight">{formatGrams(estimate.gramsTotal)}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{t.hub.detail.estimateCost}</dt>
                    <dd className="font-num mt-0.5 text-lg leading-tight">{formatMoney(estimate.cost.total)}</dd>
                  </div>
                </dl>
              </section>
            )}

            {/* Printability analysis */}
            {printability && (
              <section className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="mb-2.5 text-sm font-semibold">{t.hub.detail.printabilityTitle}</h4>
                </div>
                {printability.overhangReductionPercent > 10 && (
                  <Button
                    size="xs"
                    variant="outline"
                    className="mb-1 w-full"
                    onClick={() => {
                      setPreviewRotation(printability.suggestedRotationDeg);
                      setMediaMode("3d");
                    }}
                  >
                    <RotateCw className="size-3.5" />
                    <span className="truncate">{t.hub.detail.applyOrientation}</span>
                  </Button>
                )}
                <ul className="mt-2.5 flex flex-col gap-2 text-sm">
                  <li className={cn("flex items-center gap-2", printability.needsRepair ? "text-warning" : "text-success")}>
                    {printability.needsRepair ? <AlertTriangle className="size-3.5 shrink-0" /> : <CheckCircle2 className="size-3.5 shrink-0" />}
                    {printability.needsRepair
                      ? t.hub.detail.meshNeedsRepair(printability.mesh.openEdges, printability.mesh.nonManifoldEdges)
                      : t.hub.detail.watertightOk}
                  </li>
                  <li className={cn("flex items-center gap-2", printability.overhangLevel === "ok" ? "text-success" : "text-warning")}>
                    {printability.overhangLevel === "ok" ? <CheckCircle2 className="size-3.5 shrink-0" /> : <AlertTriangle className="size-3.5 shrink-0" />}
                    {printability.overhangLevel === "ok" ? t.hub.detail.overhangOk : t.hub.detail.overhangWarn(formatNumber(printability.overhangPercent, 1))}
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

            {/* Collections quick assign */}
            {library.collections.length > 0 && (
              <section className="p-5">
                <h4 className="mb-2.5 text-sm font-semibold">{t.hub.collections.addTo}</h4>
                <div className="flex flex-wrap gap-1.5">
                  {library.collections.map((col) => {
                    const inside = col.thingIds.includes(summary.id);
                    return (
                      <Button
                        key={col.id}
                        size="sm"
                        variant={inside ? "secondary" : "outline"}
                        aria-pressed={inside}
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

            {/* License card */}
            <section className="p-5">
              <h4 className="mb-2.5 text-sm font-semibold">{t.hub.detail.licenseTitle}</h4>
              <p className="text-sm text-foreground">{summary.license.raw || "Standard"}</p>
              <ul className="mt-2 flex flex-col gap-1.5 text-sm text-muted-foreground">
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className={cn("size-3.5 shrink-0", summary.license.commercialAllowed ? "text-success" : "text-muted-foreground")} />
                  {summary.license.commercialAllowed ? t.hub.detail.licenseCommercialYes : t.hub.detail.licenseCommercialNo}
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="size-3.5 shrink-0 text-muted-foreground" />
                  {summary.license.attributionRequired ? t.hub.detail.licenseAttributionYes : t.hub.detail.licenseAttributionNo}
                </li>
              </ul>
            </section>
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}
