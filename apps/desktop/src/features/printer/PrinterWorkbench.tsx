import { Lightbulb, Loader2, RefreshCw, Repeat, UserRound } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n/pt-BR";
import { inDesktopApp } from "@/lib/tauri";
import { useAccounts } from "../accounts/AccountsContext";
import { asAppError } from "../slicer/api";
import { useSlicer } from "../slicer/SlicerContext";
import { PrinterArt } from "../slicer/ui/PrinterArt";
import { printerPhoto } from "../slicer/ui/printerPhoto";
import { slotsFromAce } from "./aceSync";
import {
  cloudApi,
  LAST_PRINTER_KEY,
  type CloudJob,
  type CloudPrinter,
  type CloudStatus,
  type FanChannel,
  type JobControl,
  type MoveAxis,
  type MoveDirection,
  type PrinterDetail,
} from "./cloudApi";
import { errorText } from "./SendToPrinterDialog";
import { AcePanel } from "./workbench/AcePanel";
import { AxisControlCard } from "./workbench/AxisControlCard";
import { CameraPanel } from "./workbench/CameraPanel";
import { CurrentTaskCard } from "./workbench/CurrentTaskCard";
import { DeviceInfoCard } from "./workbench/DeviceInfoCard";
import { ThermalFanCard } from "./workbench/ThermalFanCard";

type Phase = { kind: "checking" } | { kind: "signedOut" } | { kind: "ready"; status: CloudStatus };

const POLL_ACTIVE_MS = 5_000;
const POLL_IDLE_MS = 10_000;

