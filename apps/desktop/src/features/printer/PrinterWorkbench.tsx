import printerArtDark from "@/assets/banners/printer-dark.webp";
import printerArtLight from "@/assets/banners/printer-light.webp";
import { ThemedArt } from "@/components/brand/ThemedArt";
import { ChevronRight, Lightbulb, RefreshCw, Search, X } from "@/components/icons";
import { LayoutGroup, motion } from "motion/react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { BrixellLogoLoader } from "@/components/brand/BrixellLogoLoader";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ActivePill } from "@/components/ui/tabs";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { BRIXELL_EASE, tabPanelTransition } from "@/lib/motion";
import { inDesktopApp } from "@/lib/tauri";
import { foldText } from "@/lib/text";
import { cn } from "@/lib/utils";
import { getLocale } from "@/lib/locale";
import { useAccounts } from "../accounts/AccountsContext";
import { api, asAppError } from "../slicer/api";
import { useSlicer } from "../slicer/SlicerContext";
import { BrixFace } from "../slicer/ui/Brix";
import { PrinterArt } from "../slicer/ui/PrinterArt";
import type { MachineInfo } from "../slicer/types";
import { printerPhoto } from "../slicer/ui/printerPhoto";
import { bedModelFor } from "../slicer/viewport/bedModels";
import { slotsFromAce } from "./aceSync";
import {
  pickPrinter,
  rememberPrinter,
  type AiSettingsInput,
  type CloudAceSlot,
  type CloudJob,
  type CloudPrinter,
  type CloudStatus,
  type FanChannel,
  type JobControl,
  type NozzleReading,
  type MoveAxis,
  type MoveDirection,
  type PrinterDetail,
} from "./cloudApi";
import { printerApi } from "./printerApi";
import { bambuApi, isBambu } from "./bambuApi";
import { AlertsCard, ConnectionNotice, LINK_AGAIN, ReadOnlyNotice } from "./bambu/Notices";
import { errorText } from "./cloudErrorText";
import { modelKey, rgbCss } from "./mapping";
import { colorPlanOf, colorProgress } from "./colorPlan";
import { loadParts, type PrintedPart } from "./skipParts";
import { loadPartPaths, partOf, printedLayer } from "./livePart";
import type { PreviewPaths } from "../slicer/types";
import { minutesChange, trackSpeed } from "./speedSaving";
import { settleJob, trackPrep, type PrepView } from "./prepStages";
import { AcePanel } from "./workbench/AcePanel";
import { AxisControlCard } from "./workbench/AxisControlCard";
import {
  afterMove,
  checkPlace,
  corrected,
  forgetPlace,
  keepPlace,
  keptPlace,
  loadHomes,
  saveHomes,
  usePlace,
  type HeadPlace,
  type Spot,
  type Volume,
} from "./workbench/headPosition";
import type { BedReport } from "./workbench/bedApi";
import { bedReportText } from "./workbench/bedText";
import type { BrixActionId } from "./workbench/brixAdvisor";
import { BrixCopilot } from "./workbench/BrixCopilot";
import { CameraPanel } from "./workbench/CameraPanel";
import { FanGauge, HeatGauge, SpoolGauge } from "./workbench/Gauges";
import { PrintStage } from "./workbench/LiveVisuals";
import { ColorChanges } from "./workbench/ColorChanges";
import { JobOverlay } from "./workbench/JobOverlay";
import { speedName } from "./workbench/speedName";
import { PrepSteps } from "./workbench/PrepSteps";
import { CurrentTaskCard, StatusDot } from "./workbench/CurrentTaskCard";
import { DeviceInfoCard } from "./workbench/DeviceInfoCard";
import { LubricationCard, LubricationNotice } from "./workbench/LubricationCard";
import {
  loadLubrication,
  lubricationStatus,
  markLubricated,
  saveLubrication,
  snoozeLubrication,
  tracksLubrication,
  type LubricationRecord,
} from "./workbench/lubrication";
import { recommendDrying } from "./workbench/dryingAdvisor";
import { FilamentSpool } from "./workbench/FilamentSpool";
import {
  DEFAULT_CAPACITY_GRAMS,
  formatGrams,
  loadSpoolInventory,
  reconcileInventory,
  saveSpoolInventory,
  spoolFillLevel,
  updateSpoolWeight,
  type SpoolInventory,
} from "./workbench/filamentTracker";
import { panel, pillBtn, pillSelectTrigger, primaryBtn } from "./workbench/pillStyles";
import { PrinterSettingsCard, type LightChannelSelection } from "./workbench/PrinterSettingsCard";
import { ThermalFanCard } from "./workbench/ThermalFanCard";
import { matchTabSubFeatures, type WorkbenchFeature } from "./workbench/workbenchFeatures";
import { useWorkbenchTab, type WorkbenchSideTab } from "./workbench/workbenchNav";

type Phase = { kind: "checking" } | { kind: "signedOut" } | { kind: "ready"; status: CloudStatus };
type SideTab = WorkbenchSideTab;

const LivePart = lazy(() => import("./workbench/LivePart"));
const SkipPartsDialog = lazy(() => import("./workbench/SkipPartsDialog").then((m) => ({ default: m.SkipPartsDialog })));
const BedCheckDialog = lazy(() => import("./workbench/BedCheckDialog").then((m) => ({ default: m.BedCheckDialog })));

const busyStates = new Set<CloudJob["state"]>(["preparing", "printing", "paused"]);

const POLL_ACTIVE_MS = 5_000;
const POLL_IDLE_MS = 10_000;

const NAV_GROUPS: { groupKey: keyof typeof t.printer.workbench.groups; items: { id: SideTab }[] }[] = [
  {
    groupKey: "monitor",
    items: [{ id: "overview" }, { id: "ace" }, { id: "brix" }],
  },
  {
    groupKey: "control",
    items: [{ id: "thermal" }, { id: "axis" }],
  },
  {
    groupKey: "printer",
    items: [{ id: "settings" }, { id: "device" }],
  },
];

