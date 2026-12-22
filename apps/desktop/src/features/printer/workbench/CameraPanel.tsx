import {
  Camera,
  CheckCircle2,
  Lightbulb,
  Loader2,
  Maximize2,
  Minimize2,
  ScanLine,
  SlidersHorizontal,
  SunMedium,
  Trash2,
  TriangleAlert,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { EncryptionMode, IAgoraRTCClient, IAgoraRTCRemoteUser } from "agora-rtc-sdk-ng";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { Switch } from "@/components/ui/switch";
import { Hint } from "@/components/ui/tooltip";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { t } from "@/i18n/pt-BR";
import { asAppError } from "../../slicer/api";
import { cloudApi, type MoveAxis, type MoveDirection } from "../cloudApi";
import { errorText } from "../SendToPrinterDialog";
import {
  captureVideoFrame,
  clearBedReference,
  computeGridSignature,
  DEFAULT_BED_ROI,
  loadBedCheckConfig,
  loadBedReference,
  saveBedCheckConfig,
  saveBedReference,
  type BedCheckConfig,
  type BedCheckResult,
  type BedSignature,
} from "./bedCheck";
import {
  runSafeBedInspection,
  runSafeCleanCalibration,
  type BedCheckStage,
} from "./bedPositioning";
import { pillBtn } from "./pillStyles";

const Z_CLEARANCE_OPTIONS = [50, 100, 150] as const;

interface CameraPanelProps {
  printerId: number;
  online: boolean;
  busy?: boolean;
  supported: boolean | null;
  axisMoveSupported?: boolean | null;
  lightSupported?: boolean | null;
  bedDepthMm?: number | null;
  lightOn: boolean;
  onToggleLight: () => Promise<void>;
  onMoveAxis?: (axis: MoveAxis, direction: MoveDirection, distanceMm: number) => Promise<void>;
  /** Incremented by the top bar or Brix to run a bed-clearance scan. */
  scanSignal: number;
  /** Incremented by Brix to open the live stream. */
  openSignal: number;
  onBedCheckResult: (result: BedCheckResult | null) => void;
  jobBadge?: string;
}

type StreamState = "idle" | "connecting" | "live" | "error";

function decodeBase64(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function CameraPanel({
  printerId,
  online,
  busy = false,
  supported,
  axisMoveSupported = null,
  lightSupported = null,
  bedDepthMm = null,
  lightOn,
  onToggleLight,
  onMoveAxis,
  scanSignal,
  openSignal,
  onBedCheckResult,
  jobBadge,
}: CameraPanelProps) {
  const [state, setState] = useState<StreamState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanStage, setScanStage] = useState<BedCheckStage>("connecting");
  const [showPositionConfig, setShowPositionConfig] = useState(false);
  const [bedResult, setBedResult] = useState<BedCheckResult | null>(null);
  const [referenceEntry, setReferenceEntry] = useState<{ printerId: number; sig: BedSignature | null }>(() => ({
    printerId,
    sig: loadBedReference(printerId),
  }));
  const [configEntry, setConfigEntry] = useState<{ printerId: number; config: BedCheckConfig }>(() => ({
    printerId,
    config: loadBedCheckConfig(printerId, bedDepthMm),
  }));
  const shownReference = referenceEntry.printerId === printerId ? referenceEntry.sig : loadBedReference(printerId);
  const activeConfig = configEntry.printerId === printerId ? configEntry.config : loadBedCheckConfig(printerId, bedDepthMm);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const clientRef = useRef<IAgoraRTCClient | null>(null);
  const remoteRef = useRef<IAgoraRTCRemoteUser | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const lastScanSignalRef = useRef(scanSignal);
  const lastOpenSignalRef = useRef(openSignal);
  const stateRef = useRef<StreamState>(state);

  const updateBedConfig = useCallback(
    (patch: Partial<BedCheckConfig>) => {
      const next: BedCheckConfig = { ...activeConfig, ...patch };
      saveBedCheckConfig(printerId, next);
      setConfigEntry({ printerId, config: next });
    },
    [activeConfig, printerId],
  );

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const stop = useCallback(async () => {
    try {
      remoteRef.current?.videoTrack?.stop();
    } catch {
      // Ignore cleanup errors on already-stopped tracks.
    }
    remoteRef.current = null;
    const client = clientRef.current;
    clientRef.current = null;
    if (client) {
      client.removeAllListeners();
      await client.leave().catch(() => undefined);
    }
    setState("idle");
  }, []);

  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
      scanAbortRef.current = null;
      void stop();
    };
  }, [printerId, stop]);

  const start = useCallback(async (): Promise<boolean> => {
    if (stateRef.current === "live") return true;
    setError(null);
    setState("connecting");
    try {
      const session = await cloudApi.openCamera(printerId);
      const { default: AgoraRTC } = await import("agora-rtc-sdk-ng");
      const client = AgoraRTC.createClient({ mode: "live", codec: "h264" });
      clientRef.current = client;

      client.on("user-published", (user, mediaType) => {
        if (mediaType !== "video") return;
        void client.subscribe(user, mediaType).then(() => {
          remoteRef.current = user;
          if (containerRef.current && user.videoTrack) {
            user.videoTrack.play(containerRef.current, { fit: "contain" });
            setState("live");
          }
        });
      });

      client.on("user-unpublished", (_user, mediaType) => {
        if (mediaType === "video") {
          remoteRef.current = null;
        }
      });

      client.on("token-privilege-did-expire", () => {
        void stop().then(() => {
          setError(t.printer.workbench.camera.expired);
          setState("error");
        });
      });

      await client.setClientRole("host");

      if (session.encryptionMode && session.encryptionMode.toLowerCase() !== "none" && session.encryptionKey) {
        const mode = session.encryptionMode.toLowerCase().replace(/_/g, "-") as EncryptionMode;
        if (session.encryptionKdfSalt) {
          client.setEncryptionConfig(mode, session.encryptionKey, decodeBase64(session.encryptionKdfSalt));
        } else {
          client.setEncryptionConfig(mode, session.encryptionKey);
        }
      }

      await client.join(session.appId, session.channel, session.rtcToken, session.clientUid || null);
      return true;
    } catch (e) {
      const err = asAppError(e);
      await stop();
      setError(err.code === "cloudInvalid" && err.detail === "cameraUnavailable" ? t.printer.workbench.camera.unavailable : errorText(err));
      setState("error");
      return false;
    }
  }, [printerId, stop]);

  const cancelScan = useCallback(() => {
    if (scanAbortRef.current) {
      scanAbortRef.current.abort();
      scanAbortRef.current = null;
      toast(t.printer.workbench.camera.cancelledToast);
    }
  }, []);

  const canMoveAxes = online && !busy && axisMoveSupported !== false && typeof onMoveAxis === "function";

  const makeSafeDeps = useCallback(
    (signal: AbortSignal, configOverride?: BedCheckConfig) => ({
      online,
      busy,
      axisMoveSupported: axisMoveSupported !== false && typeof onMoveAxis === "function",
      lightSupported: lightSupported !== false,
      lightOn,
      config: configOverride ?? activeConfig,
      signal,
      onStage: (stage: BedCheckStage) => setScanStage(stage),
      ensureCameraLive: async () => (stateRef.current === "live" ? true : start()),
      captureFrame: () => captureVideoFrame(containerRef.current),
      turnLightOn: async () => {
        if (!lightOn) await onToggleLight();
      },
      moveAxis: async (axis: MoveAxis, direction: MoveDirection, distanceMm: number) => {
        if (onMoveAxis) await onMoveAxis(axis, direction, distanceMm);
      },
    }),
    [online, busy, axisMoveSupported, lightSupported, lightOn, activeConfig, start, onToggleLight, onMoveAxis],
  );

  const runBedCheck = useCallback(
    async (opts?: { forcePosition?: boolean; quickOnly?: boolean }) => {
      if (!online || supported === false) return;
      scanAbortRef.current?.abort();
      const controller = new AbortController();
      scanAbortRef.current = controller;

      const config: BedCheckConfig = opts?.quickOnly
        ? { ...activeConfig, autoPosition: false }
        : opts?.forcePosition
          ? { ...activeConfig, autoPosition: true }
          : activeConfig;

      setScanning(true);
      setScanStage("connecting");
      setShowPositionConfig(false);
      setError(null);
      try {
        const activeRef = referenceEntry.printerId === printerId ? referenceEntry.sig : loadBedReference(printerId);
        const outcome = await runSafeBedInspection(makeSafeDeps(controller.signal, config), activeRef);
        if (outcome.kind === "done") {
          setBedResult(outcome.result);
          onBedCheckResult(outcome.result);
        } else if (outcome.kind === "noFrame") {
          setError(t.printer.workbench.camera.noFrame);
        } else if (outcome.kind === "motionError") {
          toast.error(t.printer.workbench.camera.motionErrorToast);
        }
      } finally {
        if (scanAbortRef.current === controller) {
          scanAbortRef.current = null;
          setScanning(false);
        }
      }
    },
    [online, supported, activeConfig, referenceEntry, printerId, makeSafeDeps, onBedCheckResult],
  );

  const saveCleanBedCurrent = useCallback(() => {
    const frame = captureVideoFrame(containerRef.current);
    if (!frame) {
      toast.error(t.printer.workbench.camera.noFrame);
      return;
    }
    const sig = computeGridSignature(frame, activeConfig.roi, activeConfig.centerYMm);
    saveBedReference(printerId, sig);
    setReferenceEntry({ printerId, sig });
    setBedResult(null);
    setShowPositionConfig(false);
    onBedCheckResult(null);
    toast.success(t.printer.workbench.camera.calibratedToast);
  }, [activeConfig.roi, activeConfig.centerYMm, printerId, onBedCheckResult]);

  const saveCleanBedCentered = useCallback(async () => {
    if (!online || supported === false) return;
    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;

    setScanning(true);
    setScanStage("connecting");
    setShowPositionConfig(false);
    setError(null);
    try {
      const outcome = await runSafeCleanCalibration(
        makeSafeDeps(controller.signal, { ...activeConfig, autoPosition: true }),
      );
      if (outcome.kind === "done") {
        saveBedReference(printerId, outcome.signature);
        setReferenceEntry({ printerId, sig: outcome.signature });
        setBedResult(null);
        onBedCheckResult(null);
        toast.success(t.printer.workbench.camera.calibratedToast);
      } else if (outcome.kind === "noFrame") {
        toast.error(t.printer.workbench.camera.noFrame);
      } else if (outcome.kind === "motionError") {
        toast.error(t.printer.workbench.camera.motionErrorToast);
      }
    } finally {
      if (scanAbortRef.current === controller) {
        scanAbortRef.current = null;
        setScanning(false);
      }
    }
  }, [online, supported, makeSafeDeps, activeConfig, printerId, onBedCheckResult]);

  const removeReference = useCallback(async () => {
    const choice = await confirm({
      tone: "warning",
      title: t.warnings.clearBedRefTitle,
      description: t.warnings.clearBedRefDesc,
      choices: [
        { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
        { id: "clear", label: t.warnings.clearBedRefConfirm, variant: "destructive" },
      ],
    });
    if (choice !== "clear") return;
    clearBedReference(printerId);
    setReferenceEntry({ printerId, sig: null });
    toast.success(t.printer.workbench.camera.refClearedToast);
  }, [printerId]);

  const lightAndRetry = useCallback(async () => {
    if (!lightOn) await onToggleLight();
    await new Promise((r) => setTimeout(r, 500));
    await runBedCheck({ quickOnly: true });
  }, [lightOn, onToggleLight, runBedCheck]);

  // External triggers (top bar / Brix Copilot) via incrementing signal counters.
  useEffect(() => {
    if (scanSignal === lastScanSignalRef.current) return;
    lastScanSignalRef.current = scanSignal;
    const timer = window.setTimeout(() => {
      void runBedCheck();
    }, 0);
    return () => clearTimeout(timer);
  }, [scanSignal, runBedCheck]);

  useEffect(() => {
    if (openSignal === lastOpenSignalRef.current) return;
    lastOpenSignalRef.current = openSignal;
    const timer = window.setTimeout(() => {
      void start();
    }, 0);
    return () => clearTimeout(timer);
  }, [openSignal, start]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  const unavailable = supported === false;
  const activeRoi = activeConfig.roi ?? DEFAULT_BED_ROI;
  const rx = activeRoi.x * 100;
  const ry = activeRoi.y * 100;
  const rw = activeRoi.width * 100;
  const rh = activeRoi.height * 100;
  const showOverlayHud = scanning || bedResult !== null || showPositionConfig;

  return (
    <section
      className={`group/cam flex flex-col overflow-hidden ${
        expanded
          ? "fixed inset-0 z-50 rounded-none border-0 bg-black"
          : state === "live" || state === "connecting"
            ? "rounded-2xl bg-black"
            : "rounded-2xl border border-border/80 bg-gradient-to-b from-card via-card to-muted/45 shadow-card"
      }`}
    >
      <div
        className={`relative w-full overflow-hidden ${
          expanded ? "min-h-0 flex-1 bg-black" : state === "live" || state === "connecting" ? "aspect-video bg-black" : "aspect-video"
        }`}
      >
        <div ref={containerRef} className="h-full w-full" />

        {/* Subtle corner brackets while actively scanning, and highlight box only when occupied */}
        {(scanning || (bedResult?.status === "occupied" && bedResult.boundingBox)) && (
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 h-full w-full"
            aria-hidden="true"
          >
            {scanning && (
              <g stroke="var(--primary)" strokeWidth={0.55} fill="none" opacity={0.85}>
                <path d={`M ${rx} ${ry + 6} L ${rx} ${ry} L ${rx + 6} ${ry}`} />
                <path d={`M ${rx + rw - 6} ${ry} L ${rx + rw} ${ry} L ${rx + rw} ${ry + 6}`} />
                <path d={`M ${rx} ${ry + rh - 6} L ${rx} ${ry + rh} L ${rx + 6} ${ry + rh}`} />
                <path d={`M ${rx + rw - 6} ${ry + rh} L ${rx + rw} ${ry + rh} L ${rx + rw} ${ry + rh - 6}`} />
              </g>
            )}
            {bedResult?.status === "occupied" && bedResult.boundingBox && (
              <rect
                x={bedResult.boundingBox.x * 100}
                y={bedResult.boundingBox.y * 100}
                width={bedResult.boundingBox.width * 100}
                height={bedResult.boundingBox.height * 100}
                rx={1.5}
                fill="rgba(245,158,11,0.16)"
                stroke="#f59e0b"
                strokeWidth={0.65}
              />
            )}
          </svg>
        )}

        {/* Animated scanline while analyzing the bed */}
        <AnimatePresence>
          {scanning && (
            <motion.div
              key="scanline"
              initial={{ top: `${ry}%`, opacity: 0.9 }}
              animate={{ top: `${ry + rh}%`, opacity: 0.9 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 1.15, repeat: Infinity, repeatType: "reverse", ease: "easeInOut" }}
              style={{ left: `${rx}%`, right: `${100 - rx - rw}%` }}
              className="pointer-events-none absolute h-0.5 bg-primary/70"
            />
          )}
        </AnimatePresence>

        {/* Live safe-positioning & scan stage pill with Cancel button */}
        <AnimatePresence>
          {scanning && state === "live" && (
            <motion.div
              key="scan-stage"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="pointer-events-auto absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full py-1.5 pr-1.5 pl-3 text-xs font-medium text-foreground glass"
              role="status"
            >
              <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
              <span className="whitespace-nowrap">{t.printer.workbench.camera.stages[scanStage]}</span>
              <Button size="xs" variant="outline" className="ml-1 rounded-full" onClick={cancelScan}>
                {t.printer.workbench.camera.cancelScan}
              </Button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Top floating liquid glass HUD */}
        <div className="pointer-events-none absolute inset-x-3 top-3 flex items-center justify-between gap-2">
          <div className="pointer-events-auto flex items-center gap-1.5">
            {state === "live" && (
              <span className="glass inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-2xs font-medium text-foreground">
                <span className="size-1.5 rounded-full bg-success" />
                {t.printer.workbench.camera.live}
              </span>
            )}
            {state === "live" && jobBadge && (
              <span className="glass rounded-full px-2.5 py-1 font-num text-2xs text-foreground">
                {jobBadge}
              </span>
            )}
          </div>

          {state === "live" && (
            <div
              className={`pointer-events-auto flex items-center gap-1 transition-[opacity,visibility] duration-200 ${
                showOverlayHud ? "visible opacity-100" : "invisible opacity-0 group-focus-within/cam:visible group-focus-within/cam:opacity-100 group-hover/cam:visible group-hover/cam:opacity-100"
              }`}
            >
              {expanded && online && !unavailable && (
                <Button
                  size="xs"
                  variant="secondary"
                  className="glass rounded-full text-foreground"
                  disabled={scanning}
                  onClick={() => void runBedCheck()}
                >
                  {scanning ? <Loader2 className="animate-spin" /> : <ScanLine />}
                  {scanning ? t.printer.workbench.camera.checkingBed : t.printer.workbench.camera.checkBed}
                </Button>
              )}
              {expanded && (
                <Hint label={lightOn ? t.printer.workbench.lightOff : t.printer.workbench.lightOn}>
                  <Button
                    size="icon-xs"
                    variant="secondary"
                    className={`glass rounded-full ${lightOn ? "text-primary" : "text-foreground"}`}
                    aria-label={lightOn ? t.printer.workbench.lightOff : t.printer.workbench.lightOn}
                    onClick={() => void onToggleLight()}
                  >
                    <Lightbulb />
                  </Button>
                </Hint>
              )}
              <Hint label={expanded ? t.printer.workbench.camera.collapse : t.printer.workbench.camera.expand}>
                <Button
                  size="icon-xs"
                  variant="secondary"
                  className="glass rounded-full text-foreground"
                  aria-label={expanded ? t.printer.workbench.camera.collapse : t.printer.workbench.camera.expand}
                  onClick={() => setExpanded((v) => !v)}
                >
                  {expanded ? <Minimize2 /> : <Maximize2 />}
                </Button>
              </Hint>
              <Hint label={t.printer.workbench.camera.stop}>
                <Button
                  size="icon-xs"
                  variant="secondary"
                  className="glass rounded-full text-foreground"
                  aria-label={t.printer.workbench.camera.stop}
                  onClick={() => {
                    setExpanded(false);
                    void stop();
                  }}
                >
                  <VideoOff />
                </Button>
              </Hint>
            </div>
          )}
        </div>

        {/* Center idle / connecting state */}
        {state !== "live" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3.5 p-6 text-center">
            {state === "connecting" ? (
              <InlineLoader
                size="sm"
                label={scanning ? t.printer.workbench.camera.waitingFrame : t.printer.workbench.camera.connecting}
                className="glass rounded-full px-4 py-2 text-sm"
              />
            ) : (
              <>
                <span className="flex size-12 items-center justify-center rounded-2xl border border-border bg-muted/70 text-muted-foreground shadow-card">
                  <Camera className="size-5.5" />
                </span>
                <div className="max-w-sm">
                  <p className="text-sm font-semibold text-foreground">{t.printer.workbench.camera.idleTitle}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {error ?? (unavailable ? t.printer.workbench.camera.unavailable : t.printer.workbench.camera.idleHint)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button
                    size="sm"
                    className="rounded-full bg-primary px-4 text-primary-foreground hover:bg-primary-hover"
                    disabled={!online || unavailable}
                    onClick={() => void start()}
                  >
                    <Video />
                    {t.printer.workbench.camera.start}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="rounded-full px-4"
                    disabled={!online || unavailable || scanning}
                    onClick={() => void runBedCheck()}
                  >
                    <ScanLine />
                    {t.printer.workbench.camera.checkBed}
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        {/* Bottom floating result / calibration HUD */}
        {(bedResult || state === "live") && (
          <div
            className={`pointer-events-none absolute inset-x-3 bottom-3 flex flex-wrap items-center justify-between gap-2 transition-[opacity,visibility] duration-200 ${
              showOverlayHud ? "visible opacity-100" : "invisible opacity-0 group-focus-within/cam:visible group-focus-within/cam:opacity-100 group-hover/cam:visible group-hover/cam:opacity-100"
            }`}
          >
            <div className="pointer-events-auto flex flex-wrap items-center gap-2">
              {bedResult && (
                <div
                  role="status"
                  className="glass flex items-center gap-2 rounded-full py-1.5 pr-1.5 pl-3 text-xs font-medium text-foreground"
                >
                  {bedResult.status === "clear" ? (
                    <>
                      <CheckCircle2 className="size-3.5 shrink-0 text-success" />
                      <span>
                        {t.printer.workbench.camera.bedClear(
                          bedResult.confidence,
                          bedResult.mode === "calibrated"
                            ? t.printer.workbench.camera.modeCalibrated
                            : t.printer.workbench.camera.modeHeuristic,
                        )}
                      </span>
                    </>
                  ) : bedResult.status === "occupied" ? (
                    <>
                      <TriangleAlert className="size-3.5 shrink-0 text-warning" />
                      <span>{t.printer.workbench.camera.bedOccupied(bedResult.regionLabel ?? "na mesa", bedResult.confidence)}</span>
                    </>
                  ) : bedResult.status === "misaligned" ? (
                    <>
                      <TriangleAlert className="size-3.5 shrink-0 text-warning" />
                      <span>{t.printer.workbench.camera.bedMisaligned}</span>
                      {canMoveAxes && (
                        <Button
                          size="xs"
                          variant="outline"
                          className="ml-1 rounded-full"
                          disabled={scanning}
                          onClick={() => void runBedCheck({ forcePosition: true })}
                        >
                          {t.printer.workbench.camera.recenterAndRetry}
                        </Button>
                      )}
                    </>
                  ) : (
                    <>
                      <SunMedium className="size-3.5 shrink-0 text-warning" />
                      <span>{t.printer.workbench.camera.bedTooDark}</span>
                      <Button size="xs" variant="outline" className="ml-1 rounded-full" onClick={() => void lightAndRetry()}>
                        {t.printer.workbench.camera.lightAndRetry}
                      </Button>
                    </>
                  )}
                  <button
                    type="button"
                    aria-label={t.appSettings.close}
                    onClick={() => {
                      setBedResult(null);
                      onBedCheckResult(null);
                    }}
                    className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <X className="size-3" />
                  </button>
                </div>
              )}
            </div>

            {state === "live" && (
              <div className="pointer-events-auto relative flex items-center gap-1.5">
                <Button
                  size="xs"
                  variant="secondary"
                  className="glass rounded-full text-foreground"
                  disabled={scanning}
                  onClick={() => (canMoveAxes && activeConfig.autoPosition ? void saveCleanBedCentered() : saveCleanBedCurrent())}
                >
                  <CheckCircle2 className={shownReference ? "text-success" : ""} />
                  {shownReference ? t.printer.workbench.camera.calibrated : t.printer.workbench.camera.saveEmpty}
                </Button>
                <Hint label={t.printer.workbench.camera.positionSettings}>
                  <Button
                    size="icon-xs"
                    variant="secondary"
                    className={`glass rounded-full ${showPositionConfig ? "text-primary" : "text-foreground"}`}
                    aria-label={t.printer.workbench.camera.positionSettings}
                    aria-expanded={showPositionConfig}
                    onClick={() => setShowPositionConfig((v) => !v)}
                  >
                    <SlidersHorizontal />
                  </Button>
                </Hint>
                {shownReference && (
                  <Hint label={t.printer.workbench.camera.clearRef}>
                    <Button
                      size="icon-xs"
                      variant="secondary"
                      className="glass rounded-full text-muted-foreground hover:text-foreground"
                      aria-label={t.printer.workbench.camera.clearRef}
                      onClick={() => void removeReference()}
                    >
                      <Trash2 />
                    </Button>
                  </Hint>
                )}

                <AnimatePresence>
                  {showPositionConfig && (
                    <motion.div
                      initial={{ opacity: 0, y: 6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6, scale: 0.98 }}
                      transition={{ duration: 0.16 }}
                      className="glass absolute right-0 bottom-9 z-20 flex w-72 flex-col gap-3 rounded-2xl border border-border-strong/70 p-3.5 text-xs text-foreground shadow-pop"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold">{t.printer.workbench.camera.autoPositionLabel}</p>
                          <p className="mt-0.5 text-2xs leading-relaxed text-muted-foreground">
                            {t.printer.workbench.camera.autoPositionHint}
                          </p>
                        </div>
                        <Switch
                          checked={activeConfig.autoPosition}
                          onCheckedChange={(checked) => updateBedConfig({ autoPosition: checked })}
                        />
                      </div>

                      {busy && (
                        <p className="rounded-lg border border-border bg-muted/45 px-2.5 py-1.5 text-2xs text-muted-foreground">
                          {t.printer.workbench.camera.motionBusyNote}
                        </p>
                      )}

                      <div className="flex flex-col gap-1.5 border-t border-border/70 pt-2.5">
                        <span className="text-2xs font-medium text-muted-foreground">{t.printer.workbench.camera.zClearanceLabel}</span>
                        <div className="flex items-center gap-1.5">
                          {Z_CLEARANCE_OPTIONS.map((mm) => (
                            <Button
                              key={mm}
                              size="xs"
                              variant="ghost"
                              className={pillBtn(activeConfig.zClearanceMm === mm ? "active" : "default")}
                              onClick={() => updateBedConfig({ zClearanceMm: mm })}
                            >
                              +{mm} mm
                            </Button>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-2xs font-medium text-muted-foreground">{t.printer.workbench.camera.centerYLabel}</span>
                          <span className="font-num text-2xs font-semibold">{activeConfig.centerYMm} mm</span>
                        </div>
                        <input
                          type="range"
                          min={60}
                          max={220}
                          step={5}
                          value={activeConfig.centerYMm}
                          onChange={(e) => updateBedConfig({ centerYMm: Number(e.target.value) })}
                          className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-muted accent-primary"
                        />
                      </div>

                      <div className="flex flex-col gap-1.5 border-t border-border/70 pt-2.5">
                        <Button
                          size="xs"
                          variant="outline"
                          className="w-full rounded-full"
                          disabled={!canMoveAxes || scanning}
                          onClick={() => void saveCleanBedCentered()}
                        >
                          {t.printer.workbench.camera.saveEmptyCentered}
                        </Button>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="xs"
                            variant="ghost"
                            className="flex-1 rounded-full border border-border/70"
                            disabled={scanning}
                            onClick={saveCleanBedCurrent}
                          >
                            {t.printer.workbench.camera.saveEmptyCurrent}
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            className="rounded-full border border-border/70"
                            disabled={scanning}
                            onClick={() => void runBedCheck({ quickOnly: true })}
                          >
                            {t.printer.workbench.camera.quickScanOnly}
                          </Button>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