export function PrinterWorkbench() {
  const desktop = inDesktopApp();
  const accounts = useAccounts();
  const { state, dispatch } = useSlicer();

  const [phase, setPhase] = useState<Phase>(desktop ? { kind: "checking" } : { kind: "signedOut" });
  const [printers, setPrinters] = useState<CloudPrinter[] | null>(null);
  const [printerId, setPrinterId] = useState<number | null>(null);
  const [detail, setDetail] = useState<PrinterDetail | null>(null);
  const [job, setJob] = useState<CloudJob | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lightOn, setLightOn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checkAuth = useCallback(() => {
    if (!desktop) return;
    void cloudApi.status().then(
      (status) => {
        setError(null);
        setPhase(status.signedIn ? { kind: "ready", status } : { kind: "signedOut" });
      },
      (e: unknown) => {
        setError(errorText(asAppError(e)));
        setPhase({ kind: "signedOut" });
      },
    );
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    checkAuth();
    let un: (() => void) | undefined;
    let alive = true;
    void cloudApi
      .onLogin((ok) => {
        if (ok) checkAuth();
      })
      .then((f) => {
        if (alive) un = f;
        else f();
      });
    return () => {
      alive = false;
      un?.();
    };
  }, [desktop, checkAuth]);

  const handleError = useCallback(
    (e: unknown, silent = false) => {
      const err = asAppError(e);
      if (err.code === "cloudExpired" || err.code === "cloudNoToken") {
        setPhase({ kind: "signedOut" });
        setPrinters(null);
        setDetail(null);
        setJob(null);
        return;
      }
      const msg = errorText(err);
      if (!silent) toast.error(msg);
      setError(msg);
    },
    [],
  );

  // Load printer list once signed in.
  useEffect(() => {
    if (phase.kind !== "ready") return;
    void cloudApi.printers().then((list) => {
      setError(null);
      setPrinters(list);
      const last = Number(localStorage.getItem(LAST_PRINTER_KEY));
      const pick = list.find((p) => p.id === last) ?? list.find((p) => p.online) ?? list[0];
      setPrinterId((cur) => cur ?? pick?.id ?? null);
    }, (e: unknown) => handleError(e, true));
  }, [phase.kind, handleError]);

  const loadSnapshot = useCallback(
    (id: number, showErrors = false) =>
      Promise.all([cloudApi.printerDetail(id), cloudApi.job(id)]).then(
        ([d, j]) => {
          setError(null);
          setDetail(d);
          setJob(j);
          setUpdatedAt(new Date());
        },
        (e: unknown) => handleError(e, !showErrors),
      ),
    [handleError],
  );

  const manualRefresh = () => {
    if (printerId === null) return;
    setRefreshing(true);
    void loadSnapshot(printerId, true).finally(() => setRefreshing(false));
  };

  useEffect(() => {
    if (phase.kind !== "ready" || printerId === null) return;
    localStorage.setItem(LAST_PRINTER_KEY, String(printerId));
    void loadSnapshot(printerId);
  }, [phase.kind, printerId, loadSnapshot]);

  const shownDetail = detail && detail.printer.id === printerId ? detail : null;
  const shownJob = job && job.printerId === printerId ? job : null;
  const activeJob = shownJob && (shownJob.state === "printing" || shownJob.state === "paused" || shownJob.state === "preparing");
  const dryingActive = !!shownDetail?.ace.some((b) => b.drying?.active);
  const pollMs = activeJob || dryingActive ? POLL_ACTIVE_MS : POLL_IDLE_MS;

  // Poll live status while visible.
  useEffect(() => {
    if (phase.kind !== "ready" || printerId === null) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const startTimer = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(() => {
        if (document.visibilityState === "visible") {
          void loadSnapshot(printerId);
        }
      }, pollMs);
    };
    startTimer();
    const onVis = () => {
      if (document.visibilityState === "visible") {
        void loadSnapshot(printerId);
        startTimer();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [phase.kind, printerId, pollMs, loadSnapshot]);

  const syncAce = () => {
    if (!shownDetail || !state.setup) return;
    const next = slotsFromAce(shownDetail, state.setup.filaments, state.slots, state.slots[0]?.filament ?? "");
    dispatch({ type: "syncSlots", slots: next });
    const allSlots = shownDetail.ace.flatMap((b) => b.slots);
    toast.success(t.printer.workbench.aceSynced(shownDetail.printer.name, allSlots.filter((s) => s.loaded).length, allSlots.length));
  };

  const toggleLight = async () => {
    if (!shownDetail) return;
    const next = !lightOn;
    try {
      await cloudApi.setLight(shownDetail.printer.id, activeJob ? shownJob.projectId : null, next);
      setLightOn(next);
      toast.success(t.printer.workbench.lightSent(next));
    } catch (e) {
      handleError(e);
    }
  };

  const onControl = async (control: JobControl) => {
    if (!shownJob || printerId === null) return;
    try {
      await cloudApi.control(printerId, shownJob.projectId, control);
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSpeedMode = async (mode: number) => {
    if (!shownJob || printerId === null) return;
    try {
      await cloudApi.setSpeedMode(printerId, shownJob.projectId, mode);
      const title = shownJob.speedModes.find((m) => m.mode === mode)?.title ?? String(mode);
      toast.success(t.printer.workbench.task.speedUpdated(title));
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetTemperature = async (nozzle: number | null, bed: number | null) => {
    if (printerId === null) return;
    try {
      await cloudApi.setTemperature(printerId, nozzle, bed);
      if (nozzle === 0 && bed === 0) toast.success(t.printer.workbench.thermal.coolDownSent);
      else if (nozzle !== null) toast.success(t.printer.workbench.thermal.tempSent(t.printer.workbench.thermal.nozzle, nozzle));
      else if (bed !== null) toast.success(t.printer.workbench.thermal.tempSent(t.printer.workbench.thermal.bed, bed));
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetFan = async (speedPct: number, channel: FanChannel) => {
    if (printerId === null) return;
    try {
      await cloudApi.setFan(printerId, speedPct, channel);
      toast.success(t.printer.workbench.thermal.fanSent(speedPct));
    } catch (e) {
      handleError(e);
    }
  };

  const onMove = async (axis: MoveAxis, direction: MoveDirection, distanceMm: number) => {
    if (printerId === null) return;
    try {
      await cloudApi.moveAxis(printerId, axis, direction, distanceMm);
      toast.success(t.printer.workbench.axis.moved);
    } catch (e) {
      handleError(e);
    }
  };

  const onHomeAll = async () => {
    if (printerId === null) return;
    try {
      await cloudApi.moveAxis(printerId, "xy", "home", 0);
      await cloudApi.moveAxis(printerId, "z", "home", 0);
      toast.success(t.printer.workbench.axis.homed);
    } catch (e) {
      handleError(e);
    }
  };

  const onDisengage = async () => {
    if (printerId === null) return;
    try {
      await cloudApi.disengageMotors(printerId);
      toast.success(t.printer.workbench.axis.disengaged);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetSlot = async (boxId: number, localIndex: number, material: string, color: [number, number, number]) => {
    if (printerId === null) return;
    try {
      await cloudApi.setAceSlot(printerId, boxId, localIndex, material, color);
      toast.success(t.printer.workbench.ace.slotSaved(localIndex + 1));
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetAutoFeed = async (boxId: number, enabled: boolean) => {
    if (printerId === null) return;
    try {
      await cloudApi.setAceAutoFeed(printerId, boxId, enabled);
      toast.success(t.printer.workbench.ace.autoFeedSent(enabled));
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetDrying = async (boxId: number, active: boolean, targetTemp: number, durationMinutes: number) => {
    if (printerId === null) return;
    try {
      await cloudApi.setDrying(printerId, boxId, active, targetTemp, durationMinutes);
      toast.success(
        active
          ? t.printer.workbench.ace.drying.started(targetTemp, Math.round(durationMinutes / 60))
          : t.printer.workbench.ace.drying.stopped,
      );
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  // Signed-out / desktop-only view
  if (!desktop || phase.kind === "signedOut") {
    const photo = printerPhoto(state.setup?.machine.model);
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-border bg-card p-8 text-center shadow-card">
          <div className="w-40 rounded-2xl bg-muted/60 p-4">
            {photo ? (
              <img src={photo.src} alt={photo.alt} draggable={false} className="mx-auto aspect-square w-full object-contain drop-shadow-md" />
            ) : (
              <PrinterArt className="mx-auto w-full" slots={state.slots.map((s) => s.color)} />
            )}
          </div>
          <div>
            <h1 className="text-lg font-semibold">{t.printer.workbench.signedOutTitle}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {desktop ? t.printer.workbench.signedOutBody : t.printer.workbench.desktopOnly}
            </p>
          </div>
          {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
          {desktop && (
            <Button onClick={() => accounts.setOpen(true)}>
              <UserRound />
              {t.printer.workbench.openAccounts}
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (phase.kind === "checking" || (printers === null && !error)) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin text-primary" />
          {t.printer.loadingPrinters}
        </p>
      </div>
    );
  }

  if (printers && printers.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-border bg-card p-6 text-center shadow-card">
          <p className="text-sm text-muted-foreground">{t.printer.noPrinters}</p>
          <Button variant="outline" size="sm" onClick={() => checkAuth()}>
            <RefreshCw />
            {t.printer.refresh}
          </Button>
        </div>
      </div>
    );
  }

  const online = shownDetail?.printer.online ?? false;
  const busy = !!shownDetail && (shownDetail.printer.busy || !!activeJob);
  const timeText = updatedAt?.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  return (
    <ScrollArea className="h-full">
      <div className="mx-auto flex max-w-6xl flex-col gap-5 px-6 py-6">
        {/* Header strip */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {printers && printers.length > 1 ? (
              <Select value={printerId === null ? undefined : String(printerId)} onValueChange={(v) => setPrinterId(Number(v))}>
                <SelectTrigger className="w-60 font-semibold" aria-label={t.printer.workbench.title}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {printers.map((p) => (
                    <SelectItem key={p.id} value={String(p.id)}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <h1 className="text-xl font-semibold tracking-tight">{shownDetail?.printer.name ?? printers?.[0]?.name ?? t.printer.workbench.title}</h1>
            )}
            {shownDetail && (
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  !online
                    ? "bg-muted text-muted-foreground"
                    : busy
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                }`}
              >
                {!online ? t.printer.offline : busy ? t.printer.busy : t.printer.online}
              </span>
            )}
            {timeText && <span className="text-xs text-muted-foreground tabular-nums">{t.printer.workbench.updatedAt(timeText)}</span>}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {shownDetail && shownDetail.ace.length > 0 && state.setup && (
              <Button variant="outline" size="sm" onClick={syncAce}>
                <Repeat />
                {t.printer.workbench.syncAce}
              </Button>
            )}
            {shownDetail && shownDetail.features.light !== false && (
              <Button
                variant={lightOn ? "default" : "outline"}
                size="sm"
                disabled={!online}
                aria-label={lightOn ? t.printer.workbench.lightOff : t.printer.workbench.lightOn}
                onClick={() => void toggleLight()}
              >
                <Lightbulb />
                {lightOn ? t.printer.workbench.lightOff : t.printer.workbench.lightOn}
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t.printer.refresh}
              disabled={printerId === null || refreshing}
              onClick={manualRefresh}
            >
              <RefreshCw className={refreshing ? "animate-spin" : ""} />
            </Button>
          </div>
        </header>

        {error && (
          <p role="alert" className="rounded-xl bg-destructive/10 px-3.5 py-2 text-sm text-destructive">
            {error}
          </p>
        )}

        {!shownDetail && !error && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin text-primary" />
            {t.printer.loadingPrinters}
          </p>
        )}

        {shownDetail && !online && (
          <p role="status" className="rounded-xl bg-muted px-3.5 py-2.5 text-sm text-muted-foreground">
            {t.printer.offlineBlock(shownDetail.printer.name)}
          </p>
        )}

        {shownDetail && (
          <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(320px,0.85fr)] items-start gap-5 max-[1020px]:grid-cols-1">
            {/* Primary column */}
            <div className="flex min-w-0 flex-col gap-5">
              <CurrentTaskCard
                job={shownJob}
                online={online}
                busy={busy}
                onControl={onControl}
                onSpeedMode={onSpeedMode}
                onGoPrepare={() => dispatch({ type: "setView", view: "prepare" })}
              />
              <AcePanel
                boxes={shownDetail.ace}
                online={online}
                printing={shownJob?.state === "printing"}
                onSetSlot={onSetSlot}
                onSetAutoFeed={onSetAutoFeed}
                onSetDrying={onSetDrying}
              />
              <ThermalFanCard
                temperatures={shownDetail.temperatures}
                jobTargetNozzle={shownJob?.targetNozzleTemp ?? null}
                jobTargetBed={shownJob?.targetBedTemp ?? null}
                jobFanSpeed={shownJob?.fanSpeed ?? null}
                online={online}
                onSetTemperature={onSetTemperature}
                onSetFan={onSetFan}
              />
            </div>

            {/* Secondary column */}
            <div className="flex min-w-0 flex-col gap-5">
              <CameraPanel
                printerId={shownDetail.printer.id}
                online={online}
                supported={shownDetail.features.camera}
              />
              <AxisControlCard
                online={online}
                busy={busy}
                onMove={onMove}
                onHomeAll={onHomeAll}
                onDisengage={onDisengage}
              />
              <DeviceInfoCard printer={shownDetail.printer} device={shownDetail.device} />
            </div>
          </div>
        )}
      </div>
    </ScrollArea>
  );
}