export function PrinterWorkbench() {
  const desktop = inDesktopApp();
  const accounts = useAccounts();
  const { state, dispatch } = useSlicer();

  const [phase, setPhase] = useState<Phase>(desktop ? { kind: "checking" } : { kind: "signedOut" });
  const [printers, setPrinters] = useState<CloudPrinter[] | null>(null);
  const [printerId, setPrinterId] = useState<number | null>(null);
  const [detail, setDetail] = useState<PrinterDetail | null>(null);
  const [job, setJob] = useState<CloudJob | null>(null);
  const [prep, setPrep] = useState<PrepView | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lightSent, setLightOn] = useState(false);
  const [lightChannel, setLightChannel] = useState<LightChannelSelection>("auto");
  const [lightBrightness, setLightBrightness] = useState(100);
  const [error, setError] = useState<string | null>(null);
  /** The error that only linking the Bambu Lab again solves. */
  const [linkAgainFor, setLinkAgainFor] = useState<string | null>(null);
  /** Grows each time the accounts were read, so the list of printers is read again. */
  const [asked, setAsked] = useState(0);
  const [activeTab, setActiveTab] = useWorkbenchTab();
  const [navQuery, setNavQuery] = useState("");
  const [bedCheck, setBedCheck] = useState<BedReport | null>(null);
  const [bedOpen, setBedOpen] = useState(false);
  const [openSignal, setOpenSignal] = useState(0);
  const [spoolsState, setSpoolsState] = useState<{ printerId: number | null; inventory: SpoolInventory }>({
    printerId: null,
    inventory: {},
  });

  const activeSpools: SpoolInventory = printerId === null ? {} : spoolsState.printerId === printerId ? spoolsState.inventory : loadSpoolInventory(printerId);

  const [lubeState, setLubeState] = useState<{ printerId: number; record: LubricationRecord } | null>(null);
  const lubeRecord = printerId === null ? null : lubeState?.printerId === printerId ? lubeState.record : loadLubrication(printerId);

  const checkAuth = useCallback(() => {
    if (!desktop) return;
    void printerApi.status().then(
      (status) => {
        setError(null);
        setPhase(status.signedIn ? { kind: "ready", status } : { kind: "signedOut" });
        setAsked((n) => n + 1);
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
    void printerApi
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
        // The other printers do not depend on that account.
        void bambuApi.printers().then(
          (list) => {
            if (list.length === 0) return;
            setPrinterId(null);
            checkAuth();
          },
          () => undefined,
        );
        return;
      }
      const msg = errorText(err);
      if (!silent) toast.error(msg);
      setError(msg);
      setLinkAgainFor(LINK_AGAIN.includes(err.code) ? msg : null);
    },
    [checkAuth],
  );

  useEffect(() => {
    if (phase.kind !== "ready") return;
    void printerApi.printers().then(
      (list) => {
        setError(null);
        setPrinters(list);
        const pick = pickPrinter(list);
        setPrinterId((cur) => (cur !== null && list.some((p) => p.id === cur) ? cur : (pick?.id ?? null)));
      },
      (e: unknown) => handleError(e, true),
    );
  }, [phase.kind, asked, handleError]);

  // An answer, or a failure, of the printer that was open before says nothing about this one.
  const openRef = useRef<number | null>(null);
  useEffect(() => {
    openRef.current = printerId;
    return () => {
      openRef.current = null;
    };
  }, [printerId]);

  const loadSnapshot = useCallback(
    (id: number, showErrors = false) =>
      Promise.all([printerApi.printerDetail(id), printerApi.job(id)]).then(
        ([d, raw]) => {
          if (openRef.current !== id) return;
          const j = settleJob(raw, d);
          setError(null);
          setDetail(d);
          setJob(j);
          setPrep(trackPrep(j, d, Date.now()));
          const plan = j && colorPlanOf(j);
          trackSpeed(j, Date.now(), !plan || colorProgress(plan, j, d).done >= plan.changes.length);
          checkPlace(id, {
            online: d.printer.online,
            printing: j !== null && (j.state === "printing" || j.state === "paused" || j.state === "preparing"),
            projectId: j?.projectId ?? null,
          });
          setUpdatedAt(new Date());
          const currentInv = loadSpoolInventory(id);
          const { inventory, changed } = reconcileInventory(currentInv, d, j, Date.now());
          if (changed) saveSpoolInventory(id, inventory);
          setSpoolsState({ printerId: id, inventory });
        },
        (e: unknown) => {
          if (openRef.current === id) handleError(e, !showErrors);
        },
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
    rememberPrinter(printerId);
    void loadSnapshot(printerId);
  }, [phase.kind, printerId, loadSnapshot]);

  // Linked again: the old reason for having no connection goes away now, not at the next round.
  const { linking } = accounts;
  const wasLinking = useRef(false);
  useEffect(() => {
    if (wasLinking.current && !linking && printerId !== null) void loadSnapshot(printerId);
    wasLinking.current = linking;
  }, [linking, printerId, loadSnapshot]);

  const shownDetail = detail && detail.printer.id === printerId ? detail : null;
  const shownJob = job && job.printerId === printerId ? job : null;
  const local = shownDetail?.local;
  const lightOn = local?.lightOn ?? lightSent;
  const activeJob = shownJob && (shownJob.state === "printing" || shownJob.state === "paused" || shownJob.state === "preparing") ? shownJob : null;
  const colorPlan = useMemo(() => (activeJob ? colorPlanOf(activeJob) : null), [activeJob]);
  // The real part, when this job was sent from here: drawn from its own G-code.
  const keptPart = useMemo(() => (activeJob ? partOf(activeJob) : null), [activeJob]);
  const partKey = keptPart && activeJob ? `${activeJob.printerId}:${activeJob.projectId}` : null;
  const [partPaths, setPartPaths] = useState<{ key: string; paths: PreviewPaths } | null>(null);
  useEffect(() => {
    if (!partKey) return;
    let live = true;
    const printer = Number(partKey.split(":")[0]);
    loadPartPaths(printer)
      .then((paths) => live && paths.layers.length > 0 && setPartPaths({ key: partKey, paths }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [partKey]);
  // Its parts, when the printer can leave one out.
  const [printed, setPrinted] = useState<{ key: string; parts: PrintedPart[] } | null>(null);
  const [skipFor, setSkipFor] = useState<string | null>(null);
  useEffect(() => {
    if (!partKey || printerId === null) return;
    let alive = true;
    loadParts(printerId).then(
      (parts) => alive && setPrinted({ key: partKey, parts: Array.isArray(parts) ? parts : [] }),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [partKey, printerId]);
  const parts = printed && printed.key === partKey && printed.parts.length > 1 ? printed.parts : null;
  const shownPart = partPaths && partPaths.key === partKey ? partPaths.paths : null;
  const colors = colorPlan && activeJob && shownDetail ? colorProgress(colorPlan, activeJob, shownDetail) : null;
  const dryingActive = !!shownDetail?.ace.some((b) => b.drying?.active);
  const pollMs = activeJob || dryingActive ? POLL_ACTIVE_MS : POLL_IDLE_MS;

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

  const onUpdateSpoolWeight = useCallback(
    (slot: CloudAceSlot, remainingGrams: number, capacityGrams: number) => {
      if (printerId === null) return;
      const base = loadSpoolInventory(printerId);
      const next = updateSpoolWeight(base, slot, remainingGrams, capacityGrams, Date.now());
      saveSpoolInventory(printerId, next);
      setSpoolsState({ printerId, inventory: next });
    },
    [printerId],
  );

  const lubrication =
    shownDetail && lubeRecord && updatedAt ? lubricationStatus(shownDetail.printer.model, shownDetail.device, lubeRecord, updatedAt.getTime()) : null;
  const saveLube = (record: LubricationRecord) => {
    if (printerId === null) return;
    saveLubrication(printerId, record);
    setLubeState({ printerId, record });
  };
  const onLubricated = () => {
    if (!lubrication || !lubeRecord) return;
    const before = lubeRecord;
    saveLube(markLubricated(before, lubrication.totalHours, Date.now()));
    toast.success(t.printer.workbench.lubrication.doneToast, { action: { label: t.toolbar.undo, onClick: () => saveLube(before) } });
  };
  const onSnoozeLubrication = () => {
    if (!lubrication || !lubeRecord) return;
    saveLube(snoozeLubrication(lubeRecord, lubrication.totalHours, Date.now()));
    toast.success(t.printer.workbench.lubrication.snoozed);
  };

  const profile = state.setup?.machine;
  const ownVolume: [number, number, number] | undefined =
    profile && modelKey(profile.model) === modelKey(shownDetail?.printer.model ?? "") ? [...profile.bedSize, profile.maxHeight] : undefined;

  const axisTab = activeTab === "axis";
  const [machines, setMachines] = useState<MachineInfo[] | null>(null);
  useEffect(() => {
    if (!axisTab || machines) return;
    // Without the list, the size the printer gives still draws a plain plate.
    void api.listPrinters().then(setMachines, () => undefined);
  }, [axisTab, machines]);
  const model = shownDetail?.printer.model ?? "";
  const machine = [profile, ...(machines ?? [])].find((m) => m && modelKey(m.model) === modelKey(model));
  const plateVolume: Volume | null = machine ? [...machine.bedSize, machine.maxHeight] : (shownDetail?.device.buildVolume ?? null);
  const plateModel = bedModelFor(machine ?? { name: model, model, bedPolygon: [] });
  const place = usePlace(printerId);

  /** A Bambu Lab ends its homing over the middle of the plate, not on a corner. */
  const homesOf = (id: number) => {
    const middle: Spot | null = isBambu(id) && plateVolume ? [plateVolume[0] / 2, plateVolume[1] / 2] : null;
    return middle ? { xy: middle, z: middle, ...loadHomes(id) } : loadHomes(id);
  };

  const setPlace = (next: HeadPlace) => {
    if (printerId === null) return;
    keepPlace(printerId, next, shownJob?.projectId ?? null);
  };

  const syncAce = () => {
    if (!shownDetail || !state.setup) return;
    const next = slotsFromAce(shownDetail, state.setup.filaments, state.slots, state.slots[0]?.filament ?? "");
    dispatch({ type: "syncSlots", slots: next });
    const allSlots = shownDetail.ace.flatMap((b) => b.slots);
    toast.success(t.printer.workbench.aceSynced(shownDetail.printer.name, allSlots.filter((s) => s.loaded).length, allSlots.length));
  };

  const resolveLightType = (channel: LightChannelSelection): number | null => {
    if (channel !== "auto") return channel;
    return null;
  };

  const sendLight = async (on: boolean, channel = lightChannel, brightness = lightBrightness) => {
    if (!shownDetail) return;
    try {
      await printerApi.setLight(shownDetail.printer.id, activeJob?.projectId ?? null, on, resolveLightType(channel), brightness);
      setLightOn(on);
      toast.success(t.printer.workbench.lightSent(on));
    } catch (e) {
      handleError(e);
    }
  };

  const toggleLight = async () => {
    await sendLight(!lightOn);
  };

  const onControl = async (control: JobControl) => {
    if (!shownJob || printerId === null) return;
    try {
      await printerApi.control(printerId, shownJob.projectId, control);
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSkipParts = async (ids: number[]): Promise<boolean> => {
    if (printerId === null) return false;
    try {
      await printerApi.skipParts(printerId, ids);
      toast.success(t.printer.skip.done(ids.length));
      await loadSnapshot(printerId);
      return true;
    } catch (e) {
      handleError(e);
      return false;
    }
  };

  const onSpeedMode = async (mode: number) => {
    if (!shownJob || printerId === null) return;
    try {
      await printerApi.setSpeedMode(printerId, shownJob.projectId, mode);
      const { speedUpdated, speedTime, minutesShort } = t.printer.workbench.task;
      const title = speedName(shownJob.speedModes.find((m) => m.mode === mode)?.title ?? String(mode));
      const change = minutesChange(shownJob, mode);
      toast.success(speedUpdated(title), {
        description: change ? (change < 0 ? speedTime.saves : speedTime.costs)(minutesShort(Math.abs(change))) : undefined,
      });
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetTemperature = async (nozzle: number | null, bed: number | null, extruder?: number) => {
    if (printerId === null) return;
    try {
      await printerApi.setTemperature(printerId, nozzle, bed, extruder);
      // "Cool everything" means the chamber too, where it heats.
      if (nozzle === 0 && bed === 0 && shownDetail?.temperatures.chamberLimit) await bambuApi.setTemperature(printerId, { chamber: 0 });
      if (nozzle === 0 && bed === 0) toast.success(t.printer.workbench.thermal.coolDownSent);
      else if (nozzle !== null && bed !== null) toast.success(t.printer.workbench.thermal.presetSent(`${nozzle}°/${bed}°`));
      else if (nozzle !== null) toast.success(t.printer.workbench.thermal.tempSent(t.printer.workbench.thermal.nozzle, nozzle));
      else if (bed !== null) toast.success(t.printer.workbench.thermal.tempSent(t.printer.workbench.thermal.bed, bed));
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetChamber = async (temp: number) => {
    if (printerId === null) return;
    try {
      await bambuApi.setTemperature(printerId, { chamber: temp });
      toast.success(t.printer.workbench.thermal.tempSent(t.bambu.chamber, temp));
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onClearAlerts = async () => {
    if (printerId === null) return;
    try {
      await bambuApi.clearError(printerId);
      toast.success(t.bambu.alerts.cleared);
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetFan = async (speedPct: number, channel: FanChannel) => {
    if (printerId === null) return;
    try {
      await printerApi.setFan(printerId, speedPct, channel);
      toast.success(t.printer.workbench.thermal.fanSent(speedPct));
      if (isBambu(printerId)) await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onMove = async (axis: MoveAxis, direction: MoveDirection, distanceMm: number) => {
    if (printerId === null) return;
    try {
      await printerApi.moveAxis(printerId, axis, direction, distanceMm);
      setPlace(afterMove(keptPlace(printerId), axis, direction, distanceMm, plateVolume, homesOf(printerId)));
      toast.success(t.printer.workbench.axis.moved);
    } catch (e) {
      handleError(e);
    }
  };

  const onHomeAll = async () => {
    if (printerId === null) return;
    try {
      for (const axis of ["xy", "z"] as const) {
        await printerApi.moveAxis(printerId, axis, "home", 0);
        setPlace(afterMove(keptPlace(printerId), axis, "home", 0, plateVolume, homesOf(printerId)));
      }
      toast.success(t.printer.workbench.axis.homed);
    } catch (e) {
      handleError(e);
    }
  };

  const onCorrectPlace = (spot: Spot) => {
    if (printerId === null) return;
    const { place: next, homes } = corrected(keptPlace(printerId), spot, loadHomes(printerId));
    saveHomes(printerId, homes);
    setPlace(next);
  };

  const onDisengage = async () => {
    if (printerId === null) return;
    const choice = await confirm({
      title: t.warnings.disengageTitle,
      description: t.warnings.disengageDesc,
      choices: [
        { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
        { id: "confirm", label: t.warnings.disengageConfirm, variant: "destructive" },
      ],
    });
    if (choice !== "confirm") return;
    try {
      await printerApi.disengageMotors(printerId);
      forgetPlace(printerId);
      toast.success(t.printer.workbench.axis.disengaged);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetSlot = async (boxId: number, localIndex: number, material: string, color: [number, number, number]) => {
    if (printerId === null) return;
    try {
      await printerApi.setAceSlot(printerId, boxId, localIndex, material, color);
      toast.success(t.printer.workbench.ace.slotSaved(localIndex + 1));
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetAutoFeed = async (boxId: number, enabled: boolean) => {
    if (printerId === null) return;
    try {
      await printerApi.setAceAutoFeed(printerId, boxId, enabled);
      toast.success(t.printer.workbench.ace.autoFeedSent(enabled));
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetDrying = async (boxId: number, active: boolean, targetTemp: number, durationMinutes: number) => {
    if (printerId === null) return;
    try {
      await printerApi.setDrying(printerId, boxId, active, targetTemp, durationMinutes);
      toast.success(active ? t.printer.workbench.ace.drying.started(targetTemp, Math.round(durationMinutes / 60)) : t.printer.workbench.ace.drying.stopped);
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onRefreshAce = async () => {
    if (printerId === null) return;
    try {
      await printerApi.refreshAce(printerId);
      toast.success(t.printer.workbench.ace.sensorsRefreshed);
    } catch (e) {
      handleError(e);
    }
  };

  const onFeedSlot = async (boxId: number, localIndex: number) => {
    if (printerId === null) return;
    try {
      await printerApi.aceFeedFilament(printerId, boxId, localIndex, "feed");
      toast.success(t.printer.workbench.ace.feedSent(localIndex + 1));
    } catch (e) {
      handleError(e);
    }
  };

  const onRetractAce = async (boxId: number) => {
    if (printerId === null) return;
    try {
      await printerApi.aceFeedFilament(printerId, boxId, -1, "retract");
      toast.success(t.printer.workbench.ace.retractSent);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetAiSettings = async (settings: AiSettingsInput) => {
    if (printerId === null) return;
    try {
      await printerApi.setAiSettings(printerId, settings);
      toast.success(t.printer.workbench.settings.ai.saved);
    } catch (e) {
      handleError(e);
    }
  };

  const onRenamePrinter = async (name: string) => {
    if (printerId === null) return;
    try {
      const updatedName = await printerApi.renamePrinter(printerId, name);
      setPrinters((prev) => prev?.map((p) => (p.id === printerId ? { ...p, name: updatedName } : p)) ?? null);
      setDetail((prev) => (prev && prev.printer.id === printerId ? { ...prev, printer: { ...prev.printer, name: updatedName } } : prev));
      toast.success(t.printer.workbench.settings.identity.renamed(updatedName));
    } catch (e) {
      handleError(e);
    }
  };

  const onUpdatePrinterFirmware = async (currentVersion: string) => {
    if (printerId === null) return;
    const targetName = shownDetail?.printer.name ?? t.nav.printer;
    const choice = await confirm({
      title: t.warnings.firmwareTitle(targetName),
      description: t.warnings.firmwareDesc,
      choices: [
        { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
        { id: "update", label: t.warnings.firmwareConfirm, variant: "default" },
      ],
    });
    if (choice !== "update") return;
    try {
      await printerApi.updatePrinterFirmware(printerId, currentVersion);
      toast.success(t.printer.workbench.settings.identity.updatingPrinter);
    } catch (e) {
      handleError(e);
    }
  };

  const onUpdateAceFirmware = async (boxId: number, name: string) => {
    if (printerId === null) return;
    const choice = await confirm({
      title: t.warnings.firmwareTitle(name),
      description: t.warnings.firmwareDesc,
      choices: [
        { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
        { id: "update", label: t.warnings.firmwareConfirm, variant: "default" },
      ],
    });
    if (choice !== "update") return;
    try {
      await printerApi.updateAceFirmware(printerId, boxId);
      toast.success(t.printer.workbench.settings.identity.updatingAce(name));
    } catch (e) {
      handleError(e);
    }
  };

  const handleBrixAction = async (action: BrixActionId) => {
    switch (action) {
      case "checkBed":
        setActiveTab("overview");
        setBedOpen(true);
        return;
      case "openCamera":
        setActiveTab("overview");
        setOpenSignal((n) => n + 1);
        return;
      case "startRecommendedDry": {
        // `null` is a box that only stores the spools.
        const box = shownDetail?.ace.find((b) => b.dryMax !== null);
        if (!box) return;
        const rec = recommendDrying(box.slots);
        setActiveTab("ace");
        await onSetDrying(box.id, true, Math.min(rec.temp, box.dryMax ?? rec.temp), rec.hours * 60);
        return;
      }
      case "preheatPla":
        setActiveTab("thermal");
        await onSetTemperature(210, 60);
        return;
      case "preheatPetg":
        setActiveTab("thermal");
        await onSetTemperature(240, 75);
        return;
      case "coolDown":
        setActiveTab("thermal");
        await onSetTemperature(0, 0);
        return;
      case "toggleLight":
        await toggleLight();
        return;
      case "silentMode": {
        const silent = shownJob?.speedModes.find((m) => m.title.toLowerCase().includes("silen") || m.mode === 1);
        if (silent) await onSpeedMode(silent.mode);
        return;
      }
      case "homeAll":
        setActiveTab("axis");
        await onHomeAll();
        return;
      case "syncAce":
        syncAce();
        return;
      case "openLubrication":
        setActiveTab("device");
        return;
    }
  };

  // Signed-out / desktop-only view
  if (!desktop || phase.kind === "signedOut") {
    return (
      <EmptyStage
        figure={<ThemedArt light={printerArtLight} dark={printerArtDark} className="max-h-full w-auto rounded-3xl" />}
        title={t.printer.workbench.signedOutTitle}
        body={desktop ? t.printer.workbench.signedOutBody : t.printer.workbench.desktopOnly}
        error={error}
      >
        {desktop && (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button className={cn("h-11 rounded-xl px-5 text-base", primaryBtn)} onClick={() => accounts.setOpen(true)}>
              {t.printer.workbench.openAccounts}
            </Button>
            <Button variant="ghost" className="glass h-11 rounded-xl px-5 text-base text-foreground hover:bg-accent" onClick={() => accounts.setLinking(true)}>
              {t.printer.workbench.openBambu}
            </Button>
          </div>
        )}
      </EmptyStage>
    );
  }

  if (phase.kind === "checking" || (printers === null && !error)) {
    return (
      <motion.div {...tabPanelTransition} className="flex h-full items-center justify-center p-8">
        <BrixellLogoLoader size={64} label={t.printer.loadingPrinters} />
      </motion.div>
    );
  }

  if (printers && printers.length === 0) {
    return (
      <EmptyStage
        figure={<PrinterFigure photo={printerPhoto(state.setup?.machine.model)} colors={state.slots.map((s) => s.color)} className="max-h-full w-auto" />}
        title={t.printer.workbench.noPrintersTitle}
        body={t.printer.noPrinters}
      >
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button variant="ghost" className="glass h-10 rounded-xl px-4 text-foreground hover:bg-accent" onClick={checkAuth}>
            {t.printer.refresh}
          </Button>
          <Button variant="ghost" className="glass h-10 rounded-xl px-4 text-foreground hover:bg-accent" onClick={() => accounts.setLinking(true)}>
            {t.printer.workbench.openBambu}
          </Button>
        </div>
      </EmptyStage>
    );
  }

  const online = shownDetail?.printer.online ?? false;
  const readOnly = local?.control === "readOnly";
  /** Whether an order has any chance: the light and the camera only need it online. */
  const obeys = online && !readOnly;
  const stageText = shownJob?.stage && busyStates.has(shownJob.state) ? t.bambu.stage[shownJob.stage] : undefined;
  const busy = !!shownDetail && (shownDetail.printer.busy || !!activeJob);
  const timeText = updatedAt?.toLocaleTimeString(getLocale(), { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const preparing = activeJob?.state === "preparing";
  const stateText = !online
    ? t.printer.offline
    : preparing
      ? t.printer.jobState.preparing
      : activeJob?.state === "paused"
        ? t.printer.jobState.paused
        : busy
          ? t.printer.busy
          : t.printer.online;
  const jobBadge = preparing
    ? stageText
      ? stageText
      : prep?.stage
        ? t.printer.prep.now[prep.stage]
        : t.printer.jobState.preparing
    : activeJob && activeJob.currentLayer !== null && activeJob.totalLayers !== null
      ? `${activeJob.progress}% · ${activeJob.currentLayer}/${activeJob.totalLayers}`
      : activeJob
        ? `${activeJob.progress}%`
        : undefined;

  // The left one first, as they sit on the printer.
  const nozzles: NozzleReading[] = [...(shownDetail?.temperatures.nozzles ?? [])].sort((a, b) => b.id - a.id);
  const allSlots = shownDetail?.ace.flatMap((b) => b.slots) ?? [];
  const nozzleTarget = shownDetail
    ? preparing
      ? shownDetail.temperatures.targetNozzle || activeJob?.targetNozzleTemp
      : (activeJob?.targetNozzleTemp ?? shownDetail.temperatures.targetNozzle)
    : null;
  const bedTarget = shownDetail ? activeJob?.targetBedTemp || shownDetail.temperatures.targetBed : null;
  const feedingSlot = activeJob ? shownDetail?.ace.map((box) => box.slots[box.loadedSlot ?? -1]).find(Boolean) : undefined;
  const stageColor = rgbCss((feedingSlot ?? allSlots.find((sl) => sl.loaded))?.color ?? [59, 130, 246]);
  const openThermal = () => setActiveTab("thermal");
  // Out of a print the Anycubic cloud does not say how fast the fan turns.
  const fanSpeed = local?.fans.part ?? activeJob?.fanSpeed ?? null;
  // The spool in use; at rest, the one that ends first.
  const spoolLeft = (slot: CloudAceSlot) => {
    const entry = activeSpools[String(slot.index)];
    const capacity = entry?.capacityGrams ?? DEFAULT_CAPACITY_GRAMS;
    const grams = entry?.remainingGrams ?? capacity;
    return { slot, grams, fill: spoolFillLevel(grams, capacity) };
  };
  const gaugeSlot = feedingSlot
    ? spoolLeft(feedingSlot)
    : allSlots
        .filter((s) => s.loaded)
        .map(spoolLeft)
        .sort((a, b) => a.fill.ratio - b.fill.ratio)[0];
  const lowSpoolCount = allSlots.filter((s) => {
    if (!s.loaded) return false;
    const entry = activeSpools[String(s.index)];
    if (!entry) return false;
    return spoolFillLevel(entry.remainingGrams, entry.capacityGrams).status !== "ok";
  }).length;

  const normalizedQuery = foldText(navQuery.trim());
  const visibleGroups = normalizedQuery
    ? NAV_GROUPS.map((group) => {
        const groupMatch = foldText(t.printer.workbench.groups[group.groupKey]).includes(normalizedQuery);
        return {
          ...group,
          items: group.items
            .map((item) => {
              const tabMatch = groupMatch || foldText(t.printer.workbench.tabs[item.id]).includes(normalizedQuery);
              const subMatches = matchTabSubFeatures(item.id, navQuery);
              if (!tabMatch && subMatches.length === 0) return null;
              return { ...item, subMatches };
            })
            .filter((x): x is { id: SideTab; subMatches: WorkbenchFeature[] } => x !== null),
        };
      }).filter((g) => g.items.length > 0)
    : NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.map((item) => ({ ...item, subMatches: [] as WorkbenchFeature[] })),
      }));

  const firstMatchedTab = visibleGroups[0]?.items[0]?.id ?? null;
  const activePrinter = shownDetail?.printer ?? printers?.find((p) => p.id === printerId) ?? printers?.[0] ?? null;
  const printerName = activePrinter?.name ?? t.printer.workbench.title;
  const activeModel = activePrinter?.model ?? state.setup?.machine.model;
  const activePhoto = printerPhoto(activeModel);
  const slotColors = allSlots.slice(0, 4).map((s) => `rgb(${s.color[0]}, ${s.color[1]}, ${s.color[2]})`);

  const degrees = (v: number | null | undefined) => (v == null ? "—" : `${v}°`);
  const navNow: Partial<Record<SideTab, React.ReactNode>> = !shownDetail
    ? {}
    : {
        overview: activeJob && !preparing ? `${activeJob.progress}%` : undefined,
        ace:
          allSlots.length > 0 ? (
            <span className="flex -space-x-1">
              {allSlots.slice(0, 6).map((s) => (
                <span
                  key={s.index}
                  className={cn("size-3.5 rounded-full shadow-[inset_0_0_0_1px_var(--input)] ring-2 ring-popover", !s.loaded && "bg-foreground/15")}
                  style={s.loaded ? { backgroundColor: rgbCss(s.color) } : undefined}
                />
              ))}
            </span>
          ) : undefined,
        brix: <BrixFace size={26} />,
        thermal: online ? `${degrees(nozzles.find((n) => n.active)?.temp ?? shownDetail.temperatures.nozzle)} · ${degrees(shownDetail.temperatures.bed)}` : undefined,
      };

  /** Filaments or the steps before the print: what goes beside the camera on an ultrawide, and under it elsewhere. */
  const hasSideColumn = allSlots.length > 0 || activeJob?.state === "preparing";
  // The overview grows with the window until the camera fills its height; the other tabs are lists, which read worse when stretched.
  const width =
    activeTab !== "overview"
      ? "max-w-[1240px]"
      : hasSideColumn
        ? "max-w-[max(1240px,calc((100dvh-424px)*16/9+400px))] ultrawide:max-w-[calc((100dvh-184px)*16/9+976px)]"
        : "max-w-[max(1240px,calc((100dvh-184px)*16/9+400px))]";

  const handleSelectSubFeature = (feat: WorkbenchFeature) => {
    setActiveTab(feat.tab);
    if (feat.id === "bedCheck" && online) {
      setBedOpen(true);
    } else if (feat.id === "camera" && online) {
      setOpenSignal((n) => n + 1);
    }
  };

  return (
    <TabsPrimitive.Root
      orientation="vertical"
      value={activeTab}
      onValueChange={(v) => setActiveTab(v as SideTab)}
      className="grid h-full min-h-0 grid-cols-[264px_minmax(0,1fr)] max-[860px]:grid-cols-1 max-[860px]:grid-rows-[auto_minmax(0,1fr)]"
    >
      <nav
        aria-label={t.printer.workbench.title}
        className="glass-dense m-2.5 mr-0 flex min-h-0 flex-col gap-4 rounded-[22px] bg-popover! p-3 max-[860px]:mr-2.5 max-[860px]:mb-0"
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3 px-1 pt-1">
            {/* Only a photo: the drawing used without one says nothing at this size. */}
            {activePhoto && (
              <span className="flex size-13 shrink-0 items-center justify-center rounded-2xl bg-foreground/[0.05] p-1">
                <PrinterFigure photo={activePhoto} colors={slotColors} className="max-h-full max-w-full drop-shadow-md" decorative />
              </span>
            )}
            <div className="min-w-0 flex-1">
              {printers && printers.length > 1 ? (
                <Select value={printerId === null ? undefined : String(printerId)} onValueChange={(v) => setPrinterId(Number(v))}>
                  <SelectTrigger size="sm" aria-label={t.printer.workbench.title} className={cn("w-full font-semibold", pillSelectTrigger)}>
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
                <h1 className="truncate text-base leading-tight font-semibold tracking-[-0.02em]" title={printerName}>
                  {printerName}
                </h1>
              )}
              {shownDetail && (
                <p className="mt-0.5 flex items-center gap-2 text-sm text-muted-foreground">
                  <StatusDot tone={!online ? "off" : activeJob?.state === "paused" ? "warn" : "ok"} />
                  <span className="truncate">{stateText}</span>
                </p>
              )}
            </div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={navQuery}
              onChange={(e) => setNavQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && firstMatchedTab) {
                  e.preventDefault();
                  setActiveTab(firstMatchedTab);
                }
              }}
              placeholder={t.printer.workbench.searchPlaceholder}
              aria-label={t.printer.workbench.searchPlaceholder}
              className="h-9 w-full rounded-full border border-transparent bg-foreground/[0.05] pr-8 pl-9 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.08] focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-search-cancel-button]:hidden"
            />
            {navQuery.trim().length > 0 && (
              <button
                type="button"
                aria-label={t.printer.workbench.clearSearch}
                onClick={() => setNavQuery("")}
                className="absolute top-1/2 right-2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            )}
          </div>
        </div>

        <LayoutGroup id="printer-workbench-nav">
          <TabsPrimitive.List className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto max-[860px]:flex-row max-[860px]:overflow-x-auto">
            {visibleGroups.map(({ groupKey, items }, groupIndex) => (
              <div key={groupKey} className="flex flex-col gap-0.5 max-[860px]:flex-row">
                {groupIndex > 0 && (
                  <span className="px-3.5 pt-4 pb-1.5 text-xs font-medium text-muted-foreground max-[860px]:hidden">
                    {t.printer.workbench.groups[groupKey]}
                  </span>
                )}
                {items.map(({ id, subMatches }) => (
                  <div key={id} className="flex flex-col gap-0.5">
                    <TabsPrimitive.Trigger
                      value={id}
                      className="relative flex h-10 w-full items-center justify-between gap-2.5 rounded-2xl px-3.5 text-sm text-foreground/75 transition-colors outline-none hover:bg-foreground/[0.05] hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=active]:font-semibold data-[state=active]:text-foreground max-[860px]:w-auto max-[860px]:shrink-0"
                    >
                      {activeTab === id && <ActivePill layoutId="printer-workbench-pill" variant="nav" className="rounded-2xl border-transparent dark:border-transparent" />}
                      <span className="relative z-10 line-clamp-2 min-w-0 text-left leading-tight">{t.printer.workbench.tabs[id]}</span>
                      {id === "ace" && lowSpoolCount > 0 && (
                        <span className="relative z-10 ml-auto size-2 shrink-0 rounded-full bg-amber-500" aria-label={`${lowSpoolCount}`} />
                      )}
                      {/* What is going on there, so most answers need no click. */}
                      <span aria-hidden="true" className="relative z-10 flex shrink-0 items-center text-xs font-normal text-muted-foreground tabular-nums max-[860px]:hidden">
                        {navNow[id]}
                      </span>
                      {id === "device" && shownDetail?.device.firmwareUpdateAvailable && (
                        <span className="relative z-10 size-2 shrink-0 rounded-full bg-primary" />
                      )}
                    </TabsPrimitive.Trigger>

                    {normalizedQuery && subMatches.length > 0 && (
                      <motion.div
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.18, ease: BRIXELL_EASE }}
                        className="ml-4 flex flex-col gap-0.5 border-l border-border/80 py-0.5 pl-2.5 max-[860px]:hidden"
                      >
                        {subMatches.map((feat) => (
                          <button
                            key={feat.id}
                            type="button"
                            onClick={() => handleSelectSubFeature(feat)}
                            className="flex h-7 w-full items-center rounded-lg px-2 text-left text-xs text-muted-foreground transition-colors outline-none hover:bg-accent/50 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            <span className="truncate">{t.printer.workbench.subFeatures[feat.id]}</span>
                          </button>
                        ))}
                      </motion.div>
                    )}
                  </div>
                ))}
              </div>
            ))}
            {visibleGroups.length === 0 && <p className="px-2.5 py-2 text-xs text-muted-foreground">{t.launcher.empty}</p>}
          </TabsPrimitive.List>
        </LayoutGroup>
      </nav>

      <div className="flex min-h-0 flex-col">
        <header className={cn("mx-auto flex min-h-16 w-full flex-wrap items-end justify-between gap-2.5 px-8 pt-6", width)}>
          <h2 className="text-2xl leading-none font-semibold tracking-[-0.03em]">{t.printer.workbench.tabs[activeTab]}</h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {timeText && (
              <span className="mr-1.5 text-xs text-muted-foreground tabular-nums max-[720px]:hidden">{t.printer.workbench.updatedAt(timeText)}</span>
            )}
            {shownDetail && shownDetail.ace.length > 0 && state.setup && (activeTab === "overview" || activeTab === "ace") && (
              <Hint label={t.printer.workbench.syncAceHint}>
                <Button size="sm" variant="ghost" className={pillBtn()} onClick={syncAce}>
                  {t.printer.workbench.syncAce}
                </Button>
              </Hint>
            )}
            {shownDetail && shownDetail.features.light !== false && (
              <Hint label={lightOn ? t.printer.workbench.lightOff : t.printer.workbench.lightOn}>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={!online}
                  className={pillBtn(lightOn ? "active" : "default")}
                  aria-label={lightOn ? t.printer.workbench.lightOff : t.printer.workbench.lightOn}
                  onClick={() => void toggleLight()}
                >
                  <Lightbulb className={lightOn ? "fill-current" : ""} />
                </Button>
              </Hint>
            )}
            <Hint label={t.printer.refresh}>
              <Button
                size="icon-sm"
                variant="ghost"
                className={pillBtn()}
                aria-label={t.printer.refresh}
                disabled={printerId === null || refreshing}
                onClick={manualRefresh}
              >
                <RefreshCw className={refreshing ? "animate-spin" : ""} />
              </Button>
            </Hint>
          </div>
        </header>

        <ScrollArea className="min-h-0 flex-1">
          <div className={cn("mx-auto flex w-full flex-col gap-5 px-8 pt-5 pb-10", width)}>
            {error && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-destructive/40 px-3.5 py-2 text-sm text-destructive"
              >
                <p className="min-w-[16rem] flex-1">{error}</p>
                {linkAgainFor === error && (
                  <Button size="sm" variant="outline" className="text-foreground" onClick={() => accounts.setLinking(true)}>
                    {t.bambu.link.again}
                  </Button>
                )}
              </div>
            )}

            {!shownDetail && !error && (
              <div className="flex min-h-[45dvh] items-center justify-center">
                <BrixellLogoLoader size={56} label={t.printer.loadingPrinters} />
              </div>
            )}

            {shownDetail && !online && !local && (
              <p role="status" className="rounded-xl border border-border px-3.5 py-2.5 text-sm text-muted-foreground">
                {t.printer.offlineBlock(shownDetail.printer.name)}
              </p>
            )}
            {local && !online && <ConnectionNotice problem={local.problem} onLinkAgain={() => accounts.setLinking(true)} />}
            {local && online && readOnly && <ReadOnlyNotice />}
            {local && online && local.alerts.length > 0 && <AlertsCard alerts={local.alerts} onClear={onClearAlerts} canClear={obeys} />}

            {shownDetail && (
              <>
                <TabsPrimitive.Content value="overview" className="outline-none">
                  <motion.div {...tabPanelTransition} className="flex flex-col gap-4">
                    {lubrication?.notify && (
                      <LubricationNotice status={lubrication} printing={!!activeJob} onOpen={() => setActiveTab("device")} onSnooze={onSnoozeLubrication} />
                    )}

                    <div
                      className={cn(
                        "grid grid-cols-[minmax(0,1fr)_320px] items-stretch gap-4 max-[1040px]:grid-cols-1",
                        hasSideColumn && "ultrawide:grid-cols-[minmax(0,1fr)_minmax(340px,440px)_minmax(340px,440px)]",
                      )}
                    >
                      {/* On an ultrawide the camera takes the whole height and what sits under it moves to a column of its own. */}
                      <div className={cn("flex min-w-0 flex-col gap-4", hasSideColumn && "ultrawide:contents")}>
                        <Rise order={1} className="min-w-0">
                          <CameraPanel
                            printerId={shownDetail.printer.id}
                            online={online}
                            supported={shownDetail.features.camera}
                            lightOn={lightOn}
                            onToggleLight={toggleLight}
                            onCheckBed={() => setBedOpen(true)}
                            paused={bedOpen}
                            openSignal={openSignal}
                            jobBadge={jobBadge}
                            poster={
                              activeJob && shownPart && keptPart ? (
                                <Suspense fallback={null}>
                                  <LivePart
                                    paths={shownPart}
                                    upTo={printedLayer(activeJob, shownPart.layers.length)}
                                    slotColors={keptPart.colors}
                                    nozzleColor={stageColor}
                                  />
                                </Suspense>
                              ) : activeJob?.imageUrl ? (
                                <PrintStage
                                  progress={activeJob.progress}
                                  imageUrl={activeJob.imageUrl}
                                  color={stageColor}
                                  state={activeJob.state as "printing" | "paused" | "preparing"}
                                  className="size-full bg-transparent"
                                />
                              ) : undefined
                            }
                            tall={!!activeJob}
                            overlay={
                              activeJob ? (
                                <JobOverlay
                                  job={activeJob}
                                  prep={prep}
                                  colors={colors}
                                  stage={stageText}
                                  color={stageColor}
                                  canControl={!readOnly}
                                  onControl={onControl}
                                  onSpeedMode={onSpeedMode}
                                  onSkipPart={parts ? () => setSkipFor(partKey) : undefined}
                                />
                              ) : undefined
                            }
                            canCheckBed={!local}
                            unavailableText={local?.cameraOff ? t.bambu.camera.off : undefined}
                          />
                        </Rise>
                        {hasSideColumn && (
                          <div className="flex min-w-0 flex-col gap-4 ultrawide:col-start-3 ultrawide:row-start-1">
                          {activeJob?.state === "preparing" && (
                            <Rise order={2}>
                              <section className={cn(panel, "p-5")}>
                                <PrepSteps prep={prep} printMinutes={activeJob.remainingMinutes} />
                              </section>
                            </Rise>
                          )}
                          {allSlots.length > 0 && (
                            <Rise order={3} className="ultrawide:flex-1">
                              <section className={cn(panel, "flex h-full flex-col px-5 pt-4 pb-5")}>
                                <div className="mb-3 flex items-center justify-between gap-2">
                                  <h3 className="text-sm font-medium">{t.printer.workbench.ace.title}</h3>
                                  <Button size="sm" variant="ghost" className="-my-1.5 -mr-2" onClick={() => setActiveTab("ace")}>
                                    {t.printer.workbench.ace.manage}
                                  </Button>
                                </div>
                                <div className="grid flex-1 grid-cols-4 content-center gap-1 max-[720px]:grid-cols-2 ultrawide:grid-cols-2 ultrawide:gap-y-4">
                                  {allSlots.slice(0, 8).map((slot, order) => {
                                    const feeding = !!activeJob && shownDetail.ace.some((box) => box.slots[box.loadedSlot ?? -1]?.index === slot.index);
                                    const tracked = activeSpools[String(slot.index)];
                                    const cap = tracked?.capacityGrams ?? DEFAULT_CAPACITY_GRAMS;
                                    const rem = tracked?.remainingGrams ?? cap;
                                    const fill = spoolFillLevel(rem, cap);
                                    const tone =
                                      fill.status === "critical" || fill.status === "empty"
                                        ? "text-destructive"
                                        : fill.status === "low"
                                          ? "text-amber-700 dark:text-amber-300"
                                          : "text-muted-foreground";
                                    return (
                                      <button
                                        key={slot.index}
                                        type="button"
                                        onClick={() => setActiveTab("ace")}
                                        style={{ animationDelay: `${380 + order * 60}ms` }}
                                        className="plate-tile group flex flex-col items-center gap-2.5 rounded-2xl px-2 py-3 text-center transition-colors duration-200 outline-none hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring"
                                      >
                                        <span className="block ultrawide:[zoom:1.5]">
                                          <FilamentSpool
                                            color={slot.color}
                                            material={slot.material}
                                            loaded={slot.loaded}
                                            feeding={feeding}
                                            remainingGrams={rem}
                                            capacityGrams={cap}
                                            size={84}
                                          />
                                        </span>
                                        <span className="text-sm">
                                          {slot.loaded ? (
                                            <>
                                              <span className="font-medium">{slot.material || (local ? "?" : "PLA")}</span>{" "}
                                              <span className={cn("font-num whitespace-nowrap", tone)}>{formatGrams(rem)}</span>
                                              <span className={cn("block h-4 text-xs text-primary", !feeding && "invisible")}>
                                                {t.printer.workbench.ace.feeding}
                                              </span>
                                            </>
                                          ) : (
                                            <span className="text-muted-foreground">{t.printer.workbench.ace.empty}</span>
                                          )}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </section>
                            </Rise>
                          )}
                          </div>
                        )}
                      </div>

                      <Rise order={2} className={cn(panel, "flex min-w-0 flex-col divide-y divide-border overflow-hidden", hasSideColumn && "ultrawide:col-start-2 ultrawide:row-start-1")}>
                        {!activeJob && (
                          <div>
                            <CurrentTaskCard
                              job={shownJob}
                              prep={prep}
                              colors={colors}
                              online={online}
                              busy={busy}
                              canControl={!readOnly}
                              stage={stageText}
                              onControl={onControl}
                              onSpeedMode={onSpeedMode}
                              onGoPrepare={() => dispatch({ type: "setView", view: "prepare" })}
                            />
                          </div>
                        )}

                        <section aria-labelledby="printer-now" className="flex flex-1 flex-col gap-3 px-3 pt-5 pb-3">
                          <h3 id="printer-now" className="px-2 text-sm font-medium">
                            {t.printer.workbench.now}
                          </h3>
                          <div className="grid flex-1 grid-cols-2 content-center gap-x-1 gap-y-2 max-[1040px]:grid-cols-4 max-[720px]:grid-cols-2">
                            {nozzles.length > 0 ? (
                              nozzles.map((n) => (
                                <HeatGauge
                                  key={n.id}
                                  kind="nozzle"
                                  label={t.bambu.nozzle[n.id] ?? ""}
                                  current={n.temp}
                                  target={n.target}
                                  max={320}
                                  sub={targetText(n.target, false)}
                                  mark={n.active ? t.bambu.nozzleInUse : undefined}
                                  onOpen={openThermal}
                                />
                              ))
                            ) : (
                              <HeatGauge
                                kind="nozzle"
                                label={t.printer.workbench.thermal.nozzle}
                                current={shownDetail.temperatures.nozzle}
                                target={nozzleTarget}
                                max={320}
                                sub={targetText(nozzleTarget, !!activeJob)}
                                onOpen={openThermal}
                              />
                            )}
                            <HeatGauge
                              kind="bed"
                              label={t.printer.workbench.thermal.bed}
                              current={shownDetail.temperatures.bed}
                              target={bedTarget}
                              max={120}
                              sub={targetText(bedTarget, !!activeJob)}
                              onOpen={openThermal}
                            />
                            {shownDetail.temperatures.chamber != null && (
                              <HeatGauge
                                kind="chamber"
                                label={t.bambu.chamber}
                                current={shownDetail.temperatures.chamber}
                                target={shownDetail.temperatures.targetChamber}
                                max={65}
                                sub={shownDetail.temperatures.chamberLimit ? targetText(shownDetail.temperatures.targetChamber, false) : "\u00a0"}
                                onOpen={openThermal}
                              />
                            )}
                            <FanGauge speed={fanSpeed} onOpen={openThermal} />
                            {gaugeSlot && (
                              <SpoolGauge
                                color={rgbCss(gaugeSlot.slot.color)}
                                percent={gaugeSlot.fill.percent}
                                feeding={activeJob?.state === "printing" && feedingSlot === gaugeSlot.slot}
                                sub={`${gaugeSlot.slot.material || (local ? "?" : "PLA")} · ${formatGrams(gaugeSlot.grams)}`}
                                onOpen={() => setActiveTab("ace")}
                              />
                            )}
                          </div>
                        </section>

                        {activeJob && (
                          <div className="flex flex-col gap-4 p-5">
                            <span className="flex items-baseline justify-between gap-2 text-sm font-medium">
                              {t.printer.workbench.task.title}
                              {feedingSlot && (
                                <span className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
                                  <span className="size-2 rounded-full" style={{ backgroundColor: stageColor }} />
                                  {feedingSlot.material || "PLA"}
                                </span>
                              )}
                            </span>
                            <dl className="grid grid-cols-2 gap-3 text-sm">
                              <div>
                                <dt className="text-xs text-muted-foreground">{t.printer.workbench.task.elapsed}</dt>
                                <dd className="mt-0.5 font-num">
                                  {activeJob.elapsedMinutes !== null ? t.printer.workbench.task.minutesShort(activeJob.elapsedMinutes) : "—"}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-xs text-muted-foreground">{t.printer.workbench.task.filament}</dt>
                                <dd className="mt-0.5 font-num">
                                  {activeJob.filamentUsedMm !== null
                                    ? `${(activeJob.filamentUsedMm / 1000).toLocaleString(getLocale(), { maximumFractionDigits: 1 })} m`
                                    : "—"}
                                </dd>
                              </div>
                            </dl>
                            {colors && <ColorChanges progress={colors} />}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => setActiveTab("brix")}
                          className={cn(
                            "flex w-full items-center gap-3 px-5 py-4 text-left transition-colors outline-none hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring",
                          )}
                        >
                          <BrixFace size={32} live />
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium">{t.printer.workbench.copilot.ask}</span>
                            <span className="block text-xs text-pretty text-muted-foreground">
                              {(bedCheck && bedReportText(bedCheck)) ?? t.printer.workbench.copilot.subtitle}
                            </span>
                          </span>
                          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                        </button>
                      </Rise>
                    </div>

                    {parts && activeJob && skipFor === partKey && (
                      <Suspense fallback={null}>
                        <SkipPartsDialog
                          parts={parts}
                          skipped={activeJob.skipped ?? []}
                          bed={[shownDetail.device.buildVolume?.[0] ?? 260, shownDetail.device.buildVolume?.[1] ?? 260]}
                          fromHere={printerApi.canSkipParts(activeJob.printerId) && !readOnly}
                          bambu={isBambu(activeJob.printerId)}
                          onSkip={onSkipParts}
                          onClose={() => setSkipFor(null)}
                        />
                      </Suspense>
                    )}

                    {bedOpen && (
                      <Suspense fallback={null}>
                        <BedCheckDialog printer={shownDetail} onClose={() => setBedOpen(false)} onReport={setBedCheck} />
                      </Suspense>
                    )}
                  </motion.div>
                </TabsPrimitive.Content>

                <TabsPrimitive.Content value="ace" className="outline-none">
                  <motion.div {...tabPanelTransition}>
                    <AcePanel
                      boxes={shownDetail.ace}
                      spools={activeSpools}
                      online={obeys}
                      printing={shownJob?.state === "printing"}
                      onUpdateSpoolWeight={onUpdateSpoolWeight}
                      onSetSlot={onSetSlot}
                      onSetAutoFeed={onSetAutoFeed}
                      onSetDrying={onSetDrying}
                      onRefreshAce={onRefreshAce}
                      onFeedSlot={onFeedSlot}
                      onRetract={onRetractAce}
                    />
                  </motion.div>
                </TabsPrimitive.Content>

                <TabsPrimitive.Content value="brix" className="outline-none">
                  <motion.div {...tabPanelTransition}>
                    <BrixCopilot
                      context={{ detail: shownDetail, job: shownJob, bedCheck, lightOn, spools: activeSpools, lubrication }}
                      busy={busy}
                      onAction={handleBrixAction}
                    />
                  </motion.div>
                </TabsPrimitive.Content>

                <TabsPrimitive.Content value="thermal" className="outline-none">
                  <motion.div {...tabPanelTransition}>
                    <ThermalFanCard
                      temperatures={shownDetail.temperatures}
                      jobTargetNozzle={shownJob?.targetNozzleTemp ?? null}
                      jobTargetBed={shownJob?.targetBedTemp ?? null}
                      jobFanSpeed={shownJob?.fanSpeed ?? null}
                      online={obeys}
                      fans={local?.fans}
                      onSetTemperature={onSetTemperature}
                      onSetChamber={onSetChamber}
                      onSetFan={onSetFan}
                    />
                  </motion.div>
                </TabsPrimitive.Content>

                <TabsPrimitive.Content value="axis" className="outline-none">
                  <motion.div {...tabPanelTransition}>
                    <AxisControlCard
                      key={shownDetail.printer.id}
                      online={online}
                      lockedText={readOnly ? t.bambu.lockedAxis : undefined}
                      busy={busy}
                      volume={plateVolume}
                      bed={plateModel}
                      place={place}
                      onMove={onMove}
                      onHomeAll={onHomeAll}
                      onDisengage={onDisengage}
                      onCorrect={onCorrectPlace}
                    />
                  </motion.div>
                </TabsPrimitive.Content>

                <TabsPrimitive.Content value="settings" className="outline-none">
                  <motion.div {...tabPanelTransition}>
                    <PrinterSettingsCard
                      key={shownDetail.printer.id}
                      detail={shownDetail}
                      online={obeys}
                      lightReady={online}
                      lightOn={lightOn}
                      lightChannel={lightChannel}
                      lightBrightness={lightBrightness}
                      onSetLight={sendLight}
                      onChangeLightChannel={setLightChannel}
                      onChangeLightBrightness={setLightBrightness}
                      onSetAiSettings={onSetAiSettings}
                      onSetAutoFeed={onSetAutoFeed}
                      onRefreshAce={onRefreshAce}
                      onRetractAce={onRetractAce}
                      onRenamePrinter={onRenamePrinter}
                      onUpdatePrinterFirmware={onUpdatePrinterFirmware}
                      onUpdateAceFirmware={onUpdateAceFirmware}
                    />
                  </motion.div>
                </TabsPrimitive.Content>

                <TabsPrimitive.Content value="device" className="outline-none">
                  <motion.div {...tabPanelTransition}>
                    <DeviceInfoCard
                      printer={shownDetail.printer}
                      device={shownDetail.device}
                      volume={ownVolume}
                      figure={<PrinterFigure photo={activePhoto} colors={slotColors} className="max-h-56 w-auto" decorative />}
                      onOpenUpdate={() => setActiveTab("settings")}
                    >
                      {lubeRecord && tracksLubrication(shownDetail.printer.model) && (
                        <LubricationCard
                          model={shownDetail.printer.model}
                          status={lubrication}
                          busy={busy}
                          onDone={onLubricated}
                          onIntervalChange={(everyHours) => saveLube({ ...lubeRecord, everyHours })}
                        />
                      )}
                    </DeviceInfoCard>
                  </motion.div>
                </TabsPrimitive.Content>
              </>
            )}
          </div>
        </ScrollArea>
      </div>
    </TabsPrimitive.Root>
  );
}

/** The printer's product photo; without one, the drawing with the colors loaded in the ACE. */
function PrinterFigure({
  photo,
  colors,
  className,
  decorative = false,
}: {
  photo: ReturnType<typeof printerPhoto>;
  colors: string[];
  className?: string;
  decorative?: boolean;
}) {
  if (!photo) return <PrinterArt slots={colors.length > 0 ? colors : undefined} className={cn("h-full", className)} />;
  return <img src={photo.src} alt={decorative ? "" : photo.alt} draggable={false} className={cn("object-contain drop-shadow-xl", className)} />;
}

function EmptyStage({
  figure,
  title,
  body,
  error,
  children,
}: {
  figure: React.ReactNode;
  title: string;
  body: string;
  error?: string | null;
  children?: React.ReactNode;
}) {
  return (
    <div className="h-full p-5">
      <div className="hero relative flex h-full flex-col items-center justify-center gap-7 overflow-y-auto rounded-[32px] border border-border p-8 text-center">
        <div className="flex h-[min(38dvh,320px)] items-center justify-center">{figure}</div>
        <div>
          <h1 className="text-[clamp(2rem,3.4vw,2.75rem)] leading-[1.02] font-medium tracking-[-0.05em] text-balance">{title}</h1>
          <p className="mx-auto mt-3 max-w-[52ch] text-base text-pretty text-foreground/80">{body}</p>
        </div>
        {error && (
          <p className="glass rounded-lg px-3 py-2 text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        {children}
      </div>
    </div>
  );
}

/** What sits under a temperature: its target, or why there is none. */
function targetText(target: number | null | undefined, working: boolean): string {
  return target ? t.printer.workbench.thermal.target(target) : working ? t.printer.workbench.thermal.noTarget : t.printer.workbench.thermal.off;
}

/** Blocks of the overview come up one after the other, like the rest of the app's panels. */
function Rise({ order, className, children }: { order: number; className?: string; children: React.ReactNode }) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.06 + order * 0.07, duration: 0.5, ease: BRIXELL_EASE }}
    >
      {children}
    </motion.div>
  );
}
