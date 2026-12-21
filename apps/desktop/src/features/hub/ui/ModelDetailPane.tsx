import {
  AlertTriangle,
  BookmarkCheck,
  Box,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FolderPlus,
  Hammer,
  Heart,
  ImageIcon,
  Layers,
  Loader2,
  Minus,
  NotebookPen,
  RotateCw,
  Scaling,
  ShieldCheck,
  SlidersHorizontal,
  Tag,
  Trash2,
  Wrench,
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
import { pillBtn } from "../../printer/workbench/pillStyles";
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
import { HubThumbnail } from "./ModelCard";
import { RichDescription } from "./RichDescription";
import { SuggestedSettingsCard } from "./SuggestedSettingsCard";

const Preview3DCanvas = lazy(() => import("./Preview3DCanvas").then((m) => ({ default: m.Preview3DCanvas })));

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatCompactCount(n: number): string {
  if (n >= 10_000) return `${(n / 1000).toFixed(0)}k`;
  if (n >= 1_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
}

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
      <DialogContent
        showClose={false}
        aria-describedby={undefined}
        className="h-[min(88dvh,860px)] w-[min(1180px,calc(100vw-3rem))] max-w-none p-0"
      >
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

  const stats: { label: string; value: number; Icon: typeof Heart }[] = [
    { label: t.hub.detail.stats.likes, value: summary.likeCount, Icon: Heart },
    { label: t.hub.detail.stats.makes, value: summary.makeCount, Icon: Hammer },
    ...(currentDetail.downloadCount && currentDetail.downloadCount > 0
      ? [{ label: t.hub.detail.stats.downloads, value: currentDetail.downloadCount, Icon: Download }]
      : currentDetail.viewCount && currentDetail.viewCount > 0
        ? [{ label: t.hub.detail.stats.views, value: currentDetail.viewCount, Icon: Eye }]
        : []),
    { label: t.hub.detail.stats.files, value: printableFiles.length || summary.fileCount, Icon: Layers },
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
      const items: { path: string; origin: { provider: "thingiverse"; thingId: number; fileId: number; title: string }; rotation?: [number, number, number]; scale?: number }[] = [];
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
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card/90 px-6 py-4 backdrop-blur-md">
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
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground/85">{summary.creator || "—"}</span>
              <span
                className={cn(
                  "rounded-full border px-2 py-px text-2xs font-medium",
                  summary.license.commercialAllowed
                    ? "border-success/40 bg-success/10 text-success"
                    : "border-border bg-muted/60 text-muted-foreground",
                )}
              >
                {summary.license.commercialAllowed ? t.hub.badges.commercial : t.hub.badges.personal}
              </span>
              {publishedDate && (
                <span className="inline-flex items-center gap-1">
                  <Calendar className="size-3" />
                  {t.hub.detail.publishedAt(publishedDate)}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {printableFiles.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className={pillBtn(mediaMode === "3d" ? "active" : "default")}
              onClick={() => openOnBed()}
            >
              <Box className="size-4" />
              <span className="max-[780px]:hidden">{t.hub.detail.viewOnBed}</span>
            </Button>
          )}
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
            className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border-strong/75 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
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
              <div className="relative aspect-[16/10] w-full overflow-hidden rounded-2xl border border-border bg-muted/40">
                {mediaMode === "gallery" && activePhotoUrl ? (
                  <>
                    <HubThumbnail
                      key={activePhotoUrl}
                      thingId={summary.id}
                      url={activePhotoUrl}
                      alt={summary.title}
                      className="object-contain"
                    />
                    {galleryPhotos.length > 1 && (
                      <>
                        <button
                          type="button"
                          aria-label={t.hub.detail.prevImage}
                          onClick={() => stepPhoto(-1)}
                          className="absolute top-1/2 left-3 flex size-9 -translate-y-1/2 items-center justify-center rounded-full border border-border-strong/75 bg-card/85 text-foreground shadow-card backdrop-blur-md transition-colors hover:bg-card"
                        >
                          <ChevronLeft className="size-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={t.hub.detail.nextImage}
                          onClick={() => stepPhoto(1)}
                          className="absolute top-1/2 right-3 flex size-9 -translate-y-1/2 items-center justify-center rounded-full border border-border-strong/75 bg-card/85 text-foreground shadow-card backdrop-blur-md transition-colors hover:bg-card"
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

                {/* Bottom-left floating glass mode switcher */}
                <div className="absolute bottom-3 left-3 inline-flex items-center gap-0.5 rounded-full border border-border-strong/75 bg-card/85 p-1 shadow-card backdrop-blur-md">
                  {galleryPhotos.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setMediaMode("gallery")}
                      className={cn(
                        "inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors",
                        mediaMode === "gallery" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <ImageIcon className="size-3.5" />
                      <span className="font-num">{t.hub.detail.galleryTab(safePhotoIndex + 1, galleryPhotos.length)}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMediaMode("3d")}
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors",
                      mediaMode === "3d" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {inspecting ? <Loader2 className="size-3.5 animate-spin text-primary" /> : <Box className="size-3.5" />}
                    {t.hub.detail.view3dTab}
                  </button>
                </div>

                {/* Top-right dimension readout in 3D mode */}
                {mediaMode === "3d" && previewFit && (
                  <span className="font-num absolute top-3 right-3 rounded-full border border-border-strong/75 bg-card/85 px-3 py-1 text-xs text-foreground shadow-card backdrop-blur-md">
                    {t.hub.detail.dimensions(formatNumber(previewFit.width, 1), formatNumber(previewFit.depth, 1), formatNumber(previewFit.height, 1))}
                  </span>
                )}

                {/* Bottom-right bed-fit badge */}
                {previewFit && (
                  <div className="absolute right-3 bottom-3 flex items-center gap-1.5">
                    {previewFit.overflows ? (
                      <>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-warning/50 bg-card/90 px-3 py-1 text-xs font-medium text-warning shadow-card backdrop-blur-md">
                          <AlertTriangle className="size-3.5 shrink-0" />
                          {t.hub.detail.overflowsBed}
                        </span>
                        <Button
                          size="xs"
                          variant="outline"
                          className="rounded-full bg-card/90 backdrop-blur-md"
                          onClick={() => setPreviewScale(previewFit.fitScale)}
                        >
                          <Scaling className="size-3.5" />
                          {t.hub.detail.scaleToFit}
                        </Button>
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-success/40 bg-card/90 px-3 py-1 text-xs font-medium text-success shadow-card backdrop-blur-md">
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
                        onClick={() => {
                          setPhotoIndex(idx);
                          setMediaMode("gallery");
                        }}
                        className={cn(
                          "h-14 w-20 shrink-0 overflow-hidden rounded-xl border bg-muted/40 transition-colors",
                          active ? "border-primary ring-2 ring-primary/25" : "border-border hover:border-border-strong",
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
                      "flex h-14 w-20 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border bg-muted/40 text-xs font-medium transition-colors",
                      mediaMode === "3d"
                        ? "border-primary text-primary ring-2 ring-primary/25"
                        : "border-border text-muted-foreground hover:border-border-strong hover:text-foreground",
                    )}
                  >
                    <Box className="size-4" />
                    {t.hub.detail.view3dTab}
                  </button>
                </div>
              )}
            </section>

            {/* Structured Author Print Settings Card */}
            {parsedContent.printSettings && (
              <section className="overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-card via-card to-muted/30 p-5 shadow-card">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-primary/12 text-primary">
                      <SlidersHorizontal className="size-4" />
                    </span>
                    <h4 className="text-sm font-semibold tracking-tight">{t.hub.detail.authorSettingsTitle}</h4>
                  </div>
                  <span className="rounded-full border border-border bg-muted/50 px-2.5 py-0.5 text-2xs font-medium text-muted-foreground">
                    {t.hub.detail.authorSettingsBadge}
                  </span>
                </div>

                {parsedContent.printSettings.specs.length > 0 && (
                  <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {parsedContent.printSettings.specs.map((spec) => (
                      <div
                        key={spec.key}
                        className="flex min-w-0 flex-col gap-1 rounded-xl border border-border/80 bg-background/55 px-3.5 py-2.5"
                      >
                        <dt className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                          {spec.label}
                        </dt>
                        <dd className="flex items-start gap-1.5 text-sm leading-snug font-medium text-foreground break-words">
                          {spec.tone === "good" && (
                            <span className="mt-1.5 size-2 shrink-0 rounded-full bg-success" aria-hidden="true" />
                          )}
                          {spec.tone === "warn" && (
                            <span className="mt-1.5 size-2 shrink-0 rounded-full bg-warning" aria-hidden="true" />
                          )}
                          <span className="min-w-0">{spec.value}</span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}

                {parsedContent.printSettings.notes && (
                  <div className={cn("rounded-xl border border-border/75 bg-muted/25 p-3.5", parsedContent.printSettings.specs.length > 0 && "mt-3")}>
                    <p className="mb-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {t.hub.detail.authorNotesLabel}
                    </p>
                    <RichDescription text={parsedContent.printSettings.notes} thingId={summary.id} />
                  </div>
                )}
              </section>
            )}

            {/* Full Description, Print Instructions, Cleaned Sections & Tags */}
            <section className="flex flex-col gap-5 rounded-2xl border border-border bg-card p-5 shadow-card">
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-border bg-muted/60 text-foreground/85">
                    <FileText className="size-4" />
                  </span>
                  <h4 className="text-base font-semibold tracking-tight">{t.hub.detail.descriptionTitle}</h4>
                </div>
                {parsedContent.description ? (
                  <RichDescription text={parsedContent.description} thingId={summary.id} />
                ) : !parsedContent.instructions && parsedContent.sections.length === 0 && !parsedContent.printSettings ? (
                  <p className="text-sm text-muted-foreground">{t.hub.detail.noDescription}</p>
                ) : null}
              </div>

              {parsedContent.instructions && (
                <div className="flex flex-col gap-2.5 border-t border-border/75 pt-5">
                  <h4 className="text-sm font-semibold tracking-tight">{t.hub.detail.instructionsTitle}</h4>
                  <RichDescription text={parsedContent.instructions} thingId={summary.id} />
                </div>
              )}

              {parsedContent.sections.map((section, idx) => (
                <div key={`${section.title}-${idx}`} className="flex flex-col gap-2.5 border-t border-border/75 pt-5">
                  {section.title && <h4 className="text-sm font-semibold tracking-tight">{section.title}</h4>}
                  {section.body && <RichDescription text={section.body} thingId={summary.id} />}
                  {section.videos.length > 0 && (
                    <RichDescription text={section.videos.join("\n")} thingId={summary.id} />
                  )}
                </div>
              ))}

              {tags.length > 0 && (
                <div className="flex flex-col gap-2.5 border-t border-border/75 pt-5">
                  <h4 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    <Tag className="size-3.5" />
                    {t.hub.detail.tagsTitle}
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {tags.slice(0, 24).map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => searchByTag(tag)}
                        className="rounded-full border border-border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-border-strong hover:bg-muted hover:text-foreground"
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
            <section className="rounded-2xl border border-border bg-card p-4 shadow-card">
              <h4 className="mb-2.5 flex items-center gap-1.5 text-sm font-semibold">
                <NotebookPen className="size-4 text-primary" />
                {t.hub.detail.journalTitle}
              </h4>
              <div className="flex flex-wrap gap-2">
                <Select value={journalOutcome} onValueChange={(v) => setJournalOutcome(v as PrintOutcome)}>
                  <SelectTrigger className="w-36 shrink-0 rounded-full">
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
                  className="min-w-0 flex-1 rounded-full"
                />
                <Button
                  size="sm"
                  className="rounded-full px-4"
                  onClick={() => {
                    void addJournalEntry(summary, journalOutcome, journalNotes);
                    setJournalNotes("");
                  }}
                >
                  {t.hub.detail.journalSave}
                </Button>
              </div>

              {journalEntries.length > 0 && (
                <ul className="mt-3 flex flex-col gap-2">
                  {journalEntries.map((entry) => (
                    <li key={entry.id} className="rounded-xl border border-border bg-muted/30 p-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 flex-1 truncate font-semibold">
                          {t.hub.detail.journalOutcomes[entry.outcome]} · {entry.printerName || "—"}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button size="xs" variant="outline" className="rounded-full" onClick={() => void reprintFromJournal(entry)}>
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
            <section className="rounded-2xl border border-border bg-card p-4 shadow-card">
              <h4 className="mb-2.5 text-sm font-semibold">{t.hub.detail.variantsTitle}</h4>
              <div className="flex flex-wrap gap-2">
                <Input
                  value={variantName}
                  onChange={(e) => setVariantName(e.target.value)}
                  placeholder={t.hub.detail.variantNamePlaceholder}
                  className="min-w-0 flex-1 rounded-full"
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="rounded-full"
                  disabled={!variantName.trim() || slicerState.objects.length === 0}
                  onClick={() => {
                    void savePlateVariant(summary, variantName, "").then(() => {
                      setVariantName("");
                      toast.success(t.hub.detail.variantsTitle);
                    });
                  }}
                >
                  {t.hub.detail.variantSavePlate}
                </Button>
              </div>
              {variants.length > 0 && (
                <ul className="mt-2.5 flex flex-col gap-1.5">
                  {variants.map((v) => (
                    <li key={v.id} className="flex items-center justify-between rounded-xl border border-border px-3 py-1.5 text-xs">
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
          <div className="flex min-w-0 flex-col gap-4">
            {/* Printable Files + primary actions */}
            <section className="rounded-2xl border border-border bg-card p-4 shadow-card">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h4 className="text-sm font-semibold">{t.hub.detail.filesTitle}</h4>
                  <span className="font-num rounded-full bg-muted px-2 py-0.5 text-2xs text-muted-foreground">{printableFiles.length}</span>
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
                  <ul className="flex max-h-60 flex-col gap-1.5 overflow-y-auto pr-1">
                    {printableFiles.map((file) => {
                      const checked = selectedFileIds.includes(file.id);
                      const focused = activeFile?.id === file.id;
                      return (
                        <li
                          key={file.id}
                          className={cn(
                            "flex items-center gap-2 rounded-xl border px-2.5 py-2 text-xs transition-colors",
                            checked
                              ? "border-primary/60 bg-primary/8"
                              : focused
                                ? "border-border-strong bg-muted/40"
                                : "border-border bg-muted/25 hover:border-border-strong hover:bg-muted/40",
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
                          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 font-mono text-2xs text-muted-foreground uppercase">
                            {file.format}
                          </span>
                          <span className="font-num shrink-0 text-2xs text-muted-foreground">{formatFileSize(file.sizeBytes)}</span>
                          <button
                            type="button"
                            aria-label={t.hub.detail.inspect3d}
                            title={t.hub.detail.inspect3d}
                            onClick={() => openOnBed(file)}
                            className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            <Box className="size-3.5" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>

                  <label className="mt-3.5 flex items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground">{t.hub.detail.autoRepairOnImport}</span>
                    <Switch checked={autoRepair} onCheckedChange={setAutoRepair} />
                  </label>

                  <div className="mt-3.5 flex flex-col gap-2">
                    <Button
                      size="sm"
                      className="h-10 w-full rounded-full font-semibold"
                      disabled={importing || selectedFileIds.length === 0}
                      onClick={() => void runImport(false)}
                    >
                      {importing ? <Loader2 className="size-4 animate-spin" /> : <Box className="size-4" />}
                      <span className="truncate">
                        {importing
                          ? t.hub.detail.importing
                          : selectedFileIds.length > 0
                            ? t.hub.detail.addToPlateCount(selectedFileIds.length)
                            : t.hub.detail.addToPlate}
                      </span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9 w-full rounded-full"
                      disabled={importing || printableFiles.length === 0}
                      onClick={() => openOnBed()}
                    >
                      <Box className="size-4" />
                      <span className="truncate">{t.hub.detail.viewOnBed}</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9 w-full rounded-full"
                      disabled={importing || printableFiles.length === 0}
                      onClick={() => void runImport(true)}
                    >
                      <Layers className="size-4" />
                      <span className="truncate">{t.hub.detail.importAllArrange}</span>
                    </Button>
                  </div>
                </>
              )}
            </section>

            {/* Model stats grid */}
            <section className="rounded-2xl border border-border bg-card p-3.5 shadow-card">
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {stats.map(({ label, value, Icon }) => (
                  <div key={label} className="flex flex-col items-center rounded-xl bg-muted/45 px-2 py-2.5 text-center">
                    <Icon className="mb-1 size-3.5 text-muted-foreground" />
                    <dd className="font-num text-sm text-foreground">{formatCompactCount(value)}</dd>
                    <dt className="text-2xs text-muted-foreground">{label}</dt>
                  </div>
                ))}
              </dl>
            </section>

            {/* Real print estimate with user's active profile & CostInputs */}
            {estimate && (
              <section className="rounded-2xl border border-border bg-card p-4 shadow-card">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold">{t.hub.detail.estimateTitle}</h4>
                  <span className="rounded-full bg-muted px-2.5 py-0.5 text-2xs text-muted-foreground">
                    {estimate.mode === "sliced" ? t.hub.detail.estimateSliced : t.hub.detail.estimateFast}
                  </span>
                </div>
                <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-muted/45 p-2.5">
                    <dt className="text-2xs text-muted-foreground">{t.hub.detail.estimateDuration}</dt>
                    <dd className="font-num mt-0.5 text-sm">{formatDuration(estimate.printSeconds)}</dd>
                  </div>
                  <div className="rounded-xl bg-muted/45 p-2.5">
                    <dt className="text-2xs text-muted-foreground">{t.hub.detail.estimateFilament}</dt>
                    <dd className="font-num mt-0.5 text-sm">{formatGrams(estimate.gramsTotal)}</dd>
                  </div>
                  <div className="rounded-xl bg-muted/45 p-2.5">
                    <dt className="text-2xs text-muted-foreground">{t.hub.detail.estimateCost}</dt>
                    <dd className="font-num mt-0.5 text-sm text-primary">{formatMoney(estimate.cost.total)}</dd>
                  </div>
                </dl>
              </section>
            )}

            {/* Printability analysis */}
            {printability && (
              <section className="rounded-2xl border border-border bg-card p-4 shadow-card">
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
                    className="mt-2.5 w-full rounded-full"
                    onClick={() => {
                      setPreviewRotation(printability.suggestedRotationDeg);
                      setMediaMode("3d");
                    }}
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

            {/* Collections quick assign */}
            {library.collections.length > 0 && (
              <section className="rounded-2xl border border-border bg-card p-4 shadow-card">
                <h4 className="mb-2.5 flex items-center gap-1.5 text-sm font-semibold">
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
                        className="rounded-full"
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
            <section className="rounded-2xl border border-border bg-card p-4 shadow-card">
              <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                <ShieldCheck className="size-4 text-primary" />
                {t.hub.detail.licenseTitle}
              </h4>
              <p className="text-xs font-medium text-foreground">{summary.license.raw || "Standard"}</p>
              <ul className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground">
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
