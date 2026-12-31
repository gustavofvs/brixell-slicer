import { Lightbulb, Maximize2, Minimize2, Moon, VideoOff } from "@/components/icons";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { t } from "@/i18n";
import { pillBtn, primaryBtn } from "./pillStyles";
import { useCameraStream } from "./useCameraStream";

/** Lifts the shadows until a black part stands out from a black plate. */
const NIGHT_VISION = "[filter:brightness(3.5)_contrast(1.9)_grayscale(0.7)]";

/** Over live video, whatever its colors: dark behind, white on top. */
const ON_VIDEO = "rounded-full bg-black/65 text-white shadow-none backdrop-blur-sm hover:bg-black/80 dark:bg-black/65 dark:hover:bg-black/80";
const ON_VIDEO_ACTIVE = "rounded-full bg-white text-black shadow-none hover:bg-white/90 dark:bg-white dark:hover:bg-white/90";

interface CameraPanelProps {
  printerId: number;
  online: boolean;
  supported: boolean | null;
  lightOn: boolean;
  onToggleLight: () => Promise<void>;
  onCheckBed: () => void;
  /** The plate check has the camera. */
  paused: boolean;
  /** Incremented by Brix to open the live stream. */
  openSignal: number;
  jobBadge?: string;
  /** What stands on the stage while the camera is closed: the printer itself. */
  poster?: React.ReactNode;
  /** False where the plate cannot be judged by the camera. */
  canCheckBed?: boolean;
  /** Why the camera is closed to this app, and what opens it. */
  unavailableText?: string;
  /** Laid over the stage, poster or live video: the running job. */
  overlay?: React.ReactNode;
  /** Taller stage, for when the part is the center of the panel. */
  tall?: boolean;
}

export function CameraPanel({ printerId, online, supported, lightOn, onToggleLight, onCheckBed, paused, openSignal, jobBadge, poster, canCheckBed = true, unavailableText, overlay, tall = false }: CameraPanelProps) {
  const { state, stalled, error, containerRef, start, stop } = useCameraStream(printerId);
  const [expanded, setExpanded] = useState(false);
  const [night, setNight] = useState(false);
  const lastOpenSignalRef = useRef(openSignal);

  // The camera answers to one viewer at a time.
  useEffect(() => {
    if (paused) void stop();
  }, [paused, stop]);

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

  /** The video, or the wait for it: the job stays in view and the camera can always be closed. */
  const open = state === "live" || state === "connecting";
  const unavailable = supported === false || unavailableText !== undefined;
  return (
    <section
      className={`group/cam flex flex-col overflow-hidden ${tall && !expanded ? "h-full " : ""}${
        expanded
          ? "fixed inset-0 z-50 rounded-none border-0 bg-black"
          : open
            ? "rounded-3xl bg-black"
            : "rounded-3xl bg-muted/50 dark:bg-black/40"
      }`}
    >
      <div
        className={`relative w-full overflow-hidden ${
          expanded ? "min-h-0 flex-1 bg-black" : open ? "aspect-video bg-black" : tall ? "aspect-video h-full" : "aspect-[12/5] max-[1040px]:aspect-video"
        }`}
      >
        <div ref={containerRef} className={`h-full w-full ${night && state === "live" ? NIGHT_VISION : ""}`} />
        {open && overlay && (
          // Dark whatever the theme: the numbers stand on the video, which can be of any brightness.
          <div className="dark absolute inset-0 text-foreground [background:linear-gradient(to_top,rgb(0_0_0/0.75),transparent_45%)]">{overlay}</div>
        )}
        {state === "live" && stalled && (
          <div className="dark pointer-events-none absolute inset-0 flex items-center justify-center">
            <InlineLoader size="sm" label={t.printer.workbench.camera.connecting} className="rounded-full bg-black/65 px-4 py-2 text-sm text-white" />
          </div>
        )}

        {/* Top floating liquid glass HUD */}
        <div className="pointer-events-none absolute inset-x-3 top-3 flex items-center justify-between gap-2">
          <div className="pointer-events-auto flex items-center gap-1.5">
            {state === "live" && !stalled && !overlay && (
              <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-2xs font-medium bg-black/65 text-white">
                <span className="size-1.5 rounded-full bg-success" />
                {t.printer.workbench.camera.live}
              </span>
            )}
            {state === "live" && !overlay && jobBadge && <span className="rounded-full bg-black/65 px-2.5 py-1 font-num text-2xs text-white">{jobBadge}</span>}
          </div>

          {open && (
            <div className="pointer-events-auto invisible flex items-center gap-1 opacity-0 transition-[opacity,visibility] duration-200 group-focus-within/cam:visible group-focus-within/cam:opacity-100 group-hover/cam:visible group-hover/cam:opacity-100">
              {canCheckBed && online && !unavailable && (
                <Button size="xs" variant="secondary" className={ON_VIDEO} onClick={onCheckBed}>
                  {t.printer.workbench.camera.checkBed}
                </Button>
              )}
              <Hint label={night ? t.printer.workbench.camera.nightOff : t.printer.workbench.camera.nightOn}>
                <Button
                  size="icon-xs"
                  variant="secondary"
                  className={night ? ON_VIDEO_ACTIVE : ON_VIDEO}
                  aria-label={t.printer.workbench.camera.nightOn}
                  aria-pressed={night}
                  onClick={() => {
                    setNight(!night);
                    if (!night && !lightOn) void onToggleLight();
                  }}
                >
                  <Moon />
                </Button>
              </Hint>
              {expanded && (
                <Hint label={lightOn ? t.printer.workbench.lightOff : t.printer.workbench.lightOn}>
                  <Button
                    size="icon-xs"
                    variant="secondary"
                    className={lightOn ? ON_VIDEO_ACTIVE : ON_VIDEO}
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
                  className={ON_VIDEO}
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
                  className={ON_VIDEO}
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
          <div className={`absolute inset-0 flex flex-col items-center justify-center gap-3 p-3 text-center ${state === "connecting" ? "pointer-events-none" : ""}`}>
            {state === "connecting" ? (
              <InlineLoader size="sm" label={t.printer.workbench.camera.connecting} className="rounded-full bg-black/65 px-4 py-2 text-sm text-white" />
            ) : overlay ? (
              <>
                {poster && <div className="absolute inset-0">{poster}</div>}
                {overlay}
                {error && (
                  <p role="alert" className="glass relative max-w-sm rounded-2xl px-4 py-2.5 text-sm text-pretty text-foreground">
                    {error}
                  </p>
                )}
                <div className="absolute top-4 right-4 flex items-center gap-1.5">
                  {canCheckBed && (
                    <Button size="sm" variant="secondary" className="glass rounded-full text-foreground" disabled={!online || unavailable} onClick={onCheckBed}>
                      {t.printer.workbench.camera.checkBed}
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" className="glass rounded-full font-semibold text-foreground" disabled={!online || unavailable} onClick={() => void start()} title={unavailableText ?? error ?? undefined}>
                    {t.printer.workbench.camera.start}
                  </Button>
                </div>
              </>
            ) : (
              <>
                {poster && <div className="absolute inset-x-0 top-0 bottom-14">{poster}</div>}
                <div
                  className={
                    poster
                      ? "glass relative mt-auto flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-2.5 rounded-full py-2 pr-2 pl-5 text-left"
                      : "flex max-w-sm flex-col items-center gap-4"
                  }
                >
                  <p role={error ? "alert" : undefined} className={`text-sm text-pretty ${poster ? "min-w-[12rem] flex-1" : ""} ${error ? "text-destructive" : poster ? "text-foreground" : "text-muted-foreground"}`}>
                    {unavailableText ?? error ?? (unavailable ? t.printer.workbench.camera.unavailable : (canCheckBed ? t.printer.workbench.camera.idleHint : t.bambu.camera.idle))}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {canCheckBed && (
                      <Button size="sm" variant="ghost" className={pillBtn()} disabled={!online || unavailable} onClick={onCheckBed}>
                        {t.printer.workbench.camera.checkBed}
                      </Button>
                    )}
                    <Button size="sm" className={primaryBtn} disabled={!online || unavailable} onClick={() => void start()}>
                      {t.printer.workbench.camera.start}
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
